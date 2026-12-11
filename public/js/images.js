// HuggingFound's page: the picture and clip box of an image or video model.

function qualityLabel(q, info, fast) {
  const names = { fast: "Fast", default: "Default", max: "Max" };
  // On the rented GPU each preset says what it costs: the measured time
  // here if there is one, else the preset's guess, at the machine's price.
  const repo = state.plan?.tryWith?.repo;
  const measured = repo ? tookSeconds(repo, q) : null;
  const seconds = measured ?? info.seconds;
  const price = state.plan?.remote && state.rental?.rented ? state.rental.costPerHour : null;
  const cost = price && seconds ? `, about ${esc(shortDuration(seconds))} and ${money((price * seconds) / 3600)} of machine time${measured ? " (measured)" : ""}` : seconds ? `, about ${esc(shortDuration(seconds))}` : "";
  // The diffusers presets say what they make in their own words.
  if (info.text) return `<b>${names[q]}</b> <span class="muted">${esc(info.text)}, ${info.steps} steps${cost}</span>`;
  const what = fast ? `${info.steps} steps` : q === "default" ? `${info.steps} steps, the standard settings` : q === "fast" ? `${info.steps} steps, sharper sampler` : `${info.steps} steps, for the most detail`;
  return `<b>${names[q]}</b> <span class="muted">${what}${cost}</span>`;
}

function shortDuration(seconds) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  return `${(seconds / 60).toFixed(seconds < 600 ? 1 : 0).replace(/\.0$/, "")} min`;
}

// A person's own picture fitted to a model's canvas: its long side brought
// to the canvas's, its shape kept to the nearest 64 pixels a side (the
// grain every family here draws on), as a PNG.
async function fitPicture(file, side) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`${file.name} could not be read as a picture; a JPEG, PNG or WebP works`);
  }
  const scale = side / Math.max(bitmap.width, bitmap.height);
  const snap = (n) => Math.max(256, Math.round((n * scale) / 64) * 64);
  const c = document.createElement("canvas");
  c.width = snap(bitmap.width);
  c.height = snap(bitmap.height);
  c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close?.();
  return { data: c.toDataURL("image/png"), width: c.width, height: c.height };
}

// The Try it box of an image or video model. What it works from is read
// once, and each part of the box is drawn and wired from that.
function renderImage(box, t) {
  const win = imageWindow(box, t);
  drawImageForm(win);
  wireImageForm(win);
  wireClipSettings(win);
  showKeptResults(win);
  wireClipInputs(win);
  wireQueue(win);
  resumeRuns(win);
}

// What a model's Try it box works from: what the model offers, what was
// chosen last time, and the lengths a clip can be.
function imageWindow(box, t) {
  const plan = state.plan;
  let saved = "default";
  let level = "medium";
  try {
    saved = localStorage.getItem("imageQuality") || "default";
    level = localStorage.getItem("videoLevel") || "medium";
  } catch {
    // no storage
  }
  const video = t.kind === "video";
  // A clip is asked for by length and quality; a picture by preset.
  const spec = video && plan?.video ? plan.video : null;
  // A level a model does not have, or one this machine's cards are too
  // small for (4K on LTX-2), falls back to Medium.
  const levelBlocked = (l) => {
    const lv = spec?.levels?.[l];
    if (lv?.needsAgent && state.rental?.agentVersion != null && state.rental.agentVersion < lv.needsAgent) return "needs a machine on the current image";
    if (lv?.minGb && state.rental?.gb && state.rental.gb < lv.minGb) return `this machine has ${state.rental.gb} GB`;
    return "";
  };
  if (spec && (!spec.levels[level] || levelBlocked(level))) level = "medium";
  // Beyond what the model makes in one shot, a clip is made as pieces,
  // each from the last frame of the one before, when the model can start
  // from a picture; up to a minute.
  const longMax = spec ? (t.startPicture ? Math.min(60, spec.maxSeconds * 6) : spec.maxSeconds) : 0;
  // Two kinds of clip, chosen apart: a short one, which is one shot, and a
  // long one, which is pieces joined. The kind and the length asked for
  // each are kept.
  const canLong = Boolean(spec) && longMax > spec.maxSeconds;
  // A scene: Claude lays a sequence of events out as shots, each with its
  // own description and length, made as pieces are.
  const canScene = canLong && claudeAvailable();
  const sceneMin = spec ? Math.min(longMax, spec.minSeconds * 2) : 0;
  let clipKind = "short";
  let longSeconds = 30;
  let sceneSeconds = 30;
  try {
    const k = localStorage.getItem("clipKind");
    if (canLong && k === "long") clipKind = "long";
    if (k === "scene") clipKind = canScene ? "scene" : canLong ? "long" : "short";

    longSeconds = Number(localStorage.getItem(`longSeconds:${t.repo}`)) || 30;
    sceneSeconds = Number(localStorage.getItem(`sceneSeconds:${t.repo}`)) || 30;
  } catch {
    // no storage
  }
  if (spec) {
    longSeconds = Math.min(longMax, Math.max(spec.maxSeconds + 1, Math.round(longSeconds)));
    sceneSeconds = Math.min(longMax, Math.max(sceneMin, Math.round(sceneSeconds)));
  }
  let shortSeconds = spec?.defaultSeconds ?? 0;
  const qualities = plan?.qualities ?? {};
  const addon = t.engine === "addon";
  const bases = addon ? t.bases ?? [] : [];
  const variants = addon ? t.variants ?? [] : [];
  const videoLora = addon && t.addonKind === "video-lora";
  const baseName = videoLora ? String(t.base ?? "").split("/").pop() : "";
  const what = video ? "clip" : "picture";
  const price = state.plan?.remote && state.rental?.rented ? state.rental.costPerHour : null;
  return { box, t, plan, saved, level, video, spec, levelBlocked, longMax, canLong, canScene, sceneMin, clipKind, longSeconds, sceneSeconds, shortSeconds, qualities, addon, bases, variants, videoLora, baseName, what, price };
}

// The lengths a clip of this kind can be, and the one asked for last.
function clipLengthRange(win, kind) {
  const { spec, longMax, sceneMin } = win;
  return kind === "scene" ? { min: sceneMin, max: longMax, value: win.sceneSeconds } : kind === "long" ? { min: spec.maxSeconds + 1, max: longMax, value: win.longSeconds } : { min: spec.minSeconds, max: spec.maxSeconds, value: win.shortSeconds };
}

// The line under the length, for each kind of clip.
function clipLengthHelp(win, kind) {
  const { spec, longMax, sceneMin } = win;
  return kind === "scene" ? `${sceneMin} to ${longMax} s in all. Claude splits it into shots of ${spec.minSeconds} to ${spec.maxSeconds} s, which you check first.` : kind === "long" ? `${spec.maxSeconds + 1} to ${longMax} s, made from your words in pieces of up to ${spec.maxSeconds} s, joined.` : `${spec.minSeconds} to ${spec.maxSeconds} s, one continuous shot${spec.sound ? " with sound" : ""}.`;
}

// The form: settings, the prompt, the queue and where results land.
function drawImageForm(win) {
  const { box, t, plan, saved, level, video, spec, levelBlocked, longMax, canLong, canScene, clipKind, qualities, addon, bases, variants, videoLora, baseName, what } = win;
  const options = Object.entries(qualities).map(([q, info]) => `<label><input type="radio" name="quality" value="${q}" ${q === saved ? "checked" : ""}> ${qualityLabel(q, info, plan.fast)}</label>`).join("");
  const remote = t.remote ? `<div class="notice info">Pictures are made by the image server at ${esc(t.remote)} with the model it has loaded. Change this in Settings.</div>` : "";
  const loaded = plan?.keepsLoaded && !t.remote && !t.agent ? `<p class="muted small loaded-note"><span>After the first picture the model stays loaded in memory for a quarter of an hour, so the next ones skip the loading time.</span><button class="ghost" id="unload-model">Unload now</button></p>` : "";
  const style = plan?.style ? `<p class="muted small style-note"><b>${plan.style.kind === "anime" ? "Anime model." : "Realistic model."}</b> ${esc(plan.style.text)}</p>` : "";
  const scale0 = videoLora ? String(t.strength ?? 1) : t.addonKind === "lora" ? "0.8" : "0.6";
  const addonHtml = addon ? `<div class="addon-setup">
      ${bases.length ? `<label class="field"><span>${videoLora ? "Applied to" : "Base model on the rented GPU"}</span><select id="addon-base">${bases.map((b, i) => `<option value="${i}">${esc(b.label)}${videoLora ? " · on the rented GPU" : b.xl ? " · SDXL" : " · SD 1.5"}</option>`).join("")}</select></label>` : `<div class="notice warn">${videoLora ? `${esc(baseName)} is not on the rented GPU yet. Open ${esc(baseName)}, download it on the rented GPU, then come back here: this LoRA is applied to it.` : "No base model is on the rented GPU yet. Open a Stable Diffusion 1.5 or SDXL model from the Easy to set up list, download it on the rented GPU, then come back here."}</div>`}
      <label class="field"><span>Variant</span><select id="addon-variant">${variants.map((v, i) => `<option value="${i}">${esc(v.label)}${v.gb ? `, ${v.gb.toFixed(2)} GB` : ""}</option>`).join("")}</select>${videoLora ? "" : `<small class="muted">Pick the variant made for the base's family: SD 1.5 variants for SD 1.5 bases, SDXL for SDXL.</small>`}</label>
      ${t.addonKind === "ip-adapter" ? `<label class="field"><span>Reference picture</span><input type="file" id="addon-ref" accept="image/*"><small class="muted">${variants.some((v) => v.faceid) ? "A clear photo of the face to keep." : "The picture whose subject or style to carry over."}</small></label>` : ""}
      <label class="field"><span>Strength <output id="addon-scale-out">${scale0}</output></span><input type="range" id="addon-scale" min="0.1" max="1.5" step="0.05" value="${scale0}"><small class="muted">${videoLora ? "How strongly the LoRA's effect is applied: 1 is as trained, lower is subtler, above 1 can distort." : "How strongly the add-on steers the result: lower is subtler, higher can distort."}</small></label>
      ${videoLora && t.triggerPrompt ? `<p class="muted small">The words this LoRA was trained on are filled in below; add to them.</p>` : ""}
    </div>` : "";
  const save = autosaveSettings();
  const settingsHtml = spec ? `<div class="clip-settings">
      ${canLong ? `<div class="clip-tabs" role="tablist">
        <button type="button" role="tab" class="clip-tab" data-kind="short"><b>Short clip</b><span>${spec.minSeconds}–${spec.maxSeconds} s, one shot</span></button>
        <button type="button" role="tab" class="clip-tab" data-kind="scene"><b>Scene</b><span>up to ${longMax} s, joined shots</span></button>
      </div>
      <div class="scene-how" id="clip-kind">
        <input type="radio" name="clipKind" value="short" ${clipKind === "short" ? "checked" : ""} hidden>
        ${canScene ? `<label><input type="radio" name="clipKind" value="scene" ${clipKind === "scene" ? "checked" : ""}> Claude lays out the shots</label>` : ""}
        <label ${canScene ? "" : "hidden"}><input type="radio" name="clipKind" value="long" ${clipKind === "long" ? "checked" : ""}> My words, in pieces</label>
      </div>` : ""}
      <label class="field seconds"><span>Length in seconds</span><input type="number" id="video-seconds" min="${clipLengthRange(win, clipKind).min}" max="${clipLengthRange(win, clipKind).max}" step="1" value="${clipLengthRange(win, clipKind).value}"><small class="muted" id="seconds-help">${clipLengthHelp(win, clipKind)}</small></label>
      <div class="effort-title">Quality</div>
      <div class="quality" id="video-level">${Object.keys(spec.levels).map((l) => `<label><input type="radio" name="level" value="${l}" ${l === level ? "checked" : ""} ${levelBlocked(l) ? "disabled" : ""}> <b>${esc(spec.levels[l].label ?? l[0].toUpperCase() + l.slice(1))}</b> <span class="muted">${esc(spec.levels[l].text)}${levelBlocked(l) ? ` (${levelBlocked(l)})` : ""}</span></label>`).join("")}</div>
      <details class="levels-note muted small"><summary>What the levels change</summary>Low draws smaller with fewer passes. Medium and High draw at the model's full size; High adds passes${claudeAvailable() ? " and has Claude expand your words first" : ""}.${spec.levels.ultra ? " 4K draws about nine times the canvas of 720p, so it takes about nine times as long and needs the largest cards." : ""}</details>
      ${video && t.engine === "diffusers" && t.agent ? `<div class="speed-switches">
        <label class="check small fast-passes"><input type="checkbox" id="fast-passes" ${fastPasses(t.repo) ? "checked" : ""}> Skip passes that barely change <span class="muted">about a third quicker at any level; fine detail softens a little. ${cacheMachineTooOld() ? "Needs a machine on the current image." : "Off for the keeper if it shows."}</span></label>
        <label class="check small fp8-weights"><input type="checkbox" id="fp8-weights" ${fp8Weights(t.repo) ? "checked" : ""} ${state.rental?.fp8 === false ? "disabled" : ""}> fp8 weights <span class="muted">the passes' arithmetic on the card's fp8 units: about a quarter quicker, more with the blocks compiled; a touch less precise. ${state.rental?.fp8 === false ? `This card (${esc(state.rental?.gpu ?? "")}) has no fp8 units; L40S, RTX 4090 and 5090, H100, H200 and B200 do.` : speedMachineTooOld() ? "Needs a machine on the current image." : "The model is loaded again when this changes."}</span></label>
        <label class="check small compiled-blocks"><input type="checkbox" id="compiled-blocks" ${compiledBlocks(t.repo) ? "checked" : ""}> Compile the blocks <span class="muted">10 to 25 percent quicker from the second clip; the first after a start, and after a LoRA change, waits a minute or two for the compiler. ${speedMachineTooOld() ? "Needs a machine on the current image." : ""}</span></label>
      </div>` : ""}
      <p class="muted small estimate" id="estimate"></p>
    </div>` : `<div class="effort-title">Effort</div>
    <div class="quality" id="quality">${options}</div>`;
  box.innerHTML = `<h3>Try it</h3>
    ${remote}
    ${style}
    ${addonHtml}
    ${settingsHtml}
    ${video && t.startPicture ? `<label class="field"><span>Starting picture${t.startPicture === "required" ? "" : " (optional)"}</span><input type="file" id="video-start" accept="image/*"><small class="muted">The clip begins from it.</small></label>` : ""}
    ${!video && !addon && t.agent && t.picture ? `<label class="field"><span>Picture to change${t.picture === "required" ? "" : " (optional)"}</span><input type="file" id="video-start" accept="image/*"><small class="muted">${t.picture === "required" ? "A photo or picture of yours. This model changes it as your words say (brighten it, remove the sign, make it a watercolour) and keeps the rest." : "A photo or picture of yours, to paint over as your words describe. Without one, the picture is drawn from the words alone."}</small></label>
    ${t.picture === "optional" ? `<label class="field" id="picture-change-field" hidden><span>How much to change <output id="picture-change-out">0.50</output></span><input type="range" id="picture-change" min="0.1" max="0.95" step="0.05" value="0.5"><small class="muted">Low keeps your picture almost as it is; high repaints it freely, keeping only its layout. Describe the whole picture as it should look, not only the change.</small></label>` : ""}` : ""}
    ${video && t.clip ? `<label class="field"><span>${t.clip === "instruction" ? "The clip to change" : "Starting clip (optional)"}</span><input type="file" id="video-clip" accept="video/mp4,video/webm,video/quicktime,video/*"><small class="muted" id="video-clip-help">${clipHelp(t)}</small></label>
    ${t.clip === "strength" ? `<label class="field" id="video-change-field" hidden><span>How much to change <output id="video-change-out">0.70</output></span><input type="range" id="video-change" min="0.1" max="0.95" step="0.05" value="0.7"><small class="muted">Low keeps the clip almost as it is; high repaints it freely, keeping only its motion and framing.</small></label>` : ""}
    <label class="field" id="video-region-field" hidden><span>Only change (optional)</span><input type="text" id="video-region" maxlength="120" placeholder="for example: the watch on his wrist"><small class="muted">Name the part of the clip to change and the rest is kept exactly. A small vision model on the machine finds the part in every frame, so it follows it as it moves, and keeps the person's face and hair out of it unless you name them; with a LoRA ticked, its effect lands there alone. ${t.clip === "strength" ? "With a part named, describe what that part should become." : "Say in the description what the part should become."}</small></label>
    ${t.references == null ? `<label class="field"><span>Reference pictures (optional, up to 3)</span><input type="file" id="video-refs" accept="image/*" multiple><small class="muted">Photos of who or what to put into the clip. The model takes no pictures of its own: Claude puts what is in each into words that go with yours${claudeAvailable() ? "" : " (an Anthropic key in Settings is needed for this)"}, so a likeness is approximate.</small></label>` : ""}` : ""}
    ${video && t.references === true ? `<label class="field"><span>Reference pictures (optional, up to 9)</span><input type="file" id="video-refs" accept="image/*" multiple><small class="muted">Photos of the people and things to show. Used instead of the starting picture.</small></label>` : video && t.references === false ? `<p class="muted small ref-note"><span>Optional: clips from several photos at once need ${t.referenceGb ? `${t.referenceGb.toFixed(0)} GB` : "an extra part"} more on the machine${t.referenceGrowTo ? `, more than its disk has free` : ""}.</span> ${t.referenceGrowTo ? (state.rental?.provider === "vast" ? `<button class="ghost" id="replace-for-refs">Replace the machine with a ${t.referenceGrowTo} GB disk</button>` : `<button class="ghost" id="grow-for-refs">Grow the disk to ${t.referenceGrowTo} GB</button>`) : `<button class="ghost" id="get-refs">Add it</button>`}</p>` : ""}
    ${video && t.lastPicture ? `<label class="field"><span>Last picture</span><select id="video-last"><option value="same" ${t.lastPicture === "same" ? "selected" : ""}>the same picture: the clip ends where it began</option><option value="none" ${t.lastPicture === "none" ? "selected" : ""}>none: the clip ends where the model takes it</option><option value="file">another picture</option></select><input type="file" id="video-last-file" accept="image/*" hidden><small class="muted">${t.lastPicture === "same" ? "This LoRA was trained to come back to its starting frame, a full orbit; keep the same picture unless you want it to end elsewhere." : "The model can be given a frame to end on."}</small></label>` : ""}
    <div class="prompt-input">
      <textarea id="image-prompt" rows="2" placeholder="${t.clip === "instruction" ? "Say what to change in the clip, for example: change the print on the shirt to read 2020" : video ? "Describe a short clip, for example: waves rolling onto a beach at dusk, slow camera pan" : t.picture === "required" ? "Say what to change in your picture, for example: brighten it without washing out the sky" : "Describe a picture, for example: a lighthouse at dusk, oil painting"}"></textarea>
      <span class="go-buttons"><button class="primary" id="image-go">${video ? "Generate a clip" : "Generate"}</button>${t.agent ? `<button class="ghost" id="queue-add" title="Starts as soon as the machine is free of the request under way, then the next after it; each is kept here and saved as it finishes">Add to queue</button>` : ""}${canScene ? `<button class="primary" id="scene-preview" hidden title="Claude lays the scene out as shots and shows them here, to read and change; nothing goes to the machine until you say so. This works while the machine is busy with something else">Preview Claude's scene setup</button>` : ""}</span>
    </div>
    ${t.agent && claudeAvailable() ? `<p class="tools-row suggest-row"><button class="ghost" id="suggest-go" title="Claude reads what you typed, and the starting picture if there is one, and writes the description these models follow best; with a LoRA ticked, in the shape its creator prompts for it, with the strength and settings they call for; you choose whether to use it">${esc(suggestLabel(t))}</button></p>
    <div class="suggest" id="suggest" hidden></div>` : ""}
    <label class="field avoid">
      <span>Avoid</span>
      <input type="text" id="image-negative" placeholder="anime, cartoon, drawing, blurry, extra fingers">
      <small class="muted">Models can't read "no" in the description, so list unwanted things here.</small>
    </label>
    ${video && t.engine === "diffusers" && t.agent && fullAccess() ? `<details class="loras" id="loras" ${loraSummary(t).on ? "open" : ""}><summary>LoRAs and fine-tunes <span class="muted small" id="loras-count">${esc(loraSummary(t).text)}</span></summary><div id="loras-body"></div></details>` : ""}
    ${t.agent ? `<div class="queue" id="queue" hidden>
      <p class="muted small"><b>Queue.</b> Runs one after another by itself; each result is kept here.</p>
      <ol id="queue-list"></ol>
      <p class="tools-row"><button class="primary" id="queue-go" hidden>Start all</button><button class="ghost" id="queue-clear">Clear the queue</button></p>
      <p class="muted small" id="queue-estimate"></p>
    </div>
    <label class="check queue-hold" title="Held, requests added to the queue wait there until Start all; otherwise each starts as soon as the machine is free"><input type="checkbox" id="queue-hold" ${queueHeld() ? "checked" : ""}> Hold the queue: collect requests and start them by hand</label>` : ""}
    ${loaded}
    ${t.agent ? `<label class="check autosave" title="Finished results are kept in this browser whatever happens; this also saves each one to your computer as it comes, so a finished clip is never lost to a stopped machine or a closed page"><input type="checkbox" id="autosave" ${save.on ? "checked" : ""}> Also save each ${what} to this computer, up to <input type="number" id="autosave-mb" min="1" max="5000" step="1" value="${save.maxMb}"> MB</label>` : ""}
    ${t.agent ? `<label class="check stop-after" title="The machine stops once everything asked for here is made or has failed; its models stay on its disk and Start brings it back"><input type="checkbox" id="image-stop-after"> Stop the rented GPU when everything asked for here is made${state.rental?.costPerHour ? ` (${money(state.rental.costPerHour)} an hour)` : ""}</label>` : ""}
    <div class="status-line muted small" id="image-status" hidden></div>
    <pre class="log" id="image-log" data-repo="${esc(t.repo)}" hidden></pre>
    <div id="image-out"></div>
    <div id="kept"></div>`;
}

// The small controls of the form, and Claude's suggestion for the words.
function wireImageForm(win) {
  const { box, t, video, spec, videoLora } = win;
  box.querySelector("#unload-model")?.addEventListener("click", async () => {
    await api.post("/api/unload", {});
    notice("The image model was unloaded from memory.", "ok");
  });
  box.querySelector("#addon-scale")?.addEventListener("input", (e) => (box.querySelector("#addon-scale-out").value = e.target.value));
  // How much of a person's own picture to change is asked once one is picked.
  box.querySelector("#picture-change")?.addEventListener("input", (e) => (box.querySelector("#picture-change-out").value = Number(e.target.value).toFixed(2)));
  if (box.querySelector("#picture-change-field")) box.querySelector("#video-start")?.addEventListener("change", (e) => (box.querySelector("#picture-change-field").hidden = !e.target.files.length));
  box.querySelector("#video-last")?.addEventListener("change", (e) => {
    const file = box.querySelector("#video-last-file");
    if (file) file.hidden = e.target.value !== "file";
  });
  if (videoLora && t.triggerPrompt && !box.querySelector("#image-prompt").value.trim()) box.querySelector("#image-prompt").value = t.triggerPrompt;
  // Claude suggests a better description for what was typed, with the
  // starting picture in front of it when there is one: the words these
  // models follow, the unwanted moved to the avoid list, the motion spelt
  // out. The person reads it and chooses to use it or not.
  box.querySelector("#suggest-go")?.addEventListener("click", async () => {
    const btn = box.querySelector("#suggest-go");
    const out = box.querySelector("#suggest");
    const typed = $("#image-prompt").value.trim();
    if (!typed) {
      $("#image-prompt").focus();
      return;
    }
    btn.disabled = true;
    out.hidden = false;
    out.innerHTML = `<p class="muted small">Claude is reading what you typed${box.querySelector("#video-start")?.files[0] ? " and the starting picture" : ""}</p>`;
    let image = null;
    const file = box.querySelector("#video-start")?.files[0] ?? null;
    if (file && file.size <= 5 * 1048576) {
      try {
        image = { media_type: file.type || "image/png", data: (await readAsDataUrl(file)).split(",")[1] };
      } catch {
        image = null;
      }
    }
    const now = video && spec ? chosenSettings(win) : null;
    // With LoRAs ticked, Claude is shown how their creators prompt for them.
    const loras = video ? await loraContext(t) : [];
    if (loras.length) out.innerHTML = `<p class="muted small">Claude is reading what you typed${file ? ", the starting picture" : ""} and how ${loras.map((l) => l.name).join(" and ")} ${loras.length > 1 ? "are" : "is"} prompted for</p>`;
    const got = await claudeText({ kind: "prompt", mode: "suggest", clip: video, model: t.repo, prompt: typed, negative: $("#image-negative").value.trim(), ...(now && now.kind !== "scene" && now.q?.frames ? { seconds: clipSeconds(now.q) } : {}), ...(image ? { image } : {}), ...(loras.length ? { loras } : {}) });
    btn.disabled = false;
    const description = /^Description:\s*(.+)$/m.exec(got.text)?.[1]?.trim();
    if (!got.text || !description) {
      out.innerHTML = `<p class="muted small">No suggestion: ${esc(got.why || "Claude wrote no Description line")}.</p>`;
      return;
    }
    const avoid = (/^Avoid:\s*(.+)$/m.exec(got.text)?.[1] ?? "").trim();
    const avoidText = /^(nothing|none|-)\.?$/i.test(avoid) ? "" : avoid;
    const why = (/^Why:\s*([\s\S]+)$/m.exec(got.text)?.[1] ?? "").trim();
    const changes = loras.length ? suggestedLoraChanges(got.text, loras) : { strengths: [], settings: null };
    showSuggestion(win, { description, avoidText, why, strengths: changes.strengths, settings: changes.settings, loraKey: loras[0]?.key ?? null, loraNames: loras.map((l) => l.name) });
  });
  const saveAutosave = () => rememberAutosave({ on: box.querySelector("#autosave").checked, maxMb: Number(box.querySelector("#autosave-mb").value) || 150 });
  box.querySelector("#autosave")?.addEventListener("change", saveAutosave);
  box.querySelector("#autosave-mb")?.addEventListener("change", saveAutosave);
}

// Claude's suggestion, kept until it is used or set aside, so the window
// can be left and opened again with it still there.
function showSuggestion(win, sug) {
  const { box, t } = win;
  const out = (box.isConnected ? box : liveImageBox(win))?.querySelector("#suggest");
  const keptRec = (state.runs ??= {})[t.repo] ??= { lines: [], active: false, failed: [] };
  if (!out) {
    keptRec.suggestion = sug;
    return;
  }
  const kept = (state.runs ??= {})[t.repo] ??= { lines: [], active: false, failed: [] };
  kept.suggestion = sug;
  const { description, avoidText, why, strengths = [], settings = null, loraNames = [] } = sug;
  out.hidden = false;
  out.innerHTML = `<p class="muted small"><b>Claude suggests${loraNames.length ? `, fitted to ${esc(loraNames.join(" and "))}` : ""}</b>${why ? ` · ${esc(why)}` : ""}</p>
      <textarea class="suggest-text" rows="${loraNames.length ? 7 : 4}">${esc(description)}</textarea>
      ${avoidText ? `<p class="muted small">Avoid: <span class="suggest-avoid">${esc(avoidText)}</span></p>` : ""}
      ${strengths.length ? `<p class="muted small suggest-strength">Strength: ${strengths.map((x) => `${esc(x.name)} from ${x.from.toFixed(2)} to ${x.to.toFixed(2)}`).join("; ")}</p>` : ""}
      ${settings ? `<p class="muted small suggest-settings">Settings: ${esc(settingsLabel(settings))} for clips with ${esc(loraNames[0] ?? "it")}</p>` : ""}
      <p class="tools-row"><button class="primary" id="suggest-use">Use it</button><button class="ghost" id="suggest-keep">Keep mine</button></p>`;
  out.querySelector(".suggest-text").addEventListener("input", (e) => (sug.description = e.target.value));
  out.querySelector("#suggest-use").addEventListener("click", () => {
    $("#image-prompt").value = out.querySelector(".suggest-text").value.trim();
    if (avoidText) $("#image-negative").value = avoidText;
    // The strength and settings go onto the LoRAs' own rows, and stay with them.
    if (strengths.length || settings) {
      const nb = loraBook(t.repo);
      for (const x of strengths) {
        if (!nb.items[x.key]) continue;
        nb.items[x.key].scale = x.to;
        if (x.key in nb.on) nb.on[x.key] = x.to;
      }
      if (settings && sug.loraKey && nb.items[sug.loraKey]) nb.items[sug.loraKey].settings = { ...settings, from: "Claude" };
      saveLoraBook(t.repo, nb);
      const live = box.isConnected ? box : liveImageBox(win);
      if (live?.querySelector("#loras")) wireLoras(live, t, () => {
        refreshEstimate(win);
        const sb = live.querySelector("#suggest-go");
        if (sb) sb.textContent = suggestLabel(t);
      });
      refreshEstimate(win);
    }
    out.hidden = true;
    delete kept.suggestion;
    $("#image-prompt").focus();
  });
  out.querySelector("#suggest-keep").addEventListener("click", () => {
    out.hidden = true;
    delete kept.suggestion;
  });
}

// What is asked for right now: the preset for a picture, the length and
// quality for a clip, with the time guessed from them and the clips made
// here before.
function chosenSettings(win) {
  const { box, t, video, spec, canLong, qualities } = win;
  if (!spec) {
    const quality = box.querySelector("input[name=quality]:checked")?.value ?? "default";
    const q = qualities[quality];
    return { quality, q, text: q?.text ? `${quality}, ${q.text}` : quality, estimate: null };
  }
  const lvl = box.querySelector("input[name=level]:checked")?.value ?? "medium";
  // A clip to edit sets the length: one shot, its frames spread over the clip.
  const clipSecs = Number(box.dataset.clipSeconds) || 0;
  const kind = clipSecs ? "short" : canLong ? box.querySelector("input[name=clipKind]:checked")?.value ?? "short" : "short";
  const range = clipLengthRange(win, kind);
  const asked = clipSecs ? Math.min(spec.maxSeconds, Math.max(spec.minSeconds, clipSecs)) : Math.min(range.max, Math.max(range.min, Number(box.querySelector("#video-seconds")?.value) || range.value));
  // Longer than one shot: equal pieces, each within the model's length.
  // A scene's shots are Claude's to lay out; until then the guess is
  // equal pieces of the model's length.
  const scene = kind === "scene";
  const pieces = scene ? Math.max(2, Math.ceil(asked / spec.maxSeconds)) : asked > spec.maxSeconds ? Math.ceil(asked / spec.maxSeconds) : 1;
  const seconds = asked / pieces;
  const each = clipEstimate(spec, lvl, seconds, t.repo);
  const q = { steps: each.level.steps, width: each.level.width, height: each.level.height, frames: each.frames, fps: spec.fps, cfg: spec.cfg, ...(each.level.expand && !scene ? { expand: true } : {}) };
  if (clipSecs) {
    q.frames = clipFrames(clipSecs, spec);
    q.fps = clipFps(q.frames, clipSecs);
  }
  // The steps and guidance a ticked LoRA's creator used, when chosen
  // under LoRAs: a turbo LoRA wants its few steps and no guidance.
  const follow = t.engine === "diffusers" && t.agent ? loraSettings(t) : null;
  if (follow?.steps) q.steps = follow.steps;
  if (follow?.cfg != null) q.cfg = follow.cfg;
  // Passes skipped when they would barely change anything: quicker, a little softer.
  if (video && fastPasses(t.repo) && !cacheMachineTooOld()) q.cache = CACHE_THRESHOLD;
  // fp8 weights on a card that has the units for them, and compiled blocks (image 27).
  if (video && fp8Weights(t.repo) && !speedMachineTooOld() && state.rental?.fp8 !== false) q.fp8 = true;
  if (video && compiledBlocks(t.repo) && !speedMachineTooOld()) q.compile = true;
  const stepScale = (q.steps / each.level.steps) * (q.cache ? CACHE_TIME : 1) * (q.fp8 ? FP8_TIME : 1) * (q.compile ? COMPILE_TIME : 1);
  const eachText = clipSecs ? `editing the clip (${clipSecs.toFixed(1)} s, ${q.frames} frames) at ${lvl} quality, ${each.level.width} by ${each.level.height}, ${q.steps} steps` : `${(each.frames / spec.fps).toFixed(1)} s at ${lvl} quality, ${each.level.width} by ${each.level.height}, ${each.frames} frames, ${q.steps} steps`;
  const estimate = pieces > 1 || stepScale !== 1 ? { ...each, seconds: each.seconds * pieces * stepScale } : each;
  const text = scene ? `about ${asked} s as a scene of shots laid out by Claude, at ${lvl} quality, ${each.level.width} by ${each.level.height}, ${q.steps} steps` : pieces > 1 ? `${((each.frames * pieces) / spec.fps).toFixed(1)} s as ${pieces} pieces of ${eachText}` : eachText;
  return { kind, asked, level: lvl, seconds, pieces, q, eachText, text, estimate, each, follow };
}

function refreshEstimate(win) {
  const { box, t, spec, price } = win;
  const el = box.querySelector("#estimate");
  if (!el || !spec) return;
  const c = chosenSettings(win);
  const est = c.estimate;
  const load = loadSeconds(t.repo);
  const each = c.each ?? est;
  const shape = c.kind === "scene" ? `a scene of about ${c.asked} seconds, made as shots Claude lays out (guessed here as ${c.pieces} of about ${(each.frames / spec.fps).toFixed(1)} s) at ${each.level.width} by ${each.level.height}, ${c.q.steps} steps, each starting where the last ended, then joined (a soft seam at each cut)` : c.pieces > 1 ? `a ${((each.frames * c.pieces) / spec.fps).toFixed(1)}-second clip made as ${c.pieces} pieces of ${(each.frames / spec.fps).toFixed(1)} s at ${each.level.width} by ${each.level.height}, ${each.frames} frames each, ${c.q.steps} steps, each starting where the last ended, then joined (a soft seam at each join)` : `a ${(each.frames / spec.fps).toFixed(1)}-second clip at ${each.level.width} by ${each.level.height}, ${each.frames} frames, ${c.q.steps} steps`;
  el.textContent = `About ${shortDuration(est.seconds)}${price ? ` and ${money((price * est.seconds) / 3600)} of machine time` : ""}${c.pieces > 1 ? " in all" : ""} for ${shape}${est.n ? ` (adjusted from the last ${est.n} clip${est.n === 1 ? "" : "s"} made here)` : " (a guess until the first clip is timed)"}.${load ? ` The first clip after a start adds about ${shortDuration(load)} to load the model.` : ""}${c.follow ? ` Steps and guidance follow what ${c.follow.name}'s creator used (${settingsLabel(c.follow)}), as chosen under LoRAs.` : ""}${c.q.cache ? " Passes that barely change are skipped." : ""}${c.q.fp8 ? " The weights are fp8." : ""}${c.q.compile ? " The blocks are compiled, so the first clip after a start or a LoRA change waits a minute or two more." : ""}`;
  // Above what this machine has run out of memory at: said before asking.
  const limit = memoryLimit(t.repo);
  const over = limit && each.frames * each.level.width * each.level.height >= limit.load;
  el.classList.toggle("warn", Boolean(over));
  if (over) el.textContent += ` ${tooBigText(win, limit, c.level, c.seconds)}`;
}

// The longest clip at a level that stays under the machine's known limit.
function fitsUnder(win, limit, level, seconds) {
  const { spec } = win;
  const lv = spec.levels[level] ?? spec.levels.medium;
  const least = framesFor(spec.minSeconds, spec);
  for (let f = framesFor(seconds, spec) - spec.frameStep; f >= least; f -= spec.frameStep) {
    if (f * lv.width * lv.height < limit.load) return Math.round((f / spec.fps) * 10) / 10;
  }
  return null;
}

function tooBigText(win, limit, level, seconds) {
  const { t } = win;
  const shorter = fitsUnder(win, limit, level, seconds);
  const fit = fitLoad(t.repo);
  const known = !fit ? "." : fit.load >= limit.load ? "; the same size was made here once, so it is on the edge." : `; ${fit.text} is known to.`;
  return `This machine ran out of memory at ${limit.text}, so this is likely too big for it. ${shorter ? `About ${shorter} seconds at ${level} quality should fit` : "A lower quality should fit"}${known}`;
}

// A clip's length, quality and kind, and the scene preview.
function wireClipSettings(win) {
  const { box, t, canLong, canScene, clipKind } = win;
  box.querySelector("#video-seconds")?.addEventListener("input", () => {
    const kind = canLong ? box.querySelector("input[name=clipKind]:checked")?.value ?? "short" : "short";
    const n = Number(box.querySelector("#video-seconds").value);
    if (n) {
      if (kind === "long" || kind === "scene") {
        if (kind === "long") win.longSeconds = n;
        else win.sceneSeconds = n;
        try {
          localStorage.setItem(`${kind}Seconds:${t.repo}`, String(n));
        } catch {
          // no storage
        }
      } else win.shortSeconds = n;
    }
    refreshEstimate(win);
  });
  // Switching kinds moves the length box to that kind's range and the
  // length last asked for in it.
  for (const r of box.querySelectorAll("input[name=clipKind]")) r.addEventListener("change", () => {
    try {
      localStorage.setItem("clipKind", r.value);
    } catch {
      // no storage
    }
    const range = clipLengthRange(win, r.value);
    const sec = box.querySelector("#video-seconds");
    sec.min = String(range.min);
    sec.max = String(range.max);
    sec.value = String(range.value);
    box.querySelector("#seconds-help").textContent = clipLengthHelp(win, r.value);
    promptPlaceholder(win, r.value);
    syncClipTabs(win);
    showKindButtons(win);
    refreshEstimate(win);
  });
  for (const tab of box.querySelectorAll(".clip-tab")) tab.addEventListener("click", () => {
    const kind = box.querySelector("input[name=clipKind]:checked")?.value ?? "short";
    if ((tab.dataset.kind === "short") === (kind === "short")) return;
    let next = "short";
    if (tab.dataset.kind === "scene") {
      let last = null;
      try {
        last = localStorage.getItem("sceneHow");
      } catch {
        // no storage
      }
      next = canScene && last !== "long" ? "scene" : "long";
    }
    const radio = box.querySelector(`input[name=clipKind][value=${next}]`);
    if (!radio) return;
    radio.checked = true;
    radio.dispatchEvent(new Event("change"));
  });
  for (const r of box.querySelectorAll(".scene-how input[name=clipKind]")) r.addEventListener("change", () => {
    if (r.value === "short") return;
    try {
      localStorage.setItem("sceneHow", r.value);
    } catch {
      // no storage
    }
  });
  if (canLong) syncClipTabs(win);
  if (canLong) promptPlaceholder(win, clipKind);
  showKindButtons(win);
  box.querySelector("#scene-preview")?.addEventListener("click", async () => {
    const prompt = $("#image-prompt").value.trim();
    if (!prompt) return;
    const item = makeImageItem(win, prompt);
    if (!item.scene) return;
    previewScene(win, item);
  });
  // Opened again: a scene preview or a suggestion left on show is back as
  // it was, once the rest of the window is set up.
  queueMicrotask(() => {
    const kept = state.runs?.[t.repo];
    if (!box.isConnected || !kept) return;
    // The words being typed, as they were left.
    const words = box.querySelector("#image-prompt");
    const avoid = box.querySelector("#image-negative");
    if (kept.draft && words && !words.value) words.value = kept.draft.prompt ?? "";
    if (kept.draft && avoid && !avoid.value) avoid.value = kept.draft.negative ?? "";
    const keepDraft = () => (kept.draft = { prompt: words?.value ?? "", negative: avoid?.value ?? "" });
    words?.addEventListener("input", keepDraft);
    avoid?.addEventListener("input", keepDraft);
    kept.redrawScene = () => {
      if (box.isConnected && kept.scenePending) previewScene(win, kept.scenePending.item, kept.scenePending);
    };
    if (kept.scenePending) previewScene(win, kept.scenePending.item, kept.scenePending);
    else if (kept.sceneWorking) {
      const el = box.querySelector("#suggest");
      if (el) {
        el.hidden = false;
        el.innerHTML = `<p class="muted small">Claude is laying the scene out as shots; they show here first, to change before anything is sent.</p>`;
      }
    } else if (kept.suggestion) showSuggestion(win, kept.suggestion);
  });
  for (const r of box.querySelectorAll("input[name=level]")) r.addEventListener("change", () => {
    try {
      localStorage.setItem("videoLevel", r.value);
    } catch {
      // no storage
    }
    refreshEstimate(win);
  });
  refreshEstimate(win);
}

// The two tabs choose between a short clip and a scene; inside the
// scene, Claude's shots or the words as typed in pieces, as last chosen.
function syncClipTabs(win) {
  const { box, canScene } = win;
  const kind = box.querySelector("input[name=clipKind]:checked")?.value ?? "short";
  for (const tab of box.querySelectorAll(".clip-tab")) {
    const on = (tab.dataset.kind === "short") === (kind === "short");
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", String(on));
  }
  const how = box.querySelector(".scene-how");
  if (how) how.hidden = kind === "short" || !canScene;
}

// Each tab asks for its own kind of words.
function promptPlaceholder(win, kind) {
  const { box } = win;
  const input = box.querySelector("#image-prompt");
  if (input) input.placeholder = kind === "short" ? "Describe one moment, for example: waves rolling onto a beach at dusk, slow camera pan" : "Describe what happens, in order, for example: she walks to the window, opens it, then turns and smiles";
}

// A scene goes by way of the preview: Generate and Add to queue make
// way for it, and come back for the other kinds.
function showKindButtons(win) {
  const { box, canScene } = win;
  const scene = canScene && box.querySelector("input[name=clipKind]:checked")?.value === "scene";
  const go = box.querySelector("#image-go");
  if (go) go.hidden = scene;
  const add = box.querySelector("#queue-add");
  if (add) add.hidden = scene;
  const pv = box.querySelector("#scene-preview");
  if (pv) pv.hidden = !scene;
}

async function previewScene(win, item, given = null) {
  const { box, rec, queue } = win;
  const btn = box.querySelector("#scene-preview");
  if (btn) btn.disabled = true;
  let r;
  try {
    r = await withScene(win, item, { how: "choose", given });
  } finally {
    if (btn) btn.disabled = false;
  }
  if (!r.choice) return;
  // Made now when the machine is free; otherwise it goes next.
  if (r.choice === "run" && !rec.active) return runImages(win, [item], { intro: r.notes });
  item.notes = r.notes;
  queue.push(item);
  $("#image-prompt").value = "";
  $("#image-prompt").dispatchEvent(new Event("input"));
  renderQueue(win);
  drainQueue(win);
}

// What was made here before, and replies to it.
function showKeptResults(win) {
  const { box, t, video, spec, qualities } = win;
  win.reply = reply;
  // What is going on with this model, kept apart from the window: the log
  // lines and whether requests are running. A window left and opened again
  // shows the work as it stands and the lines go on landing in it.
  const rec = ((state.runs ??= {})[t.repo] ??= { lines: [], active: false, failed: [] });
  win.rec = rec;
  // Results shown in this window, above the kept ones.
  rec.shown = new Set();
  reply.canContinue = Boolean(video && t.startPicture);
  // Each card's reply box, as it was left: open or not, the words typed,
  // the mode, the last line said, and a fix plan waiting to be made.
  reply.keep = (entry) => {
    const all = (rec.replies ??= new Map());
    if (!all.has(entry.id)) all.set(entry.id, { open: false, text: "", mode: "change", foot: "" });
    return all.get(entry.id);
  };
  reply.restore = (entry, foot) => {
    if (rec.fixPlans?.has(entry.id)) showFixPlan(win, entry.id, foot);
  };
  renderKept(box, t.repo, rec.shown, t.agent ? reply : null);
  // A reply to a result: what should change, said as to a person. The
  // words are revised with the change in them, by Claude when a key is
  // there and from the reply itself otherwise, and the same model is asked
  // again with the same seed. A picture is painted over at a strength that
  // fits the size of the change, which costs that fraction of a fresh one;
  // a clip cannot be changed in place by these models, so it is made again
  // whole, and the seed keeps the scene close.
  async function reply(entry, text, foot, mode = "change") {
    if (mode === "continue" && entry.kind === "video") return continueClip(win, entry, text, foot);
    if (mode === "change" && piecedClip(entry)) return fixClip(win, entry, text, foot);
    const picture = entry.kind !== "video";
    foot.textContent = claudeAvailable() ? "Claude is writing the revised description" : "Revising the words";
    const revised = await reviseFor(entry, text, t.repo);
    const c = chosenSettings(win);
    // The settings the result was made with: kept with it, or read from its
    // caption for one kept before they were, so a reply never takes the
    // settings chosen for something else.
    const q = entry.q ?? qFromSettings(entry.settings, spec, qualities) ?? c.q;
    const item = { prompt: revised.prompt, negative: revised.negative, quality: entry.quality ?? (!spec && entry.settings ? entry.settings.split(",")[0].trim() : null) ?? c.quality ?? null, q, settings: entry.settings ?? c.text, seed: entry.seed ?? randomSeed(), replyTo: { id: entry.id, text }, startFile: null, estimate: null };
    const lines = [`Reply to the earlier ${picture ? "picture" : "clip"}: "${text}"`, `${revised.by === "Claude" ? "Claude's revised description" : `From your words${revised.why ? ` (Claude: ${revised.why})` : ""}`}: "${item.prompt}"${item.negative ? `, avoiding "${item.negative}"` : ""}.`];
    if (picture) {
      item.paintOver = true;
      item.strength = Math.min(0.9, Math.max(0.2, 1 - revised.keep / 100));
      const took = entry.took ?? (item.quality ? tookSeconds(t.repo, item.quality) : null);
      lines.push(`Painting over the earlier picture with the same seed, keeping about ${Math.round((1 - item.strength) * 100)}% of it: about ${Math.round(item.strength * 100)}% of the time of a fresh one${took ? `, around ${shortDuration(took * item.strength)}` : ""}.`);
    } else {
      if (spec && q?.frames) {
        const base = 0.5 * ((q.width * q.height) / 1e6) * q.frames * q.steps * (spec.heavy ?? 1);
        item.estimate = { base, seconds: Math.max(1, Math.round(base * (calibration(t.repo)?.factor ?? 1))) };
      }
      lines.push(`This model cannot change a clip in place, so it is made again whole from the revised words with the same seed; the scene stays close.${item.estimate ? ` About ${shortDuration(item.estimate.seconds)}.` : ""}`);
    }
    if (entry.seedKept === false) lines.push("This machine's image is from before seeds were passed along, so the remake may differ more than that; a machine on the current image keeps to it.");
    const b = liveImageBox(win);
    if (b) {
      b.querySelector("#image-prompt").value = item.prompt;
      b.querySelector("#image-negative").value = item.negative;
    }
    if (rec.active) {
      win.queue.push(item);
      renderQueue(win);
      for (const line of lines) rec.lines.push(line);
      foot.textContent = "Added to the queue; it goes after what is running.";
      return;
    }
    foot.textContent = "Asked; the log above follows it.";
    runImages(win, [item], { intro: lines });
  }
}

// The window as it stands now: this box while it is on show, or the one
// drawn in its place for the same model; nothing once the model is closed.
function liveImageBox(win) {
  const { t } = win;
  let found = null;
  for (const log of document.querySelectorAll("#image-log")) if (log.dataset.repo === t.repo && log.isConnected) found = log.parentElement;
  return found;
}

function setImageBusy(win, b, on) {
  const { t, rec } = win;
  const go = b.querySelector("#image-go");
  if (go) go.disabled = on;
  const qGo = b.querySelector("#queue-go");
  if (qGo) qGo.disabled = on;
  // A scene preview on show: while the machine works, the way on is the
  // queue; free again, the scene can be made now.
  const sceneGo = b.querySelector("#scene-go");
  if (sceneGo) sceneGo.hidden = on;
  const sceneQueue = b.querySelector("#scene-queue");
  if (sceneQueue) {
    sceneQueue.textContent = `Add to queue${on ? " (runs after the request under way)" : ""}`;
    sceneQueue.className = on ? "primary" : "ghost";
  }
  // While the machine works: the way to stop it there by hand, which
  // fails the request so it can be asked again. Nothing stops by itself.
  let abort = b.querySelector("#image-abort");
  if (on && !abort && t.agent) {
    abort = document.createElement("p");
    abort.className = "tools-row abort-row";
    abort.innerHTML = `<button class="ghost" id="image-abort" title="Stops the machine's worker on what it is doing; the request fails and can be asked again. The machine itself stays up.">Give up on this</button>`;
    b.querySelector("#image-log").after(abort);
    abort.querySelector("button").addEventListener("click", async () => {
      abort.querySelector("button").disabled = true;
      const res = await fetch(`${t.agent}/unload`, { method: "POST", headers: agentHeaders() }).catch(() => null);
      const line = res?.ok ? "Asked the machine to drop what it is working on; the request fails and can be asked again." : res?.status === 404 ? "This machine's image has no way to drop a job; Stop and Start it from the bar." : `The machine could not be asked (${res ? `HTTP ${res.status}` : "no answer"}); Stop and Start it from the bar.`;
      rec.lines.push(line);
      const log = liveImageBox(win)?.querySelector("#image-log");
      if (log) {
        log.textContent += line + "\n";
        log.scrollTop = log.scrollHeight;
      }
    });
  } else if (!on && abort) abort.closest(".abort-row")?.remove();
}

// A request as it will be sent: the words, what to avoid, the settings as
// chosen right now, a seed of its own, and the files picked, read when it
// is sent.
function makeImageItem(win, prompt) {
  const { box, t, spec } = win;
  const c = chosenSettings(win);
  const typed = $("#image-negative").value.trim();
  return { prompt, negative: typed || (spec?.avoid && c.level && c.level !== "low" ? spec.avoid : ""), quality: c.quality ?? null, level: c.level ?? null, q: c.q, expand: Boolean(c.q?.expand), settings: c.text, pieces: c.pieces ?? 1, each: c.eachText ?? c.text, seed: randomSeed(), estimate: c.estimate ? { base: c.estimate.base, seconds: c.estimate.seconds } : null, follow: c.follow ?? null, startFile: box.querySelector("#video-start")?.files[0] ?? null, refFiles: [...(box.querySelector("#video-refs")?.files ?? [])].slice(0, t.clip ? 3 : 9), clipFile: box.querySelector("#video-clip")?.files[0] ?? null, clipSeconds: Number(box.dataset.clipSeconds) || 0, change: Number(box.querySelector("#video-change")?.value) || 0.7, pictureChange: Number(box.querySelector("#picture-change")?.value) || 0.5, region: (box.querySelector("#video-region")?.value ?? "").replace(/\s+/g, " ").trim().slice(0, 120), id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, ...(c.kind === "scene" ? { scene: true, sceneSeconds: c.asked, shots: null } : {}) };
}

// The clip to change, the speed choices, LoRAs and reference pictures.
function wireClipInputs(win) {
  const { box, t, spec, canLong } = win;
  // A clip to edit: its length read here, within what the page sends and
  // the model takes; the length field then follows it.
  const clipInput = box.querySelector("#video-clip");
  const clipChosen = async () => {
    const f = clipInput.files[0] ?? null;
    const help = box.querySelector("#video-clip-help");
    const secondsField = box.querySelector("#video-seconds");
    const changeField = box.querySelector("#video-change-field");
    delete box.dataset.clipSeconds;
    if (secondsField) secondsField.disabled = false;
    if (changeField) changeField.hidden = true;
    const regionField = box.querySelector("#video-region-field");
    if (regionField) regionField.hidden = true;
    if (help) help.textContent = clipHelp(t);
    if (f) {
      try {
        if (f.size > CLIP_MAX_BYTES) throw new Error(`${f.name} is ${(f.size / 1048576).toFixed(0)} MB; a clip can be up to ${CLIP_MAX_BYTES / 1048576} MB`);
        const d = await clipDuration(f);
        if (!(d > 0)) throw new Error(`the length of ${f.name} could not be read; MP4 and WebM work`);
        if (d > CLIP_MAX_SECONDS + 0.5) throw new Error(`${f.name} runs ${d.toFixed(1)} s; a clip can be up to ${CLIP_MAX_SECONDS} s. Trim it first`);
        box.dataset.clipSeconds = String(d);
        const frames = clipFrames(d, spec);
        if (secondsField) {
          secondsField.value = String(Math.max(1, Math.round(d)));
          secondsField.disabled = true;
        }
        if (changeField) changeField.hidden = false;
        if (regionField) regionField.hidden = false;
        // A clip is one shot: the scene tab, if open, gives way.
        if (canLong && box.querySelector("input[name=clipKind]:checked")?.value !== "short") box.querySelector('.clip-tab[data-kind="short"]')?.click();
        if (help) help.textContent = `${f.name}, ${d.toFixed(1)} s: ${frames} frames spread over it, played back at ${clipFps(frames, d)} a second${d > 5 ? "; a clip over 5 s comes out choppier, since the model draws at most " + clipFrames(CLIP_MAX_SECONDS, spec) + " frames" : ""}.`;
      } catch (err) {
        clipInput.value = "";
        notice(err.message, "bad");
      }
    }
    refreshEstimate(win);
  };
  clipInput?.addEventListener("change", clipChosen);
  box.querySelector("#video-change")?.addEventListener("input", (e) => {
    box.querySelector("#video-change-out").textContent = Number(e.target.value).toFixed(2);
  });
  // Room first: the disk grows (its models stay), then the part can be added.
  box.querySelector("#grow-for-refs")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Growing the disk";
    try {
      state.rental = await api.post("/api/rent/grow", { diskGb: t.referenceGrowTo });
    } catch (err) {
      btn.disabled = false;
      btn.textContent = `Grow the disk to ${t.referenceGrowTo} GB`;
      notice(`Could not grow the disk: ${err.message}`, "bad");
      return;
    }
    notice(`The disk is now ${t.referenceGrowTo} GB, and its models stay. Add the reference part when the machine is back.`, "ok");
    await load();
    openModel(t.repo);
  });
  box.querySelector("#fast-passes")?.addEventListener("change", (e) => {
    setFastPasses(t.repo, e.target.checked);
    refreshEstimate(win);
  });
  box.querySelector("#fp8-weights")?.addEventListener("change", (e) => {
    setSpeedChoice("fp8Weights", t.repo, e.target.checked);
    refreshEstimate(win);
  });
  box.querySelector("#compiled-blocks")?.addEventListener("change", (e) => {
    setSpeedChoice("compiledBlocks", t.repo, e.target.checked);
    refreshEstimate(win);
  });
  if (box.querySelector("#loras")) wireLoras(box, t, () => {
    refreshEstimate(win);
    const sb = box.querySelector("#suggest-go");
    if (sb) sb.textContent = suggestLabel(t);
  });
  box.querySelector("#replace-for-refs")?.addEventListener("click", () => {
    state.rentFrom = t.repo;
    replaceMachine({ diskGb: t.referenceGrowTo });
  });
  box.querySelector("#get-refs")?.addEventListener("click", () => runStep({ id: t.repo, name: t.repo.split("/").pop() }, state.plan, Math.max(0, (state.plan?.steps ?? []).findIndex((s) => s.optional))));
}
