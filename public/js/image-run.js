// HuggingFound's page: sending picture and clip requests to where they are made, and taking in the results.

// A request's arguments for the machine: the files it needs are read now,
// and at High the words are expanded first, once, by Claude.
async function requestArgs(win, item, say = () => {}) {
  const { box, t, video, addon, bases, variants, videoLora, baseName } = win;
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
  if (extra.init && video) extra.negative = pictureGuard(item.negative);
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

// An avoid list with the guard for a clip that starts from a picture
// added to it, less whatever it names already.
function pictureGuard(negative) {
  const guard = "a different person, changed face, changed hair, changed clothes, changed background, studio backdrop";
  const have = String(negative ?? "").toLowerCase();
  return [negative, ...guard.split(", ").filter((g) => !have.includes(g))].filter(Boolean).join(", ");
}

// A finished result: timed against the guess, kept in this browser,
// saved to the computer if that is on, and shown.
async function finishResult(win, req, job, openedFor, say) {
  const { t, plan, spec, qualities, addon, what, price, rec, reply } = win;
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
    const qbox = liveImageBox(win)?.querySelector("#quality");
    if (qbox && !spec) {
      const picked = qbox.querySelector("input[name=quality]:checked")?.value;
      qbox.innerHTML = Object.entries(qualities).map(([q, info]) => `<label><input type="radio" name="quality" value="${q}" ${q === picked ? "checked" : ""}> ${qualityLabel(q, info, plan.fast)}</label>`).join("");
    }
    refreshEstimate(win);
  } else if (job.took) say(`This picture took ${shortDuration(job.took)} of machine time${price ? `, about ${money((price * job.took) / 3600)}` : ""}.`);
  const madeBy = addon ? `${t.repo.split("/").pop()} on ${repo.split("/").pop()}` : t.file;
  // The seed the machine used, so a reply can keep to it; a machine from
  // before seeds were passed along says nothing, and that is remembered.
  // What it was made with, and the words as they went: a rating given later counts for each.
  const made = req.made ?? madeWith(t, args);
  const entry = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, model: t.repo, made, sent: args?.prompt ?? null, kind, prompt: item.prompt, negative: item.negative, madeAt: Date.now(), bytes: blob.size, blob, took: job.took ?? null, settings: item.settings, madeBy, seed: job.seed ?? item.seed ?? null, seedKept: job.seed != null, q: item.q ?? null, quality: item.quality ?? null, level: item.level ?? null, expanded: item.expanded ?? null, expandedEdited: Boolean(item.expandedEdited), replyTo: item.replyTo ?? null, continues: item.continues ?? null, piece: item.piece ?? null, last: job.lastFrame ?? null, jobId: job.id ?? null, shots: item.shots?.length ? item.shots : null, shotsEdited: Boolean(item.shotsEdited), fix: item.fix ?? null, startPicture: (item.startFile || item.startInit) && typeof args?.init === "string" ? args.init : null, refs: item.refFiles?.length ?? 0, clip: item.clipFile?.name ?? item.clipName ?? null, region: item.region || null, loras: item.shotLoras ?? null };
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
  const b = liveImageBox(win);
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
  addRating(card, entry);
  renderKept(b, t.repo, rec.shown, reply);
  return entry;
}

// A long clip: pieces made one after another, each from the last frame of
// the one before, kept and shown as they come, then joined on the machine
// into one clip. A machine from before joining leaves the pieces as they are.
function sayStatus(win, text) {
  const { rec } = win;
  return rec.onStatus?.(text);
}

async function runPieces(win, item, openedFor, say) {
  const { t, spec } = win;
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
    const req = { item: piece, args: await requestArgs(win, piece, say) };
    if (piece.expanded) item.expanded = piece.expanded;
    await agentBatch(t.agent, [req], say, {
      repo: t.repo,
      onStatus: (text) => sayStatus(win, text),
      onDone: async (r, job, err) => {
        if (err) throw err;
        prev = await finishResult(win, r, job, openedFor, say);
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
  await finishResult(win, { item: { ...item, settings: joinedSettings, piece: { group, joined: entries.length }, estimate: null, after: entries.at(-1).id, replyTo: fix ? item.replyTo : null, continues: null, expanded: item.expanded ?? null, shots: fix && !fix.scene ? null : item.shots, shotsEdited: fix ? true : item.shotsEdited }, args: null, made: madeWithAll(t, entries) }, job, openedFor, say);
}

// Runs requests: one from the Generate button, several from the queue,
// or ones from before found still on the machine.
async function runImages(win, items, { resumed = false, intro = [], append = false } = {}) {
  const { t, spec, what, rec } = win;
  rec.active = true;
  rec.failed = [];
  // For the person's own record of the models they use (my-models.js).
  const began = Date.now();
  let madeAny = false;
  const keepLog = resumed || append;
  if (!keepLog) rec.lines = [];
  const first = liveImageBox(win);
  if (first) {
    const log = first.querySelector("#image-log");
    log.hidden = false;
    if (!keepLog) log.textContent = "";
    first.querySelector("#image-retry")?.closest("p")?.remove();
    setImageBusy(win, first, true);
  }
  // A line lands in the record and in the window as it stands now.
  const say = (line) => {
    rec.lines.push(line);
    const log = liveImageBox(win)?.querySelector("#image-log");
    if (!log) return;
    log.hidden = false;
    log.textContent += line + "\n";
    log.scrollTop = log.scrollHeight;
  };
  for (const line of intro) say(line);
  // The state of the request in flight, refreshed every poll.
  const onStatus = (text) => {
    rec.status = text;
    const st = liveImageBox(win)?.querySelector("#image-status");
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
      const out = liveImageBox(win)?.querySelector("#image-out");
      if (result.status === "done") madeAny = true;
      if (result.status === "done" && result.result && out) {
        out.innerHTML = "";
        showPicture(out, { file: result.result, prompt: item.prompt, negative: item.negative, model: t.repo, madeBy: t.file, chain: [] });
        // Made by the app on this computer: saved in its folder, and rated like any other.
        addRating(out.lastElementChild, { id: `local-${result.result}`, model: t.repo, kind: "image", prompt: item.prompt, madeAt: Date.now(), quality: item.quality ?? null, settings: item.settings ?? null });
      }
      return;
    }
    const openedFor = state.model?.id ?? t.repo;
    backgroundNote(liveImageBox(win), state.model ?? { id: t.repo }, items.length > 1 ? `The ${what}s are made` : `The ${what} is made`);
    const stopAfter = Boolean(liveImageBox(win)?.querySelector("#image-stop-after")?.checked);
    if (resumed) say(`${items.length} request${items.length === 1 ? "" : "s"} from before ${items.length === 1 ? "is" : "are"} still on the machine; following ${items.length === 1 ? "it" : "them"} again.`);
    const long = resumed ? [] : items.filter((it) => it.pieces > 1);
    const requests = [];
    for (const item of items) if (!long.includes(item)) requests.push(resumed ? item : { item, args: await requestArgs(win, item, say) });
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
                const shorter = fitsUnder(win, limit, req.item.level ?? "medium", q.frames / spec.fps);
                req.item.retryAt = shorter;
                refreshEstimate(win);
                say(shorter ? `A ${shorter}-second clip at ${req.item.level ?? "this"} quality should fit this machine; Try again below asks for that. Low quality is a surer fit.` : "Try a lower quality, or a bigger card.");
              } else say("Try a smaller preset, or a bigger card.");
            }
            return;
          }
          made++;
          madeAny = true;
          if (req.item?.q) rememberFit(t.repo, req.item.q, spec ? `${(req.item.q.frames / spec.fps).toFixed(1)} seconds at ${req.item.level ?? "this"} quality` : `${req.item.q.width} by ${req.item.q.height}`);
          await finishResult(win, req, job, openedFor, say);
        },
      });
      for (const item of long) {
        try {
          await runPieces(win, item, openedFor, say);
          made++;
          madeAny = true;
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
      if (stopAfter && !(readyItems(win).length && !queueHeld())) stopAfterJob(say);
    }
    if (items.length > 1) say(`All done: ${made} made${failedItems.length ? `, ${failedItems.length} failed` : ""}.`);
    if (failedItems.length) {
      rec.failed = failedItems;
      retryRow(win, failedItems);
    }
  } catch (err) {
    say(`Could not start: ${err.message}`);
    rec.failed = items.filter((it) => !it.id || it.item).map((it) => it.item ?? it);
    retryRow(win, rec.failed);
  } finally {
    rec.active = false;
    onStatus("");
    if (madeAny) reportUse(t.repo, t.agent ? "rented" : "local", (Date.now() - began) / 1000);
    const b = liveImageBox(win);
    if (b) setImageBusy(win, b, false);
    // Whatever was added to the queue meanwhile goes next, by itself.
    const n = readyItems(win).length;
    if (n && !queueHeld()) drainQueue(win, [`Next from the queue${n > 1 ? `: ${n} requests` : ""}.`]);
    else if (b) renderQueue(win);
  }
}
