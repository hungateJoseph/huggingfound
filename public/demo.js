// The demo: three things to try, three free models for each, and one box to
// talk to the one you pick, all in this browser tab. Chat models run through
// WebLLM, pictures through ONNX Runtime Web and Transformers.js, every one
// of them on WebGPU. The full site is one link away for everything else.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const WEBLLM = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.87/lib/index.js";

const GLYPHS = {
  coding: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>',
  writing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3zM13.5 6.5l3 3"/></svg>',
  images: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>',
};

// Three uses, three models each: a quick one, a better one, and the
// strongest that still fits a tab. One in each row can also be set up on the
// person's own computer by the full app, which is what the site is for.
const KINDS = [
  {
    key: "coding",
    name: "Coding",
    line: "Write, fix and explain code.",
    system: "You are a concise, expert programming assistant. Answer with working code in fenced code blocks and a short explanation. Do not pad your answers.",
    placeholder: "Ask for code, or paste some to fix",
    starters: ["Write a Python function that checks whether a string is a palindrome", "Explain what this regex does: ^\\d{3}-\\d{4}$", "Fix this: for i in range(10) print(i)"],
    models: [
      { key: "qwen-coder-1-5b", name: "Qwen2.5-Coder 1.5B", by: "Alibaba", why: "Quick answers, small fixes and explanations.", size: "1.0 GB", speed: "Fastest", engine: "chat", mlc: ["Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC", "Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC"] },
      { key: "qwen-coder-3b", name: "Qwen2.5-Coder 3B", by: "Alibaba", why: "Writes whole functions and longer answers with fewer slips.", size: "1.9 GB", speed: "Fast", engine: "chat", mlc: ["Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC", "Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC"] },
      { key: "qwen-coder-7b", name: "Qwen2.5-Coder 7B", by: "Alibaba", why: "The strongest of the three. In a tab it needs a computer with 16 GB of memory; on your own computer it runs through Ollama.", size: "4.6 GB", speed: "Slower", engine: "chat", best: true, mlc: ["Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC", "Qwen2.5-Coder-7B-Instruct-q4f32_1-MLC"], download: { q: "Qwen2.5-Coder-7B-Instruct", size: "4.7 GB" } },
    ],
  },
  {
    key: "writing",
    name: "Writing",
    line: "Draft, rewrite and summarize text.",
    system: "You are a clear, friendly writing assistant. Keep answers short unless asked for length. Do not explain what you are about to do; just do it.",
    placeholder: "Ask for a draft, or paste text to rewrite",
    starters: ["Write a two-sentence product description for a reusable water bottle", "Rewrite this to sound friendlier: Your request has been denied.", "Give me three subject lines for a newsletter about local hiking trails"],
    models: [
      { key: "gemma3-1b", name: "Gemma 3 1B", by: "Google", why: "The smallest here. Quick, plain prose.", size: "0.7 GB", speed: "Fastest", engine: "chat", mlc: ["gemma3-1b-it-q4f16_1-MLC"] },
      { key: "qwen3-5-2b", name: "Qwen3.5 2B", by: "Alibaba", why: "The newest of the three. Good at rewriting and summaries.", size: "2.2 GB", speed: "Fast", engine: "chat", mlc: ["Qwen3.5-2B-q4f16_1-MLC", "Qwen3.5-2B-q4f32_1-MLC"] },
      { key: "llama-3-2-3b", name: "Llama 3.2 3B", by: "Meta", why: "The most natural writer of the three. Also runs on your own computer through Ollama.", size: "2.3 GB", speed: "Fast", engine: "chat", best: true, mlc: ["Llama-3.2-3B-Instruct-q4f16_1-MLC", "Llama-3.2-3B-Instruct-q4f32_1-MLC"], download: { q: "Llama-3.2-3B-Instruct", size: "2.0 GB" } },
    ],
  },
  {
    key: "images",
    name: "Images",
    line: "Make a picture from a description.",
    placeholder: "Describe a picture",
    starters: ["a lighthouse at dusk, oil painting", "a red fox in fresh snow, photo", "a cozy cabin in the woods, watercolor"],
    models: [
      { key: "sd-turbo", name: "SD-Turbo", by: "Stability AI", why: "One step: a 512 pixel picture in a second or two once loaded.", size: "2.5 GB", speed: "Fastest", engine: "sdturbo" },
      { key: "janus-pro-1b", name: "Janus-Pro 1B", by: "DeepSeek", why: "A language model that draws, one image token at a time. Slower, and a different look.", size: "2.4 GB", speed: "Slower", engine: "janus" },
      { key: "sdxl-lightning", name: "SDXL-Lightning", by: "ByteDance", why: "Four steps at 1024 pixels. Too big for a browser tab; HuggingFound sets it up on your computer, no GPU card needed.", size: "6.9 GB", speed: "Fast on a laptop", engine: null, best: true, download: { q: "SDXL-Lightning", size: "6.9 GB" } },
    ],
  },
];

const state = { kind: null, model: null, gpu: null, engine: null, worker: null, messages: [], busy: false, shots: 0, loadedKey: null };

// Which graphics path this browser has: WebGPU with 16-bit floats, WebGPU
// without them, or none. The model files are picked to match.
async function probeGpu() {
  if (!navigator.gpu) return { ok: false, f16: false };
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { ok: false, f16: false };
    return { ok: true, f16: adapter.features.has("shader-f16") };
  } catch {
    return { ok: false, f16: false };
  }
}

function go(kindKey, modelKey) {
  const hash = kindKey ? `#${kindKey}${modelKey ? `/${modelKey}` : ""}` : "";
  if (location.hash !== hash) history.pushState(null, "", `${location.pathname}${hash}`);
  render();
}

function fromHash() {
  const [k, m] = location.hash.replace(/^#/, "").split("/");
  state.kind = KINDS.find((x) => x.key === k) ?? null;
  state.model = state.kind?.models.find((x) => x.key === m && x.engine) ?? null;
}

function render() {
  fromHash();
  $("#step-kind").hidden = Boolean(state.kind);
  $("#step-model").hidden = !state.kind || Boolean(state.model);
  $("#step-run").hidden = !state.model;
  renderCrumbs();
  if (!state.kind) {
    document.title = "Try a model in your browser · HuggingFound";
    stopEngine();
  } else if (!state.model) {
    document.title = `${state.kind.name} · Try a model · HuggingFound`;
    renderModels();
    stopEngine();
  } else {
    document.title = `${state.model.name} · Try a model · HuggingFound`;
    renderRun();
  }
}

function renderCrumbs() {
  const c = $("#crumbs");
  const parts = [`<button type="button" data-go="">Start</button>`];
  if (state.kind) parts.push(`<span class="sep">/</span>`, state.model ? `<button type="button" data-go="${state.kind.key}">${esc(state.kind.name)}</button>` : `<span class="here">${esc(state.kind.name)}</span>`);
  if (state.model) parts.push(`<span class="sep">/</span>`, `<span class="here">${esc(state.model.name)}</span>`);
  c.innerHTML = parts.join("");
  for (const b of c.querySelectorAll("[data-go]")) b.addEventListener("click", () => go(b.dataset.go || null));
}

function renderKinds() {
  $("#kinds").innerHTML = KINDS.map((k) => `<button type="button" class="pick" data-kind="${k.key}"><span class="glyph">${GLYPHS[k.key]}</span><h3>${esc(k.name)}</h3><span class="t-why">${esc(k.line)}</span><span class="meta"><span class="tag">3 models</span></span></button>`).join("");
  for (const b of $("#kinds").querySelectorAll("[data-kind]")) b.addEventListener("click", () => go(b.dataset.kind));
}

function downloadHref(m) {
  return `/?q=${encodeURIComponent(m.download.q)}`;
}

function renderModels() {
  const k = state.kind;
  const gpu = state.gpu;
  $("#models").innerHTML = k.models.map((m) => {
    const canRun = Boolean(m.engine) && gpu?.ok && (gpu.f16 || !m.mlc || m.mlc.length > 1);
    const tags = [`<span class="tag">${esc(m.size)}</span>`, `<span class="tag fast">${esc(m.speed)}</span>`];
    if (m.engine) tags.push(`<span class="tag here">In this browser</span>`);
    if (m.download) tags.push(`<span class="tag down">On your computer</span>`);
    const ways = [];
    if (m.engine) ways.push(`<button type="button" data-run="${m.key}" ${canRun ? "" : "disabled"}>Try it here</button>`);
    if (m.download) ways.push(`<a class="down" href="${downloadHref(m)}">${m.engine ? "Or set it up on your computer" : "Set it up on your computer"}</a>`);
    const note = m.engine && !canRun ? `<span class="t-why">${gpu?.ok ? "This one needs 16-bit floats, which this graphics chip does not have." : "Needs WebGPU: Chrome, Edge, or Safari 26 and newer."}</span>` : "";
    return `<div class="pick plain" data-model="${m.key}">${m.best ? `<span class="best">Strongest</span>` : ""}<h3>${esc(m.name)}</h3><p class="by">by ${esc(m.by)}</p><span class="t-why">${esc(m.why)}</span>${note}<span class="meta">${tags.join("")}</span><span class="ways">${ways.join("")}</span></div>`;
  }).join("");
  for (const b of $("#models").querySelectorAll("[data-run]")) b.addEventListener("click", () => go(k.key, b.dataset.run));
}

// The run step: a loading bar while the model comes down and is prepared,
// then the chat box or the picture box.
function renderRun() {
  const m = state.model;
  const k = state.kind;
  $("#run-title").textContent = m.name;
  $("#run-sub").textContent = `${m.why} ${m.size}, by ${m.by}. Runs in this tab on your graphics chip; nothing you type leaves this browser.`;
  const dl = $("#run-download");
  dl.hidden = !m.download;
  if (m.download) dl.href = downloadHref(m);
  const isChat = m.engine === "chat";
  $("#chat").hidden = true;
  $("#images").hidden = true;
  $("#run-reset").hidden = true;
  $("#run-error").hidden = true;
  if (state.loadedKey === m.key && state.engine) {
    $("#loading").hidden = true;
    (isChat ? $("#chat") : $("#images")).hidden = false;
    $("#run-reset").hidden = !isChat;
    return;
  }
  stopEngine();
  state.messages = [];
  $("#messages").innerHTML = "";
  $("#gallery").innerHTML = "";
  $("#chat-stats").textContent = "";
  $("#starters").innerHTML = k.starters.map((s) => `<button type="button">${esc(s)}</button>`).join("");
  $("#draw-starters").innerHTML = k.starters.map((s) => `<button type="button">${esc(s)}</button>`).join("");
  $("#ask-text").placeholder = k.placeholder;
  $("#draw-text").placeholder = k.placeholder;
  $("#loading").hidden = false;
  progress(0, "Starting", "The model is fetched from Hugging Face once and kept in this browser; later visits skip the download.");
  (isChat ? loadChat(m) : loadImages(m)).then(() => {
    if (state.model !== m) return;
    state.loadedKey = m.key;
    $("#loading").hidden = true;
    (isChat ? $("#chat") : $("#images")).hidden = false;
    $("#run-reset").hidden = !isChat;
    (isChat ? $("#ask-text") : $("#draw-text")).focus();
  }).catch((err) => {
    if (state.model !== m) return;
    $("#loading").hidden = true;
    fail(err);
  });
}

function progress(pct, text, note) {
  $("#loading-text").textContent = text;
  $("#loading-pct").textContent = pct > 0 ? `${Math.min(100, Math.round(pct))}%` : "";
  $("#loading-fill").style.width = `${Math.max(0, Math.min(100, pct))}%`;
  if (note !== undefined) $("#loading-note").textContent = note;
}

function fail(err) {
  const box = $("#run-error");
  const m = String(err?.message || err);
  box.innerHTML = `${esc(m)} <a href="#${state.kind?.key ?? ""}">Pick another model</a>${state.model?.download ? `, or <a href="${downloadHref(state.model)}">set this one up on your computer</a>` : ""}.`;
  box.hidden = false;
}

function stopEngine() {
  if (state.engine?.interruptGenerate) { try { state.engine.interruptGenerate(); } catch { /* already idle */ } }
  if (state.worker) { try { state.worker.terminate(); } catch { /* gone */ } }
  state.engine = null;
  state.worker = null;
  state.loadedKey = null;
  state.busy = false;
}

// Chat: WebLLM in a worker, the OpenAI-shaped API streamed into the page.
async function loadChat(m) {
  const { CreateWebWorkerMLCEngine } = await import(WEBLLM);
  const id = state.gpu.f16 ? m.mlc[0] : m.mlc[1] ?? m.mlc[0];
  const worker = new Worker("demo-chat-worker.js", { type: "module" });
  state.worker = worker;
  const engine = await CreateWebWorkerMLCEngine(worker, id, {
    initProgressCallback: (p) => {
      if (state.worker !== worker) return;
      const text = p.text || "";
      const fetching = /fetch/i.test(text);
      const m2 = text.match(/\[(\d+)\/(\d+)\]/);
      const mb = text.match(/(\d+)MB fetched/);
      const cached = /cache/i.test(text) && !fetching;
      progress(Math.max(1, p.progress * 100), fetching ? "Downloading the model" : cached || /Loading/i.test(text) ? "Loading the model from this browser's cache" : /Finish|compil|shader/i.test(text) ? "Preparing it on your graphics chip" : text.slice(0, 60) || "Working", m2 ? `${mb ? `${mb[1]} MB, ` : ""}part ${m2[1]} of ${m2[2]}` : "");
    },
  });
  if (state.worker !== worker) { worker.terminate(); throw new Error("cancelled"); }
  state.engine = engine;
}

function showMessages(streaming) {
  const box = $("#messages");
  box.innerHTML = state.messages.map((msg, i) => {
    const last = i === state.messages.length - 1;
    if (msg.role === "user") return `<div class="t-msg user">${inlineMd(msg.content)}</div>`;
    const open = /<think>/.test(msg.content) && !/<\/think>/.test(msg.content);
    const shown = msg.content.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
    return `<div class="t-msg bot ${open && !shown ? "thinking" : ""}">${md(shown)}${streaming && last ? '<span class="cursor"></span>' : ""}</div>`;
  }).join("");
  box.scrollTop = box.scrollHeight;
}

function inlineMd(text) {
  return esc(text).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
}
function md(text) {
  const parts = text.split("```");
  return parts.map((p, i) => (i % 2 ? `<pre><code>${esc(p.replace(/^[\w+#.-]*\n/, "").replace(/\n$/, ""))}</code></pre>` : inlineMd(p.replace(/^\n+|\n+$/g, "")))).join("");
}

async function ask(text) {
  const engine = state.engine;
  if (!engine || state.busy || !text.trim()) return;
  state.busy = true;
  $("#ask-send").disabled = true;
  $("#ask-stop").hidden = false;
  $("#starters").hidden = true;
  $("#ask-text").value = "";
  state.messages.push({ role: "user", content: text.trim() }, { role: "assistant", content: "" });
  showMessages(true);
  const t0 = performance.now();
  let usage = null;
  try {
    const chunks = await engine.chat.completions.create({
      messages: [{ role: "system", content: state.kind.system }, ...state.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content.replace(/<think>[\s\S]*?<\/think>/g, "").trim() }))],
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.6,
      max_tokens: 700,
      extra_body: { enable_thinking: false },
    });
    for await (const c of chunks) {
      const d = c.choices?.[0]?.delta?.content ?? "";
      if (d) { state.messages.at(-1).content += d; showMessages(true); }
      if (c.usage) usage = c.usage;
    }
    const took = (performance.now() - t0) / 1000;
    const tps = usage?.extra?.decode_tokens_per_s ?? (usage?.completion_tokens ? usage.completion_tokens / took : null);
    $("#chat-stats").textContent = `${usage?.completion_tokens ?? "?"} tokens of answer in ${took.toFixed(1)} s${tps ? `, ${tps.toFixed(0)} tokens a second` : ""}.`;
  } catch (err) {
    if (!/interrupt|abort|cancel/i.test(String(err?.message || err))) {
      state.messages.at(-1).content += `\n\n(The model stopped: ${String(err?.message || err)})`;
    }
  } finally {
    if (!state.messages.at(-1).content.trim()) state.messages.at(-1).content = "(No answer.)";
    showMessages(false);
    state.busy = false;
    $("#ask-send").disabled = false;
    $("#ask-stop").hidden = true;
    $("#ask-text").focus();
  }
}

// Pictures: a worker that holds one of the two image models.
function loadImages(m) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("demo-image-worker.js", { type: "module" });
    state.worker = worker;
    worker.onmessage = ({ data }) => {
      if (state.worker !== worker) return;
      if (data.type === "progress") progress(data.pct, data.text, data.note);
      else if (data.type === "ready") { state.engine = { kind: "images", worker }; $("#draw-note").textContent = m.engine === "sdturbo" ? "One step per picture. The same words and seed draw the same picture." : "About a minute a picture, drawn token by token."; resolve(); }
      else if (data.type === "error" && data.id == null) reject(new Error(data.message));
      else if (data.id != null) onShot(data);
    };
    worker.onerror = (e) => reject(new Error(e.message || "The worker could not start. This browser may block module workers or WebGPU."));
    worker.postMessage({ type: "load", engine: m.engine });
  });
}

const shots = new Map();
function draw(prompt) {
  if (!state.engine || !prompt.trim() || state.busy) return;
  state.busy = true;
  $("#draw-go").disabled = true;
  $("#draw-starters").hidden = true;
  const id = ++state.shots;
  const seed = Math.floor(Math.random() * 2 ** 31);
  const card = document.createElement("div");
  card.className = "shot";
  card.innerHTML = `<div class="frame"><span class="wait">Drawing</span><div class="track"><i></i></div></div><div class="cap"><span title="${esc(prompt)}">${esc(prompt)}</span></div>`;
  $("#gallery").prepend(card);
  shots.set(id, { card, prompt, seed });
  state.worker.postMessage({ type: "generate", id, prompt: prompt.trim(), seed });
}
function onShot(data) {
  const s = shots.get(data.id);
  if (!s) return;
  if (data.type === "step") { s.card.querySelector(".track i").style.width = `${data.pct}%`; return; }
  state.busy = false;
  $("#draw-go").disabled = false;
  if (data.type === "error") {
    s.card.querySelector(".frame").innerHTML = `<span class="wait">${esc(data.message)}</span>`;
    return;
  }
  const url = URL.createObjectURL(data.blob);
  s.card.querySelector(".frame").innerHTML = `<img src="${url}" alt="${esc(s.prompt)}" width="512" height="512">`;
  s.card.querySelector(".cap").insertAdjacentHTML("beforeend", `<a href="${url}" download="huggingfound-${s.seed}.png">Save</a>`);
  s.card.querySelector(".cap span").textContent = `${s.prompt} · ${(data.ms / 1000).toFixed(1)} s`;
}

// Wiring.
$("#ask").addEventListener("submit", (e) => { e.preventDefault(); ask($("#ask-text").value); });
$("#ask-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask($("#ask-text").value); } });
$("#ask-stop").addEventListener("click", () => state.engine?.interruptGenerate?.());
$("#starters").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) ask(b.textContent); });
$("#run-reset").addEventListener("click", () => { if (state.busy) state.engine?.interruptGenerate?.(); state.messages = []; showMessages(false); $("#chat-stats").textContent = ""; $("#starters").hidden = false; state.engine?.resetChat?.(); });
$("#draw").addEventListener("submit", (e) => { e.preventDefault(); draw($("#draw-text").value); });
$("#draw-starters").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { $("#draw-text").value = b.textContent; draw(b.textContent); } });
window.addEventListener("popstate", render);

renderKinds();
state.gpu = await probeGpu();
if (!state.gpu.ok) {
  const g = $("#try-gpu");
  g.innerHTML = "This browser has no WebGPU, which the models here need. Chrome, Edge, and Safari 26 and newer have it. You can still pick a model and set it up on your computer.";
  g.hidden = false;
}
render();
