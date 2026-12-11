// HuggingFound's page: LoRAs and fine-tunes for a video model.

// ---- LoRAs and fine-tunes for a video model -----------------------------
// Optional, per model: LoRAs found on Hugging Face and Civitai for the
// model, added to the machine one by one, then ticked (each at its own
// strength) for the clips made here; and a fine-tuned version of the
// model (DaSiWa's MiniMax-H3, say) used in its transformer's place. What
// was added and ticked is kept in this browser under the model, so the
// window shows the same when it is opened again.
function loraBook(repo) {
  try {
    const b = JSON.parse(localStorage.getItem(`loras:${repo}`) || "null");
    if (b && typeof b === "object") return { items: b.items ?? {}, on: b.on ?? {}, finetune: b.finetune ?? null, found: b.found ?? null };
  } catch {
    // no storage: nothing ticked
  }
  return { items: {}, on: {}, finetune: null, found: null };
}
function saveLoraBook(repo, book) {
  try {
    localStorage.setItem(`loras:${repo}`, JSON.stringify(book));
  } catch {
    // no storage: it lasts as long as the page
  }
}
const loraKey = (repo, file) => `${repo}/${file}`;
// Whether the finder asks Civitai for adult listings too: off unless ticked, kept in this browser.
function loraAdult() {
  if (!state.access?.adult) return false;
  try {
    return localStorage.getItem("lorasAdult") === "1";
  } catch {
    return false;
  }
}
function setLoraAdult(on) {
  try {
    if (on) localStorage.setItem("lorasAdult", "1");
    else localStorage.removeItem("lorasAdult");
  } catch {
    // no storage: it lasts as long as the page
  }
}
// LoRAs and fine-tunes on the machine came with image 25; an older
// machine would make the clip without them, so it is said instead.
const LORA_AGENT = 25;
function loraMachineTooOld() {
  const v = state.rental?.agentVersion;
  return v != null && v < LORA_AGENT ? `This machine runs an older HuggingFound image (version ${v}) that does not take LoRAs or fine-tunes; replace the machine for one on the current image (its models download again).` : "";
}
// What is on the machine of what was added: an add-on's key is "repo/file".
function loraHere(t, key) {
  return (t.addonsHere ?? []).includes(key);
}
function loraSummary(t) {
  const book = loraBook(t.repo);
  const on = Object.keys(book.on).filter((k) => loraHere(t, k) && book.items[k]);
  const ft = book.finetune && loraHere(t, book.finetune) ? book.items[book.finetune] : null;
  const parts = [ft ? `${ft.name}` : "", on.length ? `${on.length} LoRA${on.length === 1 ? "" : "s"} on` : ""].filter(Boolean);
  return { on: parts.length > 0, text: parts.length ? parts.join(", ") : "optional" };
}
// The part of a job the LoRAs and the fine-tune make, and their trigger words.
// `own` is a shot's own choice ({key: strength}) in place of the model's ticks.
function loraJobPart(t, own = null) {
  const book = loraBook(t.repo);
  const loras = [];
  const trigger = [];
  for (const [key, scale] of Object.entries(own ?? book.on)) {
    const item = book.items[key];
    if (!item) continue;
    if (!loraHere(t, key)) throw new Error(`the LoRA ${item.name} is not on the machine any more (a new machine, or removed); add it again under LoRAs, or untick it`);
    loras.push({ repo: item.repo, file: item.file, scale: Number(scale) });
    trigger.push(...(item.trigger ?? []));
  }
  if (loras.length > 4) throw new Error("four LoRAs at most at once; untick some");
  let finetune = null;
  if (book.finetune) {
    const item = book.items[book.finetune];
    if (item && !loraHere(t, book.finetune)) throw new Error(`the fine-tune ${item.name} is not on the machine any more; add it again under LoRAs, or choose the model as published`);
    if (item) finetune = { repo: item.repo, file: item.file };
  }
  if ((loras.length || finetune) && loraMachineTooOld()) throw new Error(loraMachineTooOld());
  return { job: { ...(loras.length ? { loras } : {}), ...(finetune ? { finetune } : {}) }, trigger: [...new Set(trigger)].slice(0, 8) };
}
// Skipping the passes that would barely change anything (TeaCache's
// idea, through diffusers' first-block cache on the machine): a switch
// per model, kept in this browser, which image 26 brought.
const CACHE_AGENT = 26;
const CACHE_THRESHOLD = 0.1;
const CACHE_TIME = 0.65;
function fastPasses(repo) {
  try {
    return localStorage.getItem(`fastPasses:${repo}`) === "1";
  } catch {
    return false;
  }
}
function setFastPasses(repo, on) {
  try {
    if (on) localStorage.setItem(`fastPasses:${repo}`, "1");
    else localStorage.removeItem(`fastPasses:${repo}`);
  } catch {
    // no storage: it lasts as long as the page
  }
}
// Editing a clip came with image 34: a machine from before would make a
// clip from the words alone, saying nothing of the clip.
const CLIP_AGENT = 34;
const CLIP_MAX_SECONDS = 10;
const CLIP_MAX_BYTES = 30 * 1048576;
function clipMachineTooOld() {
  const v = state.rental?.agentVersion;
  return v != null && v < CLIP_AGENT;
}
function clipHelp(t) {
  return t.clip === "instruction" ? `The clip to change: up to ${CLIP_MAX_SECONDS} seconds and ${CLIP_MAX_BYTES / 1048576} MB, MP4 or WebM. Say in the description what to change about it; everything else stays.` : `A clip to repaint from your description, up to ${CLIP_MAX_SECONDS} seconds and ${CLIP_MAX_BYTES / 1048576} MB, MP4 or WebM: its motion and framing stay, its look follows your words to the degree set below.`;
}
// The frames a model draws for a clip of this length (its own count for
// the length, up to the most it makes), and the rate that plays them back
// over the clip's own length.
function clipFrames(seconds, spec) {
  return framesFor(Math.min(spec.maxSeconds, Math.max(spec.minSeconds, seconds)), spec);
}
function clipFps(frames, seconds) {
  return Math.min(30, Math.max(8, Math.round(frames / Math.max(0.1, seconds))));
}
// A clip's length, read by the browser; some WebM files say none until seeked.
function clipDuration(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (d) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) && d > 0 ? d : 0);
    };
    const timer = setTimeout(() => finish(0), 15000);
    v.preload = "metadata";
    v.muted = true;
    v.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(v.duration) && v.duration > 0) finish(v.duration);
      else {
        v.addEventListener("durationchange", () => Number.isFinite(v.duration) && v.duration > 0 && finish(v.duration));
        v.currentTime = 1e6;
      }
    });
    v.addEventListener("error", () => finish(0));
    v.src = url;
  });
}
function cacheMachineTooOld() {
  const v = state.rental?.agentVersion;
  return v != null && v < CACHE_AGENT;
}
// Two more speed switches per model, kept in this browser, which image 27
// brought: fp8 weights (torchao's, on a card with fp8 units) and the
// transformer's blocks compiled. Each scales the time guess until the
// clips made here teach it better.
const SPEED_AGENT = 27;
const FP8_TIME = 0.75;
const COMPILE_TIME = 0.85;
function speedChoice(name, repo) {
  try {
    return localStorage.getItem(`${name}:${repo}`) === "1";
  } catch {
    return false;
  }
}
function setSpeedChoice(name, repo, on) {
  try {
    if (on) localStorage.setItem(`${name}:${repo}`, "1");
    else localStorage.removeItem(`${name}:${repo}`);
  } catch {
    // no storage: it lasts as long as the page
  }
}
const fp8Weights = (repo) => speedChoice("fp8Weights", repo);
const compiledBlocks = (repo) => speedChoice("compiledBlocks", repo);
function speedMachineTooOld() {
  const v = state.rental?.agentVersion;
  return v != null && v < SPEED_AGENT;
}
// What the suggest button offers: with LoRAs ticked, a description in their creators' shape.
function suggestLabel(t) {
  const book = loraBook(t.repo);
  const names = Object.keys(book.on).filter((k) => loraHere(t, k) && book.items[k] && book.items[k].kind !== "finetune").map((k) => book.items[k].name);
  return names.length ? `Ask Claude to fit it to ${names.join(" and ")}` : "Suggest a better description";
}
// The steps and guidance a ticked LoRA's creator used, when the person
// chose to follow them under LoRAs: the last ticked one with any.
function loraSettings(t) {
  const book = loraBook(t.repo);
  let out = null;
  for (const key of Object.keys(book.on)) {
    const item = book.items[key];
    if (item?.settings && (item.settings.steps || item.settings.cfg != null) && loraHere(t, key)) out = { ...item.settings, name: item.name };
  }
  return out;
}
const settingsLabel = (settings) => [settings.steps ? `${settings.steps} steps` : "", settings.cfg != null ? `guidance ${settings.cfg}` : ""].filter(Boolean).join(", ");
// What a showcase clip was made with, in words.
function sampleSettingsParts(s) {
  return [s.steps != null ? `${s.steps} steps` : "", s.cfg != null ? `guidance ${s.cfg}` : "", s.sampler ? String(s.sampler) : "", s.width && s.height ? `${s.width} by ${s.height}` : "", s.frames ? `${s.frames} frames` : "", s.fps ? `${s.fps} fps` : "", s.shift != null ? `shift ${s.shift}` : "", s.strength != null ? `this one at ${s.strength}` : "", s.with?.length ? `with ${s.with.map((w) => `${w.name}${w.strength != null ? ` at ${w.strength}` : ""}`).join(", ")}` : "", s.checkpoint ? `on ${s.checkpoint}` : ""].filter(Boolean);
}
// The recipes read this visit, by model, version and adult setting.
const loraRecipes = new Map();
async function loadLoraRecipe(t, item) {
  const id = item.repo ?? item.id;
  // The version on the machine, from the file's name; a card's newest file otherwise.
  const version = /^v(\d+)_f\d+\.safetensors$/.exec(item.file ?? item.files?.[0]?.file ?? "")?.[1] ?? null;
  const adult = Boolean(item.adult) || loraAdult();
  const key = `${id}|${version ?? ""}|${adult ? 1 : 0}`;
  if (!loraRecipes.has(key)) loraRecipes.set(key, await api.get(`/api/loras/recipe?base=${encodeURIComponent(t.repo)}&id=${encodeURIComponent(id)}${version ? `&version=${version}` : ""}${adult ? "&adult=1" : ""}`));
  return loraRecipes.get(key);
}
// The LoRAs ticked for a model's clips, each with how its creator prompts
// for it, for Claude to write the description in that shape and name the
// strength and settings; nothing when none is on.
async function loraContext(t) {
  if (t.engine !== "diffusers" || !t.agent) return [];
  const book = loraBook(t.repo);
  const out = [];
  for (const [key, scale] of Object.entries(book.on)) {
    const item = book.items[key];
    if (!item || item.kind === "finetune" || !loraHere(t, key)) continue;
    let r = null;
    try {
      r = await loadLoraRecipe(t, item);
    } catch {
      r = null;
    }
    const rec = r?.strength ? `${r.strength.low === r.strength.high ? r.strength.low : `${r.strength.low} to ${r.strength.high}`}${r.strength.from === "notes" ? ` (their words: ${r.strength.text || "on the page"})` : " (what the showcase clips used)"}` : "";
    out.push({ key, name: item.name, creator: r?.creator ?? item.creator ?? "", strength: Number(scale), recommended: rec, trigger: r?.trigger?.length ? r.trigger : item.trigger ?? [], tips: r?.tips ?? [], settings: r?.settings && (r.settings.steps || r.settings.cfg != null) ? settingsLabel(r.settings) : "", samples: (r?.samples ?? []).slice(0, 3).map((x) => ({ prompt: x.prompt, settings: sampleSettingsParts(x).join(", ") })) });
  }
  return out;
}
// The strengths and settings Claude's suggestion names for the ticked LoRAs.
function suggestedLoraChanges(text, loras) {
  const strengths = [];
  for (const m of String(text).matchAll(/^Strength:\s*(.+?)\s*=\s*(\d+(?:\.\d+)?)\s*$/gm)) {
    const name = m[1].trim().toLowerCase();
    const l = loras.find((x) => x.name.toLowerCase() === name) ?? loras.find((x) => x.name.toLowerCase().includes(name) || name.includes(x.name.toLowerCase()));
    const to = Math.min(1.5, Math.max(0, Math.round(Number(m[2]) * 20) / 20));
    if (l && to !== l.strength && !strengths.some((x) => x.key === l.key)) strengths.push({ key: l.key, name: l.name, from: l.strength, to });
  }
  const line = /^Settings:\s*(.+)$/m.exec(String(text))?.[1] ?? "";
  const steps = Number.parseInt(/(\d{1,3})\s*steps/i.exec(line)?.[1] ?? "", 10);
  const cfg = Number.parseFloat(/guidance\s*(?:of\s*)?(\d+(?:\.\d+)?)/i.exec(line)?.[1] ?? "");
  const settings = /as they are/i.test(line) || (!(steps > 0) && !Number.isFinite(cfg)) ? null : { ...(steps > 0 ? { steps } : {}), ...(Number.isFinite(cfg) ? { cfg } : {}) };
  return { strengths, settings };
}
function wireLoras(box, t, onChange = () => {}) {
  const body = box.querySelector("#loras-body");
  const count = box.querySelector("#loras-count");
  const book = () => loraBook(t.repo);
  const save = (b) => {
    saveLoraBook(t.repo, b);
    count.textContent = loraSummary(t).text;
    onChange();
  };
  // Which added item has its creator's settings open, kept across redraws.
  let openRecipe = null;
  const fmtGb = (gb) => (gb ? (gb < 1 ? `${Math.round(gb * 1024)} MB` : `${gb.toFixed(1)} GB`) : "");
  const sourceName = (s) => (s === "civitai" ? "Civitai" : "Hugging Face");
  const draw = () => {
    const b = book();
    const mine = Object.entries(b.items);
    const fts = mine.filter(([, i]) => i.kind === "finetune");
    const los = mine.filter(([, i]) => i.kind !== "finetune");
    const row = ([key, i]) => {
      const here = loraHere(t, key);
      const on = key in b.on;
      return `<div class="lora-row ${here ? "" : "gone"}" data-key="${esc(key)}">
        <label class="check"><input type="checkbox" class="lora-on" ${on && here ? "checked" : ""} ${here ? "" : "disabled"}> <b>${esc(i.name)}</b>${i.adult ? ' <span class="pill adult">18+</span>' : ""} <span class="muted small">${sourceName(i.source)}${i.gb ? ` · ${fmtGb(i.gb)}` : ""}${i.trigger?.length ? ` · trigger: ${esc(i.trigger.join(", "))}` : ""}</span></label>
        ${here ? `<label class="lora-scale small">strength <input type="range" class="lora-strength" min="0" max="1.5" step="0.05" value="${Number(b.on[key] ?? i.scale ?? 1)}"> <output>${Number(b.on[key] ?? i.scale ?? 1).toFixed(2)}</output></label>` : `<span class="muted small">not on this machine</span> <button class="ghost lora-readd">Add again</button>`}
        ${i.settings && (i.settings.steps || i.settings.cfg != null) ? `<span class="pill lora-settings-pill" title="Clips with it ticked are made at these, as its creator's showcase was">${esc(settingsLabel(i.settings))} <button class="lora-drop-settings" title="Back to the quality setting's own steps and guidance" aria-label="Drop these settings">×</button></span>` : ""}
        <button class="ghost lora-recipe" title="How its creator made the clips that show it off: strength, prompts, settings">Creator's settings</button>
        <button class="ghost lora-forget" title="Take it off the list${here ? " and off the machine" : ""}">Remove</button>
      </div>`;
    };
    body.innerHTML = `
      ${fts.length ? `<div class="lora-group"><p class="small"><b>Model version</b> <span class="muted">a fine-tune runs in place of the model's own transformer</span></p>
        <label class="check"><input type="radio" name="lora-ft" value="" ${b.finetune ? "" : "checked"}> ${esc(t.repo.split("/").pop())} as published</label>
        ${fts.map(([key, i]) => `<div class="lora-row ft ${loraHere(t, key) ? "" : "gone"}" data-key="${esc(key)}"><label class="check"><input type="radio" name="lora-ft" value="${esc(key)}" ${b.finetune === key ? "checked" : ""} ${loraHere(t, key) ? "" : "disabled"}> <b>${esc(i.name)}</b>${i.adult ? ' <span class="pill adult">18+</span>' : ""} <span class="muted small">${sourceName(i.source)}${i.gb ? ` · ${fmtGb(i.gb)}` : ""}${i.fp ? ` · ${esc(i.fp)}` : ""}${loraHere(t, key) ? "" : " · not on this machine"}</span></label> ${loraHere(t, key) ? "" : `<button class="ghost lora-readd" data-key="${esc(key)}">Add again</button>`} <button class="ghost lora-recipe" title="How its creator made the clips that show it off">Creator's settings</button> <button class="ghost lora-forget" data-key="${esc(key)}">Remove</button></div>`).join("")}</div>` : ""}
      ${los.length ? `<div class="lora-group"><p class="small"><b>LoRAs</b> <span class="muted">tick to use; up to four at once</span></p>${los.map(row).join("")}</div>` : ""}
      <p class="tools-row"><button class="ghost" id="lora-look">${b.found ? "Look again" : "Look for LoRAs"}</button><span class="muted small">on Hugging Face and Civitai, made for ${esc(t.repo.split("/").pop())}. Nothing is used unless you tick it.</span></p>
      ${state.access?.adult ? `<label class="check small"><input type="checkbox" id="lora-adult" ${loraAdult() ? "checked" : ""}> Include 18+ results <span class="muted">adult LoRAs from Civitai, marked 18+; for adults only</span></label>` : ""}
      <div class="tools-row lora-link"><input type="url" id="lora-url" placeholder="Or paste a link: a PromptHero model page, a Civitai model page or a Hugging Face repository"><button class="ghost" id="lora-url-go">Read the link</button></div>
      <div id="lora-linked"></div>
      <div id="lora-found"></div>`;
    if (b.found) drawFound(b.found);
    body.querySelectorAll(".lora-on").forEach((c) => c.addEventListener("change", () => {
      const key = c.closest(".lora-row").dataset.key;
      const nb = book();
      if (c.checked) {
        if (Object.keys(nb.on).length >= 4) {
          c.checked = false;
          notice("Four LoRAs at most at once; untick one first.", "info");
          return;
        }
        nb.on[key] = Number(nb.items[key]?.scale ?? 1);
      } else delete nb.on[key];
      save(nb);
    }));
    body.querySelectorAll(".lora-strength").forEach((r) => r.addEventListener("input", () => {
      const key = r.closest(".lora-row").dataset.key;
      r.nextElementSibling.textContent = Number(r.value).toFixed(2);
      const nb = book();
      nb.items[key].scale = Number(r.value);
      if (key in nb.on) nb.on[key] = Number(r.value);
      save(nb);
    }));
    body.querySelectorAll('input[name="lora-ft"]').forEach((r) => r.addEventListener("change", () => {
      const nb = book();
      nb.finetune = r.value || null;
      save(nb);
    }));
    body.querySelectorAll(".lora-forget").forEach((btn) => btn.addEventListener("click", async () => {
      const key = btn.dataset.key || btn.closest(".lora-row")?.dataset.key;
      const nb = book();
      const item = nb.items[key];
      if (!item) return;
      if (loraHere(t, key)) {
        if (!confirm(`Remove ${item.name} from the machine and from this list?`)) return;
        try {
          await api.post("/api/remove", { kind: "gpu-addon", repo: item.repo, file: item.file });
          t.addonsHere = (t.addonsHere ?? []).filter((k) => k !== key);
        } catch (err) {
          notice(`Could not remove it from the machine: ${err.message}`, "bad");
          return;
        }
      }
      delete nb.items[key];
      delete nb.on[key];
      if (nb.finetune === key) nb.finetune = null;
      save(nb);
      draw();
    }));
    body.querySelectorAll(".lora-readd").forEach((btn) => btn.addEventListener("click", () => {
      const key = btn.dataset.key || btn.closest(".lora-row")?.dataset.key;
      const item = book().items[key];
      if (item) addToMachine(item, btn);
    }));
    body.querySelectorAll(".lora-row .lora-recipe").forEach((btn) => btn.addEventListener("click", () => {
      const key = btn.closest(".lora-row").dataset.key;
      const item = book().items[key];
      if (item) showRecipe(item, btn);
    }));
    body.querySelectorAll(".lora-drop-settings").forEach((btn) => btn.addEventListener("click", () => {
      const key = btn.closest(".lora-row").dataset.key;
      const nb = book();
      if (nb.items[key]) delete nb.items[key].settings;
      save(nb);
      draw();
    }));
    if (openRecipe) {
      const btn = body.querySelector(`.lora-row[data-key="${CSS.escape(openRecipe)}"] .lora-recipe`);
      const item = book().items[openRecipe];
      if (btn && item) showRecipe(item, btn);
      else openRecipe = null;
    }
    body.querySelector("#lora-look").addEventListener("click", look);
    body.querySelector("#lora-adult")?.addEventListener("change", (e) => {
      setLoraAdult(e.target.checked);
      look();
    });
    const go = body.querySelector("#lora-url-go");
    const field = body.querySelector("#lora-url");
    go.addEventListener("click", () => readLink(field.value));
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        readLink(field.value);
      }
    });
    // A link refused in another model's window as made for this one.
    if (state.loraLink?.repo === t.repo) {
      field.value = state.loraLink.link;
      state.loraLink = null;
      readLink(field.value);
    }
  };
  // A pasted link, read as one item, with its files to pick from.
  async function readLink(link) {
    const out = body.querySelector("#lora-linked");
    if (!String(link).trim()) return;
    out.innerHTML = `<p class="muted small">Reading the link</p>`;
    let item;
    try {
      ({ item } = await api.get(`/api/loras/link?base=${encodeURIComponent(t.repo)}&url=${encodeURIComponent(String(link).trim())}`));
    } catch (err) {
      // Made for another model the site runs: that model is a click away,
      // and reads the same link as it opens.
      const models = err.body?.madeFor?.models ?? [];
      out.innerHTML = `<p class="notice bad small">${esc(err.message)}</p>${models.length ? `<p class="tools-row">${models.map((m) => `<button class="ghost lora-open-base" data-open="${esc(m)}">Open ${esc(m.split("/").pop())}</button>`).join("")}</p>` : ""}`;
      out.querySelectorAll(".lora-open-base").forEach((b) => b.addEventListener("click", () => {
        state.loraLink = { repo: b.dataset.open, link: String(link).trim() };
        openModel(b.dataset.open);
      }));
      return;
    }
    out.innerHTML = `${hitCard(item, item.via === "prompthero" ? "From PromptHero, a copy of this Civitai model." : "")}${item.source === "civitai" ? civitaiNote() : ""}`;
    out.querySelector(".lora-pick").addEventListener("click", (e) => pickFile(item, e.currentTarget));
    out.querySelector(".lora-recipe").addEventListener("click", (e) => showRecipe(item, e.currentTarget));
  }
  async function look() {
    const out = body.querySelector("#lora-found");
    const btn = body.querySelector("#lora-look");
    btn.disabled = true;
    btn.textContent = "Looking";
    out.innerHTML = `<p class="muted small">Asking Hugging Face and Civitai</p>`;
    let found;
    try {
      found = await api.get(`/api/loras?id=${encodeURIComponent(t.repo)}${loraAdult() ? "&adult=1" : ""}`);
    } catch (err) {
      out.innerHTML = `<p class="notice bad small">Could not look: ${esc(err.message)}</p>`;
      btn.disabled = false;
      btn.textContent = "Look again";
      return;
    }
    const nb = book();
    nb.found = { at: Date.now(), adult: Boolean(found.adult), civitaiKnown: found.civitaiKnown, hfError: found.hfError, civitaiError: found.civitaiError, items: found.items.slice(0, 100) };
    save(nb);
    draw();
  }
  function drawFound(found) {
    const out = body.querySelector("#lora-found");
    // Fine-tunes take a MiniMax-H3 transformer's place only; elsewhere they are left out.
    const items = found.items.filter((i) => i.kind !== "finetune" || found.civitaiKnown);
    const card = (i) => hitCard(i);
    const fts = items.filter((i) => i.kind === "finetune");
    const los = items.filter((i) => i.kind !== "finetune");
    const notes = [found.hfError ? `Hugging Face did not answer (${found.hfError}).` : "", found.civitaiError ? `Civitai did not answer (${found.civitaiError}).` : "", found.civitaiKnown ? "" : "Civitai has no listing for this model, so only Hugging Face was searched."].filter(Boolean).join(" ");
    out.innerHTML = `${notes ? `<p class="muted small">${esc(notes)}</p>` : ""}
      ${!items.length ? `<p class="muted small">Nothing found for this model.</p>` : ""}
      ${fts.length ? `<details class="lora-list"><summary class="small"><b>${fts.length} fine-tuned version${fts.length === 1 ? "" : "s"}</b> <span class="muted">used instead of the model's own transformer; one file of 10 to 60 GB on the machine's disk</span></summary>${fts.map(card).join("")}</details>` : ""}
      ${los.length ? `<details class="lora-list" open><summary class="small"><b>${los.length} LoRA${los.length === 1 ? "" : "s"}</b> <span class="muted">small add-ons for style, motion or speed, most downloaded first</span></summary>${los.map(card).join("")}</details>` : ""}
      ${civitaiNote()}`;
    out.querySelectorAll(".lora-pick").forEach((btn) => btn.addEventListener("click", () => pickFile(items.find((i) => i.id === btn.closest(".lora-hit").dataset.id), btn)));
    out.querySelectorAll(".lora-recipe").forEach((btn) => btn.addEventListener("click", () => showRecipe(items.find((i) => i.id === btn.closest(".lora-hit").dataset.id), btn)));
    markRated(out);
  }
  function hitCard(i, note = "") {
    const have = new Set(Object.values(book().items).map((x) => x.repo));
    return `<div class="lora-hit" data-id="${esc(i.id)}"><div><b>${esc(i.name)}</b> <span class="pill">${sourceName(i.source)}</span> <span class="pill">${i.kind === "finetune" ? "Fine-tune" : "LoRA"}</span>${i.adult ? ' <span class="pill adult">18+</span>' : ""}${have.has(i.id) ? ` <span class="pill ok">added</span>` : ""}<br><span class="muted small">${note ? `${esc(note)} ` : ""}${i.creator ? `by ${esc(i.creator)} · ` : ""}${Number(i.downloads || 0).toLocaleString()} downloads · <a href="${esc(i.url)}" target="_blank" rel="noopener">page</a></span></div><span class="tools-row"><button class="ghost lora-recipe" title="How its creator made the clips that show it off">Creator's settings</button><button class="ghost lora-pick">Add to the machine</button></span><div class="lora-files"></div></div>`;
  }
  // How the creator made the clips that show it off, under the row or the
  // card: read once a visit, then shown and hidden on the button.
  async function showRecipe(item, btn) {
    const holder = btn.closest(".lora-row, .lora-hit");
    let out = holder.querySelector(":scope > .lora-recipe-box");
    if (out && !out.hidden) {
      out.hidden = true;
      btn.textContent = "Creator's settings";
      if (openRecipe === holder.dataset.key) openRecipe = null;
      return;
    }
    if (!out) {
      out = document.createElement("div");
      out.className = "lora-recipe-box";
      holder.appendChild(out);
    }
    out.hidden = false;
    btn.textContent = "Hide the creator's settings";
    if (holder.dataset.key) openRecipe = holder.dataset.key;
    out.innerHTML = `<p class="muted small">Reading the creator's page</p>`;
    let recipe;
    try {
      recipe = await loadLoraRecipe(t, item);
    } catch (err) {
      out.innerHTML = `<p class="notice bad small">Could not read the creator's page: ${esc(err.message)}</p>`;
      return;
    }
    drawRecipe(out, recipe, item, holder.dataset.key ?? null);
  }
  function drawRecipe(out, r, item, key) {
    const here = key ? loraHere(t, key) : false;
    const isLora = (item.kind ?? "lora") !== "finetune";
    const fmt = (x) => String(Math.round(Number(x) * 100) / 100);
    const pick = r.strength ? Math.round(((r.strength.low + r.strength.high) / 2) * 20) / 20 : null;
    const strengthLine = r.strength
      ? `<b>${r.strength.low === r.strength.high ? fmt(r.strength.low) : `${fmt(r.strength.low)} to ${fmt(r.strength.high)}`}</b> <span class="muted">${r.strength.from === "notes" ? `the creator's own word${r.strength.text ? ` ("${esc(r.strength.text)}")` : ""}` : "what the showcase clips used"}</span>${key && here && isLora ? ` <button class="ghost lora-use-strength" data-value="${pick}">Set ${fmt(pick)}</button>` : ""}`
      : `<span class="muted">nothing said on the page; 1 is as trained</span>`;
    const sample = (s, n) => `<div class="lora-sample" data-n="${n}">
        ${s.url && s.type === "video" ? `<video controls muted playsinline preload="metadata" src="${esc(s.url)}"></video>` : s.url ? `<img src="${esc(s.url)}" alt="" loading="lazy">` : ""}
        <div class="lora-sample-body">
          <p class="muted small">${esc([s.reactions != null ? `${s.reactions} reaction${s.reactions === 1 ? "" : "s"}` : "", s.seconds ? `${Math.round(s.seconds)} s` : "", ...sampleSettingsParts(s)].filter(Boolean).join(" · ") || "the prompt it was made from")}</p>
          <textarea class="lora-sample-prompt" rows="4" readonly>${esc(s.prompt)}</textarea>
          <p class="tools-row"><button class="ghost lora-use-prompt">Use this prompt</button><button class="ghost lora-copy-prompt">Copy</button>${key && here && isLora && (s.steps != null || s.cfg != null) ? `<button class="ghost lora-use-settings" data-steps="${s.steps ?? ""}" data-cfg="${s.cfg ?? ""}">Make clips with it at ${esc(settingsLabel({ steps: s.steps, cfg: s.cfg }))}</button>` : ""}</p>
        </div>
      </div>`;
    const shown = r.samples ?? [];
    out.innerHTML = `
      <p class="small"><b>How ${r.creator ? esc(r.creator) : "the creator"} made the clips that show it off</b> <span class="muted">· <a href="${esc(r.url)}" target="_blank" rel="noopener">the page</a>${r.version?.name ? ` · ${esc(r.version.name)}` : ""}</span></p>
      <p class="small">Strength: ${strengthLine}</p>
      ${r.settings && (r.settings.steps || r.settings.cfg != null) ? `<p class="small">Settings: <b>${esc(settingsLabel(r.settings))}</b> <span class="muted">${r.source === "civitai" ? "what most of the showcase clips used" : "from the page"}</span>${key && here && isLora ? ` <button class="ghost lora-use-settings" data-steps="${r.settings.steps ?? ""}" data-cfg="${r.settings.cfg ?? ""}">Make clips with it at these</button>` : ""}</p>` : ""}
      ${r.trigger?.length ? `<p class="small">Trigger words: ${r.trigger.map((w) => `<code>${esc(w)}</code>`).join(" ")}${isLora ? ` <span class="muted">put at the start of your description for you while it is ticked</span>` : ""}</p>` : ""}
      ${r.tips?.length ? `<p class="small"><b>The creator's notes</b></p><ul class="lora-tips small">${r.tips.map((tip) => `<li>${esc(tip)}</li>`).join("")}</ul>` : `<p class="muted small">The page says nothing about how to use it.</p>`}
      ${r.notesText ? `<details class="small"><summary class="muted">Everything written on the page</summary><pre class="lora-notes">${esc(r.notesText)}</pre></details>` : ""}
      ${shown.length ? `<p class="small"><b>Showcase clips</b> <span class="muted">${shown.some((s) => s.reactions != null) ? "the most liked first" : "in the creator's order"}, each with the prompt it was made from${r.hidden ? `; ${r.hidden} adult one${r.hidden === 1 ? "" : "s"} not shown (tick Include 18+ results)` : ""}</span></p>${shown.slice(0, 3).map(sample).join("")}${shown.length > 3 ? `<details class="small"><summary class="muted">${shown.length - 3} more</summary>${shown.slice(3).map((s, n) => sample(s, n + 3)).join("")}</details>` : ""}` : `<p class="muted small">No showcase clip with its prompt on the page${r.hidden ? ` (${r.hidden} adult one${r.hidden === 1 ? "" : "s"} not shown; tick Include 18+ results)` : ""}.</p>`}
      <p class="tools-row"><button class="ghost lora-ask-claude">Ask Claude how to prompt with it</button><span class="muted small">Claude reads the notes and the showcase prompts and says what to set and how to shape your description.</span></p>
      <div class="lora-claude" hidden></div>`;
    out.querySelector(".lora-use-strength")?.addEventListener("click", (e) => {
      const v = Number(e.currentTarget.dataset.value);
      const nb = book();
      if (!nb.items[key]) return;
      nb.items[key].scale = v;
      if (key in nb.on) nb.on[key] = v;
      save(nb);
      const slider = out.closest(".lora-row")?.querySelector(".lora-strength");
      if (slider) {
        slider.value = String(v);
        slider.nextElementSibling.textContent = v.toFixed(2);
      }
      notice(`${item.name} is set to strength ${v.toFixed(2)}.`, "ok");
    });
    out.querySelectorAll(".lora-sample").forEach((el) => {
      const s = shown[Number(el.dataset.n)];
      el.querySelector(".lora-use-prompt").addEventListener("click", () => {
        const field = $("#image-prompt");
        if (!field) return;
        field.value = s.prompt;
        field.dispatchEvent(new Event("input"));
        if (s.negative && $("#image-negative")) $("#image-negative").value = s.negative;
        notice("The showcase prompt is in the description box: change the subject and the scene to yours and keep its shape.", "info");
        field.focus();
      });
      el.querySelector(".lora-copy-prompt").addEventListener("click", async (e) => {
        const b = e.currentTarget;
        try {
          await navigator.clipboard.writeText(s.prompt);
          b.textContent = "Copied";
        } catch {
          b.textContent = "Select it and copy";
        }
      });
    });
    out.querySelectorAll(".lora-use-settings").forEach((b) => b.addEventListener("click", () => {
      const nb = book();
      if (!nb.items[key]) return;
      const steps = Number.parseInt(b.dataset.steps, 10);
      const cfg = Number.parseFloat(b.dataset.cfg);
      nb.items[key].settings = { ...(steps > 0 ? { steps } : {}), ...(Number.isFinite(cfg) ? { cfg } : {}), from: r.name };
      save(nb);
      notice(`Clips with ${item.name} ticked are made at ${settingsLabel(nb.items[key].settings)}, as its creator's were.`, "ok");
      draw();
    }));
    out.querySelector(".lora-ask-claude").addEventListener("click", async (e) => {
      const b = e.currentTarget;
      const slot = out.querySelector(".lora-claude");
      b.disabled = true;
      slot.hidden = false;
      slot.innerHTML = `<p class="muted small">Claude is reading the creator's page</p>`;
      const got = await claudeText({ kind: "prompt", mode: "lora", model: t.repo, lora: { name: r.name, creator: r.creator, trigger: r.trigger, strength: r.strength ? `${r.strength.low === r.strength.high ? r.strength.low : `${r.strength.low} to ${r.strength.high}`}${r.strength.from === "notes" ? ` (the creator's words: ${r.strength.text || "on the page"})` : " (what the showcase clips used)"}` : "", tips: r.tips, samples: shown.slice(0, 4).map((s) => ({ prompt: s.prompt, settings: sampleSettingsParts(s).join(", ") })) } }, (text) => {
        slot.innerHTML = `<pre class="lora-claude-text">${esc(text)}</pre>`;
      });
      b.disabled = false;
      if (!got.text) {
        slot.innerHTML = `<p class="muted small">No answer: ${esc(got.why)}.</p>`;
        return;
      }
      slot.innerHTML = `<p class="muted small"><b>Claude on using ${esc(r.name)}</b></p><pre class="lora-claude-text">${esc(got.text)}</pre>`;
    });
  }
  const civitaiNote = () => (state.civitaiToken ? "" : `<p class="muted small">Civitai lets only signed-in accounts download: add your Civitai API key in Settings (Hugging Face and Civitai) to add one from there.</p>`);
  // A repository's or Civitai model's files, one to pick when there are several.
  async function pickFile(item, btn) {
    const slot = btn.closest(".lora-hit").querySelector(".lora-files");
    let files = item.files;
    if (!files) {
      btn.disabled = true;
      btn.textContent = "Reading its files";
      try {
        ({ files } = await api.get(`/api/loras/files?id=${encodeURIComponent(item.id)}`));
      } catch (err) {
        slot.innerHTML = `<p class="notice bad small">${esc(err.message)}</p>`;
        btn.disabled = false;
        btn.textContent = "Add to the machine";
        return;
      }
      btn.disabled = false;
      btn.textContent = "Add to the machine";
    }
    if (!files?.length) {
      slot.innerHTML = `<p class="muted small">No weights file the machine can use.</p>`;
      return;
    }
    const usable = files.filter((f) => !f.unreadable);
    slot.innerHTML = `<div class="tools-row"><select class="lora-file">${files.map((f, n) => `<option value="${n}" ${f.unreadable ? "disabled" : ""}>${esc(f.label)}${f.gb ? `, ${fmtGb(f.gb)}` : ""}${f.fp ? `, ${esc(f.fp)}` : ""}${f.unreadable ? ` (${esc(f.unreadable)})` : ""}</option>`).join("")}</select><button class="primary lora-get" ${usable.length ? "" : "disabled"}>Download it onto the machine</button></div><p class="muted small lora-progress"></p>`;
    const select = slot.querySelector(".lora-file");
    const first = files.findIndex((f) => !f.unreadable);
    if (first >= 0) select.value = String(first);
    slot.querySelector(".lora-get").addEventListener("click", (e) => {
      const f = files[Number(select.value)];
      addToMachine({ repo: item.id, file: f.file, name: files.length > 1 && item.kind !== "finetune" ? `${item.name} (${f.label.replace(/\.safetensors$/i, "")})` : item.name, kind: f.kind ?? item.kind, source: item.source, url: item.url, gb: f.gb ?? null, fp: f.fp ?? null, trigger: f.trigger ?? [], download: item.source === "civitai" ? f.url : null, scale: 1, ...(item.adult ? { adult: true } : {}) }, e.currentTarget, slot.querySelector(".lora-progress"));
    });
  }
  // The machine fetches the file; the list follows its progress, then keeps it.
  async function addToMachine(item, btn, line = null) {
    const say = (text) => {
      if (line) line.textContent = text;
      else notice(text, "info");
    };
    if (loraMachineTooOld()) {
      say(loraMachineTooOld());
      return;
    }
    if (item.adult && !confirm(`${item.name} is marked for adults (18+) where it is published: it is made for explicit content. Add it to the machine?`)) return;
    btn.disabled = true;
    let id;
    try {
      ({ id } = await api.post("/api/run", { kind: "pull-addon", args: { repo: item.repo, files: [item.file], ...(item.download ? { sources: { [item.file]: item.download } } : {}) }, where: "rented", model: t.repo, title: `Add ${item.name} to the machine` }));
    } catch (err) {
      btn.disabled = false;
      say(`Could not start: ${err.message}`);
      return;
    }
    say("Downloading onto the machine");
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const run = (await api.get("/api/runs").catch(() => ({ runs: [] }))).runs.find((r) => r.id === id);
      if (!run) continue;
      if (run.status === "running") {
        say(run.last || "Downloading onto the machine");
        continue;
      }
      if (run.status !== "done") {
        btn.disabled = false;
        say(`It did not finish: ${run.last || run.status}`);
        return;
      }
      break;
    }
    const key = loraKey(item.repo, item.file);
    t.addonsHere = [...new Set([...(t.addonsHere ?? []), key])];
    const nb = book();
    const { download, ...kept } = item;
    nb.items[key] = { ...kept, ...(download ? { download } : {}) };
    // A LoRA is ticked as it arrives; a fine-tune is chosen.
    if (item.kind === "finetune") nb.finetune = key;
    else if (Object.keys(nb.on).length < 4) nb.on[key] = item.scale ?? 1;
    save(nb);
    notice(`${item.name} is on the machine${item.kind === "finetune" ? " and chosen as the model version" : " and ticked"}; the next clip uses it.`, "ok");
    draw();
  }
  draw();
}

// Hands one job to the machine and returns its id.
async function submitJob(agent, { repo, file, prompt, negative, quality, init = null, strength = null, video = false, addon = null, ipImage = null, xl = false, seed = null, lastInit = null, references = null, clip = null, region = null, loras = null, finetune = null }, onLine = () => {}) {
  const q = quality ?? { steps: 20, size: 512, cfg: 7, sampler: "euler_a", scheduler: "discrete" };
  // An add-on on an SDXL base draws at SDXL's size.
  const width = addon && xl ? 1024 : (q.width ?? q.size);
  const height = addon && xl ? 1024 : (q.height ?? q.size);
  const body = { repo, file, prompt, negative, steps: q.steps, width, height, cfg: q.cfg, sampler: q.sampler, scheduler: q.scheduler, ...(q.cache ? { cache: q.cache } : {}), ...(q.fp8 ? { fp8: true } : {}), ...(q.compile ? { compile: true } : {}) };
  if (Number.isInteger(seed)) body.seed = seed;
  if (addon) {
    body.addon = addon;
    if (ipImage) body.ipImage = ipImage;
  }
  if (video) {
    body.frames = q.frames;
    body.fps = q.fps;
    if (lastInit) body.lastInit = lastInit;
    if (references?.length) body.references = references;
    // The LoRAs ticked for this model, and a fine-tune in its transformer's place.
    if (loras?.length) body.loras = loras;
    if (finetune) body.finetune = finetune;
  }
  if (init) {
    body.init = init;
    body.strength = strength ?? 0.55;
  }
  // A clip to edit, with how much to change it where the model repaints.
  if (clip) {
    body.video = clip;
    if (strength != null) body.strength = strength;
    if (region) body.region = region;
  }
  onLine(clip ? `Asking the rented GPU to edit the clip: ${q.frames} frames at ${width} by ${height}, ${q.steps} steps` : video ? `Asking the rented GPU for a ${q.frames}-frame clip at ${width} by ${height}, ${q.steps} steps` : `Asking the rented GPU for a ${width} by ${height} picture, ${q.steps} steps${init ? ", painting over the picture" : ""}`);
  const res = await fetch(`${agent}/jobs`, { method: "POST", headers: { "Content-Type": "application/json", ...agentHeaders() }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `the machine answered HTTP ${res.status}`);
  return (await res.json()).id;
}

// Follows a job on the machine to its end and brings back the result: a
// Blob of the bytes, and for a picture the base64 as well.
// There is no giving up by the clock: a clip takes as long as it takes and
// the machine says whether it is still at it. Past `patienceMs` (twice the
// guess) the log says so now and then, and the way to stop is by hand.
async function followJob(agent, id, onLine = () => {}, started = Date.now(), { patienceMs = 20 * 60e3, onStatus = () => {} } = {}) {
  let last = "";
  let noted = false;
  let misses = 0;
  let nudged = 0;
  // When the machine began the picture itself, after any loading.
  let genStarted = 0;
  // The state as of the last poll, said every poll whether or not it
  // changed, with how long this has gone on and when the machine last
  // answered: the line that shows the wait is alive.
  let lastWord = "Asked";
  let lastOk = Date.now();
  // When the machine last reported a different step: a percentage that
  // stands still while the polls come back is the machine's pace, not a
  // page that stopped asking, and the line says so.
  let lastProgress = null;
  let progressAt = Date.now();
  const status = () => {
    const quiet = Date.now() - lastOk;
    const still = Date.now() - progressAt;
    onStatus(`${lastWord} · ${shortDuration((Date.now() - started) / 1000)} in${quiet > 15e3 ? ` · no answer from the machine for ${Math.round(quiet / 1000)} s` : lastProgress != null && still > 60e3 ? ` · the machine has reported ${Math.round(lastProgress * 100)}% for ${shortDuration(still / 1000)}` : ""}`);
  };
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    let job;
    try {
      job = await pollJob(agent, id);
      if (misses >= 4) onLine("Reconnected to the machine.");
      misses = 0;
      lastOk = Date.now();
    } catch (err) {
      status();
      // A machine with no record of the job (it restarted) will never have it.
      if (err.gone) throw new Error("the machine no longer has this job: it restarted meanwhile; ask again");
      // The job goes on on the machine; a dropped connection is waited out.
      misses++;
      if (misses === 4) onLine("The connection to the machine dropped; the work goes on there, waiting to reconnect");
      // Unless the machine itself stopped: then nothing goes on there, and
      // waiting would be for ever. The site knows from RunPod.
      if (misses % 6 === 0) {
        const r = await api.get("/api/rent").catch(() => null);
        if (r && !r.rented) throw new Error("the rented machine is gone, and this job with it; rent one again");
        if (r && ["EXITED", "TERMINATED", "ERROR"].includes(r.status)) {
          state.rental = r;
          renderRental();
          throw new Error(`the machine stopped while generating. ${stopWhy(r)}Start it from the bar and try again; it loads the model first`);
        }
      }
      if (misses > 200) throw new Error(`lost the machine for five minutes while waiting (${err.message}); the job may still finish there`);
      continue;
    }
    if (!genStarted && ["generating", "completed"].includes(job.status)) genStarted = Date.now();
    if (job.progress != null && job.progress !== lastProgress) {
      lastProgress = job.progress;
      progressAt = Date.now();
    }
    const word = { loading: "Loading the model into the GPU (the first picture with a model takes longer)", queued: "Waiting for the GPU", generating: job.progress ? `Generating, ${Math.round(job.progress * 100)}%` : "Generating" }[job.status];
    if (word) {
      lastWord = { loading: "Loading the model", queued: "Waiting for the GPU", generating: job.progress ? `Generating, ${Math.round(job.progress * 100)}%` : "Generating, first step" }[job.status];
      status();
    }
    if (word && word !== last) {
      onLine(word);
      last = word;
    }
    if (job.note && !noted) {
      onLine(job.note);
      noted = true;
    }
    if (job.status === "completed") {
      job.took = (Date.now() - (genStarted || started)) / 1000;
      job.loadSeconds = genStarted ? (genStarted - started) / 1000 : 0;
      onLine(`Done in ${Math.round((Date.now() - started) / 1000)} s${job.loadSeconds > 5 ? ` (${Math.round(job.loadSeconds)} s of it loading the model)` : ""}.`);
      // A newer machine keeps the result apart from the status: fetched now, as bytes.
      if (!job.video && !job.image && job.result) {
        job.blob = await fetchResult(agent, id, job.kind === "video" ? "clip" : "picture", job.bytes, onLine);
        if (job.kind !== "video") job.image = await blobToBase64(job.blob);
      } else if (job.video || job.image) job.blob = b64ToBlob(job.video || job.image, job.video ? "video/mp4" : "image/png");
      // A clip's last frame, kept apart by a newer machine, for whatever starts from it.
      if (job.last) job.lastFrame = await fetch(`${agent}/jobs/${id}/last`, { headers: agentHeaders(), signal: AbortSignal.timeout(60e3) }).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
      return job;
    }
    if (job.status === "failed") throw Object.assign(new Error(job.error || "the machine could not make the picture"), { jobId: id });
    const waited = Date.now() - started;
    if (waited > patienceMs && waited - nudged > 10 * 60e3) {
      nudged = waited;
      onLine(`Still going on the machine after ${Math.round(waited / 60e3)} min${job.progress ? ` (${Math.round(job.progress * 100)}%)` : job.status === "loading" ? " (loading the model)" : ""}; longer than guessed, but it is waited for as long as the machine is at it. Give up beside the log stops it there.`);
    }
  }
}

async function agentJobOnce(agent, args, onLine = () => {}) {
  const started = Date.now();
  const id = await submitJob(agent, args, onLine);
  return followJob(agent, id, onLine, started);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = () => reject(new Error("could not read the result"));
    r.readAsDataURL(blob);
  });
}

function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// One look at a job on the machine, without its result. The usual wait is
// short, so a machine that has gone is noticed; a wait that runs out is
// tried once more with patience, since a machine from before sends a
// finished clip, tens of megabytes, along with the status.
async function pollJob(agent, id) {
  const ask = (ms) => fetch(`${agent}/jobs/${id}?lean=1`, { headers: agentHeaders(), cache: "no-store", signal: AbortSignal.timeout(ms) });
  let poll;
  try {
    poll = await ask(10000);
  } catch (err) {
    if (err.name !== "TimeoutError" && err.name !== "AbortError") throw err;
    // A machine from before sends a finished clip with the status, which
    // takes a while; a longer wait, but not one that freezes the display
    // for minutes: past it the poll counts as missed and is tried again.
    poll = await ask(90e3);
  }
  if (poll.status === 404) throw Object.assign(new Error("HTTP 404"), { gone: true });
  if (!poll.ok) throw new Error(`HTTP ${poll.status}`);
  return poll.json();
}

// The finished picture or clip, as bytes, from a machine that keeps it
// apart from the status; tried a few times, since the result waits there.
async function fetchResult(agent, id, what, bytes, onLine) {
  onLine(`Fetching the ${what} from the machine${bytes ? `, ${(bytes / 1048576).toFixed(1)} MB` : ""}`);
  let last = null;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(`${agent}/jobs/${id}/result`, { headers: agentHeaders(), signal: AbortSignal.timeout(10 * 60e3) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.blob();
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error(`the ${what} is made and waits on the machine, but could not be fetched (${last?.message ?? "no answer"}); try again in a moment`);
}

// A clip from the rented GPU, shown and kept in the page until downloaded.
function showClip(into, { blob = null, data = null, prompt, name = `clip-${Date.now()}.mp4` }) {
  const card = document.createElement("div");
  card.className = "image-card";
  const src = blob ? URL.createObjectURL(blob) : `data:video/mp4;base64,${data}`;
  markMade();
  card.innerHTML = `<video class="result-image" src="${esc(src)}" controls autoplay loop muted playsinline title="${esc(prompt)}"></video>
    <p class="muted small tools-row"><span>Made on the rented GPU; kept in this browser under this model until removed.</span><a class="button" href="${esc(src)}" download="${esc(name)}">Download</a></p>`;
  into.appendChild(card);
}

function renderTranscribe(box, t) {
  box.innerHTML = `<h3>Try it</h3>
    <p class="muted small">Pick a recording. WAV works everywhere; MP3, M4A and others are converted with ffmpeg${t.ffmpeg ? ", which is installed" : ", which is not installed, so whisper.cpp reads them directly and may refuse some formats"}.</p>
    ${effortHtml("transcribe", OTHER_EFFORTS, "")}
    <div class="file-row">
      <input type="file" id="audio" accept="audio/*,video/*">
      <button class="primary" id="audio-go">Transcribe</button>
    </div>
    <pre class="log" id="audio-log" hidden></pre>
    <div id="audio-out"></div>`;
  wireEffort(box, "transcribe");
  $("#audio-go").addEventListener("click", async () => {
    const file = $("#audio").files[0];
    if (!file) return;
    const log = $("#audio-log");
    log.hidden = false;
    log.textContent = "Uploading\n";
    $("#audio-go").disabled = true;
    try {
      const up = await fetch("/api/upload", { method: "POST", headers: { "x-filename": file.name }, body: file }).then(check);
      const { id } = await api.post("/api/run", { kind: "transcribe", args: { repo: t.repo, file: t.file, audio: up.path, effort: chosenEffort(box, "transcribe") } });
      const result = await follow(id, (line) => {
        log.textContent += line + "\n";
        log.scrollTop = log.scrollHeight;
      });
      if (result.status === "done" && result.result) {
        const r = await api.get(`/api/result?file=${encodeURIComponent(result.result)}`);
        $("#audio-out").innerHTML = `<div class="transcript">${esc(r.text.trim() || "(no speech found)")}</div><p class="tools-row"><button class="ghost" id="transcript-download">Download</button></p>`;
        $("#transcript-download").addEventListener("click", () => saveText(`${file.name.replace(/\.[^.]+$/, "")}-transcript.txt`, r.text));
      }
    } catch (err) {
      log.textContent += `Could not transcribe: ${err.message}\n`;
    } finally {
      $("#audio-go").disabled = false;
    }
  });
}
