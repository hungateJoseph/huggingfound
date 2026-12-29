// HuggingFound's page: a model's window: what the model makes, its fit and its steps.

// ---- what a model makes --------------------------------------------------------
// Every card says what comes out of the model, so a search for pictures is
// not answered by a chat model that can only describe them. `fits(want)`
// says whether the model can make what a search asked for.
function makesOf(m) {
  const pipeline = String(m.pipeline ?? "");
  const cats = m.categories ?? [];
  const runner = m.runner?.id ?? m.runner ?? "";
  let kind;
  // An add-on makes nothing by itself; it is applied to an image model.
  if (/\b(lora|loras|lycoris|vae|ip[-_]?adapter|adapter|controlnet|embeddings?|textual[-_ ]inversion)\b/i.test(String(m.id ?? "").split("/").pop() ?? "")) kind = "addon";
  else if (/video/.test(pipeline)) kind = "video";
  else if (cats.includes("images") || cats.includes("nsfw-images") || runner === "sd" || /^(text-to-image|image-to-image|image-editing|inpainting|unconditional-image-generation)$/.test(pipeline)) kind = "images";
  else if (cats.includes("speech") || runner === "whisper" || pipeline === "automatic-speech-recognition") kind = "speech";
  else if (pipeline === "text-to-speech" || pipeline === "text-to-audio") kind = "audio";
  else if (cats.includes("vision") || pipeline === "image-text-to-text") kind = "vision";
  else if (runner === "ollama" || pipeline === "text-generation" || cats.some((c) => ["chat", "coding", "math", "nsfw-writing"].includes(c))) kind = "text";
  else kind = "other";
  const text = { addon: "Add-on for image models", video: "Makes video", images: /^(image-to-image|image-editing|inpainting)$/.test(pipeline) ? "Changes pictures" : "Makes images", speech: "Transcribes speech", audio: "Makes sound", vision: "Text, understands images", text: "Text only, no pictures", other: pipeline ? pipeline.replace(/-/g, " ") : "Other" }[kind];
  return { kind, text, fits: (want) => (want === "images" ? kind === "images" : want === "video" ? kind === "video" : true) };
}

// What a model reads when files go with a message: every chat model reads
// code; one trained on code says so; one trained on disassembly or
// decompilation reads an executable's header and strings (and any
// disassembly pasted in) for what can be learned without running it.
const CODE_NAME_RE = /\b(code|coder|codellama|starcoder|starcoder2|deepseek-coder|codegemma|codestral|devstral|codeqwen|granite-code|wizardcoder|magicoder|opencoder|yi-coder|phind|codeshell|codefuse|aixcoder|codet5|santacoder|replit-code|stable-code|qwen2\.5-coder|qwen3-coder|seed-coder)\b/i;
const BINARY_RE = /decompil|disassembl|reverse[- ]?engineer|binary (analysis|code|lifting|similarity|function)|\b(asm|assembly|x86|x86-64|arm64|aarch64) (code|instructions?|to)\b|\bghidra\b|\bida ?pro\b|malware (analysis|detection)|\bbinar(y|ies)\b.*\b(llm|model)\b|llm4decompile|llm4binary|\bnova\b.*\bbinar|\bbint5\b|\bslade\b|\bbinllm/i;
function readsOf(m) {
  const kind = makesOf(m).kind;
  if (!["text", "vision"].includes(kind)) return null;
  const name = String(m.id ?? "").split("/").pop() ?? "";
  const tags = (m.tags ?? []).map(String);
  const cats = m.categories ?? [];
  const words = [m.id, ...tags, typeof m.summary === "string" ? m.summary : `${m.summary?.short ?? ""} ${m.summary?.long ?? ""}`, m.why].filter(Boolean).join(" ");
  if (BINARY_RE.test(words) || tags.some((t) => /decompil|disassembl|reverse-engineering|binary-analysis|malware/i.test(t))) return { level: "binaries", text: "Reads code and binaries", title: "Trained on disassembly or decompilation. Attach an executable to a message and it reads the file's header and the readable strings inside it, and any disassembly you paste; nothing is run." };
  if (cats.includes("coding") || CODE_NAME_RE.test(name) || tags.some((t) => /^(code|coding|code-generation|programming)$/i.test(t))) return { level: "code", text: "Trained on code", title: "Trained on code: attach code files to a message and it reads them, and it writes code. An executable attached is read as its header and strings." };
  return { level: "any", text: "Reads code", title: "Any chat model reads code files attached to a message; this one was not trained for code in particular." };
}
function readsTag(m) {
  const r = readsOf(m);
  return r ? `<span class="pill reads ${r.level}" title="${esc(r.title)}">${esc(r.text)}</span>` : "";
}

// What a search is after, when its words say so.
function wantsFrom(q) {
  if (/\b(videos?|animations?|animate|clips?|film|movie|img2vid|text-to-video|t2v)\b/i.test(q)) return "video";
  if (/\b(images?|pictures?|photos?|photographs?|art|artwork|draw|drawing|illustrations?|anime|wallpapers?|renders?|paintings?|portraits?|logos?|sketch|txt2img|text-to-image)\b/i.test(q)) return "images";
  return null;
}

function modelCard(m, wants = null) {
  const makes = makesOf(m);
  // One tag for what it makes; when the search wanted something else, the tag says so instead.
  const makesTag = wants && !makes.fits(wants) ? `<span class="pill cannot">Does not make ${wants}</span>` : `<span class="pill makes">${esc(makes.text)}</span>`;
  // Every card is laid out the same way: the name, what it makes and where
  // it runs, what users say, then the numbers. Clicking the card opens the rest.
  return `<div class="model" role="button" tabindex="0" data-id="${esc(m.id)}">
    <div class="name" title="${esc(m.name)}">${esc(m.name)}</div>
    <div class="meta tags">
      ${makesTag}
      ${runsTag(m)}
      ${readsTag(m)}
      ${m.fast ? '<span class="pill fast">Fast, 4 steps</span>' : ""}
      ${m.isNew ? '<span class="pill new">New</span>' : ""}
      ${m.adult ? '<span class="pill adult">18+</span>' : ""}
      ${m.gated ? '<span class="pill gated">Gated</span>' : ""}
      ${m.refusals?.refuses ? `<span class="pill no" title="${esc(m.refusals.example ?? "")}">Users report refusals</span>` : ""}
      ${state.hidden.has(m.id) ? '<span class="pill hidden-by">Hidden by you</span>' : ""}
    </div>
    ${saidHtml(m)}
    ${m.speed ? `<div class="speed" title="${esc(m.speed)}">${esc(m.speedWord || m.speed)}</div>` : ""}
    <div class="meta stats"><span>${fmt(m.downloads)} downloads</span><span>${fmt(m.likes)} likes</span></div>
  </div>`;
}

// Where a model runs, in plain words, when it is not simply this computer:
// the runner's own name (a library, a Python stack) means little to someone
// choosing a model, so it goes in the tooltip.
function runsTag(m) {
  if (!m.runner || m.runner.easy) return "";
  const name = String(m.runner.name ?? "");
  if (m.runner.gpu) return `<span class="pill runs-at" title="Too heavy for a laptop. HuggingFound rents a GPU by the hour, sets the model up on it and runs it there (with ${esc(name.replace(/ on a rented GPU$/, ""))}).">Runs on a rented GPU</span>`;
  return `<span class="pill runs-at" title="Published for ${esc(name)}, which needs a Python setup HuggingFound does not do. Look for a GGUF version of the same model.">Not set up to run here</span>`;
}

// What users say about a model, in a line or two; the author's own card
// text and any advice about settings stay in the model window, where they
// belong. Opening the card shows every line and its sources.
const userLines = (lines) => (lines ?? []).filter((l) => !/^(Author|In HuggingFound|Not here yet):/.test(l));
function saidHtml(m) {
  // One sentence that sums the reviews up, where one has been written; else the lines lifted from them.
  if (m.said) return `<div class="said"><div class="line sum"><b>Users</b><span>${esc(m.said)}</span></div></div>`;
  const lines = userLines(m.summary?.short).slice(0, 2);
  if (lines.length) return `<div class="said">${lines.map(lineHtml).join("")}</div>`;
  if (m.voiceMatch && m.voiceMatch.from === "discussion") return `<div class="voice match">A discussion titled: ${esc(m.voiceMatch.text)}</div>`;
  return m.talked != null ? `<div class="said none">No user reviews yet</div>` : "";
}

// "In HuggingFound:" lines say which preset or box carries the settings
// people suggest; "Not here yet:" lines name the ones HuggingFound cannot set.
const LINE_KINDS = { Users: "", Author: "author", "In HuggingFound": "setting", "Not here yet": "missing" };
function lineHtml(line) {
  const m = /^(Users|Author|In HuggingFound|Not here yet):\s*(.*)$/.exec(line);
  if (!m) return `<div class="line"><b>Users</b><span>${esc(line)}</span></div>`;
  return `<div class="line ${LINE_KINDS[m[1]]}"><b>${m[1]}</b><span>${esc(m[2])}</span></div>`;
}

// ---- model window -----------------------------------------------------------

// Where the page last chose to run each chat model: "local" or "rented".
const whereFor = new Map();
function modelUrl(id) {
  const where = whereFor.get(id);
  return `/api/model?id=${encodeURIComponent(id)}${where ? `&where=${where}` : ""}`;
}

async function openModel(id) {
  const modal = $("#modal");
  modal.hidden = false;
  $("#modal-title").textContent = id.split("/").pop();
  $("#modal-sub").textContent = "Looking up files and sizes";
  $("#modal-body").innerHTML = "";
  state.open = id;
  renderHideButton(id);
  renderFavButton(id);
  try {
    const { model, plan, choice } = await api.get(modelUrl(id));
    if (state.open !== id) return;
    renderModel(model, plan, choice);
  } catch (err) {
    $("#modal-sub").textContent = "";
    $("#modal-body").innerHTML = `<div class="notice bad">${esc(err.message)}</div>`;
  }
}

function renderModel(model, plan, choice = null) {
  state.plan = plan;
  state.model = model;
  state.choice = choice;
  if (choice) whereFor.set(model.id, choice.where);
  // The disk this model wants, for any rental made from its window: a
  // machine rented with less would run out partway through the download.
  state.rentDiskWant = choice?.diskGb ?? plan.diskGb ?? null;
  const sub = [model.author, model.summary, model.gated ? "gated" : ""].filter(Boolean).join(" · ");
  $("#modal-sub").innerHTML = `${esc(sub)} · <a href="${esc(model.url)}" target="_blank" rel="noopener">Open on Hugging Face</a>${plan.runnable ? ` · <a href="#" id="say-link">What people say</a>` : ""}`;
  $("#say-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    showPane(model.id, "say", true);
  });
  renderHideButton(model.id);
  const body = $("#modal-body");
  const parts = [];

  if (!plan.runnable) {
    parts.push(`<div class="notice ${plan.gated || plan.needsGpu ? "info" : "warn"}">${esc(plan.reason)}${plan.link ? ` <a href="${esc(plan.link)}" target="_blank" rel="noopener">${plan.gated || plan.addon || plan.needsGpu ? "Open the model page" : "Search for a GGUF version"}</a>` : ""}</div>`);
    if (plan.gated) parts.push(`<div class="actions"><button class="ghost" id="open-settings-from-model">${hasSettings() ? "Add a Hugging Face token in Settings" : "Sign in to add a Hugging Face token"}</button></div>`);
    parts.push(cautionHtml(plan));
    // A model that runs only on a rented GPU leads straight to renting one.
    if (plan.needsGpu && choice) {
      state.rentAsk = model.id;
      parts.push(rentAskHtml(choice, plan));
    }
    // A machine from before this feature is replaced from here.
    if (plan.staleMachine) parts.push(`<div class="actions"><button class="primary" id="replace-from-model">Replace the machine</button></div>`);
    // A disk too small for the model grows from here; RunPod never shrinks one.
    if (plan.needsDisk && plan.growTo) parts.push(plan.replaceForDisk ? `<div class="actions"><button class="primary" id="replace-for-disk">Replace it with a ${plan.growTo} GB disk</button></div>` : `<div class="actions"><button class="primary" id="grow-from-model">Grow the disk to ${plan.growTo} GB</button> <small class="muted">About ${money(DISK_STOPPED_PER_GB_MONTH / 30 * (plan.growTo - (plan.diskGb || 0)))} a day more while the machine is stopped, half that while it runs.</small></div>`);
    if (plan.twin) parts.push(`<div class="actions"><button class="primary" id="open-twin">Open ${esc(plan.twin.name)}</button></div>`);
    // What was made with the model before stays on show, with the machine
    // stopped or gone or the model not runnable here any more.
    parts.push(`<div id="kept"></div>`);
    body.innerHTML = parts.join("");
    renderKept(body, model.id);
    body.querySelector("#open-settings-from-model")?.addEventListener("click", () => $("#open-settings").click());
    body.querySelector("#open-twin")?.addEventListener("click", () => openModel(plan.twin.id));
    wireInstead(body);
    body.querySelector("#replace-from-model")?.addEventListener("click", () => {
      state.rentFrom = model.id;
      replaceMachine();
    });
    body.querySelector("#replace-for-disk")?.addEventListener("click", () => {
      state.rentFrom = model.id;
      replaceMachine({ diskGb: plan.growTo });
    });
    body.querySelector("#grow-from-model")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = "Growing the disk";
      try {
        state.rental = await api.post("/api/rent/grow", { diskGb: plan.growTo });
      } catch (err) {
        btn.disabled = false;
        btn.textContent = `Grow the disk to ${plan.growTo} GB`;
        notice(`Could not grow the disk: ${err.message}`, "bad");
        return;
      }
      notice(`The disk is now ${plan.growTo} GB; the machine may restart for it, and its models stay. Run the download again and it goes on from the files already there.`, "ok");
      await load();
      openModel(model.id);
    });
    if (plan.needsGpu && choice) wireRentAsk(body, model, choice);
    return;
  }

  // The window in screens, one at a time: Fit (how big, whether it fits,
  // how fast), Set up (the steps), Use (the try box) and What people say.
  // "All at once" shows the lot in a column, as before, and is remembered.
  const onSite = state.hosted && !plan.remote;
  const onMachine = plan.remote && (plan.runner === "ollama" || plan.tryWith?.agent);
  const ready = plan.steps.every((s) => s.done || s.optional);
  const running = plan.steps.some((s) => s.running);
  const hasTry = !onSite;
  const panes = [["fit", "Fit"], ["setup", "Try model"], ...(hasTry ? [["use", "Use"]] : [])];
  parts.push(`<nav class="panes-nav" id="panes-nav" aria-label="Parts of this window">${panes.map(([id, name], i) => `<button class="pane-tab" data-pane="${id}"><span class="pane-n">${i + 1}</span>${esc(name)}</button>`).join("")}</nav>`);

  // Fit: the size, the fit and the speed, each in a few words, and where to run it.
  const fitLine = fitSentence(plan, choice);
  const sizeText = plan.file.gb ? `${plan.file.gb.toFixed(plan.file.gb < 1 ? 2 : 1)} GB` : plan.file.folder ? `${plan.file.parts.length} files` : plan.file.repo ? `${plan.file.files.length} files` : "";
  const fileText = plan.file.folder ? `${plan.file.parts.length} parts, merged into one file` : plan.file.repo ? `${plan.file.files.length} files, loaded as a folder` : plan.file.name;
  const speedText = plan.measured ? esc(plan.measured) : `<span title="${esc(plan.speed?.text ?? "")}">${esc(plan.speed?.word || plan.speed?.text || "")}</span>`;
  const fitPane = [cautionHtml(plan)];
  if (choice) fitPane.push(whereHtml(choice));
  if (choice && state.rentAsk === model.id && choice.where === "local") fitPane.push(rentAskHtml(choice, plan));
  fitPane.push(`<div class="fit-card">
    <div class="fit-size">${esc(sizeText)}</div>
    <div class="fit-body">
      <p class="fit-line ${plan.fit.level}">${esc(fitLine)}</p>
      <p class="fit-speed"><span class="pill makes">${esc(makesOf(model).text)}</span><span class="fit-word">${speedText}</span></p>
      <p class="muted small fit-file" title="${esc(fileText)}">${esc(fileText)}</p>
    </div>
  </div>`);
  if (onMachine) fitPane.push(`<p class="muted small">Runs on your rented GPU; your browser talks to the machine directly and nothing passes through ${state.hosted ? "this site" : "the app"}.</p>`);
  if (plan.fit.level === "no") fitPane.push(`<div class="notice warn">${state.hosted ? "Larger than a typical laptop has to spare." : "Larger than this computer has to spare; it may load slowly or not at all."}${choice && !choice.rented ? " A rented GPU holds it: pick On a rented GPU above." : choice ? " Pick On a rented GPU above." : ""}</div>`);
  fitPane.push(`<div class="actions pane-actions"><button class="primary" id="pane-next" data-pane="${ready && hasTry ? "use" : "setup"}">${ready && hasTry ? "Use it" : "Try model"}</button></div>`);
  parts.push(`<section class="pane" data-pane="fit">${fitPane.join("")}</section>`);

  // Set up: one step on show at a time: the first one not done, with the
  // done ones as a line each above it. Later steps wait until it is done,
  // and an optional one is offered where it is used (the clip window's
  // reference pictures), shown here only while it runs.
  const setupPane = [];
  const current = plan.steps.findIndex((s) => !s.done && !s.optional);
  // On the site nothing runs, so the steps are instructions and all of them show; in the app one is on show at a time.
  const waiting = (s, i) => !onSite && !s.running && (s.optional || (current >= 0 && i > current));
  const later = plan.steps.filter((s, i) => waiting(s, i) && !s.optional).length;
  const stepsHtml = `<ol class="steps${onSite ? " manual" : ""}" id="steps">${plan.steps.map((s, i) => stepHtml(s, i, waiting(s, i))).join("")}${later ? `<li class="steps-later muted small">Then ${later} more step${later === 1 ? "" : "s"}, shown when this one is done.</li>` : ""}</ol>`;
  if (onSite) {
    // Two ways, neither pushed over the other: HuggingFound on this device
    // does every step itself, or a GPU rented by the hour does the work.
    setupPane.push(`<div class="setup-ways">
      ${choice?.gpuOnly ? "" : `<div class="way">
        <b>Download to your device</b>
        <span class="muted">HuggingFound installs the runner and the model on your computer and runs every step itself. Once it is there you use the model right here, in this window.</span>
        <div class="actions"><button class="primary" id="way-device">Install on this device</button></div>
        <div class="device-box" id="device-box" hidden>
          <p>This runs through HuggingFound's own app on your computer, free and open source. Paste these three lines into a terminal once; it then opens this page from your machine and does the steps at a click.</p>
          <code>git clone https://github.com/hungateJoseph/huggingfound.git
cd huggingfound
npm install
npm start</code>
        </div>
      </div>`}
      ${choice && !choice.gpuOnly ? `<div class="way">
        <b>Run on a rented GPU</b>
        <span class="muted">Recommended for larger models. HuggingFound rents the GPU by the hour, sets the model up on it and runs it, and you use it right here. The rental, the set-up and the use all happen through HuggingFound.</span>
        <div class="actions"><button class="primary" id="way-rented">Rent a GPU</button></div>
      </div>` : ""}
    </div>`);
  } else {
    setupPane.push(stepsHtml);
  }
  queueMicrotask(() => {
    for (const [i, s] of plan.steps.entries()) if (s.running && $(`#steps .step[data-index="${i}"]`)) followStep(model, plan, i, s.running);
  });
  if (hasTry && ready) setupPane.push(`<div class="actions pane-actions"><button class="primary" data-pane="use">Use it</button></div>`);
  parts.push(`<section class="pane" data-pane="setup">${setupPane.join("")}</section>`);

  // A model already on the machine opens on Use, so the page's warning is said there too.
  if (hasTry) parts.push(`<section class="pane" data-pane="use">${cautionHtml(plan)}<div class="try" id="try"></div></section>`);
  parts.push(`<section class="pane" data-pane="say"><div class="voices" id="voices"><h3>What people say</h3><p class="muted small">Reading the model card and the community discussions</p></div></section>`);
  body.innerHTML = parts.join("");
  loadVoices(model).catch((err) => {
    const box = $("#voices");
    if (box) box.innerHTML = `<h3>What people say</h3><p class="muted small">Could not read the discussions: ${esc(err.message)}</p>`;
  });

  for (const btn of body.querySelectorAll(".go")) {
    btn.addEventListener("click", () => runStep(model, plan, Number(btn.dataset.index)));
  }
  startAfterRent(model, plan, choice);
  for (const btn of body.querySelectorAll("[data-where]")) btn.addEventListener("click", () => chooseWhere(model.id, btn.dataset.where));
  body.querySelector("#way-rented")?.addEventListener("click", () => {
    state.pane.set(model.id, "fit");
    chooseWhere(model.id, "rented");
  });
  body.querySelector("#way-device")?.addEventListener("click", () => {
    const box = body.querySelector("#device-box");
    box.hidden = !box.hidden;
  });
  for (const btn of body.querySelectorAll("[data-pane]:not(.pane)")) btn.addEventListener("click", () => showPane(model.id, btn.dataset.pane, true));
  wireRentAsk(body, model, choice);
  wireInstead(body);
  renderTry(model, plan);
  // Which screen: a step running or just finished keeps Set up, a model
  // ready to use opens on Use, and a model opened for the first time on Fit.
  const was = state.pane.get(model.id);
  showPane(model.id, was === "setup" && ready && hasTry && !running ? "use" : was ?? (running ? "setup" : ready && hasTry ? "use" : "fit"));
}

// The screen on show for each model this session, and the all-at-once
// choice kept in this browser.
state.pane = new Map();
// One screen at a time, always; the column layout stays only as a switch
// for the browser scan, under a key nothing on the page sets.
function panesAll() {
  try {
    return localStorage.getItem("hf:panes") === "all";
  } catch {
    return false;
  }
}
function showPane(id, name, asked = false) {
  const body = $("#modal-body");
  if (!body.querySelector(`.pane[data-pane="${name}"]`)) name = "fit";
  state.pane.set(id, name);
  body.classList.toggle("staged", !panesAll());
  for (const pane of body.querySelectorAll(".pane")) pane.classList.toggle("on", pane.dataset.pane === name);
  for (const tab of body.querySelectorAll(".pane-tab")) tab.classList.toggle("on", tab.dataset.pane === name);
  if (!asked) return;
  if (panesAll()) body.querySelector(`.pane[data-pane="${name}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  else $("#modal").scrollTop = 0;
}

// How big it is and whether it fits, in one sentence for this machine.
function fitSentence(plan, choice) {
  const level = plan.fit.level;
  if (level === "unknown") return "Size known after a scan.";
  if (plan.remote) return { good: "Fits your rented GPU.", tight: "Fits your rented GPU, just.", no: "Too big for your rented GPU." }[level];
  if (state.hosted) return { good: "Runs on a 16 GB laptop.", tight: "Runs on a 16 GB laptop with other apps closed.", no: "Needs 32 GB of memory or a big GPU." }[level];
  const here = /mac/i.test(state.machine?.os ?? "") ? "this Mac" : "this computer";
  return { good: `Fits ${here} with room to spare.`, tight: `Fits ${here} if other apps are closed.`, no: `Too big for ${here}.` }[level];
}
