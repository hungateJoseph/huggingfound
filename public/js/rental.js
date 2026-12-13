// HuggingFound's page: a GPU rented by the hour: starting it, watching for a free one, the panel.

// ---- a GPU rented by the hour ----------------------------------------------

function money(n) {
  return `$${Number(n).toFixed(2)}`;
}

function minutesText(seconds) {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// What the machine is doing, in a word, and the pill colour for it.
function rentalPhase(r) {
  if (!r?.rented) return null;
  if (r.status === "RUNNING") return r.ready ? ["ready", "ready"] : ["starting Ollama", "starting"];
  if (r.status === "PROVISIONING" || r.status === "STARTING" || r.status === "UNKNOWN") return ["starting", "starting"];
  if (r.status === "EXITED") return ["stopped", "stopped"];
  return [r.status.toLowerCase(), "error"];
}

// Where GPUs are rented from, by the keys saved: RunPod, Vast.ai, or both.
function placesText() {
  const p = [state.runpodKey ? "RunPod" : "", state.vastKey ? "Vast.ai" : ""].filter(Boolean);
  return p.length ? p.join(" and ") : "RunPod";
}
function placeOf(r) {
  return r?.provider === "vast" || r?.cloud === "VAST" ? "Vast.ai" : "RunPod";
}
// Every card on offer in one list: each size at RunPod, and the same size
// at Vast.ai when a Vast.ai key is saved. A row's key is its size, with
// ":vast" for Vast.ai's; the rest of a row reads like a size from RunPod.
function rentRows(options = state.rentOptions ?? []) {
  const rows = [];
  for (const t of options) {
    // `managed`: rented on credit from the site's account, the price with its fee in it.
    if (state.runpodKey || !state.vastKey) rows.push({ ...t, provider: "runpod", key: String(t.gb), managed: Boolean(t.managed) });
    // With Vast.ai alone, a size it has none of still shows, sold out there.
    if (t.vast && (t.vast.gpu || !state.runpodKey)) rows.push({ ...t, ...t.vast, provider: "vast", key: `${t.gb}:vast`, vast: null, managed: Boolean(t.vast.managed) });
  }
  return rows;
}
// Among the free cards, the ones meaningfully faster than the pick (a
// third or more, by the speed figure the site gives each card), fastest
// first, with what the same clip costs there next to the pick.
function fasterRows(pick, rows) {
  const base = pick?.gpu?.speed;
  if (!base || !(pick.pricePerHour > 0)) return [];
  const out = [];
  for (const r of rows) {
    const s = r.gpu?.speed;
    // Only cards at least as big: a faster card the model does not fit is no use.
    if (r === pick || !s || !(r.pricePerHour > 0) || s / base < 1.3 || (r.gb ?? 0) < (pick.gb ?? 0)) continue;
    if (out.some((x) => x.gpu.name === r.gpu.name && x.provider === r.provider)) continue;
    out.push({ ...r, times: Math.round((s / base) * 10) / 10, costRatio: Math.round(((r.pricePerHour / pick.pricePerHour) / (s / base)) * 100) / 100 });
  }
  return out.sort((a, b) => b.times - a.times).slice(0, 3);
}
function rentRow(key) {
  return rentRows().find((r) => r.key === String(key)) ?? null;
}
// How a row says where it is: nothing for RunPod's Secure Cloud.
function placeTag(row) {
  return row.provider === "vast" ? ", Vast.ai" : row.gpu?.cloud === "COMMUNITY" ? ", Community Cloud" : "";
}

// ---- how far a starting machine has got ---------------------------------
// The stages a machine goes through between being asked for and answering,
// with when each usually ends (seconds since it was asked for). The stage
// comes from what RunPod or Vast.ai and the machine say; the fill within
// it from the time since it was asked for, kept by the site. So the bar
// reads the same in every window and after reopening one.
const BOOT_STAGES = {
  runpod: [
    { key: "order", label: "RunPod places it on a host", until: 30 },
    { key: "image", label: "the host fetches the machine image", until: 180 },
    { key: "start", label: "Ollama and the agent start", until: 240 },
  ],
  vast: [
    { key: "order", label: "Vast.ai sets up the host", until: 60 },
    { key: "image", label: "the host fetches the machine image", until: 900 },
    { key: "tunnel", label: "the machine opens its secure address", until: 990 },
    { key: "start", label: "Ollama and the agent start", until: 1050 },
  ],
};
// Whether the machine answers on both sides: Ollama, and the agent when it has one.
function machineUp(r) {
  return Boolean(r?.rented && r.status === "RUNNING" && r.ready && (r.imagesReady || r.images === false));
}
function bootStage(r) {
  if (r.status === "PROVISIONING" || r.status === "UNKNOWN") return "order";
  if (r.status === "STARTING") return r.provider === "vast" || !r.containerUp ? "image" : "start";
  if (r.status === "RUNNING") {
    if (r.containerUp === false) return "image";
    if (r.provider === "vast" && !r.url) return "tunnel";
    return "start";
  }
  return null;
}
// A Vast.ai machine that runs while the site still lacks its address. The
// step takes seconds as a rule, and the hour bills meanwhile, so past
// three minutes the wait says what it is waiting on and whether waiting
// can help: a host that does not pass its ports through never mends.
const TUNNEL_SLOW_S = 180;
function tunnelStuck(r) {
  return r?.provider === "vast" && r.status === "RUNNING" && r.containerUp !== false && !r.url && r.uptimeSeconds > TUNNEL_SLOW_S;
}
function tunnelTrouble(r) {
  const min = Math.max(1, Math.round(r.uptimeSeconds / 60));
  const why = {
    port: "Vast.ai has not given it a public address and port, so this site cannot ask it for its secure address.",
    unreachable: "This site cannot reach it on its host's port to learn its secure address. Some Vast.ai hosts do not pass their ports through, and waiting does not mend that.",
    refused: "It turns this site's secret away, so its secure address cannot be learned, and waiting does not mend that.",
    cloudflare: "It answers this site, but Cloudflare has not given it the secure address your browser needs; the machine asks again every few seconds.",
  }[r.tunnelWait] ?? "Its secure address has not come up.";
  // The site ends a start that is watched; one from before the watch is the person's to replace.
  const next = giveUpNote(r) || "Replace the machine if it does not mend, which puts it on another host.";
  return `The machine has been running for ${min} min, and this step takes seconds as a rule. ${why} ${next} The hour bills meanwhile.`;
}

// When the wait began: when the site asked for the machine, else when this page first saw it starting.
const bootSeen = new Map();
function bootSince(r) {
  if (r.startAskedAt) return r.startAskedAt;
  if (!bootSeen.has(r.id)) bootSeen.set(r.id, Date.now());
  return bootSeen.get(r.id);
}
function bootHtml(r) {
  if (!r?.rented || machineUp(r) || ["EXITED", "TERMINATED", "ERROR"].includes(r.status)) return "";
  if (r.waitingForGpu) return `<div class="boot"><p class="small"><b>Waiting for this host's GPU to be free.</b> A stopped Vast.ai machine starts again only on the host that holds its disk; it starts by itself once the card is free.</p></div>`;
  const stages = BOOT_STAGES[r.provider === "vast" ? "vast" : "runpod"];
  const key = bootStage(r) ?? "order";
  const i = Math.max(0, stages.findIndex((s) => s.key === key));
  const total = stages.at(-1).until;
  const elapsed = Math.max(0, (Date.now() - bootSince(r)) / 1000);
  const lo = i ? stages[i - 1].until : 0;
  const hi = stages[i].until;
  const frac = Math.min(0.9, Math.max(0, (elapsed - lo) / (hi - lo)));
  const pct = Math.min(99, Math.round(((lo + frac * (hi - lo)) / total) * 100));
  // Ollama answering before the agent: the last few seconds, said as such.
  const detail = key === "start" && r.ready && !r.imagesReady ? "Ollama answers; the agent is still starting" : stages[i].label[0].toUpperCase() + stages[i].label.slice(1);
  const usual = r.provider === "vast" ? "5 to 20 minutes, most of it the image download on a host that has not had it before" : "2 to 4 minutes, longer on a host fetching the image for the first time";
  const slow = elapsed > total * 2.5;
  const steps = stages.map((s, j) => `<span class="boot-step ${j < i ? "done" : j === i ? "now" : ""}">${j < i ? "✓" : j === i ? "●" : "○"} ${esc(s.label)}</span>`).join("");
  return `<div class="boot" data-boot="1">
    <div class="progress guess" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="fill" style="width:${pct}%"></div></div>
    <p class="small"><b>${pct}%</b> · ${esc(detail)}. ${esc(bootElapsed(elapsed))} so far; usually ${usual}.</p>
    <p class="boot-steps small">${steps}</p>
    ${r.podNote ? `<p class="muted small">${placeOf(r)} says: ${esc(r.podNote)}</p>` : ""}
    ${tunnelStuck(r) ? `<p class="small warn-text">${esc(tunnelTrouble(r))}</p>` : ""}
    ${slow && !tunnelStuck(r) ? `<p class="small warn-text">Longer than usual. The host may be slow to fetch the image or not delivering; replacing the machine puts it on another host.</p>` : ""}
    ${r.giveUpAt && !tunnelStuck(r) ? `<p class="muted small" data-give-up>${esc(giveUpNote(r))}</p>` : ""}
  </div>`;
}
function bootElapsed(seconds) {
  const s = Math.round(seconds);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}
// Redraws every progress bar on show, each second while a machine starts.
function paintBoot() {
  const nodes = document.querySelectorAll("[data-boot-slot]");
  const html = bootHtml(state.rental);
  for (const n of nodes) if (n.innerHTML !== html) n.innerHTML = html;
  clearTimeout(state.bootTimer);
  if (html && nodes.length) state.bootTimer = setTimeout(paintBoot, 1000);
}

// The sizes and prices RunPod offers. The server keeps them for a while;
// `fresh` asks RunPod again, for the Refresh button and after a rent that
// found the stock gone.
async function loadRentOptions({ fresh = false, quiet = false } = {}) {
  // A quiet check (the watch, Check again) keeps the list on show meanwhile.
  if (!quiet || !state.rentOptions) {
    state.rentOptionsLoading = true;
    renderRental();
  }
  try {
    const r = await api.get(`/api/rent/options${fresh ? "?fresh=1" : ""}`);
    state.rentOptions = r.configured ? r.tiers : null;
    state.rentProviders = r.providers ?? { runpod: true, vast: false };
    state.rentStock = r.stock ?? {};
    state.rentCommunity = Boolean(r.community);
    state.rentBalance = r.balance ?? null;
    state.rentCheckedAt = r.checkedAt ?? Date.now();
    state.rentOptionsError = "";
  } catch (err) {
    state.rentOptions = null;
    state.rentOptionsError = err.message;
    // RunPod throttling passes by itself; ask again when it says to, without a click.
    const m = /again in (\d+) (seconds|minutes|hours)/.exec(err.message);
    const wait = /stopped answering|rate limiting|enough for the moment/.test(err.message) ? Math.min((Number(m?.[1]) || 30) * ({ seconds: 1, minutes: 60, hours: 3600 }[m?.[2]] ?? 1) + 2, 900) : 0;
    clearTimeout(state.rentOptionsRetry);
    if (wait) state.rentOptionsRetry = setTimeout(loadRentOptions, wait * 1000);
  }
  state.rentOptionsLoading = false;
  await checkWatch();
  renderRental();
  // A model window asking about a GPU can now name the card and its price.
  if (state.open && state.rentAsk === state.open) openModel(state.open);
}

// ---- renting a size as soon as one is free -----------------------------
// The site itself watches RunPod (a check every minute on its server, with
// this page closed too) and rents the size the moment one is free at no
// more than the price set. The person is told four ways: a system
// notification through the browser's push service, which shows even with
// this tab closed while the browser runs; and, with the tab open, a chime,
// the tab's title, and a notice on the page.
function sizeName(gb) {
  const t = [...(state.rentOptions ?? []), ...(state.rentTiers ?? [])].find((x) => x.gb === gb);
  return t?.count > 1 ? `${t.count} × ${t.gb / t.count} GB GPU machine` : `${gb} GB GPU`;
}
function rentWhenFreeHtml(t) {
  const w = state.rental?.watch;
  if (w?.gb === t.gb) return `<span class="watching">Renting it when one is free (the site is watching). <button class="ghost watch-server-stop">Stop</button></span>`;
  if (w || state.rental?.rented) return "";
  return `<button class="primary rent-when" data-gb="${t.gb}">Rent when available</button>`;
}
// The short form under a sold-out size: the most it may cost, the disk,
// how long to watch, and how long to hold the machine once rented.
function openRentWhen(gb, anchor) {
  const t = (state.rentOptions ?? []).find((x) => x.gb === gb);
  if (!t || !anchor) return;
  anchor.parentElement.querySelector(".rent-when-form")?.remove();
  const listed = t.pricePerHour ?? t.gpu?.pricePerHour ?? 0;
  const cap = listed ? Math.ceil(listed * 1.15 * 100) / 100 : "";
  const disk = Number($("#rent-disk")?.value) || Number(state.rentDisk ?? 50);
  const form = document.createElement("div");
  form.className = "rent-when-form";
  form.innerHTML = `<p class="muted small">The site checks ${placesText()} every minute, with this page closed too, and rents a ${esc(sizeName(gb))} the moment one is free.</p>
    <div class="rent-when-fields">
      <label>Up to $<input type="number" class="rw-price" min="0.1" max="200" step="0.01" value="${cap}"> an hour</label>
      <label>Disk <input type="number" class="rw-disk" min="10" max="4000" step="10" value="${disk}"> GB</label>
      <label>Watch for <input type="number" class="rw-hours" min="1" max="72" step="1" value="24"> hours</label>
      <label>Hold it <input type="number" class="rw-hold" min="0" max="240" step="5" value="60"> minutes</label>
    </div>
    <p class="muted small rw-cost"></p>
    <p class="tools-row"><button class="primary rw-go">Start watching</button><button class="ghost rw-cancel">Cancel</button></p>`;
  anchor.after(form);
  const cost = () => {
    const price = Number(form.querySelector(".rw-price").value) || 0;
    const hold = Number(form.querySelector(".rw-hold").value) || 0;
    form.querySelector(".rw-cost").textContent = `Once rented it runs while you are away for up to ${hold} minutes, at most ${money((price * hold) / 60)}, then stops as usual if unused; its models stay on the disk. You get a notification either way.${listed ? ` Listed now at ${money(listed)} an hour.` : ""}`;
  };
  for (const i of form.querySelectorAll("input")) i.addEventListener("input", cost);
  cost();
  form.querySelector(".rw-cancel").addEventListener("click", (e) => {
    e.preventDefault();
    form.remove();
  });
  form.querySelector(".rw-go").addEventListener("click", async (e) => {
    e.preventDefault();
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Starting";
    // The chime needs a click to be allowed later; this is that click.
    armChime();
    const told = await subscribePush();
    try {
      state.rental = await api.post("/api/rent/watch", { gb, diskGb: Number(form.querySelector(".rw-disk").value), maxPricePerHour: Number(form.querySelector(".rw-price").value), hours: Number(form.querySelector(".rw-hours").value), holdMinutes: Number(form.querySelector(".rw-hold").value) });
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "Start watching";
      notice(`Could not start watching: ${err.message}`, "bad");
      return;
    }
    rememberWatchSeen();
    form.remove();
    if (state.rental?.rented) announceRented(state.rental.watchResult);
    else notice(`Watching for a ${sizeName(gb)}. ${told}`, "ok");
    renderRental();
    if (state.open) openModel(state.open);
  });
}
async function stopRentWatch() {
  try {
    await api.post("/api/rent/unwatch", {});
  } catch (err) {
    notice(`Could not stop the watch: ${err.message}`, "bad");
    return;
  }
  state.rental = await api.get("/api/rent").catch(() => state.rental);
  notice("Stopped watching.", "ok");
  renderRental();
  if (state.open) openModel(state.open);
}
// The browser's push service, for a notification with the tab closed: the
// person is asked once whether the site may notify them.
async function subscribePush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.Notification) return "This browser cannot notify with the tab closed; keep the tab open to hear the chime.";
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") return "Notifications are blocked for this site, so you will hear of it here only: keep the tab open, or allow notifications in the browser's site settings.";
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const { key } = await api.get("/api/push/key");
    const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((key.length + 3) % 4));
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) }));
    await api.post("/api/push/subscribe", { subscription: sub.toJSON() });
    return "You will get a system notification when it is rented, even with this tab closed, as long as the browser is running.";
  } catch (err) {
    return `Notifications could not be set up (${err.message}); keep the tab open to hear the chime.`;
  }
}
let chime = null;
function armChime() {
  try {
    chime ??= new (window.AudioContext || window.webkitAudioContext)();
    chime.resume?.();
  } catch {
    chime = null;
  }
}
function playChime() {
  try {
    if (!chime) return;
    for (const [f, at] of [[880, 0], [1320, 0.18]]) {
      const o = chime.createOscillator();
      const g = chime.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, chime.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.25, chime.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, chime.currentTime + at + 0.5);
      o.connect(g).connect(chime.destination);
      o.start(chime.currentTime + at);
      o.stop(chime.currentTime + at + 0.55);
    }
  } catch {
    // no sound here; the notice and the title still tell
  }
}
// What became of a watch is told once: kept as seen in this browser.
function rememberWatchSeen(at = Date.now()) {
  try {
    localStorage.setItem("watchSeen", String(at));
  } catch {
    // no storage: it may be told again
  }
}
function watchSeen() {
  try {
    return Number(localStorage.getItem("watchSeen")) || 0;
  } catch {
    return 0;
  }
}
function announceRented(result) {
  if (!result) return;
  rememberWatchSeen(result.at || Date.now());
  const rented = result.kind === "rented";
  const text = rented ? `Your GPU is rented: ${result.text}. It is starting and answers in a few minutes.` : `The GPU watch ended: ${result.text}.`;
  notice(text, rented ? "ok" : "info");
  if (rented) playChime();
  // The tab says so too, until the page is looked at.
  if (document.hidden) {
    const was = document.title;
    document.title = rented ? "● GPU rented · HuggingFound" : "● GPU watch ended · HuggingFound";
    const back = () => {
      if (document.hidden) return;
      document.title = was;
      document.removeEventListener("visibilitychange", back);
    };
    document.addEventListener("visibilitychange", back);
  }
  // A notification from the page itself when the push service was not set up
  // (the same tag, so one shown by push is replaced, not doubled).
  try {
    if (window.Notification && Notification.permission === "granted") navigator.serviceWorker?.getRegistration?.().then((reg) => (reg ? reg.showNotification("HuggingFound", { body: text, tag: "gpu-watch" }) : new Notification("HuggingFound", { body: text, tag: "gpu-watch" }))).catch(() => {});
  } catch {
    // the notice on the page is enough
  }
}
// While a watch runs, the page asks the site every half minute what became
// of it, and tells the moment it is rented.
function watchPoll() {
  if (state.watchPollTimer) return;
  state.watchPollTimer = setTimeout(async () => {
    state.watchPollTimer = null;
    const r = await api.get("/api/rent").catch(() => null);
    if (!r) return watchPoll();
    state.rental = r;
    const result = r.watchResult;
    if (result && result.at > watchSeen()) {
      announceRented(result);
      if (r.rented) pollRental();
    }
    renderRental();
    if (r.watch) watchPoll();
  }, 30e3);
}

// How long a sold-out size has been out, and how long it took to come back
// before, from what the site has seen of RunPod's stock. RunPod itself
// never says when a card will be free; this is the nearest thing.
function ago(ms) {
  const m = Math.round(ms / 60e3);
  return m < 1 ? "under a minute" : m < 90 ? `${m} min` : m < 36 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
}
function stockText(t) {
  if (t.available || !t.gpu) return "";
  const s = state.rentStock?.[t.gb];
  if (!s) return "No history for this size yet; Tell me when free checks every minute.";
  const now = state.rentCheckedAt ?? Date.now();
  const parts = [];
  if (s.outSinceKnown && s.outSince) parts.push(`Sold out for ${ago(now - s.outSince)}`);
  else if (s.lastFreeAt) parts.push(`Last free ${ago(now - s.lastFreeAt)} ago`);
  else if (now - s.historySince < 10 * 60e3) return "No history for this size yet; Tell me when free checks every minute.";
  else parts.push(`Not seen free in the last ${ago(now - s.historySince)} of checks`);
  if (s.typicalWaitMs) {
    const usual = `before, it came back after about ${ago(s.typicalWaitMs)}`;
    const elapsed = s.outSinceKnown && s.outSince ? now - s.outSince : 0;
    parts.push(elapsed > s.typicalWaitMs ? `${usual}, so it may be soon` : usual);
    if (s.waits > 1) parts[parts.length - 1] += ` (${s.waits} times seen, longest ${ago(s.longestWaitMs)})`;
  }
  return `${parts.join("; ")}.`;
}

// Watching a sold-out size: checked every minute while this page is open;
// when one is free the page says so, and rents it if asked to. Kept in
// this browser, so a reload goes on watching.
function rentWatch() {
  if (state.rentWatch !== undefined) return state.rentWatch;
  try {
    state.rentWatch = JSON.parse(localStorage.getItem("rentWatch") || "null");
  } catch {
    state.rentWatch = null;
  }
  return state.rentWatch;
}
function setRentWatch(w) {
  state.rentWatch = w;
  try {
    if (w) localStorage.setItem("rentWatch", JSON.stringify(w));
    else localStorage.removeItem("rentWatch");
  } catch {
    // no storage: the watch lasts as long as the page
  }
  clearInterval(state.rentWatchTimer);
  state.rentWatchTimer = w ? setInterval(() => loadRentOptions({ fresh: true, quiet: true }), 60e3) : null;
}
function startRentWatch(gb) {
  setRentWatch({ gb, rent: false, diskGb: Number(state.rentDisk ?? 50), since: Date.now() });
  try {
    if (window.Notification && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  } catch {
    // no notifications here: the page's own notice does
  }
  renderRental();
  if (state.open) openModel(state.open);
}
async function checkWatch() {
  const w = rentWatch();
  if (!w) return;
  if (!state.rentWatchTimer) setRentWatch(w);
  if (state.rental?.rented) return setRentWatch(null);
  const t = (state.rentOptions ?? []).find((x) => x.gb === w.gb);
  if (!t?.available) return;
  const name = `${t.count > 1 ? `${t.count} × ${t.gb / t.count} GB` : `${t.gb} GB`} (${t.gpu?.name ?? "GPU"})`;
  setRentWatch(null);
  state.rentWant = t.gb;
  state.rentWantKey = String(t.gb);
  const tell = (text) => {
    notice(text, "ok");
    try {
      if (window.Notification && Notification.permission === "granted") new Notification("HuggingFound", { body: text });
    } catch {
      // the notice on the page is enough
    }
  };
  if (!w.rent) return tell(`A ${name} is free at RunPod now, ${money(t.pricePerHour)} an hour. It is chosen in Settings; rent it before it goes.`);
  try {
    state.rental = await api.post("/api/rent", { gb: t.gb, diskGb: w.diskGb });
    tell(`A ${name} came free and was rented, as you asked: ${money(t.pricePerHour)} an hour, with a ${w.diskGb} GB disk. It answers in a few minutes.`);
    pollRental?.();
  } catch (err) {
    tell(`A ${name} came free, but renting it failed: ${err.message}`);
  }
}
// The watch line, for Settings and the model window alike.
function watchHtml(t) {
  const w = rentWatch();
  if (w?.gb === t.gb) return `<span class="watching">Telling you when one is free, while this page is open. <button class="ghost watch-stop">Stop</button></span>`;
  return `<button class="ghost watch-go" data-gb="${t.gb}">Tell me when free</button>`;
}
function wireWatch(root) {
  for (const b of root.querySelectorAll(".rent-when")) b.addEventListener("click", (e) => {
    e.preventDefault();
    openRentWhen(Number(b.dataset.gb), b.closest(".tier, .sold-out") ?? b.parentElement);
  });
  for (const b of root.querySelectorAll(".watch-server-stop")) b.addEventListener("click", (e) => {
    e.preventDefault();
    stopRentWatch();
  });
  for (const b of root.querySelectorAll(".watch-go")) b.addEventListener("click", (e) => {
    e.preventDefault();
    startRentWatch(Number(b.dataset.gb));
  });
  for (const b of root.querySelectorAll(".watch-stop")) b.addEventListener("click", (e) => {
    e.preventDefault();
    setRentWatch(null);
    renderRental();
    if (state.open) openModel(state.open);
  });
  for (const c of root.querySelectorAll(".watch-rent")) c.addEventListener("change", () => {
    const w = rentWatch();
    if (w) setRentWatch({ ...w, rent: c.checked });
    renderRentBar(state.rental);
  });
}

function renderRental() {
  const r = state.rental;
  renderRentBar(r);
  queueMicrotask(paintBoot);
  const panel = $("#rent-panel");
  if (!panel) return;
  if (r?.rented) {
    const [word, cls] = rentalPhase(r);
    const running = ["RUNNING", "STARTING", "PROVISIONING", "UNKNOWN"].includes(r.status);
    const cost = r.costPerHour != null ? `${money(r.costPerHour)} an hour. ` : "";
    const time = running && r.uptimeSeconds ? `Running for ${minutesText(r.uptimeSeconds)}${r.spent != null ? `, about ${money(r.spent)} this time` : ""}. ` : "";
    const why = stopWhy(r);
    // Stopped by nothing of this site's: what RunPod or Vast.ai says of it, when they say.
    const theirs = r.status === "EXITED" && !why && r.podNote ? `${placeOf(r)} says: ${r.podNote}. ` : "";
    const stopped = r.status === "EXITED" ? `Stopped: no hourly charge. ${why}${theirs}The ${r.diskGb ? `${r.diskGb} GB ` : ""}disk keeps its models for ${r.diskPerDay ? `about ${money(r.diskPerDay)} a day (${money(r.diskPerDay * 30)} a month)` : "a small charge a day"}; Start brings it back in a minute or two, Delete removes it and the models.` : "";
    const todaySpend = r.spentToday ? `Today's machines have cost about ${money(r.spentToday)} so far. ` : "";
    // At the day's cap with someone here: the stop is announced, with the
    // way to put it off by raising the cap.
    const graceLeft = r.capGraceUntil ? Math.max(0, r.capGraceUntil - Date.now()) : 0;
    const capNote = running && graceLeft > 0 ? `<div class="notice warn cap-note"><span>Today's machines have reached the ${money(r.maxSpend ?? state.maxSpend ?? 50)} spend cap. This machine stops in about ${Math.max(1, Math.ceil(graceLeft / 60e3))} min, once nothing is being made on it, unless the cap is raised.</span> <button class="primary" id="rent-raise-cap">Raise the cap to ${money((r.maxSpend ?? state.maxSpend ?? 50) + 25)}</button></div>` : "";
    const trouble = r.imageProblem ? ` The image server on it cannot start (${r.imageProblem}); chat still works, and a machine rented after the image is fixed will make pictures.` : "";
    // Listed as running for long with nothing on it answering: a host that
    // never started the container (the image still being fetched, or a
    // host not delivering), said plainly, with RunPod's own word on it and
    // the way out, rather than a bar that looks fine while the hour bills.
    const stuckMin = running && !r.ready && !r.imagesReady && (r.uptimeSeconds > 900 || tunnelStuck(r)) ? Math.round(r.uptimeSeconds / 60) : 0;
    const place = placeOf(r);
    const stuck = stuckMin ? `<div class="notice warn"><span>Listed as running by ${place} for ${stuckMin} minutes, but ${r.containerUp === false ? "no container has started on it" : r.provider === "vast" && !r.url ? "its secure address (a Cloudflare tunnel the machine opens) has not come up" : "nothing on it answers"}${r.podNote ? ` (${place}: ${esc(r.podNote)})` : ""}. ${r.containerUp === false ? "A fresh host fetches the 10 GB machine image first, which can take ten minutes or more far from the registry; this long with no progress, the host is not delivering." : tunnelStuck(r) ? esc(tunnelTrouble(r)) : "Stop and Start may bring it back."}${r.dataCenter ? ` Data centre ${esc(r.dataCenter)}${(r.slowDataCenters ?? []).includes(r.dataCenter) ? ", which the next rent is placed away from when the card is in stock elsewhere" : ""}.` : ""}</span> <button class="primary" id="rent-replace-stuck">Replace the machine</button></div>` : "";
    const older = r.agentVersion != null && r.agentCurrent != null && r.agentVersion < r.agentCurrent;
    const idle = r.idleMinutes ? `Stops by itself after ${r.idleMinutes} minutes without a ${state.hosted ? "download" : "chat or download"}${state.stopOnQuit ? ", and when HuggingFound quits" : ""}.${state.hosted ? " Chats go straight from your browser to the machine, so the site cannot see them; each message you send counts as use." : ""}` : `Never stops by itself${state.stopOnQuit ? "; quitting HuggingFound stops it" : ""}.`;
    panel.innerHTML = `<div class="rent-card">
      <div class="rent-head"><span>${esc(r.gpu || "GPU")}${r.gb ? `, ${r.gb} GB` : ""}${r.provider === "vast" ? " at Vast.ai" : r.cloud === "COMMUNITY" ? ", Community Cloud" : ""}</span><span class="pill ${cls}">${esc(word)}</span></div>
      <p class="muted small">${esc(cost)}${esc(time)}${esc(todaySpend)}${esc(stopped)}${r.error ? ` Last check failed: ${esc(r.error)}` : ""}</p>
      ${r.managed ? `<p class="small credit-line">Paid from your HuggingFound credit: ${creditBalance() > 0 ? `${money(creditBalance())} left${running && r.costPerHour ? `, ${creditLasts(r.costPerHour)} at this price` : ""}` : creditBalance() < 0 ? `${money(-creditBalance())} is owed for its disk` : "none left"}. ${creditBalance() <= 0 ? `Add credit above to start it again; without it the machine is deleted once its disk has cost ${money(state.credit?.debtLimit ?? 2)} or after ${state.credit?.graceDays ?? 3} days.` : "It stops when the credit runs out."} <button class="ghost" id="rent-add-credit">Add credit</button></p>` : ""}
      <div data-boot-slot>${bootHtml(r)}</div>
      ${capNote}${stuck}
      ${r.waitingForGpu ? `<div class="notice warn"><span>Waiting for the GPU on this machine's host to be free again: a stopped Vast.ai machine starts only on the host that holds its disk, and someone else has its card for now. It starts by itself once the card is free${r.podNote ? ` (Vast.ai: ${esc(r.podNote)})` : ""}.</span> <button class="ghost" id="rent-replace-wait">Replace the machine</button></div>` : ""}
      <p class="muted small">${esc(idle)} ${r.images === false ? "This machine runs chat models only: the full machine image was not available when it was rented. Delete it and rent again for image models once it is." : "Chat and image models are downloaded to it and run there; speech models stay on your computer."}${esc(trouble)}</p>
      ${r.managed || (r.provider === "vast" ? state.vastKey : state.runpodKey) ? "" : `<div class="notice bad">The ${place} key is gone while this machine is rented: Stop and Delete need it. Enter the key of the account that rented it above. <button class="ghost" id="rent-key-focus">Enter the key</button> It still stops by itself after ${r.idleMinutes || 1440} minutes without use${r.maxSpend ? ` or at ${money(r.maxSpend)}` : ""}.</div>`}
      ${older ? `<div class="notice warn">This machine runs an older HuggingFound image (version ${r.agentVersion} of ${r.agentCurrent}). What was added since${r.agentVersion < 2 ? ", folder-layout models" : ""}${r.agentVersion < 3 ? ", the FLUX, Qwen-Image and video families" : ""}${r.agentVersion < 4 ? ", add-ons" : ""}${r.agentVersion < 9 ? ", MiniMax-H3 clips with sound" : ""}${r.agentVersion < 10 ? ", MiniMax-H3 on both cards of a two-card machine instead of swapping" : ""}${r.agentVersion < 11 ? ", fixes to one shot of a clip joined with the other shots kept in this browser" : ""}${r.agentVersion < 12 ? ", LTX-2.5 clips with sound" : ""}${r.agentVersion < 16 ? ", LTX-2.5 with its parts staged through the card and its memory accounted for" : ""}${r.agentVersion < 17 ? ", LoRAs on MiniMax-H3 such as the 360 orbit" : ""}${r.agentVersion < 18 ? ", a true reading of the disk's room" : ""}${r.agentVersion < 19 ? ", the library LoRAs are set with" : ""}${r.agentVersion < 20 ? ", clips from reference pictures on MiniMax-H3" : ""}${r.agentVersion < 21 ? ", a disk grown after the rent read at its new size" : ""}${r.agentVersion < 22 ? ", the disk's use counted once" : ""}${r.agentVersion < 23 ? ", freeing a chat model held up by an earlier reply" : ""}${r.agentVersion < 30 ? ", fp8 weights kept off a model that takes turns on the card (where every clip failed)" : ""}${r.agentVersion < 31 ? ", pass skipping on MiniMax-H3 (where every clip failed with the switch on)" : ""}${r.agentVersion < 32 ? ", a picture animated on Wan 2.2's 5B model (where every clip given one failed)" : ""}${r.agentVersion < 33 ? ", Wan's text encoder off the card during the passes (where a 720p clip ran out of memory) and MiniMax-H3 LoRAs that reach the projections outside the block stack (which were refused)" : ""}${r.agentVersion < 34 ? ", clips edited: changed from an instruction on Lucy Edit Dev, repainted from a description on Wan 2.1 and Wan 2.2's 5B model, the change kept to a named part" : ""}${r.agentVersion < 35 ? ", the face and hair kept out of a named part and the clip's own sound kept on the edited clip, and chat models published in numbered parts (DeepSeek V4 Flash and the like) through llama.cpp's server" : ""}, needs a fresh machine. Chat and single-file image models still work on this one. <button class="primary" id="rent-replace-old">Replace the machine</button></div>` : ""}
      ${state.rentError ? `<div class="notice ${state.rentError.noGpu ? "warn" : "bad"}">${esc(state.rentError.message)}${state.rentError.retrying ? ` <b>Start is asked again every minute for ${Math.max(1, Math.ceil((startRetry.until - Date.now()) / 60e3))} more minutes${startRetry.tries ? ` (${startRetry.tries} so far)` : ""}; this can be left as it is.</b>` : state.rentError.noGpu && state.rentError.action === "start" ? " Start was asked again every minute for half an hour without luck." : ""}${state.rentError.noGpu ? ` <button class="primary" id="rent-replace">Replace the machine</button>${state.rentError.retrying ? `<button class="ghost" id="rent-stop-retry">Stop asking</button>` : ""}` : ""}</div>` : ""}
      <div class="actions">
        ${running ? `<button class="ghost" id="rent-stop">Stop</button>` : ""}
        ${r.status === "EXITED" || r.status === "ERROR" ? `<button class="primary" id="rent-start">Start</button>` : ""}
        <button class="ghost" id="rent-delete">Delete machine and models</button>
        <button class="ghost" id="rent-report">Machine report</button>
      </div>
      <div id="rent-spend"></div>
      <div id="rent-others"></div>
      <label class="field">
        <span>Stop after this many idle minutes</span>
        <input type="number" id="rent-idle" min="0" max="1440" step="1" value="${Number(r.idleMinutes ?? 30)}">
        <small class="muted">Unset, 30 minutes. 0 keeps it running until you stop it, though the machine itself gives up after a day without the site. A download in progress keeps it awake, up to six hours; "Stop the GPU when this finishes" under a download, ticked unless you untick it, ends the bill a minute after it is done.</small>
      </label>
      <label class="field">
        <span>Ask whether I am still here after this many minutes without a click or key</span>
        <input type="number" id="rent-presence" min="1" max="240" step="1" value="${Math.max(1, Math.round(state.presenceMinutes ?? 30))}">
        <small class="muted">While the machine runs, even during a download or a picture. With no answer in a short countdown the machine stops; its models stay.</small>
      </label>
      <label class="field">
        <span>Stop once today's machines have cost this many dollars</span>
        <input type="number" id="rent-cap" min="0" max="10000" step="1" value="${Number(r.maxSpend ?? 50)}">
        <small class="muted">Counted across stops, starts and replaced machines since midnight UTC, from the running time ${place} reports; 0 removes the cap. ${r.costPerHour ? `At ${money(r.costPerHour)} an hour, ${money(r.maxSpend ?? 50)} is about ${((r.maxSpend ?? 50) / r.costPerHour).toFixed(1)} hours.` : ""}</small>
      </label>
      ${state.hosted ? "" : `<label class="check"><input type="checkbox" id="rent-quit" ${state.stopOnQuit ? "checked" : ""}> Stop it when HuggingFound quits</label>`}
      <div class="actions"><button class="ghost" id="rent-save-idle">Save</button></div>
    </div>
    ${r.managed ? "" : privateImageHtml(true)}`;
    loadRegistries(panel);
    loadSpend(panel);
    loadOthers(panel);
    panel.querySelector("#rent-add-credit")?.addEventListener("click", () => $("#credit-panel").scrollIntoView({ block: "start" }));
    panel.querySelector("#rent-stop")?.addEventListener("click", () => rentAction("stop", "Stop the rented GPU? The hourly charge ends; its disk and models stay, and Start brings it back."));
    panel.querySelector("#rent-replace")?.addEventListener("click", replaceMachine);
    panel.querySelector("#rent-replace-stuck")?.addEventListener("click", replaceMachine);
    panel.querySelector("#rent-replace-wait")?.addEventListener("click", replaceMachine);
    panel.querySelector("#rent-stop-retry")?.addEventListener("click", () => {
      stopRetryingStart();
      if (state.rentError) state.rentError.retrying = false;
      renderRental();
    });
    panel.querySelector("#rent-raise-cap")?.addEventListener("click", async () => {
      const cap = (r.maxSpend ?? state.maxSpend ?? 50) + 25;
      try {
        await api.post("/api/settings", { RUNPOD_MAX_SPEND: cap });
        state.maxSpend = cap;
        notice(`The spend cap for today is now ${money(cap)}; the machine stays up.`, "ok");
        state.rental = await api.get("/api/rent");
        renderRental();
      } catch (err) {
        notice(`Could not raise the cap: ${err.message}`, "bad");
      }
    });
    panel.querySelector("#rent-key-focus")?.addEventListener("click", () => {
      const field = $(r.provider === "vast" ? "#vast-key" : "#runpod-key");
      field.scrollIntoView({ block: "center" });
      field.focus();
    });
    panel.querySelector("#rent-replace-old")?.addEventListener("click", replaceMachine);
    panel.querySelector("#rent-start")?.addEventListener("click", () => rentAction("start", null));
    // The machine's own account of itself, here as well as in the panel of
    // what is on the machine: what it runs, holds, has loaded, and how its
    // last failures went, ready to copy.
    panel.querySelector("#rent-report")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      let out = panel.querySelector("#rent-report-out");
      let copy = panel.querySelector("#rent-report-copy");
      if (!out) {
        const wrap = document.createElement("div");
        wrap.innerHTML = `<p class="tools-row"><button class="ghost" id="rent-report-copy" hidden>Copy the report</button></p><pre class="log small" id="rent-report-out"></pre>`;
        btn.closest(".rent-card")?.append(wrap);
        out = wrap.querySelector("#rent-report-out");
        copy = wrap.querySelector("#rent-report-copy");
      }
      out.hidden = false;
      out.textContent = "Asking the machine for its report";
      const text = await machineReport(state.rental ?? {});
      out.textContent = text;
      copy.hidden = false;
      copy.textContent = "Copy the report";
      copy.onclick = () => navigator.clipboard?.writeText(text).then(() => (copy.textContent = "Copied"), () => (copy.textContent = "Select the text and copy it"));
    });
    panel.querySelector("#rent-delete")?.addEventListener("click", () => rentAction("delete", "Delete the rented machine and every model on it? Nothing is charged after this; the models can be downloaded again on a new one."));
    panel.querySelector("#rent-save-idle").addEventListener("click", async () => {
      try {
        await api.post("/api/settings", { RUNPOD_IDLE_MINUTES: Number($("#rent-idle").value), RUNPOD_MAX_SPEND: Number($("#rent-cap").value), RUNPOD_PRESENCE_MINUTES: Number($("#rent-presence").value), ...(state.hosted ? {} : { RUNPOD_STOP_ON_QUIT: $("#rent-quit").checked }) });
      } catch (err) {
        alert(err.message);
        return;
      }
      await load();
      notice("Saved.", "ok");
    });
    pollRental();
    return;
  }
  if (!state.runpodKey && !state.vastKey) {
    panel.innerHTML = "";
    return;
  }
  // Nothing rented, yet machines from before may sit on the account billing
  // for their disks: they are looked for whenever the offer is shown.
  if (state.rentOptionsLoading) {
    panel.innerHTML = `<p class="muted small">Asking ${placesText()} what is on offer</p>`;
    return;
  }
  if (!state.rentOptions) {
    const throttled = /stopped answering|rate limiting/.test(state.rentOptionsError ?? "");
    panel.innerHTML = `<p class="muted small">${state.rentOptionsError ? esc(state.rentOptionsError) : `Could not read ${placesText()}'s offer.`}${throttled ? " The sizes appear here by themselves when it answers again." : ""} <button class="ghost" id="rent-retry">Try again</button></p>`;
    panel.querySelector("#rent-retry").addEventListener("click", loadRentOptions);
    return;
  }
  // The row chosen: the one picked before, else one of the size wanted, else the first free one.
  const rows = rentRows();
  // A RunPod balance that is nearly spent: a machine stops the moment it runs out.
  const funds = state.rentBalance;
  const lowFunds = funds?.managed ? (funds.usd < 1 ? `<div class="notice warn" id="rent-low-funds">Your credit is ${money(Math.max(0, funds.usd))}. Renting takes at least an hour of the card paid for: add credit above, then rent.</div>` : "") : funds?.prepaid && funds.usd < 5 ? `<div class="notice warn" id="rent-low-funds">RunPod's balance is ${money(funds.usd)}. RunPod stops a machine the moment the balance runs out, and will not start one without an hour's credit for the card: add funds at RunPod before renting.</div>` : "";
  const want = (rows.find((r) => r.key === state.rentWantKey && r.available) ?? rows.find((r) => r.gb === state.rentWant && r.available) ?? rows.find((r) => r.available))?.key;
  const vastError = state.vastKey ? state.rentOptions.find((t) => t.vast?.error)?.vast.error : "";
  const checked = state.rentCheckedAt ? new Date(state.rentCheckedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
  panel.innerHTML = `${lowFunds}<p class="tools-row stock-row"><span class="muted small">${checked ? `Checked at ${checked}.` : ""} Stock changes by the minute.</span><button class="ghost" id="rent-refresh">Check again</button></p>
    ${state.runpodKey ? `<label class="check community" title="RunPod's Community Cloud is machines that third parties host. It is cheaper and often has cards when the Secure Cloud has none; its hosts are less reliable, and your models and Hugging Face token sit on someone else's machine while it runs."><input type="checkbox" id="rent-community" ${state.rentCommunity ? "checked" : ""}> Also rent from RunPod's Community Cloud <small class="muted">third-party hosts: cheaper and more often in stock, less reliable. The Secure Cloud is still used first.</small></label>` : ""}
    ${vastError ? `<p class="notice warn small">Vast.ai's cards are missing from the list: ${esc(vastError)}</p>` : ""}
    <div class="tiers">${rows.map((t) => `<label class="tier ${t.available ? "" : "off"}${t.provider === "vast" ? " vast" : ""}">
      <input type="radio" name="rent-tier" value="${t.key}" ${t.key === want ? "checked" : ""} ${t.available ? "" : "disabled"}>
      <span><b>${t.count > 1 ? `${t.count} × ${t.gb / t.count} GB GPUs` : `${t.gb} GB GPU`}</b> <span class="price">${t.gpu ? `${esc(t.gpu.name)}${t.available ? `, ${money(t.pricePerHour)} an hour${placeTag(t)}${payTag(t, rows)}` : ", none free right now"}` : t.provider === "vast" ? "none free at Vast.ai right now" : "not on offer right now"}</span>${t.provider === "vast" ? (t.gpu ? `<small>A Vast.ai host${t.gpu.location ? ` in ${esc(t.gpu.location)}` : ""}${t.gpu.downloadPerTb ? `; it charges ${money(t.gpu.downloadPerTb)} a TB for downloads` : ""}.</small>` : "") : `<small>Model files up to about ${t.files} GB: ${esc(t.examples)}.</small>`}${!t.available && (t.gpu || t.provider === "vast") && (t.provider === "runpod" || !state.runpodKey) ? `${t.provider === "runpod" ? `<small class="stock-note">${esc(stockText(t))}</small>` : ""}<span class="tier-watch">${rentWhenFreeHtml(t)}${state.rental?.watch?.gb === t.gb ? "" : watchHtml(t)}</span>` : ""}</span>
    </label>`).join("")}</div>
    <label class="field">
      <span>Disk for its models, in GB</span>
      <input type="number" id="rent-disk" min="10" max="4000" step="10" value="${Number(state.rentDisk ?? 50)}">
      <small class="muted">Models are kept on it between stops, so make it bigger than the models you will keep.${state.runpodKey ? ` At RunPod it can be grown later, when a model does not fit, never shrunk; ${onCredit("runpod") ? "it costs" : "RunPod charges"} ${money(DISK_STOPPED_PER_GB_MONTH / 30 * Number(state.rentDisk ?? 50) * (onCredit("runpod") ? 1 + (state.credit?.feePercent ?? 0) / 100 : 1))} a day for ${Number(state.rentDisk ?? 50)} GB while the machine is stopped, half that while it runs.` : ""}${state.vastKey ? " At Vast.ai the disk is fixed when the machine is rented, and each host sets its own price for it, the same running or stopped; the hourly prices shown include 50 GB of it." : ""}</small>
    </label>
    <div class="actions"><button class="primary" id="rent-go" ${want ? "" : "disabled"}>Rent it</button></div>
    <div id="rent-others"></div>
    ${onCredit("runpod") ? "" : privateImageHtml()}
    <p class="muted small">${anyCredit() ? `Sizes rented with your credit show the price with HuggingFound's ${state.credit.feePercent}% fee in it. ` : ""}Ollama on the machine answers at a long random address that RunPod makes for it${state.vastKey ? " (on a Vast.ai machine, a Cloudflare tunnel the machine opens itself)" : ""}; only this computer knows it, and it goes when the machine is deleted. The disk is set up once; the machine itself usually answers two to four minutes after renting${state.vastKey ? ", or ten to twenty at a Vast.ai host fetching the machine image for the first time" : ""}.</p>`;
  loadRegistries(panel);
  panel.querySelector("#rent-refresh").addEventListener("click", (e) => {
    e.currentTarget.disabled = true;
    e.currentTarget.textContent = "Checking";
    loadRentOptions({ fresh: true, quiet: true });
  });
  wireWatch(panel);
  panel.querySelector("#rent-community")?.addEventListener("change", async (e) => {
    try {
      await api.post("/api/settings", { RUNPOD_COMMUNITY: e.target.checked });
    } catch (err) {
      notice(`Could not save that: ${err.message}`, "bad");
      return;
    }
    loadRentOptions({ fresh: true, quiet: true });
  });
  loadOthers(panel);
  panel.querySelector("#rent-go").addEventListener("click", async () => {
    const offer = rentRow(panel.querySelector('input[name="rent-tier"]:checked')?.value);
    const diskGb = Number($("#rent-disk").value);
    if (!offer?.gpu) return;
    const gb = offer.gb;
    state.rentDisk = diskGb;
    state.rentWantKey = offer.key;
    if (!confirm(`Rent a ${offer.gpu.name}${offer.count > 1 ? ` × ${offer.count}` : ""} (${gb} GB) at ${placeOf(offer)} for ${money(offer.pricePerHour)} an hour, with a ${diskGb} GB disk?${offer.managed ? `\n\nPaid from your HuggingFound credit (${money(creditBalance())}${creditLasts(offer.pricePerHour) ? `, ${creditLasts(offer.pricePerHour)} of this card` : ""}); it stops when the credit runs out.` : ""}\n\n${perQueryText(offer.pricePerHour)}${safeguardText(offer.pricePerHour)}`)) return;
    if (!(await guardOthers())) return;
    const btn = panel.querySelector("#rent-go");
    btn.disabled = true;
    btn.textContent = "Renting";
    try {
      state.rental = await api.post("/api/rent", { gb, diskGb, provider: offer.provider });
    } catch (err) {
      alert(`Could not rent it: ${err.message}`);
      // Stock moved under the list: the sizes are fetched again.
      state.rentOptions = null;
      loadRentOptions({ fresh: true });
      return;
    }
    await load();
    // Renting that started from a model's window goes back to that window:
    // the key entry and the sizes close, and the model plans for the machine.
    const from = state.rentFrom;
    state.rentFrom = null;
    if (from) {
      $("#settings").hidden = true;
      notice(`A ${gb} GB GPU is being rented; ${from.split("/").pop()} now runs on it. It usually answers within a few minutes.`, "ok");
      whereFor.set(from, "rented");
      state.rentAsk = null;
      openModel(from);
      return;
    }
    notice("A GPU is being rented; chat models now point at it. It usually answers within a few minutes.", "ok");
    afterRentalChange();
  });
}

// The open model window follows the machine: once one is rented, the plan
// that asked for it switches to it.
function afterRentalChange() {
  if (!state.open) return;
  if (state.rental?.rented && state.chatServer) {
    whereFor.set(state.open, "rented");
    state.rentAsk = null;
  }
  openModel(state.open);
}

// The private-image choice, shown with or without a machine: it applies to
// the next machine rented.
function privateImageHtml(hasMachine = false) {
  return `<details class="private-image" ${state.registryAuth ? "open" : ""}>
      <summary>Private machine image</summary>
      <p class="muted small">The machine runs HuggingFound's image, a public package of plain software. To pull it from a private package instead, save a registry login in RunPod (Settings, Container registry auth: your GitHub user name and a token with read:packages) and pick it here; it is kept with your other settings and sent to RunPod with each machine${hasMachine ? ", starting with the next one you rent" : ""}.</p>
      <div class="row"><select id="rent-registry"><option value="">Public image (default)</option></select><button class="ghost" id="rent-registry-save">Save</button></div>
      <p class="muted small" id="rent-registry-note"></p>
    </details>`;
}

// The registry logins saved in the RunPod account, offered by name.
async function loadRegistries(panel) {
  const select = panel.querySelector("#rent-registry");
  const note = panel.querySelector("#rent-registry-note");
  if (!select) return;
  try {
    const { registries } = await api.get("/api/rent/registries");
    for (const r of registries) {
      const opt = document.createElement("option");
      opt.value = r.id;
      opt.textContent = `Private, pulled with "${r.name}"`;
      select.appendChild(opt);
    }
    select.value = registries.some((r) => r.id === state.registryAuth) ? state.registryAuth : "";
    note.textContent = state.registryAuth && select.value !== state.registryAuth ? "The saved login is no longer in your RunPod account; pick another or go back to the public image." : registries.length ? "" : "No registry logins in your RunPod account yet.";
  } catch (err) {
    note.textContent = `Could not list the logins: ${err.message}`;
  }
  panel.querySelector("#rent-registry-save").addEventListener("click", async () => {
    try {
      await api.post("/api/settings", { RUNPOD_REGISTRY_AUTH: select.value });
    } catch (err) {
      alert(err.message);
      return;
    }
    notice(select.value ? "Machines are now made from the private image, pulled with that login." : "Machines are made from the public image.", "ok");
    await load();
  });
}

// A stopped machine whose host has no free card: Start is asked again
// every minute for a while, by itself, since a card often frees within
// minutes; the way out meanwhile is a fresh machine of the same size.
const startRetry = { timer: null, tries: 0, until: 0 };
const START_RETRY_MS = 30 * 60e3;
function stopRetryingStart() {
  clearTimeout(startRetry.timer);
  startRetry.timer = null;
  startRetry.until = 0;
}
function retryStartLater() {
  clearTimeout(startRetry.timer);
  if (Date.now() >= startRetry.until) {
    startRetry.timer = null;
    if (state.rentError?.retrying) {
      state.rentError.retrying = false;
      renderRental();
    }
    return;
  }
  startRetry.timer = setTimeout(async () => {
    startRetry.tries++;
    try {
      state.rental = await api.post("/api/rent/start", {});
    } catch (err) {
      if (err.body?.noGpu && Date.now() < startRetry.until) {
        state.rentError = { action: "start", message: err.message, noGpu: true, retrying: true };
        renderRental();
        return retryStartLater();
      }
      state.rentError = { action: "start", message: err.message, noGpu: Boolean(err.body?.noGpu), retrying: false };
      renderRental();
      return;
    }
    stopRetryingStart();
    state.rentError = null;
    await load();
    notice(`The host had a free card again, on try ${startRetry.tries}: the rented GPU is starting, and the hourly charge runs from now.`, "ok");
    if (state.open) openModel(state.open);
  }, 60e3);
}
async function rentAction(action, question) {
  if (question && !confirm(question)) return;
  stopRetryingStart();
  try {
    state.rental = await api.post(`/api/rent/${action}`, {});
  } catch (err) {
    // Said in the panel, not in a browser alert; a stopped machine whose
    // host has no free card gets the way out: a fresh machine of the same size.
    state.rentError = { action, message: err.message, noGpu: Boolean(err.body?.noGpu) };
    if (action === "start" && err.body?.noGpu) {
      startRetry.until = Date.now() + START_RETRY_MS;
      startRetry.tries = 0;
      state.rentError.retrying = true;
      retryStartLater();
    }
    renderRental();
    if ($("#settings").hidden) {
      $("#settings").hidden = false;
      $("#rent").scrollIntoView({ block: "start" });
    }
    return;
  }
  state.rentError = null;
  await load();
  const r = state.rental;
  const words = {
    stop: `Stopped the rented GPU: the hourly charge has ended. Its ${r?.diskGb ? `${r.diskGb} GB ` : ""}disk keeps the models for a small charge a day; Start brings it back, Delete removes it and the models.`,
    start: "Starting the rented GPU; it answers within a minute or two. The hourly charge runs from now.",
    delete: "Deleted the rented machine and its models. Nothing is charged any more. Rent a new one below or from any model's window.",
  }[action];
  if (words) notice(words, "ok");
  afterRentalChange();
}

// What stops the bill if the machine is forgotten, in the words of the
// confirm before renting: the idle time, the spend cap, and what a day
// would cost without them when the price makes that worth saying.
// What one picture or clip of the open model would cost at a price an hour,
// from the preset's guessed time or the time measured here, for the rent
// confirm and the offer: the hourly rate alone says little about a clip.
function perQueryText(pricePerHour) {
  const plan = state.plan;
  const t = plan?.tryWith;
  if (!pricePerHour || !t || !["image", "video"].includes(t.kind) || !plan.qualities?.default) return "";
  const clip = t.kind === "video";
  const seconds = tookSeconds(t.repo, "default") ?? plan.qualities.default.seconds;
  if (!seconds) return "";
  const load = plan.file?.gb > 20 ? ` The first ${clip ? "clip" : "picture"} after a start adds the minutes it takes to load the model (${money((pricePerHour * Math.max(60, plan.file.gb * 3)) / 3600)} or so for ${plan.file.gb.toFixed(0)} GB).` : "";
  return `One ${clip ? "clip" : "picture"} at the Default setting takes about ${shortDuration(seconds)} on such a card, about ${money((pricePerHour * seconds) / 3600)} of machine time; the machine bills while it loads and waits too.${load}\n\n`;
}

// The time a picture or clip of a model took here, by preset, kept in this browser.
function tookSeconds(repo, q) {
  try {
    const n = Number(localStorage.getItem(`took:${repo}|${q}`));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}
function rememberTook(repo, q, seconds) {
  try {
    localStorage.setItem(`took:${repo}|${q}`, String(Math.round(seconds)));
  } catch {
    // no storage
  }
}

// How long loading the model took on the machine last time, kept here.
function loadSeconds(repo) {
  try {
    const n = Number(localStorage.getItem(`load:${repo}`));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}
function rememberLoad(repo, seconds) {
  try {
    localStorage.setItem(`load:${repo}`, String(Math.round(seconds)));
  } catch {
    // no storage
  }
}
