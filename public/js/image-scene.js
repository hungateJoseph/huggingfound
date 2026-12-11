// HuggingFound's page: a description expanded by Claude, and a scene laid out as shots to change before it is sent.

// At High, the expanded description is shown before anything is sent, to
// change or to set aside. What is sent is what is in the box, as it
// stands, with nobody reading it again.
async function withExpansion(win, item) {
  const { box, t, video, spec, canScene } = win;
  // A long clip at High: Claude's better description comes as the shots
  // it would make, all shown together to read, change and send, instead
  // of one text cut into equal pieces unseen.
  if (item.expand && !item.scene && !item.expanded && item.pieces > 1 && canScene && !item.replyTo && !item.continues) {
    item.scene = true;
    item.sceneSeconds = Math.round((item.q.frames * item.pieces) / spec.fps);
    item.shots = null;
    item.expand = false;
  }
  if (item.scene && !item.shots) return withScene(win, item);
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
async function withScene(win, item, { how = "send", given = null } = {}) {
  const { box, t, spec, price, rec } = win;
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
    const ed = { t, spec, price, el, level, asPlain, done, pending, settled, resolve };
    if (!got.shots.length) {
      const notes = asPlain(`Claude laid out no shots (${got.why}).`);
      if (how !== "choose") {
        el.hidden = true;
        return resolve(notes);
      }
      const said = got.text ? `<p class="muted small">Claude wrote, instead of shots: <q>${esc(got.text.trim().slice(0, 600))}${got.text.trim().length > 600 ? "…" : ""}</q></p>` : "";
      el.innerHTML = `<p class="muted small"><b>No shots from Claude</b> (${esc(got.why)}). Your words can go as ${item.pieces > 1 ? `one long clip of ${item.pieces} equal pieces` : "one clip"} instead.</p>${said}<p class="tools-row">${finals}</p>`;
      return wireSceneButtons(ed, () => notes);
    }
    const loraLine = shotLoraItems(ed).length ? " Each shot can carry its own LoRAs." : "";
    el.innerHTML = `<p class="muted small"><b>Claude's shots.</b> Each is made on its own from its row (${spec.minSeconds} to ${spec.maxSeconds} s), then joined, with its own avoid list on top of yours. Change the words, length or avoid list, or ask Claude for edits.${loraLine}</p>${remark}
        <ol class="shots shot-cards" id="shots"></ol>
        <p class="tools-row"><button class="ghost" id="shot-add">Add a shot</button></p>
        <p class="muted small" id="shots-total"></p>
        ${claudeAvailable() ? `<div class="shots-ask"><input class="ask-text" id="shots-ask" placeholder="Ask Claude to change all the shots"><button class="ghost" id="shots-ask-go">Ask</button><span class="muted small ask-said" id="shots-ask-said"></span></div>` : ""}
        <p class="tools-row">${finals}</p>`;
    const list = el.querySelector("#shots");
    ed.list = list;
    for (const s of got.shots) addShotRow(ed, s);
    shotsTotal(ed);
    el.querySelector("#shot-add").addEventListener("click", () => {
      addShotRow(ed, { seconds: spec.minSeconds, text: "" });
      list.lastElementChild.querySelector(".shot-text").focus();
      shotsTotal(ed);
    });
    el.querySelector("#shots-ask-go")?.addEventListener("click", () => askForAllShots(ed));
    el.querySelector("#shots-ask")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        askForAllShots(ed);
      }
    });
    wireSceneButtons(ed, () => {
      const shots = readShots(ed);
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

// The final buttons: `take()` settles the item from what is on
// show, or says there is nothing to send yet.
function wireSceneButtons(ed, take) {
  const { el, asPlain, done, settled, resolve } = ed;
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
}

// The LoRAs on the machine for this model: each shot ticks its own,
// at its own strength, starting from what is ticked for the model.
function shotLoraItems(ed) {
  const { t } = ed;
  const b = loraBook(t.repo);
  return Object.entries(b.items).filter(([key, i]) => i.kind !== "finetune" && loraHere(t, key)).map(([key, i]) => ({ key, item: i }));
}

function shotLorasOf(li) {
  const out = {};
  li.querySelectorAll(".shot-lora").forEach((row) => {
    if (row.querySelector(".shot-lora-on").checked) out[row.dataset.key] = Number(row.querySelector(".shot-lora-strength").value) || 1;
  });
  return out;
}

function readShots(ed) {
  const { spec, list } = ed;
  return [...list.querySelectorAll("li")].map((li) => ({ seconds: Math.min(spec.maxSeconds, Math.max(spec.minSeconds, Number(li.querySelector(".shot-seconds").value) || spec.minSeconds)), text: li.querySelector(".shot-text").value.trim(), negative: shotAvoid(li), ...(shotLoraItems(ed).length ? { loras: shotLorasOf(li) } : {}) })).filter((s) => s.text);
}

function shotsTotal(ed) {
  const { t, spec, price, el, level, pending, list } = ed;
  renumberShots(ed);
  const shots = readShots(ed);
  if (pending) pending.got = { ...pending.got, shots: [...list.querySelectorAll("li")].map((li) => ({ seconds: Number(li.querySelector(".shot-seconds").value) || spec.minSeconds, text: li.querySelector(".shot-text").value, negative: shotAvoid(li), written: Number(li.dataset.written) || 0, ...(shotLoraItems(ed).length ? { loras: shotLorasOf(li) } : {}) })) };
  const secs = shots.reduce((a, s) => a + framesFor(s.seconds, spec) / spec.fps, 0);
  const est = shots.reduce((a, s) => a + clipEstimate(spec, level, s.seconds, t.repo).seconds, 0);
  const lv = spec.levels[level] ?? spec.levels.medium;
  el.querySelector("#shots-total").textContent = shots.length ? `${shots.length} shot${shots.length === 1 ? "" : "s"}, ${secs.toFixed(1)} s in all at ${level} quality (${lv.width} by ${lv.height}, ${lv.steps} passes each), about ${shortDuration(est)}${price ? ` and ${money((price * est) / 3600)} of machine time` : ""}. A lower quality above makes every shot quicker.` : "No shots: add one, or send your words as one long clip.";
}

// A shot made shorter than Claude wrote it for would lose the end of
// its action, so the row says so and Claude can fit it to the new length.
function shotFitHint(ed, li) {
  const { t, spec } = ed;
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
    shotsTotal(ed);
  });
}

// The shots numbered as they stand, and each card's LoRA line saying
// what is on for it, so a folded line still says what it holds.
function renumberShots(ed) {
  const { t, list } = ed;
  return list.querySelectorAll("li").forEach((li, i) => {
  li.querySelector(".shot-n").textContent = `Shot ${i + 1}`;
  const sum = li.querySelector(".shot-loras summary");
  if (sum) {
    const on = Object.entries(shotLorasOf(li)).map(([key, scale]) => `${loraBook(t.repo).items[key]?.name ?? key} ${Number(scale).toFixed(2)}`);
    sum.textContent = on.length ? `LoRAs: ${on.join(", ")}` : "Add a LoRA";
  }
});
}

// The LoRAs ticked for a row, with how their creators prompt for them, for Claude.
async function shotLoraMaterial(ed, li) {
  const { t } = ed;
  const own = shotLorasOf(li);
  if (!Object.keys(own).length) return null;
  const all = await loraContext(t);
  return Object.entries(own).map(([key, scale]) => {
    const l = all.find((x) => x.key === key);
    const item = loraBook(t.repo).items[key];
    return l ? { ...l, strength: scale } : { key, name: item?.name ?? key, strength: scale, trigger: item?.trigger ?? [], tips: [], samples: [] };
  });
}

function shotSeconds(ed, li) {
  const { spec } = ed;
  return Math.min(spec.maxSeconds, Math.max(spec.minSeconds, Number(li.querySelector(".shot-seconds").value) || spec.minSeconds));
}

function shotAvoid(li) {
  return joinAvoid(li.querySelector(".shot-avoid").value);
}

// Claude's Avoid line for a shot goes into its field; no line leaves
// the field as it was.
function setShotAvoid(li, text) {
  const line = /^Avoid:\s*(.+)$/m.exec(text ?? "")?.[1];
  if (line != null) li.querySelector(".shot-avoid").value = avoidWords(line);
}

function addShotRow(ed, shot) {
  const { t, spec, list } = ed;
  const li = document.createElement("li");
  if (shot.written || shot.text) li.dataset.written = String(shot.written || Math.min(spec.maxSeconds, Math.max(spec.minSeconds, shot.seconds)));
  const items = shotLoraItems(ed);
  const chosen = shot.loras ?? loraBook(t.repo).on;
  const loraRows = items.length ? `<details class="shot-loras small"><summary>Add a LoRA</summary><div class="shot-lora-rows">${items.map(({ key, item }) => `<span class="shot-lora" data-key="${esc(key)}"><label class="check"><input type="checkbox" class="shot-lora-on" ${key in chosen ? "checked" : ""}> ${esc(item.name)}</label> <label class="lora-scale">at <input type="number" class="shot-lora-strength" min="0" max="1.5" step="0.05" value="${Number(chosen[key] ?? item.scale ?? 1)}"></label></span>`).join("")}${claudeAvailable() ? `<button class="ghost shot-fit-lora" title="Claude rewrites this shot's words in the shape its ticked LoRAs' creators prompt for, with their trigger words, and sets the strengths they recommend">Fit the words to the LoRAs</button>` : ""}<span class="shot-lora-note muted"></span></div></details>` : "";
  const askRow = claudeAvailable() ? `<div class="shot-ask"><input class="ask-text shot-ask-text" placeholder="Ask Claude to change this shot"><button class="ghost shot-ask-go">Ask</button></div><p class="shot-said muted small" hidden></p>` : "";
  li.innerHTML = `<div class="shot-head"><span class="shot-n"></span><label class="shot-len"><input type="number" class="shot-seconds" min="${spec.minSeconds}" max="${spec.maxSeconds}" step="1" value="${shot.seconds}"> s</label><button class="ghost shot-remove" title="Remove this shot">Remove</button></div><textarea class="shot-text" rows="3">${esc(shot.text)}</textarea><label class="shot-avoid-row small"><span class="muted">Avoid</span><input class="shot-avoid" value="${esc(shot.negative ?? "")}" placeholder="what this shot must keep out, on top of the list above" title="What the model must keep out of this shot, comma-separated, on top of the avoid list of the whole request"></label>${loraRows}${askRow}`;
  li.querySelector(".shot-remove").addEventListener("click", () => {
    li.remove();
    shotsTotal(ed);
  });
  li.querySelector(".shot-seconds").addEventListener("input", () => {
    shotsTotal(ed);
    shotFitHint(ed, li);
  });
  li.querySelector(".shot-text").addEventListener("input", () => shotsTotal(ed));
  li.querySelector(".shot-avoid").addEventListener("input", () => shotsTotal(ed));
  li.querySelectorAll(".shot-lora-on, .shot-lora-strength").forEach((inp) => inp.addEventListener("input", () => shotsTotal(ed)));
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
    const loras = await shotLoraMaterial(ed, li);
    const got = await claudeText({ kind: "prompt", mode: "revise", clip: true, model: t.repo, prompt: li.querySelector(".shot-text").value.trim(), negative: shotAvoid(li), request, seconds: shotSeconds(ed, li), ...(loras ? { loras } : {}) });
    askGo.disabled = false;
    const description = (/^Description:\s*(.+)$/m.exec(got.text ?? "")?.[1] ?? "").trim();
    if (!description) {
      said.textContent = `No change: ${got.why || "Claude wrote no Description line"}.`;
      return;
    }
    li.querySelector(".shot-text").value = description;
    setShotAvoid(li, got.text);
    li.dataset.written = String(shotSeconds(ed, li));
    said.textContent = `Claude: ${(/^Changed:\s*(.+)$/m.exec(got.text)?.[1] ?? "").trim() || "changed as asked."}`;
    input.value = "";
    shotsTotal(ed);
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
    const loras = await shotLoraMaterial(ed, li);
    const secs = shotSeconds(ed, li);
    const got = await claudeText({ kind: "prompt", mode: "suggest", clip: true, model: t.repo, prompt: li.querySelector(".shot-text").value.trim(), negative: shotAvoid(li), seconds: secs, loras });
    b.disabled = false;
    const description = (/^Description:\s*(.+)$/m.exec(got.text ?? "")?.[1] ?? "").trim();
    if (!description) {
      note.textContent = `No fit: ${got.why || "Claude wrote no Description line"}.`;
      return;
    }
    li.querySelector(".shot-text").value = description;
    setShotAvoid(li, got.text);
    const changes = suggestedLoraChanges(got.text, loras);
    for (const x of changes.strengths) {
      const inp = li.querySelector(`.shot-lora[data-key="${CSS.escape(x.key)}"] .shot-lora-strength`);
      if (inp) inp.value = String(x.to);
    }
    const why = (/^Why:\s*([\s\S]+)$/m.exec(got.text)?.[1] ?? "").trim();
    note.textContent = `Fitted by Claude${changes.strengths.length ? `, strength ${changes.strengths.map((x) => `${x.name} ${x.to.toFixed(2)}`).join(", ")}` : ""}${why ? `: ${why}` : "."}`;
    shotsTotal(ed);
  });
  list.append(li);
}

// A line to Claude for the whole scene: the shots come back changed
// where the request touches them, each row's LoRAs kept by place.
async function askForAllShots(ed) {
  const { t, spec, el, list } = ed;
  const input = el.querySelector("#shots-ask");
  const said = el.querySelector("#shots-ask-said");
  const go = el.querySelector("#shots-ask-go");
  const request = input.value.trim();
  const rows = [...list.querySelectorAll("li")];
  const shots = rows.map((li, i) => ({ index: i + 1, seconds: shotSeconds(ed, li), text: li.querySelector(".shot-text").value.trim(), negative: shotAvoid(li) })).filter((x) => x.text);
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
  const picks = rows.map((li) => (shotLoraItems(ed).length ? shotLorasOf(li) : null));
  const avoids = rows.map(shotAvoid);
  const wroteAvoid = /^Avoid:/im.test(got.text ?? "");
  list.innerHTML = "";
  revised.forEach((x, i) => addShotRow(ed, { seconds: Math.min(spec.maxSeconds, Math.max(spec.minSeconds, x.seconds)), text: x.text, negative: wroteAvoid ? x.negative : avoids[i] ?? "", ...(picks[i] ? { loras: picks[i] } : {}) }));
  said.textContent = `Claude: ${(/^Changed:\s*(.+)$/m.exec(got.text)?.[1] ?? "").trim() || "changed as asked."}`;
  input.value = "";
  shotsTotal(ed);
}
