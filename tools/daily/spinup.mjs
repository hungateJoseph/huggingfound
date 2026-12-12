// Renting a GPU for real, once a day at each provider the tester's account
// can rent from: the cheapest free card is rented, timed until it answers,
// given one small model to download and one question, and deleted. This
// is the only daily check that costs money. Each provider's test is held
// to a dollar a day (budgets.mjs): the worst case is set aside in a file
// before anything is rented, and a card that the rest of today's dollar
// does not cover for the whole time limit is not rented at all.
import fs from "node:fs";
import path from "node:path";
import { SPINUP, grade, pickCard } from "./budgets.mjs";

const NAMES = { runpod: "RunPod", vast: "Vast.ai" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (n) => `$${Number(n).toFixed(2)}`;
const mins = (ms) => (ms < 60e3 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60e3)} min ${String(Math.round((ms % 60e3) / 1000)).padStart(2, "0")} s`);

// The site as the tester's account sees it: a session cookie and JSON.
function client(site) {
  let cookie = "";
  const call = async (method, p, data, timeout = 30e3) => {
    try {
      const res = await fetch(site + p, { method, headers: { "User-Agent": "HuggingFound-daily-check", ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(timeout) });
      const set = res.headers.getSetCookie?.() ?? [];
      if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
      return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
    } catch (err) {
      return { ok: false, status: 0, body: { error: String(err.cause?.code ?? err.message) } };
    }
  };
  return { get: (p) => call("GET", p), post: (p, data = {}, timeout) => call("POST", p, data, timeout) };
}

// What each provider's test has cost today, kept beside the reports. A
// run that is under way has its worst case in `spent` until it ends.
export function ledger(file, date) {
  const read = () => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return {};
    }
  };
  const write = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // The last fortnight is enough to look back on.
    const kept = Object.fromEntries(Object.entries(all).sort().slice(-14));
    fs.writeFileSync(file, JSON.stringify(kept, null, 2));
  };
  const runs = (provider) => read()[date]?.[provider] ?? [];
  return {
    spent: (provider) => Math.round(runs(provider).reduce((a, r) => a + (r.cost ?? r.reserved ?? 0), 0) * 100) / 100,
    // Machines a run rented and never recorded the end of, on any day.
    open: () => Object.values(read()).flatMap((day) => Object.values(day).flat()).filter((r) => r.id && r.cost == null),
    add(provider, run) {
      const all = read();
      ((all[date] ??= {})[provider] ??= []).push(run);
      write(all);
    },
    update(at, changes) {
      const all = read();
      for (const day of Object.values(all)) for (const list of Object.values(day)) for (const r of list) if (r.at === at) Object.assign(r, changes);
      write(all);
    },
  };
}

// Deletes the account's machine and sees that it is gone, asking up to
// four times. True when nothing is left billing.
async function endMachine(api, id) {
  for (let i = 0; i < 4; i++) {
    const now = await api.get("/api/rent");
    if (now.ok && (!now.body.rented || (id && now.body.id !== id))) return true;
    await api.post("/api/rent/delete", {}, 60e3);
    await wait(i ? 5000 : 500);
  }
  const last = await api.get("/api/rent");
  return last.ok && !last.body.rented;
}

// Follows the machine from the rent until it answers, stops, goes or the
// time is up; `marks` are the moments each part of the start was reached.
async function follow(api, { start, deadline, every }) {
  const marks = {};
  let seen = null;
  while (Date.now() < deadline) {
    await wait(every);
    const r = await api.get("/api/rent");
    if (!r.ok) continue;
    const s = r.body;
    if (!s.rented) return { outcome: s.gaveUp ? "gaveup" : "gone", marks, seen, gaveUp: s.gaveUp ?? null };
    seen = s;
    const at = Date.now() - start;
    if (s.status === "RUNNING") marks.running ??= at;
    if (s.status === "RUNNING" && s.containerUp !== false) marks.container ??= at;
    if (s.url) marks.address ??= at;
    if (s.ready) marks.ollama ??= at;
    if (s.imagesReady) marks.agent ??= at;
    if (s.status === "EXITED" || s.status === "ERROR") return { outcome: "stopped", marks, seen };
    if (s.ready && (s.imagesReady || s.images === false)) return { outcome: "up", marks, seen };
  }
  return { outcome: "late", marks, seen };
}

// What the start was last waiting on, for a machine that did not make it.
function waitingOn(seen, marks) {
  if (!seen) return "the site never said what became of it";
  if (!marks.running) return `${NAMES[seen.provider] ?? "the provider"} had not started it (${seen.status})`;
  if (!marks.container) return `its host had not started the container${seen.podNote ? ` (${seen.podNote})` : ""}`;
  if (seen.provider === "vast" && !marks.address) return `it had no secure address (${seen.tunnelWait || "no cause given"})`;
  if (!marks.ollama) return seen.agentRefused ? "its agent turned the site away" : "nothing on it answered";
  return "Ollama answered but the agent did not";
}

// What a chat answer says, read from the lines Ollama streams.
function spoken(text) {
  let out = "";
  for (const line of text.split("\n").filter(Boolean)) {
    try {
      out += JSON.parse(line).message?.content ?? "";
    } catch {
      // half a line: what came before it is the answer
    }
  }
  return out.trim();
}

// One small chat model downloaded through the site and asked one
// question of the machine directly, as a browser would. The times, or why not.
async function tryModel(api, { site, model, url, deadline, every }) {
  const plan = await api.get(`/api/model?id=${encodeURIComponent(model)}&where=rented`);
  const step = plan.body?.plan?.steps?.find((s) => s.kind === "pull-model");
  if (!step) return { skipped: plan.ok ? `the site offered no download for ${model} (${plan.body?.plan?.reason ?? "no reason given"})` : `the site would not plan ${model} (${plan.body?.error ?? plan.status})` };
  const began = Date.now();
  const asked = await api.post("/api/run", { kind: step.kind, args: step.args, where: "rented", model, title: step.title ?? `Download ${model}` }, 60e3);
  if (!asked.ok) return { failed: `the download was refused: ${asked.body.error ?? asked.status}` };
  let run = null;
  while (Date.now() < deadline) {
    await wait(every);
    run = (await api.get("/api/runs")).body?.runs?.find((r) => r.id === asked.body.id) ?? run;
    if (run && run.status !== "running") break;
  }
  if (run?.status !== "done") return { failed: run?.status === "running" || !run ? `the download was not over when the time was up (${run?.last ?? "no progress read"})` : `the download ${run.status}: ${run.last}` };
  const downloaded = Date.now() - began;
  const from = Date.now();
  try {
    // The chat call a browser on the site makes, from the site's address.
    const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json", Origin: new URL(site).origin }, body: JSON.stringify({ model: step.args.name, messages: [{ role: "user", content: "Answer with the one word: ready" }], options: { num_predict: 16 } }), signal: AbortSignal.timeout(Math.max(10e3, Math.min(120e3, deadline - Date.now()))) });
    const said = res.ok ? spoken(await res.text()) : "";
    if (!said) return { downloaded, failed: `the model was downloaded but gave no reply (${res.status})` };
    return { downloaded, replied: Date.now() - from, said: said.slice(0, 40) };
  } catch (err) {
    return { downloaded, failed: `the model was downloaded but the machine did not reply: ${String(err.cause?.code ?? err.message)}` };
  }
}

// One provider's test, from the choice of card to the machine deleted.
async function spinUp(provider, { api, site, note, book, limits, model, every, holding }) {
  const name = NAMES[provider];
  const say = (level, check, detail = "") => note({ suite: "spinup", level, check, where: name, detail });
  const left = Math.round((limits.perDay - book.spent(provider)) * 100) / 100;
  const options = await api.get("/api/rent/options?fresh=1");
  if (!options.ok) return say("fail", "the cards on offer are listed", `the site answered ${options.status}: ${options.body.error ?? ""}`);
  const card = pickCard(options.body.tiers, provider, left);
  if (!card) {
    const any = pickCard(options.body.tiers, provider, Infinity);
    return say("warn", "a GPU is rented", any ? `not rented: ${usd(left)} is left of today's ${usd(limits.perDay)} for this test, and the cheapest free card (${any.name}, ${usd(any.pricePerHour)} an hour) could cost ${usd(any.worst)} in ${limits.minutes[provider]} minutes` : `${name} has no card free right now, so nothing was rented`);
  }
  const start = Date.now();
  const deadline = start + limits.minutes[provider] * 60e3;
  // Set aside before the rent, so a run that dies here still counts in full.
  book.add(provider, { at: start, provider, card: card.name, pricePerHour: card.pricePerHour, reserved: card.worst });
  const rented = await api.post("/api/rent", { gb: card.gb, diskGb: limits.diskGb, provider }, 150e3);
  const held = rented.ok ? rented.body : (await api.get("/api/rent")).body;
  if (!held?.rented) {
    book.update(start, { cost: 0, ended: "not rented" });
    // Stock that went between the listing and the rent is the provider's doing, not the site's.
    return say(rented.status === 503 ? "warn" : "fail", "a GPU is rented", `${card.name} at ${usd(card.pricePerHour)} an hour was not rented: ${rented.body.error ?? rented.status}`);
  }
  book.update(start, { id: held.id });
  holding.id = held.id;
  say("ok", "a GPU is rented");
  const result = { provider: name, card: card.name, pricePerHour: card.pricePerHour, rentMs: Date.now() - start };
  let deleted = false;
  try {
    const seen = await follow(api, { start, deadline, every });
    Object.assign(result, seen.marks, { outcome: seen.outcome });
    judgeStart(seen, { say, result, provider, limits });
    if (seen.outcome === "up" && model && deadline - Date.now() > 60e3) {
      const got = await tryModel(api, { site, model, url: seen.seen.url, deadline, every });
      Object.assign(result, { downloadMs: got.downloaded, replyMs: got.replied });
      judgeModel(got, { say, result, start, limits, model });
    }
    result.spentSeen = seen.seen?.spent ?? null;
  } finally {
    deleted = await endMachine(api, held.id);
    holding.id = null;
    const minutes = (Date.now() - start) / 60e3;
    // Never less than the card for the time it was held, whatever the site had counted so far.
    result.cost = Math.ceil(Math.max(result.spentSeen ?? 0, card.pricePerHour * (minutes / 60)) * 100) / 100;
    result.minutes = Math.round(minutes * 10) / 10;
    book.update(start, deleted ? { cost: result.cost, ended: result.outcome ?? "ended" } : { ended: "NOT DELETED" });
    if (deleted) say("ok", "the machine is deleted afterwards, and nothing is left billing");
    else say("fail", "the machine is deleted afterwards, and nothing is left billing", `the ${card.name} at ${name} (machine ${held.id}) would not delete and may still be billing ${usd(card.pricePerHour)} an hour: delete it in Settings or at ${name} now`);
    say(result.cost <= limits.perDay ? "ok" : "fail", "the test stays within its dollar a day", result.cost <= limits.perDay ? "" : `this run cost about ${usd(result.cost)}`);
  }
  result.left = Math.round((limits.perDay - book.spent(provider)) * 100) / 100;
  return result;
}

function judgeStart(seen, { say, result, provider, limits }) {
  const check = "the machine answers within its time";
  const limit = `${limits.minutes[provider]} minutes`;
  if (seen.outcome === "up") {
    const took = seen.marks.agent ?? seen.marks.ollama;
    const level = grade(took, limits.up[provider]);
    return say(level, check, level === "ok" ? "" : `it took ${mins(took)} from the rent to answering; ${mins(limits.up[provider][0])} is the aim`);
  }
  if (seen.outcome === "gaveup") {
    result.gaveUp = seen.gaveUp.why;
    return say("fail", check, `it never came up, and the site ended it by itself after ${seen.gaveUp.minutes} minutes (${seen.gaveUp.why}, ${seen.gaveUp.action})`);
  }
  if (seen.outcome === "stopped") return say("warn", check, `the machine was stopped before it answered (${seen.seen.stopReason ?? "no reason given"}), so the start could not be judged`);
  if (seen.outcome === "gone") return say("fail", check, "the machine went from the account before it answered, and the site did not say why");
  say("fail", check, `not answering after ${limit}: ${waitingOn(seen.seen, seen.marks)}. It was deleted`);
}

function judgeModel(got, { say, result, start, limits, model }) {
  const check = "a small model downloads and replies";
  if (got.skipped) return say("warn", check, got.skipped);
  if (got.failed) return say("fail", check, got.failed);
  result.readyMs = Date.now() - start;
  const took = got.downloaded + got.replied;
  const level = grade(took, limits.model);
  say(level, check, level === "ok" ? "" : `${model} took ${mins(got.downloaded)} to download and ${mins(got.replied)} to reply; ${mins(limits.model[0])} is the aim for both`);
}

// A machine that an earlier run rented and did not see the end of (the
// computer slept, the run was killed) is deleted before anything else.
async function sweep(api, book, note) {
  const open = book.open();
  if (!open.length) return;
  const now = await api.get("/api/rent");
  const mine = now.ok && now.body.rented && open.find((r) => r.id === now.body.id);
  if (mine) {
    const gone = await endMachine(api, mine.id);
    note({ suite: "spinup", level: gone ? "warn" : "fail", check: "no machine is left from an earlier run", where: NAMES[mine.provider] ?? "", detail: gone ? `a ${mine.card} rented by a run that did not finish was still on the account, and was deleted` : `a ${mine.card} (machine ${mine.id}) rented by a run that did not finish would not delete: delete it in Settings now` });
    if (!gone) return;
  }
  // What it cost is not known: the worst case stays counted.
  for (const r of open) book.update(r.at, { cost: r.reserved, ended: "swept" });
}

// Every provider the account can rent from, one after the other.
export async function checkSpinup({ site, account, note, out, date, limits = SPINUP, model = "bartowski/Llama-3.2-1B-Instruct-GGUF", every = 10e3, providers = null }) {
  const api = client(site);
  const book = ledger(path.join(out, "spinup-spend.json"), date);
  const signed = await api.post("/api/auth/login", { email: account.email, password: account.password });
  if (!signed.ok) {
    note({ suite: "spinup", level: "fail", check: "the tester's account signs in", where: "", detail: `sign-in answered ${signed.status}, so no GPU was rented` });
    return [];
  }
  await sweep(api, book, note);
  const before = await api.get("/api/rent");
  if (!before.ok || before.body.rented) {
    note({ suite: "spinup", level: "warn", check: "a GPU is rented", where: "", detail: before.ok ? "a machine was already rented on the tester's account; it was left alone and nothing more was rented" : `the site would not say what is rented (${before.status}), so nothing was` });
    return [];
  }
  const options = await api.get("/api/rent/options");
  // With a key of the account's own, or on the site's credit.
  const has = options.body?.providers ?? {};
  const can = providers ?? Object.keys(NAMES).filter((p) => has[p] || has.managed?.[p]);
  if (!can.length) note({ suite: "spinup", level: "warn", check: "a GPU is rented", where: "", detail: "the tester's account has no way to rent: it needs a RunPod or Vast.ai key in Settings, or credit" });
  // A run stopped from the keyboard or by the system deletes its machine on the way out.
  const holding = { id: null };
  const onStop = () => (holding.id ? endMachine(api, holding.id) : Promise.resolve()).finally(() => process.exit(1));
  process.once("SIGINT", onStop);
  process.once("SIGTERM", onStop);
  const results = [];
  try {
    for (const provider of can) {
      console.log(`-- renting at ${NAMES[provider]}`);
      const result = await spinUp(provider, { api, site, note, book, limits, model, every, holding });
      if (result?.provider) results.push(result);
    }
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
  return results;
}

// The table for the report: what each rented machine took and cost.
export function spinupLines(results = []) {
  if (!results.length) return [];
  const t = (ms) => (typeof ms === "number" ? mins(ms) : "");
  const lines = ["## Rented GPUs", "", "| Provider | Card | An hour | Running | Answered | Model downloaded | First reply | Ready to use | Cost | Left today |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"];
  for (const r of results) lines.push(`| ${r.provider} | ${r.card} | ${usd(r.pricePerHour)} | ${t(r.running)} | ${t(r.agent ?? r.ollama)} | ${t(r.downloadMs)} | ${t(r.replyMs)} | ${t(r.readyMs)} | ${usd(r.cost)} | ${usd(r.left)} |`);
  lines.push("", "Times are from pressing Rent. Each provider's test may cost a dollar a day; the machine is deleted when the test ends, whatever became of it.", "");
  return lines;
}
