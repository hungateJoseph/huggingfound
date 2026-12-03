// HuggingFound's page, part 9 of 21: improving an answer or a picture, and how replies are drawn.

// ---- improving an output ------------------------------------------------------
// An answer or a picture can be handed on with a request for a change: to
// Claude, or to another model HuggingFound runs. Claude revises text itself
// and, for a picture, writes the edit for an image model that paints over
// it; another chat model revises text; another image model repaints. The
// chain of hands is kept with the result. This is how a model that cannot
// do something passes its work to one that can.

function textHelpers(current) {
  const out = [];
  if (claudeAvailable()) out.push({ id: "claude", label: "Claude (revises the answer)" });
  for (const m of state.runners?.ollama?.models ?? []) if (m !== current) out.push({ id: `model:${m}`, label: `${m}, another model on ${state.plan?.remote ? "the rented GPU" : "this computer"}` });
  return out;
}

// Image models downloaded here, for repainting a picture (img2img). Only
// this computer has them; a rented GPU runs chat models.
function downloadedImageModels() {
  if (state.hosted) return [];
  const sd = new Set([...(state.models ?? []), ...(state.picks ?? [])].filter((m) => (m.runner?.id ?? m.runner) === "sd").map((m) => m.id));
  return (state.runners?.models ?? [])
    .map((key) => {
      const parts = key.split("/");
      return { repo: parts.slice(0, 2).join("/"), file: parts.slice(2).join("/") };
    })
    .filter((f) => sd.has(f.repo) && /\.(safetensors|gguf|ckpt)$/i.test(f.file) && !f.file.includes("/"));
}

function imageHelpers(context = {}) {
  const out = [];
  if (claudeAvailable()) out.push({ id: "claude", label: "Claude (looks at it and writes the edit for an image model)" });
  if (context.agent) out.push({ id: `agent:${context.repo}|${context.modelFile}`, label: `${context.modelFile} on the rented GPU (paints over it)` });
  else for (const f of downloadedImageModels()) out.push({ id: `image:${f.repo}|${f.file}`, label: `${f.file} (paints over it)` });
  return out;
}

// Adds one control after `anchor`: "Improve or check". Its first choice is
// Claude checking the output (pointing out mistakes, changing nothing); the
// others revise it. `context()` gives what a helper needs; `check` holds
// what the check sends and what to do with it; `onUse(text, by, request)`
// takes a revised answer; `onImage(file, by, request)` an edited picture.
// `memo` (a chat answer) keeps what this control is doing and has done, so
// a window opened again shows it as it stands, still moving while it runs;
// `persist` saves the conversation once it has finished.
const improveDraws = new WeakMap();
function addImprove(anchor, { kind, current, context, check = null, onUse = null, onImage = null, memo = null, persist = () => {} }) {
  const helpers = kind === "text" ? textHelpers(current) : imageHelpers(context());
  if (check && claudeAvailable()) helpers.unshift({ id: "claude-check", label: kind === "text" ? "Claude checks it (points out mistakes, changes nothing)" : "Claude checks it (how well it matches, what to ask for instead)" });
  const wrap = document.createElement("div");
  wrap.className = "improve-wrap";
  const choices = helpers.length ? helpers.map((h) => `<option value="${esc(h.id)}">${esc(h.label)}</option>`).join("") : `<option value="">${state.hosted ? "Sign in and save an Anthropic key, or download another model, to have someone look at this" : kind === "text" ? "Add an Anthropic key in Settings, or download a second chat model, to have someone look at this" : "Add an Anthropic key in Settings, or download an image model, to have someone look at this"}</option>`;
  wrap.innerHTML = `<button class="ghost improve-go">${check ? "Improve or check" : "Improve this"}</button>
    <div class="improve" hidden>
      <div class="row"><label class="muted small">Done by</label><select class="improve-by" ${helpers.length ? "" : "disabled"}>${choices}</select><button class="primary improve-run" ${helpers.length ? "" : "disabled"}>Go</button></div>
      <textarea class="improve-request" rows="2" placeholder="${kind === "text" ? "What should change? For example: make it shorter, fix the loop, answer in French" : "What should change? For example: make the sky darker, remove the second person, turn it into a watercolour"}"></textarea>
    </div>
    <div class="review" hidden><div class="review-head"></div><div class="review-body"></div><div class="review-foot muted small"></div></div>`;
  anchor.after(wrap);
  const form = wrap.querySelector(".improve");
  const btn = wrap.querySelector(".improve-go");
  const box = wrap.querySelector(".review");
  const head = wrap.querySelector(".review-head");
  const body = wrap.querySelector(".review-body");
  const foot = wrap.querySelector(".review-foot");
  const select = wrap.querySelector(".improve-by");
  const request = wrap.querySelector(".improve-request");
  const scroller = wrap.closest(".messages");
  // For a check the request is optional: what to pay attention to.
  const syncPlaceholder = () => {
    if (select.value === "claude-check") request.placeholder = "Anything to look at in particular? (optional)";
  };
  select.addEventListener("change", syncPlaceholder);
  syncPlaceholder();
  // Drawn from what the answer keeps: the newest window is the one drawn.
  const runBtn = wrap.querySelector(".improve-run");
  const drawKept = () => {
    const st = memo?.improve;
    if (!st || !wrap.isConnected) return;
    box.hidden = false;
    head.textContent = st.head;
    body.textContent = st.body;
    foot.textContent = st.foot;
    runBtn.disabled = st.status === "running";
    if (st.status === "done" && st.useText && onUse) foot.prepend(useButton("Use this as the answer", () => onUse(st.useText, st.useBy, st.request)));
  };
  if (memo) improveDraws.set(memo, drawKept);
  if (memo?.improve) drawKept();
  else if (check?.saved) {
    box.hidden = false;
    head.textContent = "Claude's check";
    body.textContent = check.saved;
    foot.textContent = "Checked earlier by Claude.";
  }
  btn.addEventListener("click", () => {
    form.hidden = !form.hidden;
    if (!form.hidden) request.focus();
  });
  wrap.querySelector(".improve-run").addEventListener("click", async () => {
    const ask = request.value.trim();
    const by = select.value;
    if (!by || (by !== "claude-check" && !ask)) {
      request.focus();
      return;
    }
    const run = wrap.querySelector(".improve-run");
    run.disabled = true;
    box.hidden = false;
    body.textContent = "";
    foot.innerHTML = "";
    // What this run writes here is copied onto the answer as it goes, and
    // into a window opened again meanwhile.
    const st = memo ? (memo.improve = { status: "running", by, request: ask, head: "", body: "", foot: "" }) : null;
    const sync = () => {
      if (!st) return;
      Object.assign(st, { head: head.textContent, body: body.textContent, foot: foot.textContent });
      const draw = improveDraws.get(memo);
      if (draw && draw !== drawKept) draw();
    };
    const syncing = st ? setInterval(sync, 300) : null;
    try {
      if (by === "claude-check") await checkWithClaude({ ...check, focus: ask, head, body, foot, scroller });
      else if (by === "claude") await improveWithClaude({ kind, request: ask, context: context(), head, body, foot, onUse, onImage });
      else if (by.startsWith("model:")) await improveWithModel({ model: by.slice(6), request: ask, context: context(), head, body, foot, onUse });
      else if (by.startsWith("image:") || by.startsWith("agent:")) {
        const [repo, file] = by.slice(6).split("|");
        await repaint({ repo, file, request: ask, context: context(), prompt: `${context().prompt}, ${ask}`, negative: context().negative, strength: 0.55, head, body, foot, onImage });
      }
    } catch (err) {
      foot.textContent = `This did not finish: ${err.message}`;
      if (st) st.failed = true;
    } finally {
      run.disabled = false;
      if (st) {
        clearInterval(syncing);
        sync();
        st.status = st.failed ? "failed" : "done";
        delete st.failed;
        // A revision can be taken as the answer from a window opened later too.
        if (st.status === "done" && kind === "text" && by !== "claude-check" && body.textContent.trim()) Object.assign(st, { useText: body.textContent.trim(), useBy: by === "claude" ? "Claude" : by.slice(6) });
        persist();
        const draw = improveDraws.get(memo);
        if (draw && draw !== drawKept) draw();
      }
    }
  });
  return wrap;
}

// Reads a streamed NDJSON reply line by line.
async function readLines(res, onLine) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) if (line.trim()) onLine(JSON.parse(line));
  }
}

function useButton(label, onClick) {
  const b = document.createElement("button");
  b.className = "ghost";
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

// Claude's check: the output goes to Claude with the person's own key, and
// the review streams in. Nothing is sent until the person asks.
async function checkWithClaude({ sent, payload, focus = "", onDone = null, after = null, head, body, foot, scroller = null }) {
  const creds = state.hosted ? hostedCredentials() ?? (state.claudeHosted?.saved ? {} : null) : {};
  if (state.hosted && !creds) throw new Error(`This needs an Anthropic API key: ${state.user ? "save one in Settings" : "sign in and save one in Settings"}, or enter one in the Check an answer panel.`);
  head.textContent = "Claude's check";
  foot.textContent = `Sent to Anthropic: ${sent}.`;
  const res = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json", ...creds }, body: JSON.stringify({ ...(await payload()), ...(focus ? { focus } : {}) }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  let text = "";
  let end = null;
  await readLines(res, (j) => {
    if (j.error) throw new Error(j.error);
    if (j.text) {
      const stick = scroller ? nearBottom(scroller) : false;
      text += j.text;
      body.textContent = text;
      if (stick) scroller.scrollTop = scroller.scrollHeight;
    }
    if (j.done) end = j;
  });
  if (end?.declined) {
    body.textContent = "";
    foot.textContent = end.note || "Claude declined to review this.";
    return;
  }
  foot.textContent = `Checked by ${end?.model ?? "Claude"}. ${end?.note ? end.note + " " : ""}Sent to Anthropic: ${sent}.`;
  if (text) {
    onDone?.(text);
    after?.(text, foot);
  }
}

async function improveWithClaude({ kind, request, context, head, body, foot, onUse, onImage }) {
  const creds = state.hosted ? hostedCredentials() ?? {} : {};
  head.textContent = kind === "text" ? "Claude's revision" : "Claude's edit, for an image model";
  foot.textContent = `Sent to Anthropic: ${kind === "text" ? "your question, the answer and your request" : "the picture, its description and your request"}.`;
  const payload = kind === "text" ? { kind: "text", mode: "edit", request, model: context.model, question: context.question, answer: context.answer, system: context.system } : { kind: "image", mode: "edit", request, model: context.model, file: context.file, prompt: context.prompt, negative: context.negative };
  const res = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json", ...creds }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  let text = "";
  let end = null;
  await readLines(res, (j) => {
    if (j.error) throw new Error(j.error);
    if (j.text) {
      text += j.text;
      body.textContent = text;
    }
    if (j.done) end = j;
  });
  if (end?.declined) {
    body.textContent = "";
    foot.textContent = end.note || "Claude declined.";
    return;
  }
  foot.textContent = `By ${end?.model ?? "Claude"}. ${end?.note ?? ""}`.trim();
  if (kind === "text" && onUse && text.trim()) {
    foot.prepend(useButton("Use this as the answer", () => onUse(text.trim(), "Claude", request)));
    return;
  }
  if (kind === "image") {
    const description = /^Description:\s*(.+)$/m.exec(text)?.[1]?.trim();
    const avoid = /^Avoid:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? "";
    const keep = Number(/^Keep:\s*(\d+)/m.exec(text)?.[1]);
    if (!description) return;
    const strength = Number.isFinite(keep) ? Math.min(0.9, Math.max(0.1, 1 - keep / 100)) : 0.55;
    const models = context.agent ? [{ repo: context.repo, file: context.modelFile }] : downloadedImageModels();
    for (const f of models) {
      foot.prepend(useButton(`Edit with ${f.file}${context.agent ? " on the rented GPU" : ""}`, () => repaint({ repo: f.repo, file: f.file, request, context, prompt: description, negative: avoid, strength, head, body, foot, onImage, planned: true })));
    }
    foot.prepend(useButton("Use this description for a new picture", () => {
      if ($("#image-prompt")) $("#image-prompt").value = description;
      if ($("#image-negative") && avoid) $("#image-negative").value = avoid;
      $("#image-prompt")?.focus();
    }));
    if (!models.length) foot.append(" No image model is downloaded here to do the edit; the description above works for a new picture.");
  }
}

// Another chat model revises the answer: the same chat call, with the
// first model's answer and the request laid out for it.
async function improveWithModel({ model, request, context, head, body, foot, onUse }) {
  head.textContent = `${model}'s revision`;
  foot.textContent = `${model} is working`;
  const messages = [
    { role: "system", content: "You revise answers written by another assistant. The user shows their original request, the answer they got, and what should change. Make that change, keep everything else, and reply with only the revised answer, complete and ready to use in place of the old one. No preamble or commentary." },
    { role: "user", content: `My request was:\n\n${context.question || "(not kept)"}\n\nThe answer I got:\n\n${context.answer}\n\nChange this: ${request}\n\nReply with only the revised answer.` },
  ];
  const res = await chatRequest({ model, messages });
  if (!res.ok) throw new Error(`Ollama replied HTTP ${res.status}. Is ${model} downloaded?`);
  let text = "";
  await readLines(res, (j) => {
    if (j.error) throw new Error(j.error);
    text += j.message?.content ?? "";
    body.textContent = text;
  });
  foot.textContent = `By ${model}.`;
  if (onUse && text.trim()) foot.prepend(useButton("Use this as the answer", () => onUse(text.trim(), model, request)));
}

// An image model paints over the picture from a description (img2img),
// on this computer, and the result lands under the original.
async function repaint({ repo, file, request, context, prompt, negative, strength, head, body, foot, onImage, planned = false }) {
  head.textContent = `Edited by ${file}`;
  body.textContent = "";
  const log = document.createElement("pre");
  log.className = "log";
  body.appendChild(log);
  foot.textContent = planned ? `Painting over the picture from Claude's description, keeping about ${Math.round((1 - strength) * 100)}% of it.` : "Painting over the picture.";
  if (context.agent) {
    const image = await agentPicture(context.agent, { repo, file, prompt, negative, quality: state.plan?.qualities?.default, init: context.data, strength }, (line) => {
      log.textContent += line + "\n";
      log.scrollTop = log.scrollHeight;
    });
    foot.textContent = `By ${file}, on the rented GPU.`;
    onImage?.(null, file, request, { prompt, negative, planned, data: image });
    return;
  }
  const { id } = await api.post("/api/run", { kind: "edit-image", args: { repo, file, init: context.file, prompt, negative, strength, quality: "default" } });
  const result = await follow(id, (line) => {
    log.textContent += line + "\n";
    log.scrollTop = log.scrollHeight;
  });
  if (result.status !== "done" || !result.result) throw new Error("the edit did not finish");
  foot.textContent = `By ${file}.`;
  onImage?.(result.result, file, request, { prompt, negative, planned });
}

// Whether a message asks for a picture rather than words.
function asksForPicture(text) {
  return /\b(generate|create|make|draw|paint|render|show|give|send|produce|design|sketch)\b[^.?!]{0,40}\b(image|images|picture|pictures|photo|photos|photograph|drawing|painting|illustration|artwork|logo|wallpaper|portrait|selfie|meme|icon)\b/i.test(text) || /\b(image|picture|photo) of\b/i.test(text) || /\b(draw|paint|sketch) (me|a|an|the)\b/i.test(text);
}

function addMsg(role, text) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  if (role === "assistant") renderRich(el, text);
  else el.textContent = text;
  $("#messages").appendChild(el);
  $("#messages").scrollTop = $("#messages").scrollHeight;
  return el;
}

// A model's answer may carry pictures: a Markdown image, or a bare address
// ending in an image type. Those show as the picture itself, with the
// alt text as its caption; everything else stays plain text. Only the
// browser fetches the picture, from wherever the model pointed.
const IMAGE_MD = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
const IMAGE_URL = /https?:\/\/[^\s<>"')]+?\.(?:png|jpe?g|webp|gif)(?:\?[^\s<>"')]*)?/gi;
function renderRich(el, text) {
  el.textContent = "";
  const pieces = [];
  let last = 0;
  for (const m of String(text).matchAll(IMAGE_MD)) {
    pieces.push({ text: text.slice(last, m.index) });
    pieces.push({ url: m[2], alt: m[1] });
    last = m.index + m[0].length;
  }
  pieces.push({ text: text.slice(last) });
  for (const piece of pieces) {
    if (piece.url) {
      el.appendChild(pictureLink(piece.url, piece.alt));
      continue;
    }
    let from = 0;
    for (const m of piece.text.matchAll(IMAGE_URL)) {
      el.appendChild(document.createTextNode(piece.text.slice(from, m.index)));
      el.appendChild(pictureLink(m[0], ""));
      from = m.index + m[0].length;
    }
    el.appendChild(document.createTextNode(piece.text.slice(from)));
  }
}

function pictureLink(url, alt) {
  const a = document.createElement("a");
  a.className = "msg-image";
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const img = document.createElement("img");
  img.src = url;
  img.alt = alt;
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  // A picture that will not load falls back to the address it came from.
  img.addEventListener("error", () => {
    a.textContent = url;
  });
  a.appendChild(img);
  if (alt) {
    const cap = document.createElement("span");
    cap.className = "caption";
    cap.textContent = alt;
    a.appendChild(cap);
  }
  return a;
}
