// HuggingFound's page, part 1 of 21: the page's state, its calls to the server, and the scanned and browsed lists.
// The parts are plain scripts that share one scope; index.html loads them in
// order, and each may use what the parts before it declare.

const $ = (sel) => document.querySelector(sel);

const state = {
  hidden: new Set(),
  showHidden: false,
  machine: null,
  categories: [],
  runners: null,
  picks: [],
  models: [],
  scanAt: null,
  tab: "easy",
  open: null,
  found: null,
};

const api = {
  get: (p) => fetch(p).then(check),
  post: (p, body) => fetch(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(check),
};

async function check(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `HTTP ${res.status}`);
    err.body = body;
    throw err;
  }
  return body;
}

function fmt(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`;
  return String(n);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---- boot --------------------------------------------------------------------

async function load() {
  const s = await api.get("/api/state");
  Object.assign(state, { machine: s.machine, categories: s.categories, runners: s.runners, picks: s.picks, hosted: Boolean(s.hosted), refresh: s.refresh, user: s.user, auth: s.auth, access: s.access });
  document.body.dataset.hosted = s.hosted ? "1" : "";
  state.claudeHosted = s.claudeHosted;
  // A visitor the hosted site does not know is shown no video models: the example goes too.
  const videoExample = document.querySelector('#examples [data-example="video generation"]');
  if (videoExample) videoExample.hidden = !fullAccess();
  if (s.hosted) renderHostedCopy();
  if (s.hosted && !state.openChecker) setupChecker();
  renderAccount();
  renderDiskLine();
  if (s.hosted) {
    $("#env-note").textContent = s.user?.guest ? "Kept with your guest keys on this site, until they expire." : "Kept with your account on this site.";
    $("#runpod-key").nextElementSibling.textContent = "From runpod.io, under Account, Credentials: a key that can manage pods. Kept encrypted with your account; sent only to RunPod.";
    $("#vast-key").nextElementSibling.textContent = "Optional. A second place to rent from, from vast.ai under Account, Keys. Kept encrypted with your account; sent only to Vast.ai.";
  } else {
    $("#env-path").textContent = s.envFile;
  }
  $("#token-current").textContent = s.token ? `A token is saved (${s.token}).` : "No token saved. Open models work without one.";
  state.keys = { runpod: s.runpodKey || "", vast: s.vastKey || "", hf: s.token || "", civitai: s.civitaiToken || "", claude: s.claudeKey || "" };
  // A Remove button only where there is something to remove.
  for (const [id, saved] of [["#clear-runpod", s.runpodKey], ["#clear-vast", s.vastKey], ["#clear-token", s.token], ["#clear-civitai", s.civitaiToken], ["#clear-claude", s.claudeKey], ["#clear-github", s.githubToken], ["#clear-youtube", s.youtubeKey], ["#clear-reddit", s.redditApp], ["#clear-chat-server", s.chatServer?.url], ["#clear-image-server", s.imageServer]]) {
    const el = document.querySelector(id);
    if (el) el.hidden = !saved;
  }
  state.imageServer = s.imageServer;
  $("#reddit-status").textContent = s.redditApp ? `An app id is saved (${s.redditApp}); Reddit is searched with it.` : "No app id saved; Reddit is skipped.";
  $("#github-status").textContent = s.githubToken ? `A token is saved (${s.githubToken}); thirty GitHub searches a minute.` : "No token; ten GitHub searches a minute.";
  $("#youtube-status").textContent = s.youtubeKey ? `A key is saved (${s.youtubeKey}); YouTube is searched with it.` : "No key; YouTube is skipped.";
  $("#claude-status").textContent = s.claudeKey ? `A key is saved (${s.claudeKey}); answers and pictures can be checked by Claude.` : s.claudeReady ? "A key from the environment is in use." : "No key; the Claude check is off.";
  state.claudeReady = Boolean(s.claudeReady);
  state.voices = s.voices;
  state.summarizer = s.summarizer;
  renderVoicesStatus();
  $("#image-server").value = s.imageServer;
  renderImageServerStatus();
  state.chatServer = s.chatServer;
  state.siteOrigin = s.siteOrigin || "";
  $("#chat-server").value = s.chatServer?.url ?? "";
  $("#chat-server-gb").value = s.chatServer?.gpuGb ?? "";
  renderChatServerStatus();
  // Models hidden by this person: the saved list plus this browser's own.
  state.hidden = new Set([...(s.hidden ?? []), ...localHidden()]);
  renderHiddenList();
  state.rental = s.rental;
  state.rentTiers = s.rentTiers ?? [];
  state.idleMinutes = s.idleMinutes ?? 30;
  state.idleSet = Boolean(s.idleSet);
  state.maxSpend = s.maxSpend ?? 50;
  state.presenceMinutes = s.presenceMinutes ?? 30;
  // Renting on credit (credit.js): a provider the site rents from for this
  // person counts as one a key is saved for, everywhere the page asks
  // whether renting there is possible; `state.keys` holds the keys really saved.
  state.credit = s.credit ?? null;
  const rentAt = (own, provider) => own || (onCredit(provider) ? "credit" : "");
  if (state.runpodKey !== rentAt(s.runpodKey, "runpod") || state.vastKey !== rentAt(s.vastKey, "vast")) state.others = null;
  state.runpodKey = rentAt(s.runpodKey, "runpod");
  state.vastKey = rentAt(s.vastKey, "vast");
  renderCredit();
  state.civitaiToken = s.civitaiToken || "";
  $("#civitai-status").textContent = s.civitaiToken ? `A key is saved (${s.civitaiToken}).` : "No key saved; LoRAs come from Hugging Face only.";
  $("#vast-status").textContent = s.vastKey ? `A key is saved (${s.vastKey}).` : s.rental?.rented && s.rental.provider === "vast" ? "No key saved, but a Vast.ai machine is still rented: enter the key of the account that rented it to stop or delete it." : onCredit("vast") ? "No key saved: Vast.ai machines are rented with your credit." : "No key saved; only RunPod is used.";
  state.registryAuth = s.registryAuth || "";
  if (state.others == null) loadOthersState();
  state.stopOnQuit = s.stopOnQuit;
  $("#runpod-status").textContent = s.runpodKey ? `A key is saved (${s.runpodKey}).` : s.rental?.rented ? "No key saved, but a machine is still rented: enter the key of the account that rented it to stop or delete it." : onCredit("runpod") ? "No key saved: RunPod machines are rented with your credit." : state.hosted ? "No key saved; renting is off." : "No key saved; renting is off. The chat server above can still be set by hand.";
  renderRental();
  if ((state.runpodKey || state.vastKey) && !state.rentOptions) loadRentOptions();
  renderRunners();
  if (s.scan?.at) {
    const saved = await api.get("/api/models");
    state.models = saved.models;
    state.scanAt = saved.at;
  }
  renderScanStatus();
  renderTabs();
  render();
  renderHomeHint();
}

// The words that change when the site is a public copy rather than the app
// on this computer: nothing runs here, so the page points at the app.
function renderHostedCopy() {
  $("#browse .intro .lead").hidden = true;
  $("#only-runnable-text").textContent = "Only models that run with Ollama, whisper.cpp or stable-diffusion.cpp";
  $(".speed-note").textContent = "Speed lines are guesses for a laptop without a GPU; a GPU or Apple Silicon is several times faster.";
}

function renderScanStatus() {
  const el = $("#scan-status");
  if (state.hosted) {
    el.textContent = state.scanAt ? `Scanned ${relative(state.scanAt)}: ${state.models.length} models, refreshed every ${state.refresh?.hours ?? 12} hours.` : "The first scan is running; check back in a few minutes.";
    return;
  }
  if (!state.scanAt) {
    el.textContent = "No scan yet. The curated picks below work without one.";
    return;
  }
  const fresh = state.models.filter((m) => m.isNew).length;
  el.textContent = `Last scan ${relative(state.scanAt)}: ${state.models.length} models` + (fresh ? `, ${fresh} new since the scan before.` : ".");
}

function relative(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

// ---- scan ----------------------------------------------------------------

$("#scan").addEventListener("click", async () => {
  const btn = $("#scan");
  btn.disabled = true;
  btn.textContent = "Scanning";
  notice("");
  try {
    const scan = await api.post("/api/scan", {});
    state.models = scan.models;
    state.scanAt = scan.at;
    const fresh = scan.models.filter((m) => m.isNew).length;
    if (fresh) $("#only-new").checked = true;
    renderScanStatus();
    renderTabs();
    render();
  } catch (err) {
    notice(`The scan did not finish: ${err.message}. Check the connection and try again.`, "bad");
  } finally {
    btn.disabled = false;
    btn.textContent = "Scan Hugging Face";
  }
});

function notice(text, kind = "info", action = null) {
  const el = $("#notice");
  el.hidden = !text;
  el.textContent = text;
  el.className = `notice ${kind}`;
  if (action) {
    const btn = document.createElement("button");
    btn.className = "primary";
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      el.hidden = true;
      action.run();
    });
    el.append(" ", btn);
  }
}

// Work on the rented GPU goes on without the window: a step's download runs
// on the machine, a picture is made there and kept until it is looked at.
// The window says so once, with the way out.
function backgroundNote(into, model, what) {
  if (!into || into.querySelector(".bg-note")) return;
  const note = document.createElement("div");
  note.className = "notice info bg-note";
  note.innerHTML = `<span>${esc(what)} on the rented GPU and keeps going if you leave this window. Look for other models meanwhile; the bar's Downloads button shows the progress${what.startsWith("The picture") || what.startsWith("The clip") ? ", and a note here tells you when it is ready" : ""}.</span> <span class="tools-row"><button class="ghost" id="bg-browse">Keep browsing</button><button class="ghost" id="bg-stay">Stay here</button></span>`;
  into.appendChild(note);
  note.querySelector("#bg-browse").addEventListener("click", () => {
    $("#modal").hidden = true;
    state.open = null;
    notice(`${model.id.split("/").pop()} is still going on the rented GPU. The bar's Downloads button shows its progress; open the model any time to see it.`, "ok");
  });
  note.querySelector("#bg-stay").addEventListener("click", () => note.remove());
}

// A picture or clip finished while its window was closed: a note offers to
// open the model, where it waits under Kept here.
function pictureReady(modelId, kind = "image") {
  notice(`Your ${kind === "video" ? "clip" : "picture"} from ${modelId.split("/").pop()} is ready and kept in this browser.`, "ok", { label: "Open it", run: () => openModel(modelId) });
}

// ---- lists ----------------------------------------------------------------

function renderTabs() {
  const tabs = $("#tabs");
  tabs.innerHTML = "";
  for (const c of state.categories) {
    if (c.browse === false) continue;
    const count = state.models.filter((m) => m.categories.includes(c.id)).length + state.picks.filter((p) => p.categories.includes(c.id)).length;
    const b = document.createElement("button");
    b.className = "tab" + (c.id === state.tab ? " on" : "");
    b.dataset.tab = c.id;
    b.innerHTML = `${esc(c.name)}<span class="count">${count}</span>`;
    b.addEventListener("click", () => {
      state.tab = c.id;
      renderTabs();
      render();
    });
    tabs.appendChild(b);
    // The same tab in the band's category line: lit when it is the one on show, with its count.
    const chip = document.querySelector(`#home-categories [data-cat="${c.id}"]`);
    if (chip) {
      chip.classList.toggle("on", c.id === state.tab);
      let n = chip.querySelector(".count");
      if (!n) chip.append((n = Object.assign(document.createElement("span"), { className: "count" })));
      n.textContent = count;
    }
  }
}
