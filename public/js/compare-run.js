// HuggingFound's page: a comparison under way, one model after another on the rented GPU.

// ---- comparing models ---------------------------------------------------------
// Someone unsure which model suits a job picks up to five and gives them
// one prompt, and a picture to start from if they like. Each model in
// turn is fetched onto the rented GPU, asked at every effort ticked, and
// removed again to make room for the next. What each made is kept in this
// browser as any result is, and the comparison keeps beside it what made
// it and how. The page does the work, so the tab has to stay open; one
// left half done goes on from where it stopped.
const COMPARE_MAX = 5;
const COMPARE_EFFORTS = { low: { label: "Low", preset: "fast" }, medium: { label: "Medium", preset: "default" }, high: { label: "High", preset: "max" } };
const compare = { picking: false, picks: [], plans: new Map(), run: null, stopAsked: false, status: "", shown: null };
const compares = new Map();
const compareOp = ownStore("compare");

// Read once when the page opens. One that was under way when the page
// was closed is stopped where it stood, and offered again.
async function loadCompares() {
  try {
    for (const run of await compareOp("readonly", (s) => s.getAll())) compares.set(run.id, run);
  } catch {
    // no storage here: comparisons last as long as the page
  }
  const left = [...compares.values()].find((run) => run.status === "running");
  if (left) {
    left.status = "stopped";
    left.why = "the page was closed while it ran";
    await saveCompare(left);
    notice(`A comparison of ${compareModels(left.models.length)} was under way when this page was closed: ${compareCount(left)}.`, "info", { label: "Go on with it", run: () => resumeCompare(left) });
  }
  markCompare();
}
async function saveCompare(run) {
  compares.set(run.id, run);
  await compareOp("readwrite", (s) => s.put(run)).catch(() => {});
}
async function forgetCompare(id) {
  compares.delete(id);
  await compareOp("readwrite", (s) => s.delete(id)).catch(() => {});
}
function compareCount(run) {
  const made = run.rows.filter((r) => r.status === "made").length;
  return `${made} of ${run.rows.length} ${run.rows.length === 1 ? "result" : "results"} made`;
}
const compareOpen = (run) => run.rows.filter((r) => ["waiting", "making"].includes(r.status));
// A reason as it goes into a sentence of the page's own.
const compareWhy = (why) => String(why ?? "").trim().replace(/\.+$/, "");
const compareModels = (n) => `${n} ${n === 1 ? "model" : "models"}`;

// A comparison as it is kept: what was asked, the models, and a row for
// each result wanted, filled in as it is made.
function newCompare({ models, out, prompt, negative, picture, efforts, remove, stopAfter }) {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    status: "waiting",
    why: null,
    prompt,
    negative,
    picture,
    efforts,
    // One seed for every model and effort, so the results differ by those alone.
    seed: randomSeed(),
    remove,
    stopAfter,
    machine: null,
    models,
    fetched: {},
    // A pick that cannot take part keeps its place, with the reason.
    rows: models.flatMap((m) => efforts.map((effort) => (out[m.id] ? { model: m.id, effort, status: "skipped", why: out[m.id] } : { model: m.id, effort, status: "waiting" }))),
    log: [],
  };
}

function compareSay(run, text) {
  run.log.push({ at: Date.now(), text });
  if (run.log.length > 400) run.log.splice(0, run.log.length - 400);
  compareStatus(text);
  paintCompareLog(run);
}
// The line that says what is going on right now; it changes too often to keep.
function compareStatus(text) {
  compare.status = text;
  paintCompareStatus();
}
const compareWait = (ms) => new Promise((r) => setTimeout(r, ms));

function resumeCompare(run) {
  if (compare.run && compare.run !== run) {
    notice("Another comparison is under way; this one can go on when that is done.", "info");
    return;
  }
  for (const row of run.rows) if (row.status === "failed") row.status = "waiting";
  openCompare(run);
  runCompare(run);
}

// The whole run. While it goes the machine counts as busy, so the
// still-there check waits and nothing stops the machine for idleness.
async function runCompare(run) {
  if (compare.run) return;
  compare.run = run;
  compare.stopAsked = false;
  run.status = "running";
  run.why = null;
  state.agentBusy = (state.agentBusy ?? 0) + 1;
  const say = (line) => compareSay(run, line);
  await saveCompare(run);
  paintCompare(run);
  try {
    await compareMachine(run, say);
    for (const m of run.models) {
      if (compare.stopAsked) break;
      if (!run.rows.some((r) => r.model === m.id && ["waiting", "making"].includes(r.status))) continue;
      await compareModel(run, m, say);
      await saveCompare(run);
      paintCompare(run);
    }
    run.status = compareOpen(run).length ? "stopped" : "done";
    if (run.status === "stopped") run.why = "stopped as asked";
    say(run.status === "done" ? `The comparison is done: ${compareCount(run)}.` : `Stopped as asked: ${compareCount(run)}.`);
    if (run.status === "done" && run.stopAfter) await stopAfterJob(say);
  } catch (err) {
    run.status = "stopped";
    run.why = compareWhy(err.message);
    say(`The comparison stopped: ${run.why}.`);
  } finally {
    state.agentBusy--;
    compare.run = null;
    compare.stopAsked = false;
    compareStatus("");
    await saveCompare(run);
    paintCompare(run);
    markCompare();
    if (compare.shown !== run.id) notice(`The comparison ${run.status === "done" ? "is done" : "stopped"}: ${compareCount(run)}.`, run.status === "done" ? "ok" : "warn", { label: "See it", run: () => openCompare(run) });
  }
}

// The machine, up and answering: one rented a moment ago takes a few
// minutes, and a stopped one is started. Asked about here and not left
// to the page's own poll, which rests while the tab is hidden.
async function compareMachine(run, say) {
  state.rental = await api.get("/api/rent");
  if (!state.rental?.rented) throw new Error("no GPU is rented; rent one from Settings, then go on with it");
  if (["EXITED", "ERROR"].includes(state.rental.status)) {
    say("Starting the rented GPU.");
    state.rental = await api.post("/api/rent/start", {});
  }
  if (!machineUp(state.rental)) say("Waiting for the rented GPU to answer; a new machine takes a few minutes.");
  while (!machineUp(state.rental)) {
    if (compare.stopAsked) throw new Error("stopped before the machine was up");
    await compareWait(12e3);
    state.rental = await api.get("/api/rent").catch(() => state.rental);
    if (!state.rental?.rented) throw new Error("the rented machine is gone");
    if (state.rental.status === "TERMINATED") throw new Error("the rented machine was deleted");
    renderRentBar(state.rental);
  }
  const r = state.rental;
  run.machine = { gpu: r.gpu ?? null, gb: r.gb ?? null, costPerHour: r.costPerHour ?? null, place: placeOf(r) };
}

const comparePlan = (id) => api.get(`/api/model?id=${encodeURIComponent(id)}&where=rented`);

// One model's turn: what it needs is fetched, each effort is asked, and
// the model is removed again unless it was on the machine before.
async function compareModel(run, m, say) {
  const rows = run.rows.filter((r) => r.model === m.id && ["waiting", "making"].includes(r.status));
  const settle = (status, why) => {
    for (const r of rows) Object.assign(r, { status, why: compareWhy(why) });
    say(`${m.name} is ${status === "skipped" ? "left out" : "not made"}: ${compareWhy(why)}.`);
  };
  say(`${m.name}: looking at what it needs.`);
  let plan;
  try {
    ({ plan } = await comparePlan(m.id));
  } catch (err) {
    return settle("failed", err.message);
  }
  if (!plan.runnable) return settle("skipped", plan.reason ?? "it does not run on a rented GPU here");
  if (!["image", "video"].includes(plan.tryWith?.kind) || plan.tryWith.engine === "addon") return settle("skipped", "it is an add-on for another model, not one that makes pictures or clips by itself");
  const steps = (plan.steps ?? []).filter((s) => !s.done && !s.optional);
  const info = run.fetched[m.id] ?? (run.fetched[m.id] = { already: !steps.length, file: plan.tryWith.file ?? null, gb: plan.file?.gb ?? null, runner: plan.runner ?? null, seconds: null, removed: false });
  const began = Date.now();
  for (const step of steps) {
    say(`${m.name}: ${step.title}.`);
    const status = await compareStep(m, step).catch((err) => err.message);
    if (status !== "done") return settle("failed", `its download did not finish (${status})`);
  }
  if (steps.length) {
    info.seconds = (info.seconds ?? 0) + (Date.now() - began) / 1000;
    say(`${m.name} is on the machine, fetched in ${shortDuration(info.seconds)}.`);
    ({ plan } = await comparePlan(m.id));
  }
  if (!plan.tryWith?.agent) return settle("failed", "the machine does not have the model after its download");
  for (const row of rows) {
    if (compare.stopAsked) return;
    await compareRow(run, m, plan, row, say);
    await saveCompare(run);
    paintCompare(run);
  }
  if (!run.remove || info.already) return;
  try {
    for (const item of plan.remove ?? []) await api.post("/api/remove", item);
    info.removed = true;
    say(`${m.name} is removed from the machine.`);
  } catch (err) {
    say(`${m.name} could not be removed from the machine (${err.message}); it stays there.`);
  }
}

// A download onto the machine, followed to its end. It runs on the
// machine, so a dropped connection to the site is waited out and the
// same download found again.
async function compareStep(m, step) {
  let id = step.running ?? null;
  for (let tries = 0; tries < 4; tries++) {
    if (!id) ({ id } = await api.post("/api/run", { kind: step.kind, args: step.args ?? {}, where: "rented", model: m.id, title: step.title }));
    try {
      return (await follow(id, (line) => compareStatus(`${m.name}: ${line}`))).status;
    } catch {
      id = null;
      await compareWait(5000);
    }
  }
  return "the connection to the site kept dropping";
}

// What a model is asked at one effort: the words as typed, the seed every
// result shares, the picture fitted to the model's canvas, and the
// settings the effort stands for on this model. Nothing is added: no
// LoRA, no expansion by Claude.
async function compareArgs(run, plan, row) {
  const t = plan.tryWith;
  const label = COMPARE_EFFORTS[row.effort].label;
  const leftOut = (why) => Object.assign(new Error(why), { skip: true });
  const base = { repo: t.repo, file: t.file, prompt: run.prompt, negative: run.negative, video: t.kind === "video", seed: run.seed };
  if (t.kind === "video") {
    const spec = plan.video;
    const lv = spec?.levels?.[row.effort];
    if (!lv) throw leftOut(`it has no ${label} level`);
    if (lv.needsAgent && state.rental?.agentVersion != null && state.rental.agentVersion < lv.needsAgent) throw leftOut(`its ${label} level needs a machine on the current image`);
    if (lv.minGb && state.rental?.gb && state.rental.gb < lv.minGb) throw leftOut(`its ${label} level needs a card of ${lv.minGb} GB, and this machine has ${state.rental.gb} GB`);
    if (t.clip === "instruction") throw leftOut("it changes a clip you give it, and a comparison starts from words or a picture");
    if (t.startPicture === "required" && !run.picture) throw leftOut("it needs a picture to start from, and none was given");
    const each = clipEstimate(spec, row.effort, spec.defaultSeconds, t.repo);
    const q = { steps: each.level.steps, width: each.level.width, height: each.level.height, frames: each.frames, fps: spec.fps, cfg: spec.cfg };
    const args = { ...base, quality: q, negative: run.negative || (spec.avoid && row.effort !== "low" ? spec.avoid : "") };
    if (run.picture && t.startPicture) Object.assign(args, { init: await readAsDataUrl(run.picture), strength: 0.9, negative: pictureGuard(args.negative) });
    return { args, q, level: row.effort, base: each.base, guess: each.seconds, settings: `${(each.frames / spec.fps).toFixed(1)} s at ${row.effort} quality, ${q.width} by ${q.height}, ${q.frames} frames, ${q.steps} steps`, wordsOnly: Boolean(run.picture) && !t.startPicture };
  }
  const preset = COMPARE_EFFORTS[row.effort].preset;
  const q = plan.qualities?.[preset];
  if (!q) throw leftOut(`it has no ${label} setting`);
  if (t.picture === "required" && !run.picture) throw leftOut("it changes a picture you give it, and none was given");
  const args = { ...base, quality: q };
  if (run.picture && t.picture) {
    const fitted = await fitPicture(run.picture, q.width ?? q.size ?? 1024);
    Object.assign(args, { init: fitted.data, strength: 0.5, quality: { ...q, width: fitted.width, height: fitted.height } });
  }
  return { args, q, quality: preset, guess: q.seconds ?? null, settings: q.text ? `${preset}, ${q.text}` : preset, wordsOnly: Boolean(run.picture) && !t.picture };
}

// One result: asked of the machine, waited for, kept as any result is,
// and written into its row with what it took.
async function compareRow(run, m, plan, row, say) {
  const t = plan.tryWith;
  const label = COMPARE_EFFORTS[row.effort].label;
  let ask;
  try {
    ask = await compareArgs(run, plan, row);
  } catch (err) {
    Object.assign(row, { status: err.skip ? "skipped" : "failed", why: compareWhy(err.message) });
    say(`${m.name} at ${label} is ${err.skip ? "left out" : "not made"}: ${row.why}.`);
    return;
  }
  Object.assign(row, { status: "making", settings: ask.settings, wordsOnly: ask.wordsOnly });
  say(`${m.name} at ${label}: ${ask.settings}${ask.wordsOnly ? "; it takes no picture to start from, so it goes by the words alone" : ""}.`);
  // The machine's id for the request is kept as soon as it is known, so a
  // page that is closed finds the same request again and does not ask twice.
  const ask1 = async (known) => {
    const req = { args: ask.args, item: { estimate: ask.guess ? { seconds: ask.guess } : null }, ...(known ? { id: row.jobId, started: row.started } : {}) };
    const onStatus = (text) => {
      if (!row.jobId && req.id) {
        Object.assign(row, { jobId: req.id, started: req.started });
        saveCompare(run);
      }
      compareStatus(`${m.name} at ${label}: ${text}`);
    };
    await agentBatch(t.agent, [req], say, { onStatus });
    return req;
  };
  let req = await ask1(Boolean(row.jobId));
  if (req.err && /no longer has this job/.test(req.err.message)) {
    Object.assign(row, { jobId: null, started: null });
    req = await ask1(false);
  }
  Object.assign(row, { jobId: null, started: null });
  if (req.err) {
    Object.assign(row, { status: "failed", why: compareWhy(req.err.message) });
    say(`${m.name} at ${label} failed: ${row.why}.`);
    // With the machine gone the rest cannot be made either.
    if (/machine (stopped|is gone)/.test(req.err.message)) throw req.err;
    return;
  }
  const entry = await keepCompared(run, plan, row, ask, req.job);
  const price = run.machine?.costPerHour ?? null;
  Object.assign(row, { status: "made", why: null, entry: entry.id, madeAt: entry.madeAt, took: entry.took, loadSeconds: req.job.loadSeconds ?? null, seed: entry.seed, bytes: entry.bytes, cost: price && entry.took ? (price * entry.took) / 3600 : null });
  say(`${m.name} at ${label} is made${entry.took ? ` in ${shortDuration(entry.took)} of machine time` : ""}.`);
}

// Kept in this browser under its model, as anything made in the model's
// own window is, so it can be rated and replied to there as well.
async function keepCompared(run, plan, row, ask, job) {
  const t = plan.tryWith;
  // A newer machine hands the result over as a file; an older one inside its answer.
  const blob = job.blob ?? b64ToBlob(job.video || job.image, job.video ? "video/mp4" : "image/png");
  const kind = job.video || blob.type === "video/mp4" ? "video" : "image";
  if (job.took && kind === "video" && ask.base) noteEstimate(t.repo, ask.base, job.took);
  else if (job.took && ask.quality && !ask.args.init) rememberTook(t.repo, ask.quality, job.took);
  if (job.loadSeconds > 5) rememberLoad(t.repo, job.loadSeconds);
  const entry = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, model: t.repo, made: { model: t.repo, loras: [] }, sent: null, kind, prompt: run.prompt, negative: ask.args.negative, madeAt: Date.now(), bytes: blob.size, blob, took: job.took ?? null, settings: ask.settings, madeBy: t.file, seed: job.seed ?? run.seed, seedKept: job.seed != null, q: ask.q, quality: ask.quality ?? null, level: ask.level ?? null, last: job.lastFrame ?? null, jobId: job.id ?? null, startPicture: typeof ask.args.init === "string" ? ask.args.init : null, compare: run.id };
  await keepResult(entry);
  const auto = autosaveSettings();
  if (auto.on && blob.size <= auto.maxMb * 1048576) saveBlob(blob, `${kind === "video" ? "clip" : "image"}-${entry.id}.${kind === "video" ? "mp4" : "png"}`);
  return entry;
}
