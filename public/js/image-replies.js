// HuggingFound's page: a clip continued, or fixed shot by shot, from a reply under it.

// A clip continued: what happens next, said as to a person. The next clip
// starts from this one's last frame, with the words for what follows,
// written by Claude when a key is there and read from the reply otherwise.
async function continueClip(win, entry, text, foot) {
  const { t, spec, qualities, rec, queue } = win;
  foot.textContent = claudeAvailable() ? "Claude is writing the next shot" : "Reading what happens next";
  const words = await continueWords(entry, text, t.repo);
  const c = chosenSettings(win);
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
    renderQueue(win);
    for (const line of lines) rec.lines.push(line);
    foot.textContent = "Added to the queue; it goes after what is running.";
    return;
  }
  foot.textContent = "Asked; the log above follows it.";
  runImages(win, [item], { intro: lines });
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
async function fixClip(win, entry, text, foot) {
  const { t, spec, rec } = win;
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
  showFixPlan(win, entry.id, live?.isConnected ? live : foot);
}

// The fix plan for a clip, drawn from what is kept: which shots are made
// again, in which words, and whether the change carries through.
function showFixPlan(win, id, foot) {
  const { t, spec, price, rec, queue } = win;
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
      renderQueue(win);
      for (const line of lines) rec.lines.push(line);
      foot.textContent = "Added to the queue; it goes after what is running.";
      return;
    }
    foot.textContent = "Asked; the log above follows it.";
    runImages(win, [item], { intro: lines });
  });
}
