// HuggingFound's page: the search box and what is attached to it, the results, the front page and its demo.

// ---- files that go with a search ------------------------------------------------
// A photo, a clip, a recording or code can be attached to the search, by
// the paperclip or by dropping it on the bar. Only what kind of file each
// is goes with the search, to steer it towards models that work on such a
// file; the files stay in this tab and are handed to the model's window
// when one is opened (carryInto), with the words as the first prompt.
const CODE_FILE_RE = /\.(py|js|mjs|cjs|ts|tsx|jsx|java|kt|go|rs|rb|php|c|h|cc|cpp|hpp|cs|swift|sh|bash|zsh|sql|html|css|scss|json|ya?ml|toml|ipynb|r|lua|pl|scala|dart|vue|svelte)$/i;
const MAX_CARRIED = 8;
const KIND_WORDS = { image: "picture", video: "clip", audio: "recording", code: "code", document: "file" };
function fileKind(file) {
  const type = String(file.type ?? "");
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return CODE_FILE_RE.test(file.name ?? "") ? "code" : "document";
}
state.carry = { files: [], q: "", used: new Set() };
function renderCarried() {
  const list = $("#trait-attached");
  const files = state.carry.files;
  list.hidden = !files.length;
  list.innerHTML = files.length
    ? `${files.map((f, i) => `<li><span class="what">${KIND_WORDS[fileKind(f)]}</span><span class="name" title="${esc(f.name)}">${esc(f.name)}</span><button type="button" data-drop="${i}" aria-label="Remove ${esc(f.name)}" title="Remove">&times;</button></li>`).join("")}<li class="kept">Kept on your computer. Only what kind of file it is goes with the search; the file itself goes to a model when you run one.</li>`
    : "";
  for (const btn of list.querySelectorAll("[data-drop]")) {
    btn.addEventListener("click", () => {
      state.carry.files.splice(Number(btn.dataset.drop), 1);
      state.carry.used.clear();
      renderCarried();
    });
  }
}
function carryFiles(list) {
  const had = state.carry.files;
  const fresh = [...(list ?? [])].filter((f) => f && f.name && !had.some((h) => h.name === f.name && h.size === f.size));
  const room = MAX_CARRIED - had.length;
  if (fresh.length > room) notice(`Up to ${MAX_CARRIED} files go with a search; the first ${MAX_CARRIED} were kept.`, "warn");
  had.push(...fresh.slice(0, Math.max(0, room)));
  state.carry.used.clear();
  renderCarried();
  if (fresh.length) $("#trait").focus();
}
$("#trait-attach").addEventListener("click", () => $("#trait-files").click());
$("#trait-files").addEventListener("change", (e) => {
  carryFiles(e.target.files);
  e.target.value = "";
});
{
  // The bar, and the whole opening section around it, take a dropped file.
  const bar = $("#trait-form");
  const zone = $("#home");
  const carriesFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  let depth = 0;
  zone.addEventListener("dragenter", (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    depth++;
    bar.classList.add("dropping");
  });
  zone.addEventListener("dragover", (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  zone.addEventListener("dragleave", (e) => {
    if (!carriesFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) bar.classList.remove("dropping");
  });
  zone.addEventListener("drop", (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    depth = 0;
    bar.classList.remove("dropping");
    carryFiles(e.dataTransfer.files);
  });
  // A picture pasted into the box is attached the same way.
  $("#trait").addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    carryFiles(files);
  });
}

// What was attached to the search goes into the window of the model that
// is opened: a picture to the starting or reference picture, a clip to the
// clip to change, a recording to the transcriber, code to the chat's
// files, and the words into an empty prompt. Once per model and box, so a
// file the person takes off stays off.
function carryInto() {
  const c = state.carry;
  const id = state.open;
  if (!id || !c.files.length) return;
  const of = (kind) => c.files.filter((f) => fileKind(f) === kind);
  const give = (sel, files, max = 1) => {
    const input = $(sel);
    const key = `${id}|${sel}`;
    if (!input || !files.length || c.used.has(key)) return;
    c.used.add(key);
    try {
      const dt = new DataTransfer();
      for (const f of files.slice(0, input.multiple ? max : 1)) dt.items.add(f);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } catch {
      return;
    }
    const given = [...input.files].map((f) => f.name);
    const shown = input.type === "file" && !input.hidden && input.offsetParent ? input : null;
    if (shown && given.length && !shown.parentElement.querySelector(".carried-note")) shown.insertAdjacentHTML("afterend", `<small class="carried-note">From your search: ${esc(given.join(", "))}</small>`);
  };
  const pictures = of("image");
  if ($("#video-start")) give("#video-start", pictures);
  else give("#video-refs", pictures, 3);
  give("#video-clip", of("video"));
  give("#audio", [...of("audio"), ...of("video")]);
  give("#chat-files", [...of("code"), ...of("document")], MAX_CARRIED);
  for (const sel of ["#image-prompt", "#chat-text"]) {
    const box = $(sel);
    const key = `${id}|${sel}`;
    if (!box || !c.q || c.used.has(key)) continue;
    c.used.add(key);
    if (box.value.trim()) continue;
    box.value = c.q;
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }
}
{
  // The window's boxes are drawn and redrawn in several places; this
  // watches for them rather than asking each place to remember.
  let queued = false;
  new MutationObserver(() => {
    if (queued || !state.carry.files.length || !state.open) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      carryInto();
    });
  }).observe($("#modal"), { childList: true, subtree: true });
}

// The search: a plain description of what is wanted. The server ranks
// models by name, category and what people say. The outside sources are
// asked for after the models are on the page: they take seconds longer,
// and nobody should wait on Lemmy to see a model.
$("#trait-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#trait").value.trim();
  const btn = $("#trait-go");
  if (!q && state.carry.files.length) {
    notice("Say what you want done with the file, for example: brighten this photo.", "warn");
    $("#trait").focus();
    return;
  }
  if (!q) {
    state.found = null;
    notice("");
    setMode(state.mode === "browse" ? "browse" : "home");
    render();
    return;
  }
  btn.disabled = true;
  btn.textContent = "Searching";
  try {
    const carried = state.carry.files.map(fileKind);
    state.carry.q = carried.length ? q : "";
    state.carry.used.clear();
    const result = await api.get(`/api/find?q=${encodeURIComponent(q)}&elsewhere=later${carried.length ? `&with=${carried.join(",")}` : ""}`);
    state.found = { q, models: result.models, kind: result.kind ?? null, understood: result.understood ?? null, locked: result.locked ?? null, attached: state.carry.files.map((f) => f.name), web: { asking: true }, hubError: result.hubError, gathered: result.gathered, scanned: result.scanned, took: result.took, hiddenRefusing: result.hiddenRefusing, hideRefusing: result.hideRefusing };
    notice(result.hubError ? `Hugging Face did not answer (${result.hubError}); showing what is known locally.` : "", "warn");
    if (state.mode !== "browse") setMode("results");
    askElsewhere(state.found);
  } catch (err) {
    notice(`The search did not finish: ${err.message}`, "bad");
  } finally {
    btn.disabled = false;
    btn.textContent = "Search";
    render();
  }
});

// What Civitai, GitHub and the rest say of a search, put under its results
// when it comes. A search made since is left alone; sources that do not
// answer leave the section out, as a search without them always did.
async function askElsewhere(found) {
  const web = await api.get(`/api/find/elsewhere?q=${encodeURIComponent(found.q)}`).catch(() => null);
  if (state.found !== found) return;
  found.web = web;
  renderWebFound(web);
}

for (const chip of document.querySelectorAll("#examples [data-example]")) {
  chip.addEventListener("click", () => {
    $("#trait").value = chip.dataset.example;
    $("#trait-form").requestSubmit();
  });
}

// Three views: the search page, its results, and everything else.
function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  $("#browse").hidden = mode !== "browse";
  $("#results").hidden = !(state.found && (mode === "results" || mode === "browse"));
  $("#nav-browse").classList.toggle("on", mode === "browse");
  renderTabs();
}
$("#found-sort").addEventListener("change", render);
$("#nav-browse").addEventListener("click", () => {
  setMode("browse");
  render();
});

// The categories as chips under the search box, for someone who does not
// know what to type: each opens Browse on that tab.
function renderHomeCategories() {
  const box = $("#home-categories");
  if (!box || box.childElementCount) return;
  const cats = (state.categories ?? []).filter((c) => c.browse !== false);
  box.innerHTML = cats.map((c) => `<button class="chip" data-cat="${esc(c.id)}">${esc(c.name)}</button>`).join("");
  for (const chip of box.querySelectorAll("[data-cat]")) {
    chip.addEventListener("click", () => {
      setMode("browse");
      render();
      document.querySelector(`.tab[data-tab="${chip.dataset.cat}"]`)?.click();
    });
  }
}

function renderHomeHint() {
  renderHomeCategories();
  const v = state.voices;
  const parts = [];
  if (!state.scanAt && !state.hosted) parts.push("No scan yet: results come from Hugging Face's search and the picks below.");
  if (!v?.count && !state.hosted) parts.push("Gather what people say, in Browse, to rank by reviews.");
  $("#home-hint").textContent = parts.join(" ");
  $("#home-hint").hidden = !parts.length;
}

// The picture in the hero: three searches played through in turn, for code,
// for pictures and for a clip. Someone who asks for less motion sees the
// first one finished and nothing moves.
// Each scene: the search, three free models (one too big for a laptop, with
// the GPU rental as the way to run it), the one picked, what runs, what came out.
const DEMO_SCENES = [
  {
    q: "fix the failing tests in my python project",
    results: [["Qwen2.5-Coder-7B-Instruct", "ok", "Runs on your laptop", "4.7 GB"], ["Qwen3-Coder-30B-A3B", "big", "Too big for a laptop. Rent a GPU here, $0.20 an hour", "18 GB"], ["DeepSeek-Coder-V2-Lite", "ok", "Runs on your laptop", "8.9 GB"]],
    pick: 1,
    label: "Running on a rented GPU",
    out: '<code>test_export.py</code>: two failures found and patched; 14 tests pass.',
    check: "Free model, GPU by the hour. It stops itself when you are done.",
  },
  {
    q: (set) => `brighten these photos of ${set.of}`,
    results: [["Qwen-Image-Edit", "big", "Too big for a laptop. Rent a GPU here, $0.20 an hour", "20 GB"], ["FLUX.1-Kontext", "big", "Too big for a laptop. Rent a GPU here, $0.20 an hour", "23 GB"], ["SDXL-Lightning", "ok", "Runs on your laptop, four steps", "6.9 GB"]],
    pick: 0,
    label: "Editing the photos on a rented GPU",
    out: (set) => `${tilesHtml(set)}Four photos done in 20 seconds, for under a cent.`,
    check: "Nothing to install, nothing to pay for the model.",
  },
  {
    q: (set) => `a ten second clip of ${set.of}`,
    results: [["Wan2.2-TI2V-5B", "big", "Too big for a laptop. Rent a GPU here, $0.20 an hour", "20 GB"], ["LTX-2", "big", "Too big for a laptop. Rent a GPU here; with sound", "40 GB"], ["MiniMax-H3", "big", "Too big for a laptop. Rent a GPU here; long scenes in shots", "60 GB"]],
    pick: 0,
    label: "Rendering shot 2 of 3 on a rented GPU",
    out: (set) => `${tilesHtml(set)}Three shots joined, with sound.`,
    check: "The GPU stops itself when you are done.",
  },
];
// The photos the demo shows being edited or filmed: six sets of four, public
// domain, in public/demo (CREDITS.txt names the makers), taken in turn.
const DEMO_SETS = [
  { name: "birds", of: "robins in the garden" },
  { name: "coast", of: "the coast at sunset" },
  { name: "dogs", of: "the dogs at play" },
  { name: "forest", of: "the forest walk" },
  { name: "lake", of: "the mountain lake" },
  { name: "winter", of: "the first snow" },
];
const tilesHtml = (set) => `<span class="demo-tiles">${[1, 2, 3, 4].map((n) => `<img src="demo/${set.name}-${n}.jpg" alt="" width="256" height="256" loading="eager" decoding="async">`).join("")}</span>`;
function startDemo() {
  const demo = $("#demo");
  if (!demo) return;
  const typed = demo.querySelector(".demo-typed");
  const pct = demo.querySelector(".demo-pct");
  const fill = demo.querySelector(".demo-track i");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const timers = [];
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));
  let setN = 0;
  const show = (scene) => {
    const set = DEMO_SETS[setN % DEMO_SETS.length];
    if (typeof scene.q === "function") setN += 1;
    demo.querySelector(".demo-results").innerHTML = scene.results.map(([name, where, says, size], i) => `<li class="${i === scene.pick ? "pick" : ""}"><span class="demo-name">${esc(name)}</span><span class="demo-where ${where}">${esc(says)}</span><span class="demo-size">${esc(size)}</span></li>`).join("");
    demo.querySelector(".demo-label").textContent = scene.label;
    demo.querySelector(".demo-out").innerHTML = typeof scene.out === "function" ? scene.out(set) : scene.out;
    demo.querySelector(".demo-check-text").textContent = scene.check;
    return typeof scene.q === "function" ? scene.q(set) : scene.q;
  };
  if (still) {
    typed.textContent = show(DEMO_SCENES[0]);
    demo.classList.add("typed", "found", "picked", "running", "done", "checked");
    fill.style.width = "100%";
    pct.textContent = "100%";
    return;
  }
  let n = 0;
  const cycle = () => {
    for (const t of timers.splice(0)) clearTimeout(t);
    const scene = DEMO_SCENES[n % DEMO_SCENES.length];
    n += 1;
    demo.className = "demo";
    typed.textContent = "";
    fill.style.width = "0%";
    pct.textContent = "0%";
    const words = show(scene);
    // Typed a letter at a time, found, downloaded, run, checked.
    for (let i = 1; i <= words.length; i++) at(300 + i * 45, () => { typed.textContent = words.slice(0, i); });
    const typedAt = 300 + words.length * 45 + 250;
    at(typedAt, () => demo.classList.add("typed"));
    at(typedAt + 500, () => demo.classList.add("found"));
    // The person picks the big one; the GPU rental is what makes that possible.
    at(typedAt + 1700, () => demo.classList.add("picked"));
    at(typedAt + 2500, () => {
      demo.classList.add("running");
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 3200);
        const eased = 1 - Math.pow(1 - k, 2);
        fill.style.width = `${(eased * 100).toFixed(1)}%`;
        pct.textContent = `${Math.round(eased * 100)}%`;
        if (k < 1 && demo.classList.contains("running")) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    at(typedAt + 5900, () => demo.classList.add("done"));
    at(typedAt + 7400, () => demo.classList.add("checked"));
    at(typedAt + 11600, () => demo.classList.add("fade"));
    at(typedAt + 12300, cycle);
  };
  cycle();
  // Nothing plays in a tab nobody is looking at; it starts over when they return.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { for (const t of timers.splice(0)) clearTimeout(t); demo.classList.add("fade"); }
    else cycle();
  });
}
startDemo();

function renderVoicesStatus() {
  const v = state.voices;
  $("#get-summarizer").hidden = Boolean(state.summarizer) || !state.runners?.ollama?.installed;
  const writer = state.summarizer ? `${state.summarizer} writes the lines.` : "Without a chat model in Ollama, the lines are lifted from the comments.";
  $("#voices-status").textContent = v?.count
    ? `Gathered for ${v.count} model${v.count === 1 ? "" : "s"} (last ${relative(v.at)}). ${writer}`
    : `Sums up each model's card and discussions in a line on its card. ${writer}`;
}

$("#gather-voices").addEventListener("click", async () => {
  const btn = $("#gather-voices");
  btn.disabled = true;
  btn.textContent = "Gathering";
  const log = $("#voices-log");
  log.hidden = false;
  log.textContent = "";
  try {
    const ids = (state.found?.models ?? []).map((m) => m.id);
    const { id } = await api.post("/api/voices/gather", { ids });
    const stop = $("#stop-voices");
    stop.hidden = false;
    stop.onclick = () => api.post(`/api/runs/${id}/cancel`, {}).catch(() => {});
    await follow(id, (line) => {
      log.textContent += line + "\n";
      log.scrollTop = log.scrollHeight;
    });
    await load();
    if (state.scanAt) {
      const saved = await api.get("/api/models");
      state.models = saved.models;
    }
    render();
  } catch (err) {
    notice(`Gathering stopped: ${err.message}`, "bad");
  } finally {
    btn.disabled = false;
    btn.textContent = "Gather what people say";
    $("#stop-voices").hidden = true;
  }
});

function sortModels(list) {
  const by = $("#sort").value;
  const days = Number($("#since").value);
  const cutoff = days ? Date.now() - days * 86400000 : 0;
  const kept = cutoff ? list.filter((m) => m.createdAt && new Date(m.createdAt).getTime() >= cutoff) : list.slice();
  if (by === "likes") kept.sort((a, b) => b.likes - a.likes);
  // Size and family first, then what people think, for the strongest models of a kind.
  else if (by === "capable") kept.sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0) || b.likes - a.likes);
  else if (by === "downloads") kept.sort((a, b) => b.downloads - a.downloads);
  else if (by === "newest") kept.sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
  return kept;
}

for (const id of ["#only-runnable", "#only-new", "#search", "#sort", "#since"]) $(id).addEventListener("input", render);

function render() {
  const cat = state.categories.find((c) => c.id === state.tab);
  const q = $("#search").value.trim().toLowerCase();
  const onlyRunnable = $("#only-runnable").checked;
  const onlyNew = $("#only-new").checked;

  let blurb = document.querySelector(".tab-blurb");
  if (!blurb) {
    blurb = document.createElement("p");
    blurb.className = "tab-blurb";
    $("#tabs").after(blurb);
  }
  blurb.textContent = cat?.blurb ?? "";

  const shown = (m) => state.showHidden || !state.hidden.has(m.id);
  const keep = (m) => shown(m) && (!onlyRunnable || m.runner?.easy) && (!q || m.id.toLowerCase().includes(q) || (m.voice?.text ?? "").toLowerCase().includes(q));

  // Search results come in the server's order: models that make what was
  // asked for first, then relevance, then how capable each is likely to be.
  // The Order control can put capability or users' opinion first instead;
  // a model that makes the wrong kind of thing stays below the ones that fit.
  const foundSort = $("#found-sort").value;
  // When the search asks for a kind of output (video, say) that no runnable
  // model makes, the models that do make it are shown anyway, with what
  // they need, rather than an empty page.
  const fitting = (state.found?.models ?? []).filter((m) => m.fits && state.found.kind);
  const keepFitting = fitting.length > 0 && !fitting.some((m) => m.runner?.easy);
  // A model that runs on a rented GPU is one this site runs, so a search
  // shows it beside the ones a laptop takes: the photo-editing and newer
  // image families (Qwen-Image-Edit, FLUX) run nowhere else.
  const found = state.found ? state.found.models.filter((m) => shown(m) && (!onlyRunnable || m.runner?.easy || m.runner?.gpu || (keepFitting && m.fits))) : [];
  if (foundSort === "capable") found.sort((a, b) => Number(b.fits ?? true) - Number(a.fits ?? true) || (b.quality ?? 0) - (a.quality ?? 0) || b.score - a.score);
  else if (foundSort === "likes") found.sort((a, b) => Number(b.fits ?? true) - Number(a.fits ?? true) || (b.likes ?? 0) - (a.likes ?? 0) || b.score - a.score);
  const foundHidden = state.found ? state.found.models.filter((m) => state.hidden.has(m.id)).length : 0;
  // What the search was taken to want: the server's reading when there is one, else the words.
  const wants = state.found ? (["video", "images"].includes(state.found.kind) ? state.found.kind : state.found.understood ? null : wantsFrom(state.found.q)) : null;
  $("#found").innerHTML = found.map((m) => modelCard(m, wants)).join("");
  $("#results").hidden = !(state.found && (state.mode === "results" || state.mode === "browse"));
  if (state.found) {
    const f = state.found;
    $("#found-title").textContent = `${found.length} model${found.length === 1 ? "" : "s"} for "${f.q}"`;
    // What the request was taken to mean, and what came with it.
    const understood = $("#found-understood");
    understood.hidden = !f.understood?.about;
    understood.innerHTML = f.understood?.about ? `<b>Looking for</b>${esc(f.understood.about)}${f.attached?.length ? ` <span class="muted">· with ${esc(f.attached.join(", "))}</span>` : ""}` : "";
    // Only what can be acted on: hidden models and the way to see them.
    const bits = [];
    // Video models are kept for people the site knows; a visitor who asked for one is told how to see them.
    if (f.locked) bits.push(`<b>${esc(f.locked)}</b> <a href="#" id="found-signin">Sign in</a>`);
    if (foundHidden) bits.push(`<a href="#" id="toggle-hidden">${state.showHidden ? `hide the ${foundHidden} you hid` : `${foundHidden} hidden by you`}</a>`);
    if (!f.gathered && !state.hosted) bits.push("gather what people say in Browse to rank by reviews");
    $("#found-hint").innerHTML = bits.join(" · ");
    $("#found-hint").hidden = !bits.length;
    $("#toggle-hidden")?.addEventListener("click", (e) => {
      e.preventDefault();
      state.showHidden = !state.showHidden;
      render();
    });
    $("#found-signin")?.addEventListener("click", (e) => {
      e.preventDefault();
      openSignIn();
    });
    $("#found-empty").hidden = found.length > 0;
    $("#found-empty").textContent = f.models.length ? "Every match needs a Python setup; untick the runnable filter in Browse to see them." : `Nothing matches "${f.q}". Try other words, or Browse the categories.`;
  }
  renderWebFound(state.found?.web ?? null);
  renderHomeHint();

  const picks = onlyNew || Number($("#since").value) ? [] : state.picks.filter((p) => shown(p) && p.categories.includes(state.tab) && (!q || p.id.toLowerCase().includes(q)));
  $("#picks").innerHTML = picks.map(pickCard).join("");
  $("#picks-title").hidden = picks.length === 0;

  const models = sortModels(state.models.filter((m) => m.categories.includes(state.tab) && keep(m) && (!onlyNew || m.isNew)));
  $("#models").innerHTML = models.map((m) => modelCard(m)).join("");
  $("#scan-title").hidden = models.length === 0;
  // How many of this tab the person has hidden, with a way to see them.
  const tabHidden = [...state.models, ...state.picks].filter((m) => m.categories.includes(state.tab) && state.hidden.has(m.id)).length;
  if (tabHidden) {
    const link = document.createElement("a");
    link.href = "#";
    link.id = "toggle-hidden-browse";
    link.textContent = state.showHidden ? ` Hide the ${tabHidden} you hid again.` : ` ${tabHidden} hidden by you; show ${tabHidden === 1 ? "it" : "them"}.`;
    link.addEventListener("click", (e) => {
      e.preventDefault();
      state.showHidden = !state.showHidden;
      render();
    });
    blurb.appendChild(link);
  }

  const empty = $("#empty");
  if (!picks.length && !models.length) {
    empty.hidden = false;
    empty.textContent = state.models.length ? "Nothing matches these filters." : "Run a scan to see what is trending on Hugging Face in this category.";
  } else {
    empty.hidden = true;
  }

  for (const card of document.querySelectorAll(".model")) {
    card.addEventListener("click", () => openModel(card.dataset.id));
    card.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === card) {
        e.preventDefault();
        openModel(card.dataset.id);
      }
    });
  }
  markRated();
  markCompare();
}

// Civitai models and Reddit posts from a "what people say" search.
function renderWebFound(web) {
  const box = $("#web-found");
  box.hidden = !web;
  if (!web) return;
  if (web.asking) {
    box.open = false;
    $("#web-found-summary").textContent = "Also mentioned elsewhere: asking Civitai, GitHub, Hacker News, Lemmy, YouTube and Reddit";
    return;
  }
  $("#civitai-note").textContent = web.civitaiError ? `Civitai did not answer: ${web.civitaiError}` : web.civitai.length ? "Image models on Civitai for these words. A chip opens the copy from the scan, or searches the Hub for the name." : "Nothing on Civitai for these words.";
  $("#civitai-found").innerHTML = web.civitai.map((m, i) => `<div class="civ">
    <div class="name"><a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.name)}</a> <span class="pill">${esc(m.type)}</span>${m.nsfw ? ' <span class="pill adult">18+</span>' : ""}</div>
    <div class="stats">${fmt(m.thumbsUp)} thumbs up, ${fmt(m.thumbsDown)} down, ${fmt(m.comments)} comments, ${fmt(m.downloads)} downloads${m.creator ? `, by ${esc(m.creator)}` : ""}</div>
    ${m.description ? `<div class="desc">${esc(m.description)}</div>` : ""}
    <div class="chips">${m.matched.map((id) => `<button class="chip" data-open="${esc(id)}">${esc(id.split("/").pop())}</button>`).join("")}<button class="chip" data-hub="${esc(m.name)}">Search the Hub for it</button></div>
  </div>`).join("");
  const postList = (items, who) => items.map((p) => `<li>
    <a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a>
    <div class="who">${esc(who(p))}${p.created ? `, ${relative(p.created)}` : p.published ? `, ${relative(p.published)}` : ""}</div>
    ${p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ""}
    ${p.matched?.length ? `<div class="chips">${p.matched.map((id) => `<button class="chip" data-open="${esc(id)}">${esc(id.split("/").pop())}</button>`).join("")}</div>` : ""}
  </li>`).join("");
  const note = (name, list, err, configured, filled, empty, setup) => (configured === false ? setup : err ? `${name} did not answer: ${err}` : list.length ? filled : empty);
  $("#github-note").textContent = note("GitHub", web.github, web.githubError, true, "Issues and pull requests on llama.cpp, Ollama, ComfyUI and related projects.", "No GitHub issues mention these words.");
  $("#github-found").innerHTML = postList(web.github, (p) => `${p.repo}, ${p.kind}, ${p.state}, ${fmt(p.comments)} comments`);
  $("#hn-note").textContent = note("Hacker News", web.hn, web.hnError, true, "Stories and comments on Hacker News.", "Nothing on Hacker News for these words.");
  $("#hn-found").innerHTML = postList(web.hn, (p) => `${p.kind}, ${fmt(p.points)} points, ${fmt(p.comments)} comments`);
  $("#lemmy-note").textContent = note("Lemmy", web.lemmy, web.lemmyError, true, "Posts from Lemmy communities such as localllama, fosai and stable_diffusion.", "No Lemmy posts for these words.");
  $("#lemmy-found").innerHTML = postList(web.lemmy, (p) => `${p.community}, ${fmt(p.score)} points, ${fmt(p.comments)} comments`);
  $("#youtube-note").textContent = note("YouTube", web.youtube, web.youtubeError, web.youtubeConfigured, "Videos about these words.", "No videos for these words.", "YouTube needs a free API key in Settings before videos can be searched.");
  $("#youtube-found").innerHTML = postList(web.youtube, (v) => `${v.channel}${v.views != null ? `, ${fmt(v.views)} views` : ""}`);
  $("#reddit-note").textContent = note("Reddit", web.reddit, web.redditError, web.redditConfigured, "Posts from r/LocalLLaMA, r/StableDiffusion and related communities.", "No Reddit posts for these words in the past year.", "Reddit needs a free app id in Settings before it can be searched.");
  $("#reddit-found").innerHTML = postList(web.reddit, (p) => `r/${p.subreddit}, ${fmt(p.score)} points, ${fmt(p.comments)} comments`);
  const count = ["civitai", "reddit", "github", "hn", "lemmy", "youtube"].reduce((t, k) => t + (web[k]?.length ?? 0), 0);
  $("#web-found-summary").textContent = count ? `Also mentioned elsewhere: ${count} on Civitai, GitHub, Hacker News, Lemmy, YouTube and Reddit` : "Also mentioned elsewhere: nothing for these words";
  for (const chip of box.querySelectorAll("button[data-open]")) chip.addEventListener("click", () => openModel(chip.dataset.open));
  for (const chip of box.querySelectorAll("button[data-hub]")) {
    chip.addEventListener("click", () => {
      $("#trait").value = chip.dataset.hub;
      $("#trait-form").requestSubmit();
    });
  }
}

function fit(gb, runner) {
  if (!gb) return { level: "unknown", text: "Size after scan" };
  // Chat models are judged against the rented GPU when one is set, and
  // image models too once the machine has its image agent.
  if ((runner === "ollama" && state.chatServer) || ((runner === "sd" || runner === "diffusers") && state.chatServer?.agent)) {
    const room = state.chatServer.comfortableGb;
    if (gb <= room * 0.8) return { level: "good", text: `Fits the server's GPU, ${gb.toFixed(1)} GB` };
    if (gb <= room) return { level: "tight", text: `Tight on the server's GPU, ${gb.toFixed(1)} GB` };
    return { level: "no", text: `Too big for the server, ${gb.toFixed(1)} GB` };
  }
  const room = state.machine.comfortableGb;
  if (state.hosted) {
    if (gb <= room * 0.6) return { level: "good", text: `Runs on a 16 GB laptop, ${gb.toFixed(1)} GB` };
    if (gb <= room) return { level: "tight", text: `Needs 16 GB with apps closed, ${gb.toFixed(1)} GB` };
    return { level: "no", text: `Needs 32 GB or a big GPU, ${gb.toFixed(1)} GB` };
  }
  if (gb <= room * 0.6) return { level: "good", text: `Fits easily, ${gb.toFixed(1)} GB` };
  if (gb <= room) return { level: "tight", text: `Fits, close other apps, ${gb.toFixed(1)} GB` };
  return { level: "no", text: `Too big, ${gb.toFixed(1)} GB` };
}

function pickCard(p) {
  const f = fit(p.gb, p.runner);
  const makes = makesOf(p);
  return `<div class="model" role="button" tabindex="0" data-id="${esc(p.id)}">
    <div class="name" title="${esc(p.id.split("/").pop())}">${esc(p.id.split("/").pop())}</div>
    <div class="summary">${esc(p.why)}</div>
    ${p.speed ? `<div class="speed" title="${esc(p.speed)}">${esc(p.speedWord || p.speed)}</div>` : ""}
    <div class="meta"><span class="pill makes">${esc(makes.text)}</span>${readsTag(p)}<span class="pill ${f.level}">${esc(f.text)}</span>${p.fast ? '<span class="pill fast">Fast, 4 steps</span>' : ""}${state.hidden.has(p.id) ? '<span class="pill hidden-by">Hidden by you</span>' : ""}</div>
  </div>`;
}
