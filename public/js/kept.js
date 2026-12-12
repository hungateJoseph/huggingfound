// HuggingFound's page: a clip's time guessed and learned, and keeping what was made.

// ---- guessing a clip's time, and learning from the clips made ------------------
// The machine makes at most this many frames in one clip.
const MAX_FRAMES = 361;
// The frame count nearest a length in seconds that the model's video VAE
// decodes (its step and offset), within what the machine makes.
function framesFor(seconds, spec) {
  const want = Math.max(spec.minSeconds, Math.min(spec.maxSeconds, Number(seconds) || spec.defaultSeconds)) * spec.fps;
  let n = Math.max(1, Math.round((want - spec.frameAdd) / spec.frameStep));
  while (n > 1 && n * spec.frameStep + spec.frameAdd > MAX_FRAMES) n--;
  return n * spec.frameStep + spec.frameAdd;
}
// The guess: a pixel-step per frame, more for a model too big for one
// card, times what the clips made here before taught (their time against
// the guess made for them).
function clipEstimate(spec, level, seconds, repo) {
  const lv = spec.levels[level] ?? spec.levels.medium;
  const frames = framesFor(seconds, spec);
  const base = 0.5 * ((lv.width * lv.height) / 1e6) * frames * lv.steps * (spec.heavy ?? 1);
  const c = calibration(repo);
  return { frames, level: lv, base, seconds: Math.max(1, Math.round(base * (c?.factor ?? 1))), n: c?.n ?? 0 };
}
function calibration(repo) {
  try {
    const c = JSON.parse(localStorage.getItem(`calib:${repo}`) || "null");
    return c && c.factor > 0 ? c : null;
  } catch {
    return null;
  }
}
// A clip took so long against a guess: the next guess leans on that, half
// on the newest clip and half on what came before.
function noteEstimate(repo, base, took) {
  if (!(base > 0 && took > 0)) return;
  const c = calibration(repo);
  const ratio = took / base;
  const factor = c ? c.factor * 0.5 + ratio * 0.5 : ratio;
  try {
    localStorage.setItem(`calib:${repo}`, JSON.stringify({ factor, n: (c?.n ?? 0) + 1 }));
  } catch {
    // no storage
  }
}

// ---- keeping what was made -------------------------------------------------------
// Everything made on the rented GPU is kept in this browser (IndexedDB, by
// model) until removed, up to a budget, oldest out first. A browser with
// no such storage keeps them for the page's lifetime.
const KEPT_BUDGET = 2 * 1024 ** 3;
const keptMem = new Map();
function keptDb() {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open("huggingfound-kept", 2);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("results")) {
        const store = db.createObjectStore("results", { keyPath: "id" });
        store.createIndex("model", "model", { unique: false });
      }
      // Pictures picked for queued requests, by the request's id.
      if (!db.objectStoreNames.contains("pictures")) db.createObjectStore("pictures", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
}
function keptOp(mode, run, store = "results") {
  return keptDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    let out;
    try {
      out = run(tx.objectStore(store));
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => {
      db.close();
      resolve(out && "result" in out ? out.result : out);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  }));
}
// A small database of its own in this browser, holding one kind of
// record by id: the ratings, the comparisons. Each call is one transaction.
function ownStore(name) {
  return (mode, run) => new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open(`huggingfound-${name}`, 1);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => req.result.createObjectStore(name, { keyPath: "id" });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(name, mode);
      const out = run(tx.objectStore(name));
      tx.oncomplete = () => {
        db.close();
        resolve(out.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
// One kept result by its id, or nothing when it has been removed.
async function keptResult(id) {
  try {
    return (await keptOp("readonly", (s) => s.get(id))) ?? keptMem.get(id) ?? null;
  } catch {
    return keptMem.get(id) ?? null;
  }
}
async function keepResult(entry) {
  try {
    await keptOp("readwrite", (s) => s.put(entry));
    await trimKept();
  } catch {
    keptMem.set(entry.id, entry);
  }
}
async function keptResults(model) {
  const mem = [...keptMem.values()].filter((e) => e.model === model);
  try {
    const all = await keptOp("readonly", (s) => s.index("model").getAll(model));
    return [...all, ...mem];
  } catch {
    return mem;
  }
}
async function forgetResult(id) {
  keptMem.delete(id);
  try {
    await keptOp("readwrite", (s) => s.delete(id));
  } catch {
    // nothing kept there
  }
}
async function trimKept() {
  const all = await keptOp("readonly", (s) => s.getAll());
  let total = all.reduce((a, e) => a + (e.bytes || 0), 0);
  if (total <= KEPT_BUDGET) return;
  all.sort((a, b) => a.madeAt - b.madeAt);
  for (const e of all) {
    if (total <= KEPT_BUDGET) break;
    await keptOp("readwrite", (s) => s.delete(e.id));
    total -= e.bytes || 0;
  }
}

// Saving each finished result to the computer as it comes, up to a size.
function autosaveSettings() {
  try {
    const s = JSON.parse(localStorage.getItem("autosave") || "null");
    if (s && typeof s.on === "boolean") return { on: s.on, maxMb: Number(s.maxMb) > 0 ? Number(s.maxMb) : 150 };
  } catch {
    // no storage
  }
  return { on: true, maxMb: 150 };
}
function rememberAutosave(s) {
  try {
    localStorage.setItem("autosave", JSON.stringify(s));
  } catch {
    // no storage
  }
}
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

// Jobs handed to the machine and not yet brought back, kept here so a
// window left or a page reloaded finds them again.
function pendingJobs(repo) {
  try {
    return JSON.parse(localStorage.getItem(`pending:${repo}`) || "[]").filter((p) => p.id && Date.now() - (p.at || 0) < 12 * 3600e3);
  } catch {
    return [];
  }
}
function rememberPending(repo, id, item, at) {
  try {
    const list = pendingJobs(repo).filter((p) => p.id !== id);
    list.push({ id, at, item: item ? { ...item, startFile: undefined, startInit: undefined } : null });
    localStorage.setItem(`pending:${repo}`, JSON.stringify(list));
  } catch {
    // no storage
  }
}
function forgetPending(repo, id) {
  try {
    localStorage.setItem(`pending:${repo}`, JSON.stringify(pendingJobs(repo).filter((p) => p.id !== id)));
  } catch {
    // no storage
  }
}

// The queue under a model, kept in this browser so that leaving the window
// or the page keeps it; a picked file cannot be kept, only its name.
function queueItems(repo) {
  try {
    return JSON.parse(localStorage.getItem(`queue:${repo}`) || "[]").map((item) => ({ ...item, startFile: null, refFiles: [], clipFile: null }));
  } catch {
    return [];
  }
}
function rememberQueue(repo, items) {
  try {
    localStorage.setItem(`queue:${repo}`, JSON.stringify(items.map(({ startFile, refFiles, clipFile, ...rest }) => ({ ...rest, startName: startFile?.name ?? rest.startName ?? null, refCount: refFiles?.length || rest.refCount || 0, clipName: clipFile?.name ?? rest.clipName ?? null }))));
  } catch {
    // no storage
  }
  // The pictures themselves, in this browser's store, by the request's id.
  for (const it of items) if (it.id && (it.startFile || it.refFiles?.length || it.clipFile) && !it.picturesKept) {
    it.picturesKept = true;
    savePictures(it.id, it.startFile ?? null, it.refFiles ?? [], it.clipFile ?? null).catch(() => (it.picturesKept = false));
  }
}
// Pictures picked for a queued request, kept apart from the request's
// words in the browser's database, so a reload loses none of them.
function savePictures(id, start, refs, clip = null) {
  const pack = (f) => ({ name: f.name, type: f.type, blob: f });
  return keptOp("readwrite", (s) => s.put({ id, start: start ? pack(start) : null, refs: refs.map(pack), clip: clip ? pack(clip) : null }), "pictures");
}
async function loadPictures(id) {
  const row = await keptOp("readonly", (s) => s.get(id), "pictures");
  if (!row) return null;
  const unpack = (p) => new File([p.blob], p.name, { type: p.type });
  return { start: row.start ? unpack(row.start) : null, refs: (row.refs ?? []).map(unpack), clip: row.clip ? unpack(row.clip) : null };
}
function forgetPictures(id) {
  return keptOp("readwrite", (s) => s.delete(id), "pictures").catch(() => {});
}

// What a result is, in a line: what it answers, the words asked, what
// Claude expanded them into, and the settings.
function captionText(e) {
  return [e.replyTo ? `In reply to an earlier ${e.kind === "video" ? "clip" : "picture"} ("${e.replyTo.text}")` : "", e.fix ? `${e.fix.scene ? "shot" : "piece"}${e.fix.redo.length === 1 ? "" : "s"} ${listText(e.fix.redo)} made again for it, the rest kept` : "", e.continues ? `Continues an earlier clip ("${e.continues.text}")` : "", e.refs ? `from ${e.refs} reference picture${e.refs === 1 ? "" : "s"}` : "", e.clip ? `editing the clip ${e.clip}${e.region ? `, only ${e.region}` : ""}` : "", e.prompt, e.expanded ? `expanded by Claude${e.expandedEdited ? " and edited" : ""}: ${e.expanded}` : "", e.shots ? `a scene of ${e.shots.length} shots laid out by Claude${e.shotsEdited ? " and edited" : ""}: ${e.shots.map((s, i) => `${i + 1} (${Number(s.seconds).toFixed(1)} s) ${s.text}${s.negative ? ` (avoiding ${s.negative})` : ""}`).join(" / ")}` : "", e.settings ?? ""].filter(Boolean).join(" · ");
}

// The settings of a result kept before they were kept with it, read back
// from its caption: "5.1 s at high quality, 1280 by 704, 81 frames, 50
// steps", or a picture preset's name.
function qFromSettings(settings, spec, qualities) {
  const s = String(settings ?? "");
  if (spec) {
    const size = /(\d+) by (\d+)/.exec(s);
    const frames = /(\d+) frames/.exec(s);
    const steps = /(\d+) steps/.exec(s);
    if (!(size && frames && steps)) return null;
    const level = /at (low|medium|high|ultra) quality/.exec(s)?.[1];
    return { width: Number(size[1]), height: Number(size[2]), frames: Number(frames[1]), steps: Number(steps[1]), fps: spec.fps, cfg: spec.cfg, ...(spec.levels?.[level]?.expand ? { expand: true } : {}) };
  }
  const name = s.split(",")[0].trim();
  return qualities?.[name] ?? null;
}
