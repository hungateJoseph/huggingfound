// HuggingFound's page, part 10 of 21: the picture and clip box of an image or video model.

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

function renderImage(box, t) {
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
  const lengthRange = (kind) => (kind === "scene" ? { min: sceneMin, max: longMax, value: sceneSeconds } : kind === "long" ? { min: spec.maxSeconds + 1, max: longMax, value: longSeconds } : { min: spec.minSeconds, max: spec.maxSeconds, value: shortSeconds });
  const lengthHelp = (kind) => (kind === "scene" ? `${sceneMin} to ${longMax} s in all. Claude splits it into shots of ${spec.minSeconds} to ${spec.maxSeconds} s, which you check first.` : kind === "long" ? `${spec.maxSeconds + 1} to ${longMax} s, made from your words in pieces of up to ${spec.maxSeconds} s, joined.` : `${spec.minSeconds} to ${spec.maxSeconds} s, one continuous shot${spec.sound ? " with sound" : ""}.`);
  const qualities = plan?.qualities ?? {};
  const options = Object.entries(qualities).map(([q, info]) => `<label><input type="radio" name="quality" value="${q}" ${q === saved ? "checked" : ""}> ${qualityLabel(q, info, plan.fast)}</label>`).join("");
  const remote = t.remote ? `<div class="notice info">Pictures are made by the image server at ${esc(t.remote)} with the model it has loaded. Change this in Settings.</div>` : "";
  const loaded = plan?.keepsLoaded && !t.remote && !t.agent ? `<p class="muted small loaded-note"><span>After the first picture the model stays loaded in memory for a quarter of an hour, so the next ones skip the loading time.</span><button class="ghost" id="unload-model">Unload now</button></p>` : "";
  const style = plan?.style ? `<p class="muted small style-note"><b>${plan.style.kind === "anime" ? "Anime model." : "Realistic model."}</b> ${esc(plan.style.text)}</p>` : "";
  const addon = t.engine === "addon";
  const bases = addon ? t.bases ?? [] : [];
  const variants = addon ? t.variants ?? [] : [];
  const videoLora = addon && t.addonKind === "video-lora";
  const baseName = videoLora ? String(t.base ?? "").split("/").pop() : "";
  const scale0 = videoLora ? String(t.strength ?? 1) : t.addonKind === "lora" ? "0.8" : "0.6";
  const addonHtml = addon ? `<div class="addon-setup">
      ${bases.length ? `<label class="field"><span>${videoLora ? "Applied to" : "Base model on the rented GPU"}</span><select id="addon-base">${bases.map((b, i) => `<option value="${i}">${esc(b.label)}${videoLora ? " · on the rented GPU" : b.xl ? " · SDXL" : " · SD 1.5"}</option>`).join("")}</select></label>` : `<div class="notice warn">${videoLora ? `${esc(baseName)} is not on the rented GPU yet. Open ${esc(baseName)}, download it on the rented GPU, then come back here: this LoRA is applied to it.` : "No base model is on the rented GPU yet. Open a Stable Diffusion 1.5 or SDXL model from the Easy to set up list, download it on the rented GPU, then come back here."}</div>`}
      <label class="field"><span>Variant</span><select id="addon-variant">${variants.map((v, i) => `<option value="${i}">${esc(v.label)}${v.gb ? `, ${v.gb.toFixed(2)} GB` : ""}</option>`).join("")}</select>${videoLora ? "" : `<small class="muted">Pick the variant made for the base's family: SD 1.5 variants for SD 1.5 bases, SDXL for SDXL.</small>`}</label>
      ${t.addonKind === "ip-adapter" ? `<label class="field"><span>Reference picture</span><input type="file" id="addon-ref" accept="image/*"><small class="muted">${variants.some((v) => v.faceid) ? "A clear photo of the face to keep." : "The picture whose subject or style to carry over."}</small></label>` : ""}
      <label class="field"><span>Strength <output id="addon-scale-out">${scale0}</output></span><input type="range" id="addon-scale" min="0.1" max="1.5" step="0.05" value="${scale0}"><small class="muted">${videoLora ? "How strongly the LoRA's effect is applied: 1 is as trained, lower is subtler, above 1 can distort." : "How strongly the add-on steers the result: lower is subtler, higher can distort."}</small></label>
      ${videoLora && t.triggerPrompt ? `<p class="muted small">The words this LoRA was trained on are filled in below; add to them.</p>` : ""}
    </div>` : "";
  const save = autosaveSettings();
  const what = video ? "clip" : "picture";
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
      <label class="field seconds"><span>Length in seconds</span><input type="number" id="video-seconds" min="${lengthRange(clipKind).min}" max="${lengthRange(clipKind).max}" step="1" value="${lengthRange(clipKind).value}"><small class="muted" id="seconds-help">${lengthHelp(clipKind)}</small></label>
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
    const now = video && spec ? chosen() : null;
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
    showSuggestion({ description, avoidText, why, strengths: changes.strengths, settings: changes.settings, loraKey: loras[0]?.key ?? null, loraNames: loras.map((l) => l.name) });
  });
  // Claude's suggestion, kept until it is used or set aside, so the window
  // can be left and opened again with it still there.
  function showSuggestion(sug) {
    const out = (box.isConnected ? box : liveBox())?.querySelector("#suggest");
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
        const live = box.isConnected ? box : liveBox();
        if (live?.querySelector("#loras")) wireLoras(live, t, () => {
          refreshEstimate();
          const sb = live.querySelector("#suggest-go");
          if (sb) sb.textContent = suggestLabel(t);
        });
        refreshEstimate();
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
  const saveAutosave = () => rememberAutosave({ on: box.querySelector("#autosave").checked, maxMb: Number(box.querySelector("#autosave-mb").value) || 150 });
  box.querySelector("#autosave")?.addEventListener("change", saveAutosave);
  box.querySelector("#autosave-mb")?.addEventListener("change", saveAutosave);
  const price = state.plan?.remote && state.rental?.rented ? state.rental.costPerHour : null;
  // What is asked for right now: the preset for a picture, the length and
  // quality for a clip, with the time guessed from them and the clips made
  // here before.
  const chosen = () => {
    if (!spec) {
      const quality = box.querySelector("input[name=quality]:checked")?.value ?? "default";
      const q = qualities[quality];
      return { quality, q, text: q?.text ? `${quality}, ${q.text}` : quality, estimate: null };
    }
    const lvl = box.querySelector("input[name=level]:checked")?.value ?? "medium";
    // A clip to edit sets the length: one shot, its frames spread over the clip.
    const clipSecs = Number(box.dataset.clipSeconds) || 0;
    const kind = clipSecs ? "short" : canLong ? box.querySelector("input[name=clipKind]:checked")?.value ?? "short" : "short";
    const range = lengthRange(kind);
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
  };
  const refreshEstimate = () => {
    const el = box.querySelector("#estimate");
    if (!el || !spec) return;
    const c = chosen();
    const est = c.estimate;
    const load = loadSeconds(t.repo);
    const each = c.each ?? est;
    const shape = c.kind === "scene" ? `a scene of about ${c.asked} seconds, made as shots Claude lays out (guessed here as ${c.pieces} of about ${(each.frames / spec.fps).toFixed(1)} s) at ${each.level.width} by ${each.level.height}, ${c.q.steps} steps, each starting where the last ended, then joined (a soft seam at each cut)` : c.pieces > 1 ? `a ${((each.frames * c.pieces) / spec.fps).toFixed(1)}-second clip made as ${c.pieces} pieces of ${(each.frames / spec.fps).toFixed(1)} s at ${each.level.width} by ${each.level.height}, ${each.frames} frames each, ${c.q.steps} steps, each starting where the last ended, then joined (a soft seam at each join)` : `a ${(each.frames / spec.fps).toFixed(1)}-second clip at ${each.level.width} by ${each.level.height}, ${each.frames} frames, ${c.q.steps} steps`;
    el.textContent = `About ${shortDuration(est.seconds)}${price ? ` and ${money((price * est.seconds) / 3600)} of machine time` : ""}${c.pieces > 1 ? " in all" : ""} for ${shape}${est.n ? ` (adjusted from the last ${est.n} clip${est.n === 1 ? "" : "s"} made here)` : " (a guess until the first clip is timed)"}.${load ? ` The first clip after a start adds about ${shortDuration(load)} to load the model.` : ""}${c.follow ? ` Steps and guidance follow what ${c.follow.name}'s creator used (${settingsLabel(c.follow)}), as chosen under LoRAs.` : ""}${c.q.cache ? " Passes that barely change are skipped." : ""}${c.q.fp8 ? " The weights are fp8." : ""}${c.q.compile ? " The blocks are compiled, so the first clip after a start or a LoRA change waits a minute or two more." : ""}`;
    // Above what this machine has run out of memory at: said before asking.
    const limit = memoryLimit(t.repo);
    const over = limit && each.frames * each.level.width * each.level.height >= limit.load;
    el.classList.toggle("warn", Boolean(over));
    if (over) el.textContent += ` ${tooBigText(limit, c.level, c.seconds)}`;
  };
  // The longest clip at a level that stays under the machine's known limit.
  const fitsUnder = (limit, level, seconds) => {
    const lv = spec.levels[level] ?? spec.levels.medium;
    const least = framesFor(spec.minSeconds, spec);
    for (let f = framesFor(seconds, spec) - spec.frameStep; f >= least; f -= spec.frameStep) {
      if (f * lv.width * lv.height < limit.load) return Math.round((f / spec.fps) * 10) / 10;
    }
    return null;
  };
  const tooBigText = (limit, level, seconds) => {
    const shorter = fitsUnder(limit, level, seconds);
    const fit = fitLoad(t.repo);
    const known = !fit ? "." : fit.load >= limit.load ? "; the same size was made here once, so it is on the edge." : `; ${fit.text} is known to.`;
    return `This machine ran out of memory at ${limit.text}, so this is likely too big for it. ${shorter ? `About ${shorter} seconds at ${level} quality should fit` : "A lower quality should fit"}${known}`;
  };
  box.querySelector("#video-seconds")?.addEventListener("input", () => {
    const kind = canLong ? box.querySelector("input[name=clipKind]:checked")?.value ?? "short" : "short";
    const n = Number(box.querySelector("#video-seconds").value);
    if (n) {
      if (kind === "long" || kind === "scene") {
        if (kind === "long") longSeconds = n;
        else sceneSeconds = n;
        try {
          localStorage.setItem(`${kind}Seconds:${t.repo}`, String(n));
        } catch {
          // no storage
        }
      } else shortSeconds = n;
    }
    refreshEstimate();
  });
  // Switching kinds moves the length box to that kind's range and the
  // length last asked for in it.
  for (const r of box.querySelectorAll("input[name=clipKind]")) r.addEventListener("change", () => {
    try {
      localStorage.setItem("clipKind", r.value);
    } catch {
      // no storage
    }
    const range = lengthRange(r.value);
    const sec = box.querySelector("#video-seconds");
    sec.min = String(range.min);
    sec.max = String(range.max);
    sec.value = String(range.value);
    box.querySelector("#seconds-help").textContent = lengthHelp(r.value);
    placeholderFor(r.value);
    syncTabs();
    showKindButtons();
    refreshEstimate();
  });
  // The two tabs choose between a short clip and a scene; inside the
  // scene, Claude's shots or the words as typed in pieces, as last chosen.
  function syncTabs() {
    const kind = box.querySelector("input[name=clipKind]:checked")?.value ?? "short";
    for (const tab of box.querySelectorAll(".clip-tab")) {
      const on = (tab.dataset.kind === "short") === (kind === "short");
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
    }
    const how = box.querySelector(".scene-how");
    if (how) how.hidden = kind === "short" || !canScene;
  }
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
  if (canLong) syncTabs();
  // Each tab asks for its own kind of words.
  function placeholderFor(kind) {
    const input = box.querySelector("#image-prompt");
    if (input) input.placeholder = kind === "short" ? "Describe one moment, for example: waves rolling onto a beach at dusk, slow camera pan" : "Describe what happens, in order, for example: she walks to the window, opens it, then turns and smiles";
  }
  if (canLong) placeholderFor(clipKind);
  // A scene goes by way of the preview: Generate and Add to queue make
  // way for it, and come back for the other kinds.
  function showKindButtons() {
    const scene = canScene && box.querySelector("input[name=clipKind]:checked")?.value === "scene";
    const go = box.querySelector("#image-go");
    if (go) go.hidden = scene;
    const add = box.querySelector("#queue-add");
    if (add) add.hidden = scene;
    const pv = box.querySelector("#scene-preview");
    if (pv) pv.hidden = !scene;
  }
  showKindButtons();
  box.querySelector("#scene-preview")?.addEventListener("click", async () => {
    const prompt = $("#image-prompt").value.trim();
    if (!prompt) return;
    const item = makeItem(prompt);
    if (!item.scene) return;
    previewScene(item);
  });
  async function previewScene(item, given = null) {
    const btn = box.querySelector("#scene-preview");
    if (btn) btn.disabled = true;
    let r;
    try {
      r = await withScene(item, { how: "choose", given });
    } finally {
      if (btn) btn.disabled = false;
    }
    if (!r.choice) return;
    // Made now when the machine is free; otherwise it goes next.
    if (r.choice === "run" && !rec.active) return run([item], { intro: r.notes });
    item.notes = r.notes;
    queue.push(item);
    $("#image-prompt").value = "";
    $("#image-prompt").dispatchEvent(new Event("input"));
    renderQueue();
    drain();
  }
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
      if (box.isConnected && kept.scenePending) previewScene(kept.scenePending.item, kept.scenePending);
    };
    if (kept.scenePending) previewScene(kept.scenePending.item, kept.scenePending);
    else if (kept.sceneWorking) {
      const el = box.querySelector("#suggest");
      if (el) {
        el.hidden = false;
        el.innerHTML = `<p class="muted small">Claude is laying the scene out as shots; they show here first, to change before anything is sent.</p>`;
      }
    } else if (kept.suggestion) showSuggestion(kept.suggestion);
  });
  for (const r of box.querySelectorAll("input[name=level]")) r.addEventListener("change", () => {
    try {
      localStorage.setItem("videoLevel", r.value);
    } catch {
      // no storage
    }
    refreshEstimate();
  });
  refreshEstimate();
  // What is going on with this model, kept apart from the window: the log
  // lines and whether requests are running. A window left and opened again
  // shows the work as it stands and the lines go on landing in it.
  const rec = ((state.runs ??= {})[t.repo] ??= { lines: [], active: false, failed: [] });
  // Results shown in this window, above the kept ones.
  rec.shown = new Set();
  // The window as it stands now: this box while it is on show, or the one
  // drawn in its place for the same model; nothing once the model is closed.
  const liveBox = () => {
    let found = null;
    for (const log of document.querySelectorAll("#image-log")) if (log.dataset.repo === t.repo && log.isConnected) found = log.parentElement;
    return found;
  };
  const setBusy = (b, on) => {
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
        const log = liveBox()?.querySelector("#image-log");
        if (log) {
          log.textContent += line + "\n";
          log.scrollTop = log.scrollHeight;
        }
      });
    } else if (!on && abort) abort.closest(".abort-row")?.remove();
  };
  reply.canContinue = Boolean(video && t.startPicture);
  // Each card's reply box, as it was left: open or not, the words typed,
  // the mode, the last line said, and a fix plan waiting to be made.
  reply.keep = (entry) => {
    const all = (rec.replies ??= new Map());
    if (!all.has(entry.id)) all.set(entry.id, { open: false, text: "", mode: "change", foot: "" });
    return all.get(entry.id);
  };
  reply.restore = (entry, foot) => {
    if (rec.fixPlans?.has(entry.id)) showFixPlan(entry.id, foot);
  };
  renderKept(box, t.repo, rec.shown, t.agent ? reply : null);
  // A request as it will be sent: the words, what to avoid, the settings as
  // chosen right now, a seed of its own, and the files picked, read when it
  // is sent.
  const makeItem = (prompt) => {
    const c = chosen();
    const typed = $("#image-negative").value.trim();
    return { prompt, negative: typed || (spec?.avoid && c.level && c.level !== "low" ? spec.avoid : ""), quality: c.quality ?? null, level: c.level ?? null, q: c.q, expand: Boolean(c.q?.expand), settings: c.text, pieces: c.pieces ?? 1, each: c.eachText ?? c.text, seed: randomSeed(), estimate: c.estimate ? { base: c.estimate.base, seconds: c.estimate.seconds } : null, follow: c.follow ?? null, startFile: box.querySelector("#video-start")?.files[0] ?? null, refFiles: [...(box.querySelector("#video-refs")?.files ?? [])].slice(0, t.clip ? 3 : 9), clipFile: box.querySelector("#video-clip")?.files[0] ?? null, clipSeconds: Number(box.dataset.clipSeconds) || 0, change: Number(box.querySelector("#video-change")?.value) || 0.7, pictureChange: Number(box.querySelector("#picture-change")?.value) || 0.5, region: (box.querySelector("#video-region")?.value ?? "").replace(/\s+/g, " ").trim().slice(0, 120), id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, ...(c.kind === "scene" ? { scene: true, sceneSeconds: c.asked, shots: null } : {}) };
  };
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
    refreshEstimate();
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
    refreshEstimate();
  });
  box.querySelector("#fp8-weights")?.addEventListener("change", (e) => {
    setSpeedChoice("fp8Weights", t.repo, e.target.checked);
    refreshEstimate();
  });
  box.querySelector("#compiled-blocks")?.addEventListener("change", (e) => {
    setSpeedChoice("compiledBlocks", t.repo, e.target.checked);
    refreshEstimate();
  });
  if (box.querySelector("#loras")) wireLoras(box, t, () => {
    refreshEstimate();
    const sb = box.querySelector("#suggest-go");
    if (sb) sb.textContent = suggestLabel(t);
  });
  box.querySelector("#replace-for-refs")?.addEventListener("click", () => {
    state.rentFrom = t.repo;
    replaceMachine({ diskGb: t.referenceGrowTo });
  });
  box.querySelector("#get-refs")?.addEventListener("click", () => runStep({ id: t.repo, name: t.repo.split("/").pop() }, state.plan, Math.max(0, (state.plan?.steps ?? []).findIndex((s) => s.optional))));
  // The queue: several requests, run one after another by one click. It is
  // kept in this browser under the model, so leaving the window or the page
  // loses none of it; a starting picture picked from the disk cannot be
  // kept, and is picked again.
  const queue = t.agent ? (rec.queue ??= queueItems(t.repo)) : [];
  // What can start now: a request whose starting picture was lost with the
  // page has to be picked again first.
  const ready = () => queue.filter((it) => !(it.startName && !it.startFile) && !(it.refCount && !it.refFiles?.length) && !(it.clipName && !it.clipFile));
  // Pictures picked for queued requests are kept in this browser, so a
  // window left or a page reloaded loses none of them; a request from
  // before pictures were kept asks for its picture again.
  if (queue.some((it) => it.id && ((it.startName && !it.startFile) || (it.refCount && !it.refFiles?.length) || (it.clipName && !it.clipFile)))) {
    Promise.all(queue.map(async (it) => {
      if (!it.id) return;
      const pics = await loadPictures(it.id).catch(() => null);
      if (!pics) return;
      if (pics.start && !it.startFile) it.startFile = pics.start;
      if (pics.refs?.length && !it.refFiles?.length) it.refFiles = pics.refs;
      if (pics.clip && !it.clipFile) it.clipFile = pics.clip;
    })).then(() => {
      renderQueue();
      if (!rec.active) drain(["The queue from before goes on, with its pictures."]);
    });
  }
  // The queue runs itself: what is in it starts as soon as the machine is
  // free of this model's work, with no click, so a list left here keeps a
  // rented GPU busy for as long as it lasts. Held, it waits for Start all.
  const drain = (intro = []) => {
    if (!t.agent || rec.active || queueHeld()) return false;
    const items = ready();
    if (!items.length) return false;
    for (const it of items) queue.splice(queue.indexOf(it), 1);
    renderQueue();
    run(items, { intro, append: rec.lines.length > 0 });
    return true;
  };
  const renderQueue = () => {
    // Drawn into the window as it stands now: a run that began in an
    // earlier one empties the queue on show, not a box since replaced.
    const wrap = (liveBox() ?? box).querySelector("#queue");
    if (!wrap) return;
    rememberQueue(t.repo, queue);
    const held = queueHeld();
    wrap.hidden = !queue.length;
    const list = wrap.querySelector("#queue-list");
    list.innerHTML = queue.map((item, i) => `<li>${esc(item.prompt)} <span class="muted small">${esc(item.settings)}${item.estimate ? `, about ${esc(shortDuration(item.estimate.seconds))}` : ""}${item.refFiles?.length || item.refCount ? ` · ${item.refFiles?.length || item.refCount} reference picture${(item.refFiles?.length || item.refCount) === 1 ? "" : "s"}` : ""}${item.startFile ? ` · from ${esc(item.startFile.name)}` : ""}${item.clipFile ? ` · editing ${esc(item.clipFile.name)}${item.region ? `, only ${esc(item.region)}` : ""}` : item.clipName ? ` · the clip ${esc(item.clipName)} has to be picked again` : ""}${item.replyTo ? ` · a reply to an earlier ${item.paintOver ? "picture" : "clip"}` : ""}${item.startName && !item.startFile ? ` · the starting picture ${esc(item.startName)} has to be picked again` : ""}</span><button class="ghost queue-remove" data-i="${i}">Remove</button></li>`).join("");
    for (const btn of list.querySelectorAll(".queue-remove")) btn.addEventListener("click", () => {
      const [gone] = queue.splice(Number(btn.dataset.i), 1);
      if (gone?.id) forgetPictures(gone.id);
      renderQueue();
    });
    const total = queue.reduce((a, item) => a + (item.estimate?.seconds ?? (item.quality ? tookSeconds(t.repo, item.quality) ?? qualities[item.quality]?.seconds ?? 0 : 0)), 0);
    const waiting = held ? "Held: they start with Start all." : rec.active ? "They start by themselves when the request under way finishes." : ready().length ? "" : "They start once their pictures are picked again.";
    wrap.querySelector("#queue-estimate").textContent = queue.length ? `${queue.length} request${queue.length === 1 ? "" : "s"}${total ? `, about ${shortDuration(total)}${price ? ` and ${money((price * total) / 3600)} of machine time` : ""} in all` : ""}. ${waiting}`.trim() : "";
    const go = wrap.querySelector("#queue-go");
    go.hidden = !held;
    go.textContent = `Start all ${queue.length}`;
  };
  box.querySelector("#queue-add")?.addEventListener("click", async () => {
    const prompt = $("#image-prompt").value.trim();
    if (!prompt) return;
    const item = makeItem(prompt);
    const btn = box.querySelector("#queue-add");
    btn.disabled = true;
    try {
      item.notes = await withExpansion(item);
    } finally {
      btn.disabled = false;
    }
    queue.push(item);
    $("#image-prompt").value = "";
    $("#image-prompt").dispatchEvent(new Event("input"));
    renderQueue();
    drain();
  });
  box.querySelector("#queue-clear")?.addEventListener("click", () => {
    queue.length = 0;
    renderQueue();
  });
  box.querySelector("#queue-go")?.addEventListener("click", () => {
    if (!queue.length) return;
    const items = queue.splice(0);
    renderQueue();
    run(items, { append: rec.lines.length > 0 });
  });
  box.querySelector("#queue-hold")?.addEventListener("change", (e) => {
    try {
      localStorage.setItem("queueHold", e.target.checked ? "1" : "0");
    } catch {
      // no storage
    }
    renderQueue();
    if (!e.target.checked) drain();
  });
  renderQueue();
  $("#image-go").addEventListener("click", async () => {
    const prompt = $("#image-prompt").value.trim();
    if (!prompt) return;
    const item = makeItem(prompt);
    const go = $("#image-go");
    go.disabled = true;
    let intro;
    try {
      intro = await withExpansion(item);
    } finally {
      if (!rec.active) go.disabled = false;
    }
    run([item], { intro });
  });

  // At High, the expanded description is shown before anything is sent, to
  // change or to set aside. What is sent is what is in the box, as it
  // stands, with nobody reading it again.
  async function withExpansion(item) {
    // A long clip at High: Claude's better description comes as the shots
    // it would make, all shown together to read, change and send, instead
    // of one text cut into equal pieces unseen.
    if (item.expand && !item.scene && !item.expanded && item.pieces > 1 && canScene && !item.replyTo && !item.continues) {
      item.scene = true;
      item.sceneSeconds = Math.round((item.q.frames * item.pieces) / spec.fps);
      item.shots = null;
      item.expand = false;
    }
    if (item.scene && !item.shots) return withScene(item);
    const el = box.querySelector("#suggest");
    if (!item.expand || item.expanded || !claudeAvailable() || !el) return [];
    el.hidden = false;
    el.innerHTML = `<p class="muted small">Claude is expanding the description for High quality; it shows here first, to change before it is sent.</p>`;
    const got = await expandWords(item.prompt, video, t.repo, item.negative, await startingPictureFor(item, t.repo), clipSeconds(item.q), video ? await loraContext(t) : null);
    if (!got.text) {
      el.hidden = true;
      item.expand = false;
      return [`Claude gave no expansion (${got.why}); the words go as they are.`];
    }
    return new Promise((resolve) => {
      el.innerHTML = `<p class="muted small"><b>Expanded for High quality.</b> Change it as you like; it goes to the model as it stands here, unreviewed.</p>
        <textarea class="suggest-text" id="expand-text" rows="5">${esc(got.text)}</textarea>
        <p class="tools-row"><button class="primary" id="expand-send">Send this</button><button class="ghost" id="expand-mine">Send my words as typed</button></p>`;
      el.querySelector("#expand-text").focus();
      el.querySelector("#expand-send").addEventListener("click", () => {
        const text = el.querySelector("#expand-text").value.trim() || got.text;
        item.expanded = text;
        item.expandedEdited = text !== got.text;
        el.hidden = true;
        resolve([]);
      });
      el.querySelector("#expand-mine").addEventListener("click", () => {
        item.expand = false;
        el.hidden = true;
        resolve(["Sending your words as typed."]);
      });
    });
  }

  // A scene: Claude lays the description out as shots, each with its own
  // words and length, shown first to change, add to or cut. What is in the
  // rows is what goes, shot by shot, with nobody reading it again. With no
  // shots, the words go as one long clip of equal pieces.
  // `how` "send" is a scene item on its way (Try again on one): the
  // buttons send the shots or the plain words. "choose" is the preview,
  // which can be read while the machine works on something else: the
  // buttons then make the scene now, add it to the queue, or drop it.
  async function withScene(item, { how = "send", given = null } = {}) {
    const el = box.querySelector("#suggest");
    const level = item.level ?? "medium";
    const asPlain = (line) => {
      const pieces = Math.max(1, Math.ceil(item.sceneSeconds / spec.maxSeconds));
      const each = clipEstimate(spec, level, item.sceneSeconds / pieces, t.repo);
      item.scene = false;
      item.shots = null;
      item.pieces = pieces;
      item.q = { ...item.q, frames: each.frames };
      item.each = `${(each.frames / spec.fps).toFixed(1)} s at ${level} quality, ${each.level.width} by ${each.level.height}, ${each.frames} frames, ${each.level.steps} steps`;
      item.settings = pieces > 1 ? `${((each.frames * pieces) / spec.fps).toFixed(1)} s as ${pieces} pieces of ${item.each}` : item.each;
      item.estimate = { base: each.base * pieces, seconds: each.seconds * pieces };
      return [`${line} ${pieces > 1 ? `Made as a long clip of ${pieces} equal pieces from your words instead.` : "Made as one clip from your words instead."}`];
    };
    const done = (notes, choice = null) => (how === "choose" ? { notes, choice } : notes);
    if (!claudeAvailable() || !el) return done(asPlain("No Anthropic key for Claude to lay out the shots."));
    el.hidden = false;
    el.innerHTML = `<p class="muted small">Claude is laying the scene out as shots; they show here first, to change before anything is sent.</p>`;
    // Shots laid out already (a window opened again on a preview) are shown
    // as they were left; otherwise Claude lays them out.
    if (!given && how === "choose") rec.sceneWorking = true;
    const picture = given ? null : await startingPictureFor(item, t.repo);
    let got = given?.got ?? (await sceneShots(item.prompt, item.sceneSeconds, spec, t.repo, item.negative, picture));
    // With the photo in front of it Claude may write no shots at all; told
    // of the photo instead of shown it, it lays out the same everyday
    // scene with the person and place kept as they are in the picture.
    let unseen = given?.unseen ?? false;
    if (!given && !got.shots.length && picture) {
      const again = await sceneShots(item.prompt, item.sceneSeconds, spec, t.repo, item.negative, null, { pictureUnseen: true });
      if (again.shots.length) {
        got = again;
        unseen = true;
      } else if (!got.text && again.text) got = again;
    }
    const remark = `${unseen ? `<p class="muted small">With the photo in front of it, Claude wrote no shots. Told of the photo instead of shown it, it laid these out; they keep the person and the place as they are in the picture.</p>` : ""}${got.note ? `<p class="muted small"><b>Claude's note:</b> ${esc(got.note)}</p>` : ""}`;
    const finals = how === "choose" ? `<button class="primary" id="scene-go" ${rec.active ? "hidden" : ""}>Generate this scene</button><button class="${rec.active ? "primary" : "ghost"}" id="scene-queue">Add to queue${rec.active ? " (runs after the request under way)" : ""}</button><button class="ghost" id="scene-discard">Discard</button>` : `<button class="primary" id="shots-send">Send these shots</button><button class="ghost" id="shots-mine">Send my words as one long clip</button>`;
    rec.sceneWorking = false;
    // The window was opened again while Claude worked: the shots go to the
    // window on show, which takes the preview from here.
    if (how === "choose" && !el.isConnected) {
      rec.scenePending = { item, got, unseen };
      rec.redrawScene?.();
      return new Promise(() => {});
    }
    // Kept while it is on show, edits and all, for a window opened again.
    const pending = how === "choose" ? (rec.scenePending = { item, got, unseen }) : null;
    const settled = () => {
      if (rec.scenePending === pending) rec.scenePending = null;
    };
    return new Promise((resolve) => {
      // The final buttons: `take()` settles the item from what is on
      // show, or says there is nothing to send yet.
      const wire = (take) => {
        const finish = (choice) => {
          const notes = take();
          if (notes === null) return;
          el.hidden = true;
          settled();
          resolve(done(notes, choice));
        };
        el.querySelector("#shots-send")?.addEventListener("click", () => finish(null));
        el.querySelector("#scene-go")?.addEventListener("click", () => finish("run"));
        el.querySelector("#scene-queue")?.addEventListener("click", () => finish("queue"));
        el.querySelector("#shots-mine")?.addEventListener("click", () => {
          el.hidden = true;
          settled();
          resolve(done(asPlain("Sending your words as typed.")));
        });
        el.querySelector("#scene-discard")?.addEventListener("click", () => {
          el.hidden = true;
          settled();
          resolve(done([], null));
        });
      };
      if (!got.shots.length) {
        const notes = asPlain(`Claude laid out no shots (${got.why}).`);
        if (how !== "choose") {
          el.hidden = true;
          return resolve(notes);
        }
        const said = got.text ? `<p class="muted small">Claude wrote, instead of shots: <q>${esc(got.text.trim().slice(0, 600))}${got.text.trim().length > 600 ? "…" : ""}</q></p>` : "";
        el.innerHTML = `<p class="muted small"><b>No shots from Claude</b> (${esc(got.why)}). Your words can go as ${item.pieces > 1 ? `one long clip of ${item.pieces} equal pieces` : "one clip"} instead.</p>${said}<p class="tools-row">${finals}</p>`;
        return wire(() => notes);
      }
      // The LoRAs on the machine for this model: each shot ticks its own,
      // at its own strength, starting from what is ticked for the model.
      const shotLoraItems = () => {
        const b = loraBook(t.repo);
        return Object.entries(b.items).filter(([key, i]) => i.kind !== "finetune" && loraHere(t, key)).map(([key, i]) => ({ key, item: i }));
      };
      const shotLorasOf = (li) => {
        const out = {};
        li.querySelectorAll(".shot-lora").forEach((row) => {
          if (row.querySelector(".shot-lora-on").checked) out[row.dataset.key] = Number(row.querySelector(".shot-lora-strength").value) || 1;
        });
        return out;
      };
      const loraLine = shotLoraItems().length ? " Each shot can carry its own LoRAs." : "";
      el.innerHTML = `<p class="muted small"><b>Claude's shots.</b> Each is made on its own from its row (${spec.minSeconds} to ${spec.maxSeconds} s), then joined, with its own avoid list on top of yours. Change the words, length or avoid list, or ask Claude for edits.${loraLine}</p>${remark}
        <ol class="shots shot-cards" id="shots"></ol>
        <p class="tools-row"><button class="ghost" id="shot-add">Add a shot</button></p>
        <p class="muted small" id="shots-total"></p>
        ${claudeAvailable() ? `<div class="shots-ask"><input class="ask-text" id="shots-ask" placeholder="Ask Claude to change all the shots"><button class="ghost" id="shots-ask-go">Ask</button><span class="muted small ask-said" id="shots-ask-said"></span></div>` : ""}
        <p class="tools-row">${finals}</p>`;
      const list = el.querySelector("#shots");
      const read = () => [...list.querySelectorAll("li")].map((li) => ({ seconds: Math.min(spec.maxSeconds, Math.max(spec.minSeconds, Number(li.querySelector(".shot-seconds").value) || spec.minSeconds)), text: li.querySelector(".shot-text").value.trim(), negative: rowAvoid(li), ...(shotLoraItems().length ? { loras: shotLorasOf(li) } : {}) })).filter((s) => s.text);
      const total = () => {
        renumber();
        const shots = read();
        if (pending) pending.got = { ...pending.got, shots: [...list.querySelectorAll("li")].map((li) => ({ seconds: Number(li.querySelector(".shot-seconds").value) || spec.minSeconds, text: li.querySelector(".shot-text").value, negative: rowAvoid(li), written: Number(li.dataset.written) || 0, ...(shotLoraItems().length ? { loras: shotLorasOf(li) } : {}) })) };
        const secs = shots.reduce((a, s) => a + framesFor(s.seconds, spec) / spec.fps, 0);
        const est = shots.reduce((a, s) => a + clipEstimate(spec, level, s.seconds, t.repo).seconds, 0);
        const lv = spec.levels[level] ?? spec.levels.medium;
        el.querySelector("#shots-total").textContent = shots.length ? `${shots.length} shot${shots.length === 1 ? "" : "s"}, ${secs.toFixed(1)} s in all at ${level} quality (${lv.width} by ${lv.height}, ${lv.steps} passes each), about ${shortDuration(est)}${price ? ` and ${money((price * est) / 3600)} of machine time` : ""}. A lower quality above makes every shot quicker.` : "No shots: add one, or send your words as one long clip.";
      };
      // A shot made shorter than Claude wrote it for would lose the end of
      // its action, so the row says so and Claude can fit it to the new length.
      const fitHint = (li) => {
        const written = Number(li.dataset.written) || 0;
        const now = Math.min(spec.maxSeconds, Math.max(spec.minSeconds, Number(li.querySelector(".shot-seconds").value) || spec.minSeconds));
        let hint = li.querySelector(".shot-fit");
        if (!(written && now < written - 0.5)) {
          hint?.remove();
          return;
        }
        if (!hint) {
          hint = document.createElement("p");
          hint.className = "shot-fit muted small";
          li.append(hint);
        }
        hint.innerHTML = `Written for ${written} s; at ${now} s the end may be cut. ${claudeAvailable() ? `<button class="ghost shot-fit-go">Fit to ${now} s</button>` : "Shorten the action to match."}`;
        hint.querySelector(".shot-fit-go")?.addEventListener("click", async (ev) => {
          const b = ev.currentTarget;
          b.disabled = true;
          b.textContent = "Fitting";
          const got = await claudeText({ kind: "prompt", mode: "fit", clip: true, model: t.repo, prompt: li.querySelector(".shot-text").value.trim(), fromSeconds: written, seconds: now });
          const description = (/^Description:\s*(.+)$/m.exec(got.text ?? "")?.[1] ?? "").trim();
          if (!description) {
            hint.textContent = `Could not fit it: ${got.why || "Claude wrote no Description line"}.`;
            return;
          }
          const dropped = (/^Dropped:\s*(.+)$/m.exec(got.text)?.[1] ?? "").trim();
          li.querySelector(".shot-text").value = description;
          li.dataset.written = String(now);
          hint.remove();
          if (dropped && !/^(nothing|none|-)\.?$/i.test(dropped)) {
            const note = document.createElement("p");
            note.className = "shot-fit muted small";
            note.textContent = `Left out to fit: ${dropped}. Add a shot for it if you want it.`;
            li.append(note);
          }
          total();
        });
      };
      // The shots numbered as they stand, and each card's LoRA line saying
      // what is on for it, so a folded line still says what it holds.
      const renumber = () => list.querySelectorAll("li").forEach((li, i) => {
        li.querySelector(".shot-n").textContent = `Shot ${i + 1}`;
        const sum = li.querySelector(".shot-loras summary");
        if (sum) {
          const on = Object.entries(shotLorasOf(li)).map(([key, scale]) => `${loraBook(t.repo).items[key]?.name ?? key} ${Number(scale).toFixed(2)}`);
          sum.textContent = on.length ? `LoRAs: ${on.join(", ")}` : "Add a LoRA";
        }
      });
      // The LoRAs ticked for a row, with how their creators prompt for them, for Claude.
      const shotLoraMaterial = async (li) => {
        const own = shotLorasOf(li);
        if (!Object.keys(own).length) return null;
        const all = await loraContext(t);
        return Object.entries(own).map(([key, scale]) => {
          const l = all.find((x) => x.key === key);
          const item = loraBook(t.repo).items[key];
          return l ? { ...l, strength: scale } : { key, name: item?.name ?? key, strength: scale, trigger: item?.trigger ?? [], tips: [], samples: [] };
        });
      };
      const rowSeconds = (li) => Math.min(spec.maxSeconds, Math.max(spec.minSeconds, Number(li.querySelector(".shot-seconds").value) || spec.minSeconds));
      const rowAvoid = (li) => joinAvoid(li.querySelector(".shot-avoid").value);
      // Claude's Avoid line for a shot goes into its field; no line leaves
      // the field as it was.
      const setAvoid = (li, text) => {
        const line = /^Avoid:\s*(.+)$/m.exec(text ?? "")?.[1];
        if (line != null) li.querySelector(".shot-avoid").value = avoidWords(line);
      };
      const addRow = (shot) => {
        const li = document.createElement("li");
        if (shot.written || shot.text) li.dataset.written = String(shot.written || Math.min(spec.maxSeconds, Math.max(spec.minSeconds, shot.seconds)));
        const items = shotLoraItems();
        const chosen = shot.loras ?? loraBook(t.repo).on;
        const loraRows = items.length ? `<details class="shot-loras small"><summary>Add a LoRA</summary><div class="shot-lora-rows">${items.map(({ key, item }) => `<span class="shot-lora" data-key="${esc(key)}"><label class="check"><input type="checkbox" class="shot-lora-on" ${key in chosen ? "checked" : ""}> ${esc(item.name)}</label> <label class="lora-scale">at <input type="number" class="shot-lora-strength" min="0" max="1.5" step="0.05" value="${Number(chosen[key] ?? item.scale ?? 1)}"></label></span>`).join("")}${claudeAvailable() ? `<button class="ghost shot-fit-lora" title="Claude rewrites this shot's words in the shape its ticked LoRAs' creators prompt for, with their trigger words, and sets the strengths they recommend">Fit the words to the LoRAs</button>` : ""}<span class="shot-lora-note muted"></span></div></details>` : "";
        const askRow = claudeAvailable() ? `<div class="shot-ask"><input class="ask-text shot-ask-text" placeholder="Ask Claude to change this shot"><button class="ghost shot-ask-go">Ask</button></div><p class="shot-said muted small" hidden></p>` : "";
        li.innerHTML = `<div class="shot-head"><span class="shot-n"></span><label class="shot-len"><input type="number" class="shot-seconds" min="${spec.minSeconds}" max="${spec.maxSeconds}" step="1" value="${shot.seconds}"> s</label><button class="ghost shot-remove" title="Remove this shot">Remove</button></div><textarea class="shot-text" rows="3">${esc(shot.text)}</textarea><label class="shot-avoid-row small"><span class="muted">Avoid</span><input class="shot-avoid" value="${esc(shot.negative ?? "")}" placeholder="what this shot must keep out, on top of the list above" title="What the model must keep out of this shot, comma-separated, on top of the avoid list of the whole request"></label>${loraRows}${askRow}`;
        li.querySelector(".shot-remove").addEventListener("click", () => {
          li.remove();
          total();
        });
        li.querySelector(".shot-seconds").addEventListener("input", () => {
          total();
          fitHint(li);
        });
        li.querySelector(".shot-text").addEventListener("input", total);
        li.querySelector(".shot-avoid").addEventListener("input", total);
        li.querySelectorAll(".shot-lora-on, .shot-lora-strength").forEach((inp) => inp.addEventListener("input", total));
        // A line to Claude for this shot alone: the change asked for is
        // made in the row's words, and said back in one short line.
        const askGo = li.querySelector(".shot-ask-go");
        const ask = async () => {
          const input = li.querySelector(".shot-ask-text");
          const request = input.value.trim();
          const said = li.querySelector(".shot-said");
          if (!request) return;
          askGo.disabled = true;
          said.hidden = false;
          said.textContent = "Claude is changing it";
          const loras = await shotLoraMaterial(li);
          const got = await claudeText({ kind: "prompt", mode: "revise", clip: true, model: t.repo, prompt: li.querySelector(".shot-text").value.trim(), negative: rowAvoid(li), request, seconds: rowSeconds(li), ...(loras ? { loras } : {}) });
          askGo.disabled = false;
          const description = (/^Description:\s*(.+)$/m.exec(got.text ?? "")?.[1] ?? "").trim();
          if (!description) {
            said.textContent = `No change: ${got.why || "Claude wrote no Description line"}.`;
            return;
          }
          li.querySelector(".shot-text").value = description;
          setAvoid(li, got.text);
          li.dataset.written = String(rowSeconds(li));
          said.textContent = `Claude: ${(/^Changed:\s*(.+)$/m.exec(got.text)?.[1] ?? "").trim() || "changed as asked."}`;
          input.value = "";
          total();
        };
        askGo?.addEventListener("click", ask);
        li.querySelector(".shot-ask-text")?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            ask();
          }
        });
        // Claude fits this shot's words to the LoRAs ticked for it, the
        // way the suggest button does for a clip, and takes the strengths.
        li.querySelector(".shot-fit-lora")?.addEventListener("click", async (ev) => {
          const b = ev.currentTarget;
          const note = li.querySelector(".shot-lora-note");
          const own = shotLorasOf(li);
          if (!Object.keys(own).length) {
            note.textContent = "Tick a LoRA for this shot first.";
            return;
          }
          b.disabled = true;
          note.textContent = "Claude is reading how the LoRAs are prompted for";
          const loras = await shotLoraMaterial(li);
          const secs = rowSeconds(li);
          const got = await claudeText({ kind: "prompt", mode: "suggest", clip: true, model: t.repo, prompt: li.querySelector(".shot-text").value.trim(), negative: rowAvoid(li), seconds: secs, loras });
          b.disabled = false;
          const description = (/^Description:\s*(.+)$/m.exec(got.text ?? "")?.[1] ?? "").trim();
          if (!description) {
            note.textContent = `No fit: ${got.why || "Claude wrote no Description line"}.`;
            return;
          }
          li.querySelector(".shot-text").value = description;
          setAvoid(li, got.text);
          const changes = suggestedLoraChanges(got.text, loras);
          for (const x of changes.strengths) {
            const inp = li.querySelector(`.shot-lora[data-key="${CSS.escape(x.key)}"] .shot-lora-strength`);
            if (inp) inp.value = String(x.to);
          }
          const why = (/^Why:\s*([\s\S]+)$/m.exec(got.text)?.[1] ?? "").trim();
          note.textContent = `Fitted by Claude${changes.strengths.length ? `, strength ${changes.strengths.map((x) => `${x.name} ${x.to.toFixed(2)}`).join(", ")}` : ""}${why ? `: ${why}` : "."}`;
          total();
        });
        list.append(li);
      };
      for (const s of got.shots) addRow(s);
      total();
      el.querySelector("#shot-add").addEventListener("click", () => {
        addRow({ seconds: spec.minSeconds, text: "" });
        list.lastElementChild.querySelector(".shot-text").focus();
        total();
      });
      // A line to Claude for the whole scene: the shots come back changed
      // where the request touches them, each row's LoRAs kept by place.
      const askAll = async () => {
        const input = el.querySelector("#shots-ask");
        const said = el.querySelector("#shots-ask-said");
        const go = el.querySelector("#shots-ask-go");
        const request = input.value.trim();
        const rows = [...list.querySelectorAll("li")];
        const shots = rows.map((li, i) => ({ index: i + 1, seconds: rowSeconds(li), text: li.querySelector(".shot-text").value.trim(), negative: rowAvoid(li) })).filter((x) => x.text);
        if (!request || !shots.length) return;
        go.disabled = true;
        said.textContent = "Claude is changing the shots";
        const got = await claudeText({ kind: "prompt", mode: "revise-all", clip: true, model: t.repo, request, shots, minSeconds: spec.minSeconds, maxSeconds: spec.maxSeconds });
        go.disabled = false;
        const revised = parseShots(got.text ?? "").shots;
        if (!revised.length) {
          said.textContent = `No change: ${got.why || "Claude wrote no Shot lines"}.`;
          return;
        }
        const picks = rows.map((li) => (shotLoraItems().length ? shotLorasOf(li) : null));
        const avoids = rows.map(rowAvoid);
        const wroteAvoid = /^Avoid:/im.test(got.text ?? "");
        list.innerHTML = "";
        revised.forEach((x, i) => addRow({ seconds: Math.min(spec.maxSeconds, Math.max(spec.minSeconds, x.seconds)), text: x.text, negative: wroteAvoid ? x.negative : avoids[i] ?? "", ...(picks[i] ? { loras: picks[i] } : {}) }));
        said.textContent = `Claude: ${(/^Changed:\s*(.+)$/m.exec(got.text)?.[1] ?? "").trim() || "changed as asked."}`;
        input.value = "";
        total();
      };
      el.querySelector("#shots-ask-go")?.addEventListener("click", askAll);
      el.querySelector("#shots-ask")?.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          askAll();
        }
      });
      wire(() => {
        const shots = read();
        if (!shots.length) return null;
        if (unseen) item.notes = [...(item.notes ?? []), "The shots were laid out with the starting picture described to Claude, not shown: with it in front of Claude, no shots came."];
        item.shots = shots.map((s) => ({ seconds: framesFor(s.seconds, spec) / spec.fps, frames: framesFor(s.seconds, spec), text: s.text, negative: s.negative, ...(s.loras ? { loras: s.loras } : {}) }));
        item.shotsEdited = shots.length !== got.shots.length || shots.some((s, i) => s.text !== got.shots[i].text || s.negative !== (got.shots[i].negative ?? "") || s.seconds !== Math.min(spec.maxSeconds, Math.max(spec.minSeconds, got.shots[i].seconds)));
        item.pieces = item.shots.length;
        const lv = spec.levels[level] ?? spec.levels.medium;
        const sum = item.shots.reduce((a, s) => a + s.frames, 0) / spec.fps;
        const ests = item.shots.map((s) => clipEstimate(spec, level, s.seconds, t.repo));
        item.settings = `${sum.toFixed(1)} s as a scene of ${item.pieces} shots at ${level} quality, ${lv.width} by ${lv.height}, ${lv.steps} steps`;
        item.each = `${level} quality, ${lv.width} by ${lv.height}, ${lv.steps} steps`;
        item.estimate = { base: ests.reduce((a, e) => a + e.base, 0), seconds: ests.reduce((a, e) => a + e.seconds, 0) };
        return [];
      });
    });
  }
  // Work still going from before this window was drawn: its log is back
  // on show and the lines keep coming; the buttons wait for it.
  if (rec.lines.length) {
    const log = box.querySelector("#image-log");
    log.hidden = false;
    log.textContent = rec.lines.join("\n") + "\n";
    log.scrollTop = log.scrollHeight;
  }
  if (rec.active) {
    setBusy(box, true);
    if (rec.status) {
      const st = box.querySelector("#image-status");
      st.hidden = false;
      st.textContent = rec.status;
    }
  } else if (rec.failed.length) retryRow(rec.failed);
  // Requests from before that are still on the machine (the page was
  // reloaded while they ran): followed again, unless they are being followed.
  const pending = t.agent && !rec.active ? pendingJobs(t.repo) : [];
  if (pending.length) run(pending.map((pj) => ({ item: pj.item, id: pj.id, started: pj.at, args: null })), { resumed: true });
  else drain(["The queue from before goes on."]);

  // The way to go again, right under the failure: the failed requests
  // once more. A single one is read afresh from the box, so changed words
  // or settings count; a queue's failures go again as they were.
  function retryRow(items) {
    const b = liveBox();
    if (!items.length || !b || b.querySelector("#image-retry")) return;
    const row = document.createElement("p");
    row.className = "tools-row";
    const at = items.length === 1 && items[0].retryAt ? items[0].retryAt : null;
    row.innerHTML = `<button class="primary" id="image-retry">${at ? `Try again at ${at} s` : "Try again"}</button>`;
    b.querySelector("#image-log").after(row);
    row.querySelector("#image-retry").addEventListener("click", async () => {
      row.remove();
      const fresh = items.length === 1 && !items[0].replyTo;
      if (at) {
        const sec = liveBox()?.querySelector("#video-seconds");
        if (sec) sec.value = String(at);
        refreshEstimate();
      }
      if (!fresh) return run(items);
      // Asked afresh: at High the expansion shows first, as from the button.
      const item = makeItem($("#image-prompt").value.trim() || items[0].prompt);
      const intro = await withExpansion(item);
      run([item], { intro });
    });
  }

  // A reply to a result: what should change, said as to a person. The
  // words are revised with the change in them, by Claude when a key is
  // there and from the reply itself otherwise, and the same model is asked
  // again with the same seed. A picture is painted over at a strength that
  // fits the size of the change, which costs that fraction of a fresh one;
  // a clip cannot be changed in place by these models, so it is made again
  // whole, and the seed keeps the scene close.
  async function reply(entry, text, foot, mode = "change") {
    if (mode === "continue" && entry.kind === "video") return continueClip(entry, text, foot);
    if (mode === "change" && piecedClip(entry)) return fixClip(entry, text, foot);
    const picture = entry.kind !== "video";
    foot.textContent = claudeAvailable() ? "Claude is writing the revised description" : "Revising the words";
    const revised = await reviseFor(entry, text, t.repo);
    const c = chosen();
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
    const b = liveBox();
    if (b) {
      b.querySelector("#image-prompt").value = item.prompt;
      b.querySelector("#image-negative").value = item.negative;
    }
    if (rec.active) {
      queue.push(item);
      renderQueue();
      for (const line of lines) rec.lines.push(line);
      foot.textContent = "Added to the queue; it goes after what is running.";
      return;
    }
    foot.textContent = "Asked; the log above follows it.";
    run([item], { intro: lines });
  }

  // A clip continued: what happens next, said as to a person. The next clip
  // starts from this one's last frame, with the words for what follows,
  // written by Claude when a key is there and read from the reply otherwise.
  async function continueClip(entry, text, foot) {
    foot.textContent = claudeAvailable() ? "Claude is writing the next shot" : "Reading what happens next";
    const words = await continueWords(entry, text, t.repo);
    const c = chosen();
    const q = entry.q ?? qFromSettings(entry.settings, spec, qualities) ?? c.q;
    const level = entry.level ?? c.level ?? "medium";
    const item = { prompt: words.prompt, negative: entry.negative ?? "", quality: null, level, q, settings: entry.q ? `${(q.frames / spec.fps).toFixed(1)} s at ${level} quality, ${q.width} by ${q.height}, ${q.frames} frames, ${q.steps} steps` : c.text, seed: randomSeed(), continues: { id: entry.id, text }, startFrom: entry.id, after: entry.id, startFile: null, pieces: 1, estimate: null };
    if (spec && q?.frames) {
      const base = 0.5 * ((q.width * q.height) / 1e6) * q.frames * q.steps * (spec.heavy ?? 1);
      item.estimate = { base, seconds: Math.max(1, Math.round(base * (calibration(t.repo)?.factor ?? 1))) };
    }
    const lines = [`Continuing the earlier clip: "${text}"`, `${words.by === "Claude" ? "Claude's next shot" : `From your words${words.why ? ` (Claude: ${words.why})` : ""}`}: "${item.prompt}". It starts from that clip's last frame${entry.last ? "" : ", read from the clip in this browser"}.${item.estimate ? ` About ${shortDuration(item.estimate.seconds)}.` : ""}`];
    if (rec.active) {
      queue.push(item);
      renderQueue();
      for (const line of lines) rec.lines.push(line);
      foot.textContent = "Added to the queue; it goes after what is running.";
      return;
    }
    foot.textContent = "Asked; the log above follows it.";
    run([item], { intro: lines });
  }

  // A fix to a clip made as shots: what is wrong, said as to a person. Only
  // the shots the complaint touches are made again, from revised words with
  // the same seeds, each from the last frame of the shot before; the rest
  // are kept as they were, and all are joined again, so a hat missing from
  // one shot of a thirty-second clip costs one shot, not thirty seconds.
  // Claude says which shots and writes their words, with a key; without
  // one the shot is read from the reply ("in shot 2", "the last shot") and
  // its words revised from it. The plan shows first, under the clip, to
  // tick, untick or change before anything is sent.
  async function fixClip(entry, text, foot) {
    const group = entry.piece.group;
    const n = entry.piece.joined ?? entry.piece.of;
    const kept = await keptResults(t.repo);
    const old = [];
    for (let k = 1; k <= n; k++) {
      const e = kept.filter((x) => x.piece?.group === group && x.piece.index === k && x.blob).sort((a, b) => b.madeAt - a.madeAt)[0];
      if (!e) throw new Error(`${entry.shots ? "shot" : "piece"} ${k} of the ${n} is no longer kept here, so the clip cannot be fixed shot by shot; ask for it again as a new request`);
      old.push(e);
    }
    const level = entry.level ?? old[0].level ?? "medium";
    const lv = spec.levels[level] ?? spec.levels.medium;
    const word = entry.shots ? "shot" : "piece";
    const shots = old.map((e, i) => ({ index: i + 1, seconds: (e.q?.frames ?? 0) / spec.fps, frames: e.q?.frames ?? framesFor(spec.minSeconds, spec), text: e.prompt, negative: e.negative ?? "", seed: e.seed, keep: e.id, loras: e.loras ?? null }));
    foot.textContent = claudeAvailable() ? "Claude is working out which shots to make again" : "Reading which shot to make again";
    const plan = await fixPlan(entry, shots, text, t.repo);
    foot.textContent = "";
    // The plan is kept with the clip, edits and all, so the window can be
    // left and opened again without losing it.
    (rec.fixPlans ??= new Map()).set(entry.id, { entry, text, shots, plan, level, n, word, oldQ: old[0].q, oldSeed: old[0].seed, suggested: shots.map((s) => plan.changes.get(s.index) ?? reviseWords(s.text, entry.negative, text).prompt), ticks: shots.map((s) => plan.changes.has(s.index)), texts: shots.map((s) => plan.changes.get(s.index) ?? s.text), carry: plan.carry });
    // Into the card on show now: the window may have been opened again meanwhile.
    const live = rec.replies?.get(entry.id)?.footEl;
    showFixPlan(entry.id, live?.isConnected ? live : foot);
  }

  // The fix plan for a clip, drawn from what is kept: which shots are made
  // again, in which words, and whether the change carries through.
  function showFixPlan(id, foot) {
    const kept = rec.fixPlans?.get(id);
    const wrap = foot?.closest(".reply");
    if (!kept || !wrap) return;
    const { entry, text, shots, plan, level, n, word, suggested } = kept;
    const group = entry.piece.group;
    const lv = spec.levels[level] ?? spec.levels.medium;
    const old = [{ q: kept.oldQ, seed: kept.oldSeed }];
    wrap.hidden = false;
    wrap.querySelector(".fix")?.remove();
    const el = document.createElement("div");
    el.className = "fix";
    const none = !plan.changes.size;
    const reading = plan.claude ? `Claude named no ${word} to make again (${esc(plan.claude)})${none ? `: tick the ${word}s to make again.` : `; the ${word} your reply names is ticked.`}` : plan.by === "Claude" ? `Claude's reading${plan.why ? `: ${esc(plan.why)}` : "."}` : none ? `No ${word} is named in the reply${plan.why && plan.why !== "no shot named in the reply" ? ` (Claude: ${esc(plan.why)})` : ""}: tick the ${word}s to make again.` : `From your words${plan.why ? ` (Claude: ${esc(plan.why)})` : ""}.`;
    el.innerHTML = `<p class="muted small"><b>The fix, ${word} by ${word}.</b> ${reading} A ticked ${word} is made again from the words in its row, with the same seed, starting from the last frame of the ${word} before; the others are kept as they are, and all are joined again.</p>
      <ol class="shots fix-shots"></ol>
      <label class="muted small fix-carry-row"><input type="checkbox" class="fix-carry" ${kept.carry ? "checked" : ""}> Make the ${word}s after the last ticked one again too, so the change carries through them</label>
      <p class="muted small fix-total"></p>
      <p class="tools-row"><button class="primary fix-go">${rec.active ? "Add the fix to the queue (runs after the request under way)" : "Make the fix"}</button><button class="ghost fix-discard">Discard</button></p>`;
    const list = el.querySelector(".fix-shots");
    for (const s of shots) {
      const li = document.createElement("li");
      li.innerHTML = `<label class="shot-len"><input type="checkbox" class="fix-redo" ${kept.ticks[s.index - 1] ? "checked" : ""}> ${s.index} · ${s.seconds.toFixed(1)} s</label><textarea class="shot-text" rows="2">${esc(kept.texts[s.index - 1])}</textarea><span class="muted small fix-state"></span>`;
      list.append(li);
    }
    const rows = [...list.querySelectorAll("li")];
    // Which shots go: the ticked ones, and with the carry tick every one
    // after the last of them.
    const redo = () => {
      const ticked = rows.map((li, i) => (li.querySelector(".fix-redo").checked ? i + 1 : 0)).filter(Boolean);
      const last = ticked.at(-1) ?? 0;
      const carry = el.querySelector(".fix-carry").checked && last;
      return rows.map((_, i) => ticked.includes(i + 1) || (carry && i + 1 > last));
    };
    const total = () => {
      const going = redo();
      rows.forEach((li, i) => (li.querySelector(".fix-state").textContent = going[i] ? (li.querySelector(".fix-redo").checked ? "made again" : "made again, after the change") : "kept"));
      const count = going.filter(Boolean).length;
      const secs = shots.reduce((a, s, i) => a + (going[i] ? s.frames / spec.fps : 0), 0);
      const est = shots.reduce((a, s, i) => a + (going[i] ? clipEstimate(spec, level, s.seconds, t.repo).seconds : 0), 0);
      el.querySelector(".fix-total").textContent = count ? `${count} of ${n} ${word}s made again (${secs.toFixed(1)} s of ${shots.reduce((a, s) => a + s.frames / spec.fps, 0).toFixed(1)}) at ${level} quality, ${lv.width} by ${lv.height}, ${lv.steps} passes each, about ${shortDuration(est)}${price ? ` and ${money((price * est) / 3600)} of machine time` : ""}; the other ${n - count} kept, then all joined again.` : `Nothing ticked: tick a ${word} to make again, or discard.`;
      el.querySelector(".fix-go").disabled = !count;
    };
    rows.forEach((li, i) => {
      const tick = li.querySelector(".fix-redo");
      const area = li.querySelector(".shot-text");
      tick.addEventListener("change", () => {
        // Ticked with its old words still there, a shot takes the revised ones: the same words and seed would give the same shot.
        if (tick.checked && area.value.trim() === shots[i].text) area.value = suggested[i];
        kept.ticks[i] = tick.checked;
        kept.texts[i] = area.value;
        total();
      });
      area.addEventListener("input", () => {
        if (!tick.checked && area.value.trim() !== shots[i].text) tick.checked = true;
        kept.ticks[i] = tick.checked;
        kept.texts[i] = area.value;
        total();
      });
    });
    el.querySelector(".fix-carry").addEventListener("change", (e) => {
      kept.carry = e.target.checked;
      total();
    });
    total();
    wrap.append(el);
    el.querySelector(".fix-discard").addEventListener("click", () => {
      rec.fixPlans.delete(id);
      el.remove();
    });
    el.querySelector(".fix-go").addEventListener("click", () => {
      const going = redo();
      if (!going.some(Boolean)) return;
      const planned = shots.map((s, i) => ({ seconds: s.seconds, frames: s.frames, text: going[i] ? rows[i].querySelector(".shot-text").value.trim() || s.text : s.text, negative: s.negative ?? "", seed: s.seed, keep: s.keep, redo: going[i] }));
      const made = planned.filter((s) => s.redo);
      const ests = made.map((s) => clipEstimate(spec, level, s.seconds, t.repo));
      const sum = planned.reduce((a, s) => a + s.frames, 0) / spec.fps;
      const which = planned.map((s, i) => (s.redo ? i + 1 : 0)).filter(Boolean);
      const edited = made.some((s, i) => s.text !== suggested[which[i] - 1]);
      const item = { prompt: entry.prompt, negative: entry.negative ?? "", quality: null, level, q: old[0].q ?? entry.q, seed: entry.seed ?? old[0].seed ?? randomSeed(), pieces: n, shots: planned, shotsEdited: Boolean(entry.shotsEdited), scene: false, expand: false, expandSaid: true, startFile: null, replyTo: { id: entry.id, text }, fix: { group, text, redo: which, by: plan.by, edited, scene: Boolean(entry.shots) }, settings: `${which.length} of ${n} ${entry.shots ? "shots" : "pieces"} made again, ${sum.toFixed(1)} s in all at ${level} quality, ${lv.width} by ${lv.height}, ${lv.steps} steps`, each: `${level} quality, ${lv.width} by ${lv.height}, ${lv.steps} steps`, estimate: { base: ests.reduce((a, e) => a + e.base, 0), seconds: ests.reduce((a, e) => a + e.seconds, 0) } };
      const lines = [`Fix to the earlier clip: "${text}"`];
      rec.fixPlans.delete(id);
      el.remove();
      if (rec.active) {
        queue.push(item);
        renderQueue();
        for (const line of lines) rec.lines.push(line);
        foot.textContent = "Added to the queue; it goes after what is running.";
        return;
      }
      foot.textContent = "Asked; the log above follows it.";
      run([item], { intro: lines });
    });
  }

  // A request's arguments for the machine: the files it needs are read now,
  // and at High the words are expanded first, once, by Claude.
  async function requestArgs(item, say = () => {}) {
    let target = { repo: t.repo, file: t.file };
    let extra = {};
    if (item.expanded && !item.expandSaid) {
      item.expandSaid = true;
      say(`Expanded description for "${item.prompt}"${item.expandedEdited ? ", with your changes" : ""}: "${item.expanded}"`);
    }
    for (const note of item.notes ?? []) say(note);
    item.notes = [];
    if (item.expand && !item.replyTo && !item.expanded && claudeAvailable() && !(item.clipFile && t.clip === "instruction") && !(item.startFile && t.picture === "required")) {
      say("Claude is expanding the description");
      const expanded = await expandWords(item.prompt, video, t.repo, item.negative, await startingPictureFor(item, t.repo), clipSeconds(item.q), video ? await loraContext(t) : null);
      if (expanded.text) {
        item.expanded = expanded.text;
        say(`Expanded: "${expanded.text}"`);
      } else say(`Claude gave no expansion (${expanded.why}); the words go as they are.`);
    }
    // A clip to edit: sent whole, its frames spread over it by the machine.
    // On a model that takes no pictures of its own, reference pictures go
    // as Claude's words for what is in them.
    if (video && item.clipFile) {
      if (clipMachineTooOld()) throw new Error("editing a clip needs a machine on the current image; replace the machine from the GPU panel (the bar's Manage)");
      extra.clip = await readAsDataUrl(item.clipFile);
      if (t.clip === "strength") extra.strength = item.change ?? 0.7;
      if (item.region) extra.region = item.region;
      say(`Editing ${item.clipFile.name} (${Number(item.clipSeconds || 0).toFixed(1)} s): ${item.q?.frames ?? ""} frames spread over it${t.clip === "strength" ? `, repainted to strength ${Number(item.change ?? 0.7).toFixed(2)}` : ", changed as the words say and otherwise kept"}${item.region ? `; the change kept to "${item.region}", found in each frame on the machine` : ""}.`);
      if (item.refFiles?.length && t.references !== true) {
        if (!claudeAvailable()) throw new Error("reference pictures with a clip need Claude here (an Anthropic key in Settings): it puts what is in them into words for the model, which takes no pictures itself");
        const said = [];
        for (const f of item.refFiles.slice(0, 3)) {
          say(`Claude is putting ${f.name} into words`);
          const got = await describePicture(f);
          if (got.text) said.push(got.text);
          else say(`Claude could not describe ${f.name} (${got.why}); it goes unmentioned.`);
        }
        if (said.length) {
          item.refWords = said;
          say(`From the reference picture${said.length > 1 ? "s" : ""}, for the model: ${said.join(" ")}`);
        }
      }
    } else if (video && t.clip === "instruction") throw new Error("this model changes a clip you give it: pick the clip first");
    if (video && t.startPicture) {
      if (t.startPicture === "required" && !item.startFile) throw new Error("this model needs a starting picture");
      if (item.startFile) {
        extra.init = await readAsDataUrl(item.startFile);
        extra.strength = 0.9;
      }
    }
    // A picture of the person's own to change, on an image model: fitted
    // to the canvas of the quality chosen, in its own shape. A model made
    // for editing takes the words as an instruction and keeps the rest;
    // any other paints over the picture, as far as was asked.
    if (!video && !addon && t.picture && !item.paintOver) {
      if (item.startFile) {
        const fitted = await fitPicture(item.startFile, item.q?.width ?? item.q?.size ?? 1024);
        extra.init = fitted.data;
        extra.strength = item.pictureChange ?? 0.5;
        extra.quality = { ...item.q, width: fitted.width, height: fitted.height };
        say(`${t.picture === "required" ? "Changing" : "Painting over"} ${item.startFile.name}, at ${fitted.width} by ${fitted.height}${t.picture === "required" ? ", as the words say" : `: about ${Math.round((1 - extra.strength) * 100)}% of it kept`}.`);
      } else if (t.picture === "required") throw new Error("this model changes a picture you give it: pick the picture to change first");
    }
    // Reference pictures: the people and things the clip is to show, for
    // a model with a reference workflow; the clip comes from them and the
    // words, not from a starting frame.
    if (item.refFiles?.length && (t.references === true || !item.clipFile)) {
      extra.references = await Promise.all(item.refFiles.map((f) => readAsDataUrl(f)));
      say(`From ${item.refFiles.length} reference picture${item.refFiles.length === 1 ? "" : "s"} (${item.refFiles.map((f) => f.name).join(", ")}): the clip shows what is in them, as the words say.`);
    }
    // The first shot made again for a fix starts from the photo the clip
    // was made from, kept with that shot.
    if (item.startInit) {
      extra.init = item.startInit;
      extra.strength = 0.9;
    }
    // A continuation, or the next piece of a long clip: it starts from the
    // last frame of the clip before, kept in this browser.
    if (item.startFrom) {
      const src = (await keptResults(t.repo)).find((e) => e.id === item.startFrom);
      if (!src?.blob) throw new Error("the clip this starts from is no longer kept here");
      extra.init = await lastFrameOf(src);
      extra.strength = 0.9;
    }
    // Starting from a picture, the avoid list names what a model lets slip
    // through a turn or a long motion: another person in the same clothes,
    // another face, another place.
    if (extra.init && video) {
      const guard = "a different person, changed face, changed hair, changed clothes, changed background, studio backdrop";
      const have = String(item.negative ?? "").toLowerCase();
      extra.negative = [item.negative, ...guard.split(", ").filter((g) => !have.includes(g))].filter(Boolean).join(", ");
    }
    // A reply paints over the picture it answers, kept in this browser.
    if (item.paintOver) {
      const src = (await keptResults(t.repo)).find((e) => e.id === item.replyTo?.id);
      if (!src?.blob) throw new Error("the picture this replies to is no longer kept here");
      extra.init = await readAsDataUrl(src.blob);
      extra.strength = item.strength ?? 0.4;
    }
    if (addon && videoLora) {
      const base = bases[Number(box.querySelector("#addon-base")?.value ?? -1)];
      if (!base) throw new Error(`${baseName} is not on the rented GPU yet; open it and download it there first`);
      const variant = variants[Number(box.querySelector("#addon-variant").value)];
      if (t.startPicture === "required" && !extra.init) throw new Error("this LoRA needs a starting picture");
      const ending = box.querySelector("#video-last")?.value ?? "none";
      let lastInit = null;
      if (ending === "same") lastInit = extra.init ?? null;
      else if (ending === "file") {
        const f = box.querySelector("#video-last-file")?.files[0];
        if (!f) throw new Error("pick the last picture, or choose the same picture");
        lastInit = await readAsDataUrl(f);
      }
      target = { repo: base.repo, file: base.file };
      extra = { ...extra, addon: { kind: "lora", repo: t.repo, file: variant.file, lora: null, scale: Number(box.querySelector("#addon-scale").value) }, ...(lastInit ? { lastInit } : {}) };
    } else if (addon) {
      const base = bases[Number(box.querySelector("#addon-base")?.value ?? -1)];
      if (!base) throw new Error("no base model on the rented GPU yet");
      const variant = variants[Number(box.querySelector("#addon-variant").value)];
      if (variant.xl !== base.xl) throw new Error(`${variant.label} is for ${variant.xl ? "SDXL" : "SD 1.5"} bases; pick a matching variant or base`);
      const refFile = box.querySelector("#addon-ref")?.files[0];
      if (t.addonKind === "ip-adapter" && !refFile) throw new Error("pick a reference picture first");
      const ipImage = refFile ? await readAsDataUrl(refFile) : null;
      target = base;
      extra = { addon: { kind: t.addonKind, repo: t.repo, file: variant.file, lora: variant.lora, scale: Number(box.querySelector("#addon-scale").value) }, ipImage, xl: base.xl };
    }
    // The LoRAs ticked for this model and a fine-tune, if one is chosen.
    let prompt = item.expanded ?? item.prompt;
    if (item.refWords?.length) prompt = `${prompt} ${t.clip === "instruction" ? "The one to put in, from the reference picture:" : "From the reference picture:"} ${item.refWords.join(" ")}`;
    if (video && !addon && t.engine === "diffusers" && t.agent) {
      const part = loraJobPart(t, item.shotLoras ?? null);
      extra = { ...extra, ...part.job };
      // A LoRA's trigger words lead the description, where it looks for them.
      const missing = part.trigger.filter((w) => !String(prompt).toLowerCase().includes(w.toLowerCase()));
      if (missing.length) prompt = `${missing.join(", ")}, ${prompt}`;
    }
    return { ...target, prompt, negative: extra.negative ?? item.negative, quality: item.q, video, seed: item.seed ?? null, ...extra };
  }

  // A finished result: timed against the guess, kept in this browser,
  // saved to the computer if that is on, and shown.
  async function finishResult(req, job, openedFor, say) {
    const { item, args } = req;
    const repo = args?.repo ?? t.repo;
    const blob = job.blob ?? b64ToBlob(job.video || job.image, job.video ? "video/mp4" : "image/png");
    const kind = job.video || job.blob?.type === "video/mp4" ? "video" : "image";
    // A picture painted over takes a fraction of the time, which says
    // nothing about a fresh one: the guess is not adjusted from it.
    if (job.took && !(item.paintOver && kind === "image")) {
      if (spec && item.estimate?.base && !item.follow) noteEstimate(t.repo, item.estimate.base, job.took);
      else if (item.quality) rememberTook(repo, item.quality, job.took);
      if (job.loadSeconds > 5) rememberLoad(t.repo, job.loadSeconds);
      const guess = item.estimate?.seconds ?? (item.quality ? qualities[item.quality]?.seconds : null);
      say(`This ${what} took ${shortDuration(job.took)} of machine time${price ? `, about ${money((price * job.took) / 3600)} at ${money(price)} an hour` : ""}${guess ? `; the guess was ${shortDuration(guess)}${spec ? ", and the next guess is adjusted" : ""}` : ""}${job.loadSeconds > 5 ? `. Loading the model first took ${shortDuration(job.loadSeconds)}${price ? `, about ${money((price * job.loadSeconds) / 3600)}` : ""}` : ""}.`);
      const qbox = liveBox()?.querySelector("#quality");
      if (qbox && !spec) {
        const picked = qbox.querySelector("input[name=quality]:checked")?.value;
        qbox.innerHTML = Object.entries(qualities).map(([q, info]) => `<label><input type="radio" name="quality" value="${q}" ${q === picked ? "checked" : ""}> ${qualityLabel(q, info, plan.fast)}</label>`).join("");
      }
      refreshEstimate();
    } else if (job.took) say(`This picture took ${shortDuration(job.took)} of machine time${price ? `, about ${money((price * job.took) / 3600)}` : ""}.`);
    const madeBy = addon ? `${t.repo.split("/").pop()} on ${repo.split("/").pop()}` : t.file;
    // The seed the machine used, so a reply can keep to it; a machine from
    // before seeds were passed along says nothing, and that is remembered.
    const entry = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, model: t.repo, kind, prompt: item.prompt, negative: item.negative, madeAt: Date.now(), bytes: blob.size, blob, took: job.took ?? null, settings: item.settings, madeBy, seed: job.seed ?? item.seed ?? null, seedKept: job.seed != null, q: item.q ?? null, quality: item.quality ?? null, level: item.level ?? null, expanded: item.expanded ?? null, expandedEdited: Boolean(item.expandedEdited), replyTo: item.replyTo ?? null, continues: item.continues ?? null, piece: item.piece ?? null, last: job.lastFrame ?? null, jobId: job.id ?? null, shots: item.shots?.length ? item.shots : null, shotsEdited: Boolean(item.shotsEdited), fix: item.fix ?? null, startPicture: (item.startFile || item.startInit) && typeof args?.init === "string" ? args.init : null, refs: item.refFiles?.length ?? 0, clip: item.clipFile?.name ?? item.clipName ?? null, region: item.region || null, loras: item.shotLoras ?? null };
    await keepResult(entry);
    rec.shown.add(entry.id);
    // The pictures kept for a queued request are not needed once it is made.
    if (item.id && !item.piece) forgetPictures(item.id);
    const name = `${kind === "video" ? "clip" : "image"}-${entry.id}.${kind === "video" ? "mp4" : "png"}`;
    const auto = autosaveSettings();
    if (auto.on) {
      if (blob.size <= auto.maxMb * 1048576) {
        saveBlob(blob, name);
        say(`Saved ${name} to this computer (${mbText(blob.size)}); it is kept in this browser as well.`);
      } else say(`Kept in this browser; not saved to this computer by itself, as ${mbText(blob.size)} is over the ${auto.maxMb} MB limit. Download it below.`);
    } else say("Kept in this browser; Download saves it to this computer.");
    const show = (out) => {
      if (kind === "video") showClip(out, { blob, prompt: item.prompt, name });
      else showPicture(out, { data: job.image, prompt: item.prompt, negative: item.negative, model: t.repo, madeBy, agent: t.agent, repo, modelFile: args?.file ?? t.file, chain: [] });
    };
    // The window may have been left meanwhile: a note says it is ready,
    // and the kept list shows it when the model is opened again. Drawn
    // again for the same model, the window as it stands now shows it.
    const b = liveBox();
    if (!b) {
      pictureReady(openedFor, kind);
      return entry;
    }
    const out = b.querySelector("#image-out");
    show(out);
    const card = out.lastElementChild;
    card.dataset.entry = entry.id;
    const cap = document.createElement("p");
    cap.className = "muted small caption";
    cap.textContent = captionText(entry);
    card.querySelector(".tools-row")?.before(cap);
    // A reply, a continuation or the next piece lands right under what it
    // follows, not at the end of the row.
    const ref = item.replyTo?.id ?? item.continues?.id ?? item.after ?? null;
    const followed = ref ? out.querySelector(`[data-entry="${CSS.escape(ref)}"]`) : null;
    if (followed) followed.after(card);
    addReply(card, entry, reply);
    renderKept(b, t.repo, rec.shown, reply);
    return entry;
  }

  // A long clip: pieces made one after another, each from the last frame of
  // the one before, kept and shown as they come, then joined on the machine
  // into one clip. A machine from before joining leaves the pieces as they are.
  const onStatusFor = (text) => rec.onStatus?.(text);
  async function runPieces(item, openedFor, say) {
    const fix = item.fix ?? null;
    const group = fix?.group ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const shots = item.shots?.length ? item.shots : null;
    const lv = spec.levels[item.level] ?? spec.levels.medium;
    const word = fix ? (fix.scene ? "Shot" : "Piece") : "Shot";
    if (fix) {
      say(`${fix.redo.length} of ${item.pieces} ${word.toLowerCase()}s made again from revised words${fix.by === "Claude" ? " by Claude" : ""}${fix.edited ? ", with your changes" : ""}, each with the seed it had and starting from the last frame of the one before; the other ${item.pieces - fix.redo.length} kept as ${item.pieces - fix.redo.length === 1 ? "it was" : "they were"}; then all joined again:`);
      shots.forEach((s, i) => say(`  ${word} ${i + 1} (${s.seconds.toFixed(1)} s): ${s.redo ? s.text : "kept"}`));
    } else if (shots) {
      say(`Scene of ${(shots.reduce((a, s) => a + s.frames, 0) / spec.fps).toFixed(1)} seconds in ${shots.length} shots, laid out by Claude${item.shotsEdited ? ", with your changes" : ""}, each starting where the last ended, then joined:`);
      shots.forEach((s, i) => say(`  Shot ${i + 1} (${s.seconds.toFixed(1)} s): ${s.text}${s.negative ? ` (avoiding ${s.negative})` : ""}`));
    } else say(`A ${((item.q.frames * item.pieces) / spec.fps).toFixed(1)}-second clip, made as ${item.pieces} pieces of ${(item.q.frames / spec.fps).toFixed(1)} s, each starting where the last ended, then joined.`);
    const entries = [];
    const fresh = new Set();
    let prev = null;
    for (let k = 1; k <= item.pieces; k++) {
      const shot = shots?.[k - 1] ?? null;
      // A shot the fix leaves alone: the one kept here stands in its place.
      if (fix && !shot.redo) {
        const old = (await keptResults(t.repo)).find((e) => e.id === shot.keep);
        if (!old?.blob) throw new Error(`${word.toLowerCase()} ${k} is no longer kept here`);
        say(`${word} ${k} of ${item.pieces}: kept as it was`);
        prev = old;
        entries.push(old);
        continue;
      }
      // The first shot made again starts from the photo the clip began
      // from, kept with the old shot; without one it starts from its words.
      const first = fix && k === 1 ? (await keptResults(t.repo)).find((e) => e.id === shot.keep) : null;
      if (fix && k === 1 && !first?.startPicture && t.startPicture === "required") throw new Error("the first shot began from a photo that is not kept here; pick it again and ask for the clip as a new request");
      const piece = shot
        ? { ...item, prompt: shot.text, negative: joinAvoid(item.negative, shot.negative), q: { ...item.q, frames: shot.frames }, scene: false, shots: null, fix: null, pieces: 1, shotLoras: shot.loras ?? null, piece: { group, index: k, of: item.pieces, shot: !fix || fix.scene, ...(fix ? { fixes: shot.keep } : {}) }, seed: fix && Number.isInteger(shot.seed) ? shot.seed : (item.seed + k - 1) % 2 ** 31, startFrom: prev?.id ?? null, after: prev?.id ?? null, startFile: k === 1 ? item.startFile : null, startInit: first?.startPicture ?? null, replyTo: null, expand: false, expanded: null, expandSaid: true, estimate: { base: clipEstimate(spec, item.level, shot.seconds, t.repo).base, seconds: clipEstimate(spec, item.level, shot.seconds, t.repo).seconds }, settings: `${word.toLowerCase()} ${k} of ${item.pieces}${fix ? ", made again" : ""}, ${shot.seconds.toFixed(1)} s at ${item.level} quality, ${lv.width} by ${lv.height}, ${shot.frames} frames, ${lv.steps} steps` }
        : { ...item, pieces: 1, piece: { group, index: k, of: item.pieces }, seed: (item.seed + k - 1) % 2 ** 31, startFrom: prev?.id ?? null, after: prev?.id ?? null, startFile: k === 1 ? item.startFile : null, expand: k === 1 ? item.expand : false, expanded: item.expanded ?? null, expandSaid: k > 1 ? true : item.expandSaid, estimate: item.estimate ? { base: item.estimate.base, seconds: Math.round(item.estimate.seconds / item.pieces) } : null, settings: `piece ${k} of ${item.pieces}, ${item.each ?? item.settings}` };
      say(`${shot ? word : "Piece"} ${k} of ${item.pieces}${fix ? ", made again" : ""}${prev ? ", from the last frame of the one before" : piece.startInit ? ", from the photo the clip began from" : ""}`);
      const req = { item: piece, args: await requestArgs(piece, say) };
      if (piece.expanded) item.expanded = piece.expanded;
      await agentBatch(t.agent, [req], say, {
        repo: t.repo,
        onStatus: (text) => onStatusFor(text),
        onDone: async (r, job, err) => {
          if (err) throw err;
          prev = await finishResult(r, job, openedFor, say);
          entries.push(prev);
          fresh.add(prev.id);
        },
      });
    }
    // The pieces for the machine to join: the ones it still has, by job;
    // the others (kept shots from before a restart, or from more than
    // half an hour ago) sent up from this browser.
    const pieces = [];
    let sent = 0;
    for (const e of entries) {
      const there = e.jobId && (fresh.has(e.id) || (await fetch(`${t.agent}/jobs/${e.jobId}?lean=1`, { headers: agentHeaders(), cache: "no-store", signal: AbortSignal.timeout(20e3) }).then((r) => r.ok).catch(() => false)));
      if (there) pieces.push({ id: e.jobId });
      else {
        if (!e.blob) {
          say(`${word} ${e.piece?.index ?? "?"} is no longer kept here, so the pieces cannot be joined; they are kept one by one, in order.`);
          return;
        }
        pieces.push({ video: await blobToBase64(e.blob) });
        sent++;
      }
    }
    say(`Joining the ${entries.length} pieces into one clip on the machine${sent ? ` (${sent} of them sent up from this browser)` : ""}`);
    const ids = pieces.every((p) => p.id) ? pieces.map((p) => p.id) : null;
    const res = await fetch(`${t.agent}/jobs/join`, { method: "POST", headers: { "Content-Type": "application/json", ...agentHeaders() }, body: JSON.stringify({ ...(ids ? { ids } : {}), pieces }) }).catch(() => null);
    if (!res || res.status === 404 || (res.status === 400 && sent)) {
      say(`This machine's image is from before ${sent ? "kept pieces could be sent up to be joined" : "clips could be joined on it"}; the pieces are kept and saved one by one, in order. A machine on the current image joins them.`);
      return;
    }
    if (!res.ok) {
      say(`The machine could not join them (${(await res.json().catch(() => ({}))).error || `HTTP ${res.status}`}); the pieces are kept one by one.`);
      return;
    }
    const { id } = await res.json();
    const job = await followJob(t.agent, id, say);
    job.took = null;
    const total = entries.reduce((a, e) => a + (e.q?.frames ?? 0), 0) / spec.fps;
    const joinedSettings = fix ? `${total.toFixed(1)} s ${fix.scene ? `as a scene of ${entries.length} shots` : `in ${entries.length} pieces`}, ${item.each ?? ""}`.replace(/, $/, "") : shots ? `${total.toFixed(1)} s as a scene of ${entries.length} shots, ${item.each ?? ""}`.replace(/, $/, "") : `${total.toFixed(1)} s in ${entries.length} pieces, ${item.each ?? ""}`.replace(/, $/, "");
    await finishResult({ item: { ...item, settings: joinedSettings, piece: { group, joined: entries.length }, estimate: null, after: entries.at(-1).id, replyTo: fix ? item.replyTo : null, continues: null, expanded: item.expanded ?? null, shots: fix && !fix.scene ? null : item.shots, shotsEdited: fix ? true : item.shotsEdited }, args: null }, job, openedFor, say);
  }

  // Runs requests: one from the Generate button, several from the queue,
  // or ones from before found still on the machine.
  async function run(items, { resumed = false, intro = [], append = false } = {}) {
    rec.active = true;
    rec.failed = [];
    const keepLog = resumed || append;
    if (!keepLog) rec.lines = [];
    const first = liveBox();
    if (first) {
      const log = first.querySelector("#image-log");
      log.hidden = false;
      if (!keepLog) log.textContent = "";
      first.querySelector("#image-retry")?.closest("p")?.remove();
      setBusy(first, true);
    }
    // A line lands in the record and in the window as it stands now.
    const say = (line) => {
      rec.lines.push(line);
      const log = liveBox()?.querySelector("#image-log");
      if (!log) return;
      log.hidden = false;
      log.textContent += line + "\n";
      log.scrollTop = log.scrollHeight;
    };
    for (const line of intro) say(line);
    // The state of the request in flight, refreshed every poll.
    const onStatus = (text) => {
      rec.status = text;
      const st = liveBox()?.querySelector("#image-status");
      if (!st) return;
      st.hidden = !text;
      st.textContent = text;
    };
    rec.onStatus = onStatus;
    try {
      if (items[0]?.item?.quality ?? items[0]?.quality) {
        try {
          localStorage.setItem("imageQuality", items[0].item?.quality ?? items[0].quality);
        } catch {
          // no storage
        }
      }
      if (!t.agent) {
        const item = items[0];
        const { id } = await api.post("/api/run", { kind: "generate-image", args: { repo: t.repo, file: t.file, prompt: item.prompt, negative: item.negative, quality: item.quality } });
        const result = await follow(id, say);
        const out = liveBox()?.querySelector("#image-out");
        if (result.status === "done" && result.result && out) {
          out.innerHTML = "";
          showPicture(out, { file: result.result, prompt: item.prompt, negative: item.negative, model: t.repo, madeBy: t.file, chain: [] });
        }
        return;
      }
      const openedFor = state.model?.id ?? t.repo;
      backgroundNote(liveBox(), state.model ?? { id: t.repo }, items.length > 1 ? `The ${what}s are made` : `The ${what} is made`);
      const stopAfter = Boolean(liveBox()?.querySelector("#image-stop-after")?.checked);
      if (resumed) say(`${items.length} request${items.length === 1 ? "" : "s"} from before ${items.length === 1 ? "is" : "are"} still on the machine; following ${items.length === 1 ? "it" : "them"} again.`);
      const long = resumed ? [] : items.filter((it) => it.pieces > 1);
      const requests = [];
      for (const item of items) if (!long.includes(item)) requests.push(resumed ? item : { item, args: await requestArgs(item, say) });
      let made = 0;
      const failedItems = [];
      try {
        if (requests.length) await agentBatch(t.agent, requests, say, {
          repo: t.repo,
          onStatus,
          onDone: async (req, job, err, i) => {
            if (err) {
              if (req.item) failedItems.push(req.item);
              say(`Could not make ${requests.length > 1 ? `request ${i + 1}` : "it"}: ${err.message}`);
              await machineSays(t.agent, say);
              // Out of memory: the size is remembered as too big for this
              // machine, the estimate warns above it from now on, and the
              // way to go again is at a length that stays under it.
              if (/ran out of memory/i.test(err.message) && req.item?.q) {
                const q = req.item.q;
                const limit = rememberMemoryLimit(t.repo, q, spec ? `${(q.frames / spec.fps).toFixed(1)} seconds at ${req.item.level ?? "this"} quality (${q.frames} frames at ${q.width} by ${q.height})` : `${q.width} by ${q.height}`);
                if (spec) {
                  const shorter = fitsUnder(limit, req.item.level ?? "medium", q.frames / spec.fps);
                  req.item.retryAt = shorter;
                  refreshEstimate();
                  say(shorter ? `A ${shorter}-second clip at ${req.item.level ?? "this"} quality should fit this machine; Try again below asks for that. Low quality is a surer fit.` : "Try a lower quality, or a bigger card.");
                } else say("Try a smaller preset, or a bigger card.");
              }
              return;
            }
            made++;
            if (req.item?.q) rememberFit(t.repo, req.item.q, spec ? `${(req.item.q.frames / spec.fps).toFixed(1)} seconds at ${req.item.level ?? "this"} quality` : `${req.item.q.width} by ${req.item.q.height}`);
            await finishResult(req, job, openedFor, say);
          },
        });
        for (const item of long) {
          try {
            await runPieces(item, openedFor, say);
            made++;
          } catch (err) {
            failedItems.push(item);
            say(`Could not make the long clip: ${err.message}`);
            await machineSays(t.agent, say);
          }
        }
      } finally {
        // Made or failed, the machine stops now if that was asked: the
        // bill ends with the work, not after an idle wait. With more in
        // the queue, the stop waits for the last of it.
        if (stopAfter && !(ready().length && !queueHeld())) stopAfterJob(say);
      }
      if (items.length > 1) say(`All done: ${made} made${failedItems.length ? `, ${failedItems.length} failed` : ""}.`);
      if (failedItems.length) {
        rec.failed = failedItems;
        retryRow(failedItems);
      }
    } catch (err) {
      say(`Could not start: ${err.message}`);
      rec.failed = items.filter((it) => !it.id || it.item).map((it) => it.item ?? it);
      retryRow(rec.failed);
    } finally {
      rec.active = false;
      onStatus("");
      const b = liveBox();
      if (b) setBusy(b, false);
      // Whatever was added to the queue meanwhile goes next, by itself.
      const n = ready().length;
      if (n && !queueHeld()) drain([`Next from the queue${n > 1 ? `: ${n} requests` : ""}.`]);
      else if (b) renderQueue();
    }
  }
}
