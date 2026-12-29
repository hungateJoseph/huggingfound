import fs from "node:fs";
import { RentError } from "./rent.js";
import { toMicros, toUsd } from "./ledger.js";

// Renting on credit: a signed-in person pays HuggingFound, and the site
// rents the machine from its own RunPod or Vast.ai account. Nobody needs
// an account at either, or a key. The rental itself (rent.js) is the same
// one a person's own key drives; this is what stands between it and the
// site's account:
//
//   - which key a call goes out with, and under what name a machine is
//     made, so that one account's machines are never another's to see,
//     stop or delete;
//   - the meter: what a machine costs the site, minute by minute, taken
//     from the person's credit with the site's fee on top, and set right
//     against the provider's own bill once that is in;
//   - the limits that keep a stolen card, a runaway machine or a mistake
//     small: who may rent on credit, how dear a card and how big a disk,
//     how much the site's account may burn an hour in all;
//   - what happens when credit runs out: the machine stops at once, and is
//     deleted when its disk has run up a small debt or sat for a few days.
//
// The site's account is one account: RunPod and Vast.ai count every call
// against it together, whoever it is for. So the calls are budgeted in one
// place, and what many people ask at once (the catalogue, the offers) is
// asked once and shared.

// What a new account may do, and one that has paid for a while without
// trouble. Dollars are what the person pays (the provider's price and the
// fee), except `maxBurn` and `floatMin`, which are the site's own money.
export const POLICY = {
  // The fee on top of the provider's price: it covers the card fees and
  // the machines that are never paid for.
  markup: 0.1,
  // What may be paid in at once, in cents.
  // Five dollars is the least: enough for a few hours of a small card.
  amounts: { fresh: [500, 1000, 2500], trusted: [500, 1000, 2500, 5000, 10000] },
  // The most a day may take, and the most credit an account may hold.
  dayTopup: { fresh: 5000, trusted: 30000 },
  maxBalance: { fresh: 7500, trusted: 50000 },
  // The dearest card an account may rent, an hour, and the biggest disk.
  maxHourly: { fresh: 2, trusted: 10 },
  maxDiskGb: { fresh: 200, trusted: 1000 },
  // An account is trusted once it has paid this much, this long ago, with no dispute.
  trustedAfterPaid: 50,
  trustedAfterDays: 7,
  // Credit needed to start a machine: this, or an hour of the card if that is more.
  minStart: 1,
  // Minutes of credit left at which the person is told.
  lowMinutes: 10,
  // Out of credit, a stopped machine's disk still costs: the machine is
  // deleted when the debt reaches this, or after this long, whichever comes first.
  debtLimit: 2,
  graceHours: 72,
  // What every machine rented on credit may cost the site an hour in all
  // (RunPod itself stops a new account at $80), and the balance of the
  // site's RunPod account below which no new machine is started.
  maxBurn: 60,
  floatMin: 10,
  // Calls a minute and an hour the site allows itself on its own account.
  budget: { runpod: { minute: 150, hour: 3000 }, vast: { minute: 60, hour: 1200 } },
};

// RunPod's prices for a pod's disks, dollars a GB a month: the volume
// costs double while the pod is stopped; the container disk only while it runs.
const RUNPOD_DISK_RUNNING = 0.1;
const RUNPOD_DISK_STOPPED = 0.2;
const RUNPOD_CONTAINER_GB = 20;
const MONTH_HOURS = 720;
const UP = new Set(["RUNNING", "STARTING", "PROVISIONING"]);
// Usage is written to the ledger this often while a machine runs, and at every change of state.
const FLUSH_MS = 5 * 60e3;
const RECONCILE_MS = 3600e3;
// A provider's bill for a machine is taken as complete this long after the machine is gone.
const SETTLE_MS = 2 * 3600e3;
const money = (usd) => `$${Number(usd).toFixed(2)}`;

export function createManaged({ ledger, file, keys = {}, policy: given = {}, now = Date.now, fetchImpl = fetch, runpodBase = "https://api.runpod.io/v2", vastBase = "https://console.vast.ai/api/v0", notify = () => {}, log = (text) => console.error(text), contact = "", fingerprint = () => "", accepts = () => true, owner = () => false }) {
  const policy = { ...POLICY, ...given, budget: { runpod: { ...POLICY.budget.runpod, ...(given.budget?.runpod ?? {}) }, vast: { ...POLICY.budget.vast, ...(given.budget?.vast ?? {}) } } };
  const help = contact ? ` Write to ${contact}.` : "";

  // ---- the machines rented on credit, and how far each is metered --------
  // Kept in one small file, written whole: which account each machine is
  // for, what it costs, and the usage not yet in the ledger. With it a
  // restart of the site loses no minute of a running machine.
  // Beside the machines: payment pages opened and not yet paid
  // (`sessions`), and addresses whose account was deleted while it was
  // paused or in debt (`barred`, by a keyed fingerprint, not the address).
  let reg = { pods: {}, accounts: {}, sessions: {}, barred: {} };
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    reg = { pods: saved.pods ?? {}, accounts: saved.accounts ?? {}, sessions: saved.sessions ?? {}, barred: saved.barred ?? {} };
  } catch {
    // none yet
  }
  function persist() {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(reg), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  const podKey = (provider, id) => `${provider}:${id}`;
  const openPods = (account = null) => Object.values(reg.pods).filter((p) => !p.closedAt && (!account || p.account === account));
  const pendCost = (p) => (p.pendGpu || 0) + (p.pendDisk || 0);
  const charge = (p, cost) => Math.round(cost * (1 + (p.markup ?? policy.markup)));
  // Credit that can still be spent: the ledger's sum, less the usage metered but not yet written to it.
  const available = (account) => ledger.balance(account) - openPods(account).reduce((n, p) => n + charge(p, pendCost(p)), 0);

  // What a machine costs the site an hour in its present state: the card, and the disks.
  function rates(p, status) {
    if (p.provider === "vast") {
      // Vast.ai's price an hour includes the disk while the instance runs,
      // and it charges nothing for the card while one loads. Stopped or
      // loading, the host's disk price alone.
      if (status === "RUNNING") return [p.base, 0];
      return [0, ((p.diskGb || 0) * (p.diskRate || 0)) / MONTH_HOURS];
    }
    if (UP.has(status)) return [p.base, (((p.diskGb || 0) + RUNPOD_CONTAINER_GB) * RUNPOD_DISK_RUNNING) / MONTH_HOURS];
    return [0, ((p.diskGb || 0) * RUNPOD_DISK_STOPPED) / MONTH_HOURS];
  }
  // Counts the time since the machine was last metered, at the state it is in now.
  function meter(p, status, at = now()) {
    const hours = Math.max(0, at - p.meterAt) / 3600e3;
    if (hours > 0) {
      const [gpu, disk] = rates(p, status);
      p.pendGpu = (p.pendGpu || 0) + toMicros(gpu * hours);
      p.pendDisk = (p.pendDisk || 0) + toMicros(disk * hours);
    }
    p.meterAt = at;
    p.state = status;
  }
  // Writes the metered usage to the ledger as one line. The line is keyed
  // by the machine and the moment the stretch began: if the site died
  // after writing it and before saving this record, the stretch is found
  // already written, and only the time after it is still to be charged.
  function flush(p, at = now()) {
    const cost = pendCost(p);
    if (cost > 0) {
      const total = charge(p, cost);
      const gpu = charge(p, p.pendGpu || 0);
      const key = `usage:${podKey(p.provider, p.id)}:${p.pendFrom}`;
      const entry = ledger.add(p.account, { kind: "usage", micros: -total, cost, gpu, disk: total - gpu, pod: podKey(p.provider, p.id), from: p.pendFrom, to: at, key });
      if (!entry) {
        const old = ledger.find(p.account, key);
        const upTo = Math.min(at, Math.max(p.pendFrom, Number(old?.to) || at));
        const rest = at > p.pendFrom ? (at - upTo) / (at - p.pendFrom) : 0;
        p.cost = (p.cost || 0) + (Number(old?.cost) || 0);
        p.charged = (p.charged || 0) - (Number(old?.micros) || 0);
        p.pendGpu = Math.round((p.pendGpu || 0) * rest);
        p.pendDisk = Math.round((p.pendDisk || 0) * rest);
        p.pendFrom = upTo;
        return;
      }
      p.cost = (p.cost || 0) + cost;
      p.charged = (p.charged || 0) + total;
    }
    p.pendGpu = 0;
    p.pendDisk = 0;
    p.pendFrom = at;
  }
  function open(account, { provider, id, base, diskGb, diskRate = 0, status = "PROVISIONING" }) {
    const p = { account, provider, id: String(id), openedAt: now(), meterAt: now(), pendFrom: now(), base: Number(base) || 0, diskGb: Number(diskGb) || 0, diskRate: Number(diskRate) || 0, markup: policy.markup, state: status, pendGpu: 0, pendDisk: 0, cost: 0, charged: 0 };
    reg.pods[podKey(provider, id)] = p;
    return p;
  }
  // The machine is gone: its last minutes are counted, and its bill is settled later.
  function close(p) {
    if (p.closedAt) return;
    meter(p, p.state);
    flush(p);
    p.closedAt = now();
  }

  // ---- who may do what ----------------------------------------------------
  // Credit is for a person the site can name: signed in, with an address
  // Google has verified. A guest has no one to answer for a card.
  function eligible(user) {
    if (!user) return "Sign in to rent with HuggingFound credit.";
    if (user.guest) return "Sign in to rent with HuggingFound credit; a guest rents with a RunPod or Vast.ai key of their own.";
    if (!user.verified) return "Renting with HuggingFound credit takes an account signed in with Google, which confirms the email address. Sign in with Google using the same address, or rent with a RunPod or Vast.ai key of your own.";
    // A pause or a debt is not shed by deleting the account and making it again.
    const mark = user.email ? fingerprint(user.email) : "";
    if (mark && reg.barred[mark]) return `Renting with credit is paused for this address: an earlier account with it was deleted while it was paused or owed money.${help} A RunPod or Vast.ai key of your own still rents.`;
    return "";
  }
  // Payment pages an account has open and unpaid: each counts against what it may add.
  function openSessions(account) {
    const list = (reg.sessions[account] ?? []).filter((s) => s.expiresAt > now());
    if (list.length) reg.sessions[account] = list;
    else delete reg.sessions[account];
    return list;
  }
  function trusted(account) {
    const s = ledger.standing(account);
    return !s.frozen && s.disputes === 0 && s.paid >= toMicros(policy.trustedAfterPaid) && s.firstPaidAt > 0 && now() - s.firstPaidAt >= policy.trustedAfterDays * 86400e3;
  }
  // The site's owner is taken as trusted from the start, and rents any
  // card and disk: the limits are there for a stolen card, and the money
  // at risk is the owner's own. The credit to pay for it is still asked.
  function limits(account, user = null) {
    const own = owner(user);
    const t = own || trusted(account) ? "trusted" : "fresh";
    const s = ledger.standing(account);
    // A page opened and not yet paid may still be paid: it counts as if it had been.
    const open = openSessions(account);
    const waiting = open.reduce((n, o) => n + o.cents, 0);
    const dayLeft = policy.dayTopup[t] - Math.round(ledger.paidSince(account, now() - 86400e3) / 1e4) - waiting;
    const room = policy.maxBalance[t] - Math.round(Math.max(0, s.balance) / 1e4) - waiting;
    // An amount with a page already open is still offered: the same page is given again.
    return { trusted: t === "trusted", owner: own, maxHourly: own ? null : policy.maxHourly[t], maxDiskGb: own ? null : policy.maxDiskGb[t], amounts: policy.amounts[t].filter((c) => (c <= dayLeft && c <= room) || open.some((o) => o.cents === c)), allAmounts: policy.amounts[t], dayLeft, room, open };
  }
  const frozenText = (s) => `Renting with credit is paused on this account${s.frozenWhy ? ` (${s.frozenWhy})` : ""}.${help}`;

  // ---- the site's own account: one budget, one catalogue ------------------
  const calls = { runpod: [], vast: [] };
  const throttled = { runpod: 0, vast: 0 };
  const cache = new Map();
  function shared(key, ttl, fn, { fresh = false } = {}) {
    const hit = cache.get(key);
    // "Fresh" for one person is still shared by all who ask within a few seconds.
    if (hit && now() - hit.at < (fresh ? Math.min(ttl, 3000) : ttl)) return hit.value;
    const value = Promise.resolve().then(fn);
    cache.set(key, { at: now(), value });
    value.catch(() => {
      if (cache.get(key)?.value === value) cache.delete(key);
    });
    return value;
  }
  function drop(prefix) {
    for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
  }
  function spendCall(provider) {
    const list = calls[provider];
    const t = now();
    while (list.length && list[0] < t - 3600e3) list.shift();
    list.push(t);
  }
  // The balance of the site's RunPod account; null when RunPod does not say.
  function float() {
    if (!keys.runpod) return Promise.resolve(null);
    return shared("runpod:float", 5 * 60e3, async () => {
      try {
        spendCall("runpod");
        const res = await fetchImpl(`${runpodBase}/billing/balance`, { headers: { Authorization: `Bearer ${keys.runpod}`, Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
        if (!res.ok) return null;
        const data = await res.json();
        if (String(data?.billingMode ?? "PREPAID").toUpperCase() === "POSTPAID") return Infinity;
        const usd = Number(data?.balanceAmount);
        return Number.isFinite(usd) ? usd : null;
      } catch {
        return null;
      }
    });
  }
  // What the machines rented on credit cost the site an hour right now.
  const burn = () => openPods().filter((p) => UP.has(p.state)).reduce((n, p) => n + (p.base || 0), 0);

  // ---- what one account's rental is given ---------------------------------
  function adapter(account, getUser = () => null) {
    const price = (usd) => Math.round(Number(usd) * (1 + policy.markup) * 1e4) / 1e4;
    // Whether the account may rent on credit at all, asked of its file at most every few seconds.
    let may = { at: 0, ok: false };
    const mayRent = () => {
      if (now() - may.at > 5000) may = { at: now(), ok: !eligible(getUser()) };
      return may.ok;
    };
    return {
      account,
      // Whether a new machine can be rented on credit at a provider by this account.
      offers: (provider) => Boolean(keys[provider]) && mayRent(),
      // The name its machines carry on the site's account: how they are told from everyone else's.
      name: `hf-${account}`,
      key: (provider) => keys[provider] || "",
      markup: policy.markup,
      price,
      funds: () => ({ usd: toUsd(available(account)), prepaid: true, managed: true }),
      // Before a machine is rented or started: the account may, the card
      // and disk are within its limits, there is credit for an hour of it,
      // and the site's own account can carry it. Throws what the person is told.
      async guard({ provider = "runpod", basePricePerHour = 0, diskGb = 0, action = "rent" } = {}) {
        const why = eligible(getUser());
        if (why) throw new RentError(why, 403);
        const s = ledger.standing(account);
        if (s.frozen) throw new RentError(frozenText(s), 403);
        const lim = limits(account, getUser());
        const hourly = price(basePricePerHour);
        const own = `a ${provider === "vast" ? "Vast.ai" : "RunPod"} key of your own in Settings rents any size`;
        if (lim.maxHourly != null && hourly > lim.maxHourly) throw new RentError(lim.trusted ? `This card is ${money(hourly)} an hour; machines rented with credit go up to ${money(lim.maxHourly)} an hour. For a dearer one, ${own}.` : `This card is ${money(hourly)} an hour. An account's first machines on credit go up to ${money(lim.maxHourly)} an hour; that rises to ${money(policy.maxHourly.trusted)} once the account has paid ${money(policy.trustedAfterPaid)} in all and is ${policy.trustedAfterDays} days from its first payment. Meanwhile ${own}.`, 403);
        if (lim.maxDiskGb != null && Number(diskGb) > lim.maxDiskGb) throw new RentError(`Machines rented with credit take a disk of up to ${lim.maxDiskGb} GB${lim.trusted ? "" : ` (${policy.maxDiskGb.trusted} GB once the account has paid for a while)`}; for a bigger one, ${own}.`, 403);
        const have = toUsd(available(account));
        const need = Math.max(policy.minStart, Math.ceil(hourly * 100) / 100);
        if (have < need) {
          const e = new RentError(`Your credit is ${money(Math.max(0, have))}${have < 0 ? ` (${money(-have)} is owed for a disk)` : ""}. ${action === "start" ? "Starting" : "Renting"} this card takes at least an hour of it, ${money(need)}: add credit, then ${action === "start" ? "start it" : "rent"} again.`, 402);
          e.credit = { balance: have, need };
          throw e;
        }
        if (burn() + Number(basePricePerHour) > policy.maxBurn) {
          log(`Credit rentals at capacity: ${money(burn())} an hour running, the limit is ${money(policy.maxBurn)} (HF_CREDIT_MAX_BURN).`);
          throw new RentError("Every machine HuggingFound can rent on credit right now is in use. Try again in a little while; nothing was charged.", 503);
        }
        if (provider === "runpod") {
          const funds = await float();
          const floor = Math.max(policy.floatMin, Number(basePricePerHour) * 2);
          if (funds != null && funds < floor) {
            log(`The site's RunPod balance is ${money(funds)}: no machine is rented on credit until it is topped up.`);
            // The owner is the one who can top it up: told the figures, and RunPod is asked afresh at the next press.
            if (lim.owner) {
              drop("runpod:float");
              throw new RentError(`The site's own RunPod account (the one HF_CREDIT_RUNPOD_KEY belongs to) holds ${money(funds)}. A machine is rented on credit only with two hours of its card there, ${money(floor)} for this one. Add to that account at RunPod, then rent again; nothing was charged.`, 503);
            }
            throw new RentError("Renting with credit at RunPod is paused for the moment, on HuggingFound's side. Nothing was charged; try again later.", 503);
          }
        }
      },
      // A disk grown later stays within the account's limit, with credit to pay for it.
      guardDisk(diskGb) {
        const lim = limits(account, getUser());
        if (lim.maxDiskGb != null && Number(diskGb) > lim.maxDiskGb) throw new RentError(`Machines rented with credit take a disk of up to ${lim.maxDiskGb} GB.`, 403);
        if (available(account) <= 0) throw new RentError("There is no credit left to pay for a bigger disk. Add credit first.", 402);
      },
      opened(info) {
        open(account, info);
        persist();
      },
      closed(provider, id) {
        const p = reg.pods[podKey(provider, id)];
        if (!p || p.closedAt) return;
        close(p);
        persist();
        drop(`${provider}:pods`);
      },
      resized(provider, id, diskGb) {
        const p = reg.pods[podKey(provider, id)];
        if (!p || p.closedAt) return;
        meter(p, p.state);
        p.diskGb = Number(diskGb) || p.diskGb;
        persist();
      },
      shared,
      drop,
      // The budget of calls on the site's account, shared by every rental.
      spendCall,
      withinBudget(provider) {
        const list = calls[provider];
        const t = now();
        while (list.length && list[0] < t - 3600e3) list.shift();
        return list.filter((at) => at > t - 60e3).length < policy.budget[provider].minute && list.length < policy.budget[provider].hour;
      },
      throttledUntil: (provider) => throttled[provider],
      throttle(provider, until) {
        throttled[provider] = Math.max(throttled[provider], until);
      },
      // RunPod says what the account's quota is with every answer
      // ('"minute";q=180;w=60, "hour";q=3600;w=3600'): four fifths of it is the site's budget.
      learnQuota(provider, header) {
        for (const [name, window] of [["minute", 60], ["hour", 3600]]) {
          const m = new RegExp(`"?${name}"?\\s*;\\s*q=(\\d+)\\s*;\\s*w=${window}\\b`).exec(String(header ?? ""));
          if (m && Number(m[1]) > 0) policy.budget[provider][name] = Math.max(10, Math.floor(Number(m[1]) * 0.8));
        }
      },
      // How long a machine's status is kept before the provider is asked
      // again: nothing extra for a handful of machines; with many, long
      // enough that all of them together stay within half the budget.
      statusTtl(provider) {
        const n = openPods().filter((p) => p.provider === provider && UP.has(p.state)).length;
        return n <= 5 ? 0 : Math.ceil((n * 60e3) / (policy.budget[provider].minute * 0.5));
      },
      // What the account's machines have cost it by day, from its own ledger.
      spend({ metered = 0 } = {}) {
        const days = ledger.usageByDay(account, 7);
        const sum = (k) => Math.round(days.reduce((n, d) => n + d[k], 0) * 100) / 100;
        const today = days.find((d) => d.day === new Date(now()).toISOString().slice(0, 10));
        return { days, pods: [], total: { total: sum("total"), gpu: sum("gpu"), disk: sum("disk") }, today: today ? { total: today.total, gpu: today.gpu, disk: today.disk } : { total: 0, gpu: 0, disk: 0 }, metered, managed: true };
      },
    };
  }

  // ---- machines nobody holds ------------------------------------------------
  // The meter's own stops and deletions are not held back by the budget of
  // calls that everyone's pages share.
  const pressing = (rental, fn) => (rental.urgently ? rental.urgently(fn) : fn());
  // Deletes a machine on the site's account, with the site's key. Gone already counts as done.
  async function destroy(provider, id) {
    if (!keys[provider]) throw new Error(`no ${provider} key`);
    spendCall(provider);
    const url = provider === "vast" ? `${vastBase}/instances/${encodeURIComponent(id)}/` : `${runpodBase}/pods/${encodeURIComponent(id)}`;
    const res = await fetchImpl(url, { method: "DELETE", headers: { Authorization: `Bearer ${keys[provider]}`, Accept: "application/json", ...(provider === "vast" ? { "Content-Type": "application/json" } : {}) }, body: provider === "vast" ? "{}" : undefined, signal: AbortSignal.timeout(20000) });
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    drop(`${provider}:pods`);
  }
  // A machine on record that its account's rental no longer holds. A
  // rental deletes a machine before letting go of it and says so; one
  // still on record was dropped some other way and may be running yet, on
  // the site's money. It is deleted at the provider, and counted until it is.
  async function letGo(p) {
    try {
      await destroy(p.provider, p.id);
      close(p);
      log(`Credit meter: ${p.provider}:${p.id} of account ${p.account} was on record but no longer held by the account; it was deleted at the provider.`);
    } catch (err) {
      meter(p, p.state);
      if (now() - p.pendFrom >= FLUSH_MS) flush(p);
      log(`Credit meter: could not delete ${p.provider}:${p.id}, which account ${p.account} no longer holds (${err.message}); it is still counted.`);
    }
  }
  // Machines on the site's accounts that carry a credit name and are on no
  // record: a rent that died half way, a record that was lost.
  async function strays() {
    const out = [];
    const known = (provider, id) => Boolean(reg.pods[podKey(provider, id)] && !reg.pods[podKey(provider, id)].closedAt);
    if (keys.runpod) {
      spendCall("runpod");
      const res = await fetchImpl(`${runpodBase}/pods?limit=1000`, { headers: { Authorization: `Bearer ${keys.runpod}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new RentError(`RunPod answered HTTP ${res.status}.`, 502);
      const data = await res.json();
      const pods = Array.isArray(data) ? data : data?.pods ?? [];
      for (const p of pods) if (/^hf-[a-f0-9]{24}$/.test(String(p?.name ?? "")) && p.status !== "TERMINATED" && !known("runpod", p.id)) out.push({ provider: "runpod", id: String(p.id), name: p.name, status: p.status, cost: p.costPerHr ?? p.cost ?? null, createdAt: p.createdAt ?? null });
    }
    if (keys.vast) {
      spendCall("vast");
      const res = await fetchImpl(`${vastBase}/instances/?owner=me`, { headers: { Authorization: `Bearer ${keys.vast}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new RentError(`Vast.ai answered HTTP ${res.status}.`, 502);
      const data = await res.json();
      for (const i of Array.isArray(data?.instances) ? data.instances : []) if (/^hf-[a-f0-9]{24}$/.test(String(i?.label ?? "")) && !known("vast", i.id)) out.push({ provider: "vast", id: String(i.id), name: i.label, status: i.actual_status ?? i.cur_state ?? "", cost: i.dph_total ?? null, createdAt: i.start_date ? new Date(i.start_date * 1000).toISOString() : null });
    }
    return out;
  }
  // Once an hour the strays are dealt with. One the account's own rental
  // still holds goes back on record and is metered from now. One nobody
  // holds, seen twice an hour apart (so not a rent in mid-flight), is deleted.
  let straysSeen = new Set();
  async function sweepStrays(rentalOf) {
    const again = new Set();
    for (const s of await strays()) {
      const k = podKey(s.provider, s.id);
      const account = s.name.slice(3);
      let info = null;
      try {
        info = await rentalOf(account)?.meterInfo();
      } catch {
        info = null;
      }
      if (info && String(info.id) === s.id && info.provider === s.provider) {
        open(account, { provider: info.provider, id: info.id, base: info.base, diskGb: info.diskGb, diskRate: info.diskRate, status: info.status === "UNKNOWN" ? "RUNNING" : info.status });
        log(`Credit meter: ${k} of account ${account} was on no record; it is metered from now.`);
        continue;
      }
      if (!straysSeen.has(k)) {
        again.add(k);
        continue;
      }
      try {
        await destroy(s.provider, s.id);
        log(`Credit meter: ${k} (${s.name}) was on the site's account with nobody holding it; it was deleted.`);
      } catch (err) {
        again.add(k);
        log(`Credit meter: could not delete the stray ${k} (${err.message}).`);
      }
    }
    straysSeen = again;
    persist();
  }

  // ---- the minute's work for one account ----------------------------------
  // Meters its machine, and acts on what is left: tells the person when
  // credit runs low, stops the machine when it runs out or the account is
  // frozen, and deletes it when its disk has gone unpaid for long enough.
  async function tick(account, rental) {
    let info;
    try {
      info = await rental.meterInfo();
    } catch (err) {
      log(`Credit meter: could not read the machine of ${account}: ${err.message}`);
      return;
    }
    const mine = openPods(account);
    let p = null;
    let status = null;
    if (info) {
      p = reg.pods[podKey(info.provider, info.id)];
      // A machine the record does not know (the record was lost): metered from now.
      if (!p || p.closedAt) p = open(account, { provider: info.provider, id: info.id, base: info.base, diskGb: info.diskGb, diskRate: info.diskRate, status: info.status === "UNKNOWN" ? "RUNNING" : info.status });
      status = info.status === "UNKNOWN" ? p.state : info.status;
      if (info.base > 0) p.base = info.base;
      if (info.diskGb > 0) p.diskGb = info.diskGb;
      if (info.diskRate > 0) p.diskRate = info.diskRate;
      const changed = status !== p.state;
      meter(p, status);
      if (changed || now() - p.pendFrom >= FLUSH_MS) flush(p);
    }
    // Any other machine on record for the account is one its rental no longer holds.
    for (const other of mine) if (other !== p) await letGo(other);
    const acct = (reg.accounts[account] ??= {});
    const s = ledger.standing(account);
    let left = available(account);
    if (p && UP.has(status)) {
      if (s.frozen || left <= 0) {
        flush(p);
        persist();
        try {
          await pressing(rental, () => rental.stop({ reason: s.frozen ? "frozen" : "funds" }));
          meter(p, "EXITED");
          notify(account, s.frozen ? { title: "Your GPU was stopped", body: "Renting with credit is paused on this account, so the machine was stopped.", kind: "funds" } : { title: "Your GPU was stopped: out of credit", body: `Its disk keeps the models for a while; it is deleted when the disk has cost ${money(policy.debtLimit)} or after ${Math.round(policy.graceHours / 24)} days without credit. Add credit to start it again.`, kind: "funds" });
        } catch (err) {
          log(`Credit meter: could not stop the machine of ${account} (${p.provider}:${p.id}): ${err.message}`);
        }
      } else {
        const [gpu, disk] = rates(p, status);
        const perHour = (gpu + disk) * (1 + (p.markup ?? policy.markup));
        const minutes = perHour > 0 ? (left / 1e6 / perHour) * 60 : Infinity;
        if (minutes < policy.lowMinutes && !acct.lowWarned) {
          acct.lowWarned = now();
          notify(account, { title: "GPU credit is running low", body: `About ${Math.max(1, Math.round(minutes))} minutes of credit are left; the machine stops when it runs out. Add credit to keep it running.`, kind: "funds" });
        } else if (minutes > policy.lowMinutes * 3) acct.lowWarned = 0;
      }
    }
    left = available(account);
    if (p && left <= 0) {
      acct.zeroSince ||= now();
      if (-left >= toMicros(policy.debtLimit) || now() - acct.zeroSince >= policy.graceHours * 3600e3) {
        flush(p);
        persist();
        try {
          await pressing(rental, () => rental.remove());
          ledger.add(account, { kind: "note", note: `The machine ${p.provider}:${p.id} and its disk were deleted: the account had been out of credit since ${new Date(acct.zeroSince).toISOString()}.` });
          notify(account, { title: "Your rented GPU was deleted", body: "The account had been out of credit, and the machine's disk was no longer paid for. Its models can be downloaded again on a new machine.", kind: "funds" });
          acct.zeroSince = 0;
        } catch (err) {
          log(`Credit meter: could not delete the unpaid machine of ${account} (${p.provider}:${p.id}): ${err.message}`);
        }
      }
    } else acct.zeroSince = 0;
    if (!p && !acct.zeroSince && !acct.lowWarned) delete reg.accounts[account];
    persist();
  }

  // ---- the provider's own bill, against what was metered -------------------
  // The meter runs on the site's clock and the price the provider quoted;
  // the provider's bill is what the site pays. They differ by a little (a
  // start that took a while, a download a Vast.ai host charges for) and,
  // after an outage here, by more. Once an hour each machine's bill is read
  // and the difference taken or given back. A difference too big to be
  // either is left for a person to look at.
  async function providerTotal(p) {
    if (p.provider === "runpod") {
      if (!keys.runpod) return null;
      spendCall("runpod");
      const q = new URLSearchParams({ podId: p.id, startTime: new Date(p.openedAt - 3600e3).toISOString(), endTime: new Date(now() + 3600e3).toISOString(), bucketSize: "day" });
      const res = await fetchImpl(`${runpodBase}/billing/pods?${q}`, { headers: { Authorization: `Bearer ${keys.runpod}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`RunPod's bill: HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data?.records)) throw new Error("RunPod's bill: not in the shape expected");
      return toMicros(data.records.filter((r) => String(r.podId ?? "") === p.id).reduce((n, r) => n + (Number(r.totalAmount) || 0), 0));
    }
    if (!keys.vast) return null;
    // Vast.ai lists charges by contract, a day at a time; this machine's are those named "instance-<id>".
    let total = 0;
    let token = "";
    for (let page = 0; page < 6; page++) {
      spendCall("vast");
      const q = new URLSearchParams({ select_filters: JSON.stringify({ day: { gte: Math.floor(p.openedAt / 1000) - 86400, lte: Math.floor(now() / 1000) + 86400 }, type: { in: ["instance"] } }), limit: "500", ...(token ? { after_token: token } : {}) });
      const res = await fetchImpl(`${vastBase}/charges/?${q}`, { headers: { Authorization: `Bearer ${keys.vast}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`Vast.ai's charges: HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data?.results)) throw new Error("Vast.ai's charges: not in the shape expected");
      for (const r of data.results) if (r?.source === `instance-${p.id}` && Number(r.amount) > 0) total += Number(r.amount);
      token = typeof data.next_token === "string" ? data.next_token : "";
      if (!token) break;
    }
    return toMicros(total);
  }
  async function reconcile() {
    for (const [key, p] of Object.entries(reg.pods)) {
      if (p.settled) {
        // A settled machine's record is kept a month, then dropped; its lines stay in the ledger.
        if (now() - p.closedAt > 30 * 86400e3) delete reg.pods[key];
        continue;
      }
      const final = Boolean(p.closedAt) && now() - p.closedAt >= SETTLE_MS;
      if (now() - (p.reconciledAt || p.openedAt) < RECONCILE_MS) continue;
      if (p.closedAt && !final) continue;
      let billed;
      try {
        billed = await providerTotal(p);
      } catch (err) {
        p.reconcileError = err.message;
        // A bill that cannot be read is not waited for for ever.
        if (final && now() - p.closedAt > 7 * 86400e3) p.settled = true;
        continue;
      }
      p.reconciledAt = now();
      p.reconcileError = "";
      if (billed == null) continue;
      p.billed = billed;
      // `waived`: a difference a person looked at and let stand.
      const metered = (p.cost || 0) + pendCost(p) + (p.waived || 0);
      const delta = billed - metered;
      // A running machine's bill runs behind the meter, so only a bill
      // ahead of it says anything; a finished one is settled both ways.
      const apply = final ? Math.abs(delta) >= 10000 : delta >= 50000;
      if (apply) {
        if (Math.abs(delta) > Math.max(toMicros(2), 0.5 * Math.max(metered, billed))) {
          if (!p.review) log(`Credit meter: ${key} (account ${p.account}) was metered at ${money(metered / 1e6)} and billed ${money(billed / 1e6)} by the provider; too far apart to settle unseen. It waits for the owner (the credit admin page).`);
          p.review = { at: p.review?.at ?? now(), billed, metered };
        } else {
          const amount = charge(p, delta);
          ledger.add(p.account, { kind: "trueup", micros: -amount, cost: delta, pod: key, key: `trueup:${key}:${billed}`, note: delta > 0 ? "the provider's bill came to more than was metered" : "the provider's bill came to less than was metered" });
          p.cost = (p.cost || 0) + delta;
          p.charged = (p.charged || 0) + amount;
          p.review = null;
        }
      } else p.review = null;
      // One held for a person stays in sight until they have settled it.
      if (final && !p.review) p.settled = true;
    }
    persist();
  }

  // ---- money in, and money taken back --------------------------------------
  // A paid Checkout session becomes credit, once: the webhook and the page
  // the person returns to both bring it here.
  function creditSession(session) {
    if (!session || session.mode !== "payment" || session.payment_status !== "paid" || session.metadata?.kind !== "credit") return null;
    const account = String(session.client_reference_id || session.metadata?.account || "");
    if (!ledger.validId(account)) return null;
    // Paid on one of Stripe's test pages, where no money moves: credit only where the site says so (server.js).
    if (!accepts(session, account)) {
      log(`Stripe session ${session.id} is not a payment this site takes: not credited.`);
      return null;
    }
    if (String(session.currency ?? "").toLowerCase() !== "usd") {
      log(`Stripe session ${session.id} was paid in ${session.currency}, not dollars: not credited.`);
      return null;
    }
    const cents = Number(session.amount_subtotal ?? session.amount_total);
    if (!(cents > 0)) return null;
    const pi = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? "";
    const entry = ledger.add(account, { kind: "topup", micros: cents * 1e4, key: `stripe:session:${session.id}`, session: session.id, ...(pi ? { pi } : {}) });
    if (reg.sessions[account]?.some((o) => o.id === session.id)) {
      reg.sessions[account] = reg.sessions[account].filter((o) => o.id !== session.id);
      persist();
    }
    return { account, cents, credited: Boolean(entry) };
  }
  function freeze(account, why, key = "") {
    if (ledger.standing(account).frozen) return;
    ledger.add(account, { kind: "freeze", note: why, ...(key ? { key } : {}) });
  }
  // What Stripe says happened. The account it concerns comes back when its
  // machine should be looked at straight away.
  function onStripeEvent(event) {
    const obj = event?.data?.object;
    if (!obj) return { handled: false };
    const type = String(event.type ?? "");
    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
      const done = creditSession(obj);
      return { handled: Boolean(done), account: done?.account ?? null };
    }
    const pi = typeof obj.payment_intent === "string" ? obj.payment_intent : obj.payment_intent?.id ?? "";
    const chargeId = type.startsWith("charge.dispute") || type.startsWith("radar.") ? (typeof obj.charge === "string" ? obj.charge : obj.charge?.id ?? "") : obj.id;
    const account = ledger.accountOf("pi", pi) ?? (ledger.validId(obj.metadata?.account) ? obj.metadata.account : null);
    if (!account) return { handled: false };
    // What a payment still holds of the credit it brought: what was paid,
    // less what refunds and disputes have taken back already. A payment
    // is never taken back twice over. Unknown when the payment's line names no such id.
    const paidBy = pi ? ledger.sum(account, "topup", "pi", pi) : 0;
    const holds = (asked) => (paidBy > 0 ? Math.max(0, Math.min(asked, paidBy + ledger.sum(account, "refund", "pi", pi) + ledger.sum(account, "dispute", "pi", pi) + ledger.sum(account, "dispute_won", "pi", pi))) : asked);
    if (type === "charge.refunded") {
      // The charge says how much has been paid back in all; what is new since the last time is taken off.
      const already = -ledger.sum(account, "refund", "charge", chargeId);
      const fresh = holds(Number(obj.amount_refunded) * 1e4 - already);
      if (fresh > 0) ledger.add(account, { kind: "refund", micros: -fresh, key: `stripe:refund:${chargeId}:${obj.amount_refunded}`, charge: chargeId, pi });
      return { handled: true, account, check: true };
    }
    if (type === "charge.dispute.created") {
      ledger.add(account, { kind: "dispute", micros: -holds(Number(obj.amount) * 1e4), key: `stripe:dispute:${obj.id}`, charge: chargeId, pi, note: obj.reason ?? "" });
      freeze(account, "a payment was disputed with the card's bank", `stripe:dispute-freeze:${obj.id}`);
      log(`A payment of account ${account} was disputed (${obj.reason ?? "no reason given"}): the account is frozen and its machine is being stopped.`);
      return { handled: true, account, check: true };
    }
    if (type === "charge.dispute.closed") {
      // Won: the money is the site's again, and so is the credit. The
      // freeze stays until a person lifts it.
      // What comes back is what the dispute took, and only for a dispute that took something here.
      const took = -(ledger.find(account, `stripe:dispute:${obj.id}`)?.micros ?? 0);
      if (obj.status === "won" && took > 0) ledger.add(account, { kind: "dispute_won", micros: took, key: `stripe:dispute-won:${obj.id}`, charge: chargeId, pi });
      return { handled: true, account };
    }
    if (type === "radar.early_fraud_warning.created") {
      freeze(account, "the card's bank reported a payment as fraud", `stripe:efw:${obj.id}`);
      log(`The card's bank warned of fraud on a payment of account ${account}: the account is frozen and its machine is being stopped.`);
      return { handled: true, account, check: true };
    }
    return { handled: false };
  }

  let lastReconcile = 0;
  let lastStrays = now();
  return {
    policy,
    providers: () => ({ runpod: Boolean(keys.runpod), vast: Boolean(keys.vast) }),
    enabled: () => Boolean(keys.runpod || keys.vast),
    eligible,
    limits,
    for: adapter,
    available,
    // What the page shows: the credit, what may be added, and the terms in numbers.
    summary(user) {
      const base = { enabled: true, providers: { runpod: Boolean(keys.runpod), vast: Boolean(keys.vast) }, feePercent: Math.round(policy.markup * 1000) / 10, lowMinutes: policy.lowMinutes, debtLimit: policy.debtLimit, graceDays: Math.round(policy.graceHours / 24), minStart: policy.minStart };
      const why = eligible(user);
      if (why) return { ...base, eligible: false, why, signedIn: Boolean(user && !user.guest) };
      const s = ledger.standing(user.id);
      const lim = limits(user.id, user);
      return { ...base, eligible: true, signedIn: true, balance: toUsd(available(user.id)), frozen: s.frozen, frozenWhy: s.frozen ? frozenText(s) : "", trusted: lim.trusted, ...(lim.owner ? { owner: true } : {}), maxHourly: lim.maxHourly, maxDiskGb: lim.maxDiskGb, amounts: lim.amounts.map((c) => c / 100), allAmounts: lim.allAmounts.map((c) => c / 100), trustedAt: { paid: policy.trustedAfterPaid, days: policy.trustedAfterDays, maxHourly: policy.maxHourly.trusted } };
    },
    // Whether so many cents may be paid in by this account now. Throws what the person is told.
    checkTopup(user, cents) {
      const why = eligible(user);
      if (why) throw new RentError(why, 403);
      const s = ledger.standing(user.id);
      if (s.frozen) throw new RentError(frozenText(s), 403);
      const lim = limits(user.id, user);
      if (!lim.allAmounts.includes(cents)) throw new RentError(`Credit is added ${lim.allAmounts.map((c) => money(c / 100)).join(", ").replace(/, ([^,]+)$/, " or $1")} at a time.`, 400);
      // A page for this amount is open already: it is the one to pay on.
      const open = lim.open.find((o) => o.cents === cents && o.expiresAt - now() > 5 * 60e3);
      if (open) return open;
      if (cents > lim.dayLeft) throw new RentError(`This account can add ${money(Math.max(0, lim.dayLeft) / 100)} more today${lim.trusted ? "" : `; the amount rises once the account has paid ${money(policy.trustedAfterPaid)} in all and is ${policy.trustedAfterDays} days from its first payment`}.`, 403);
      if (cents > lim.room) throw new RentError(`An account holds up to ${money(policy.maxBalance[lim.trusted ? "trusted" : "fresh"] / 100)} of credit; use some of it first.`, 403);
      return null;
    },
    // A payment page was opened for an account: it counts until paid or closed.
    sessionOpened(account, { id, cents, url, expiresAt }) {
      reg.sessions[account] = [...openSessions(account), { id, cents, url, expiresAt }];
      persist();
    },
    // An account is being deleted. One that is paused or owes money leaves
    // a mark by its address, so a new account with it does not start clean.
    leaving(user) {
      if (!user?.email || !ledger.validId(user.id)) return;
      const mark = fingerprint(user.email);
      if (!mark) return;
      const s = ledger.standing(user.id);
      if (!s.frozen && available(user.id) >= 0) return;
      reg.barred[mark] = { account: user.id, at: now(), why: s.frozen ? "paused" : "owed" };
      ledger.add(user.id, { kind: "note", note: `The account was deleted while ${s.frozen ? "paused" : "in debt"}; its address cannot rent on credit until the owner clears it.` });
      persist();
    },
    // The owner clears an address's mark. True when there was one.
    unbar(email) {
      const mark = email ? fingerprint(email) : "";
      if (!mark || !reg.barred[mark]) return false;
      delete reg.barred[mark];
      persist();
      return true;
    },
    // A bill held for a person is settled by them: charged or given back as
    // billed, or let stand as metered.
    settle(key, { apply = false, by = "" } = {}) {
      const p = reg.pods[key];
      if (!p?.review) throw new RentError("No machine by that name is waiting to be settled.", 404);
      const delta = p.review.billed - ((p.cost || 0) + pendCost(p) + (p.waived || 0));
      if (apply) {
        const amount = charge(p, delta);
        ledger.add(p.account, { kind: "trueup", micros: -amount, cost: delta, pod: key, key: `trueup:${key}:${p.review.billed}:by-hand`, by, note: "the provider's bill, settled by HuggingFound after a look" });
        p.cost = (p.cost || 0) + delta;
        p.charged = (p.charged || 0) + amount;
      } else p.waived = (p.waived || 0) + delta;
      p.review = null;
      if (p.closedAt && now() - p.closedAt >= SETTLE_MS) p.settled = true;
      persist();
      return { account: p.account, applied: apply, usd: toUsd(delta) };
    },
    creditSession,
    onStripeEvent,
    freeze,
    unfreeze(account, note = "") {
      if (ledger.standing(account).frozen) ledger.add(account, { kind: "unfreeze", note });
    },
    // Credit set right by hand: a refund made outside Stripe, a goodwill credit.
    adjust(account, usd, note, by = "") {
      return ledger.add(account, { kind: "adjust", micros: toMicros(usd), note: String(note ?? "").slice(0, 300), by });
    },
    tick,
    // Every account with a machine on credit, one after another, then the bills when they are due.
    async tickAll(accountIds, rentalOf) {
      const ids = new Set([...accountIds, ...openPods().map((p) => p.account)]);
      for (const id of ids) {
        if (!ledger.validId(id)) continue;
        try {
          await tick(id, rentalOf(id));
        } catch (err) {
          log(`Credit meter: ${id}: ${err.message}`);
        }
      }
      if (now() - lastReconcile >= 10 * 60e3) {
        lastReconcile = now();
        await reconcile().catch((err) => log(`Credit meter: reading the providers' bills failed: ${err.message}`));
      }
      if (now() - lastStrays >= 3600e3) {
        lastStrays = now();
        await sweepStrays(rentalOf).catch((err) => log(`Credit meter: looking for machines nobody holds failed: ${err.message}`));
      }
    },
    sweepStrays,
    reconcile,
    // For the site's owner: what is owed to people, what runs, what needs a look.
    async overview() {
      const accounts = ledger.ids().map((id) => ({ id, ...ledger.standing(id), balance: toUsd(available(id)), paid: toUsd(ledger.standing(id).paid) }));
      return {
        credit: Math.round(accounts.reduce((n, a) => n + Math.max(0, a.balance), 0) * 100) / 100,
        owed: Math.round(accounts.reduce((n, a) => n + Math.max(0, -a.balance), 0) * 100) / 100,
        burnPerHour: Math.round(burn() * 100) / 100,
        maxBurn: policy.maxBurn,
        runpodBalance: await float(),
        accounts,
        barred: Object.values(reg.barred),
        machines: Object.entries(reg.pods).filter(([, p]) => !p.settled).map(([key, p]) => ({ key, account: p.account, state: p.closedAt ? "gone" : p.state, base: p.base, diskGb: p.diskGb, openedAt: p.openedAt, closedAt: p.closedAt ?? null, metered: toUsd((p.cost || 0) + pendCost(p)), billed: p.billed != null ? toUsd(p.billed) : null, charged: toUsd(p.charged || 0), review: p.review ?? null, reconcileError: p.reconcileError || "" })),
      };
    },
    strays,
  };
}
