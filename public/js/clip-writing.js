// HuggingFound's page, part 17 of 21: Claude writing and revising the words for pictures, clips and scenes.

// Text from Claude through the site, with the person's own key: the whole
// answer, or a reason why there is none (the site refused, Claude
// declined, the connection failed), for the log to say.
async function claudeText(payload, onText = null, onStatus = null) {
  // With a key saved on the account, that is the key: one typed into the
  // Check an answer panel is for that panel, and a stale one there must not
  // speak for every expansion and suggestion.
  const creds = state.hosted ? (state.claudeHosted?.saved ? {} : hostedCredentials() ?? {}) : {};
  let res;
  try {
    res = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json", ...creds }, body: JSON.stringify(payload) });
  } catch (err) {
    return { text: "", why: `the site could not be reached (${err.message})` };
  }
  if (!res.ok) return { text: "", why: (await res.json().catch(() => ({}))).error || `the site answered HTTP ${res.status}` };
  let out = "";
  let end = null;
  try {
    await readLines(res, (j) => {
      if (j.error) throw new Error(j.error);
      if (j.text) {
        out += j.text;
        onText?.(out);
      }
      // Where Claude is while nothing is written yet: thinking, and for how long.
      if (j.status) onStatus?.(j);
      if (j.done) end = j;
    });
  } catch (err) {
    return { text: "", why: err.message };
  }
  if (end?.declined) return { text: "", why: end.note || "Claude declined this one" };
  out = out.trim().replace(/^["“]|["”]$/g, "");
  return { text: out, why: out ? "" : "Claude answered with nothing" };
}

// The starting picture of a request as Claude takes it: the file picked,
// or the last frame of the kept clip it continues; nothing when there is
// none, or it is too big for Claude.
async function startingPictureFor(item, repo) {
  try {
    if (item.startFile) {
      if (item.startFile.size > 5 * 1048576) return null;
      return { media_type: item.startFile.type || "image/png", data: (await readAsDataUrl(item.startFile)).split(",")[1] };
    }
    if (item.startFrom) {
      const src = (await keptResults(repo)).find((e) => e.id === item.startFrom);
      if (!src) return null;
      const url = await lastFrameOf(src);
      const data = url.split(",")[1];
      return data && data.length <= 7 * 1048576 ? { media_type: "image/png", data } : null;
    }
  } catch {
    return null;
  }
  return null;
}

// Claude expands a short description into the detailed one these models do
// best with; or says why not, and the words go as they are.
// A scene laid out by Claude as shots, each with a length and a
// description, read from lines of the form "Shot 1 (8 s): ...".
async function sceneShots(prompt, seconds, spec, model, negative, image = null, { pictureUnseen = false } = {}) {
  const got = await claudeText({ kind: "prompt", mode: "scene", clip: true, model, prompt, negative, seconds, minSeconds: spec.minSeconds, maxSeconds: spec.maxSeconds, ...(image ? { image } : {}), ...(pictureUnseen ? { pictureUnseen: true } : {}) });
  if (!got.text) return { shots: [], why: got.why, text: "", note: "" };
  const { shots, note } = parseShots(got.text);
  return { shots, note, text: got.text, why: shots.length ? "" : "Claude wrote no Shot lines" };
}
// The shot lines as written, however they are dressed: "Shot 1 (8 s):",
// "**Shot 2 (7 seconds)** -", "- Shot 3 (15–20 s):" (a running time: the
// span is the length). A last line starting "Note:" is Claude's remark.
function parseShots(text) {
  const shots = [];
  let note = "";
  for (const raw of String(text).split(/\n+/)) {
    const line = raw.replace(/[*_`#]+/g, "").trim();
    const n = line.match(/^note\s*[:\u2013-]\s*(.+)$/i);
    if (n) {
      note = n[1].trim();
      continue;
    }
    const av = line.match(/^(?:[-\u2022]\s*)?avoid(?:\s*\d+)?\s*[:\u2013-]\s*(.+)$/i);
    if (av) {
      if (shots.length) shots.at(-1).negative = avoidWords(av[1]);
      continue;
    }
    const m = line.match(/^(?:[-\u2022]\s*)?(?:\d+[.)]\s*)?shot\s*\d+\s*[(\[]?\s*(?:about\s*|~\s*)?(\d+(?:\.\d+)?)\s*(?:\s*(?:s|sec|secs|seconds?)?\s*[\u2013-]\s*(\d+(?:\.\d+)?))?\s*(?:s|sec|secs|seconds?)?\s*[)\]]?\s*[:.\u2013-]\s*(.+)$/i);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] != null ? Number(m[2]) : null;
    shots.push({ seconds: b != null && b > a ? b - a : a, text: m[3].trim(), negative: "" });
  }
  return { shots, note };
}
// An avoid list as written, or nothing: "nothing", "none" and "-" are empty.
function avoidWords(text) {
  const t = String(text ?? "").replace(/[*_`]/g, "").trim().replace(/\.$/, "");
  return /^(nothing|none|n\/a|-|—)$/i.test(t) ? "" : t;
}
// Two avoid lists as one, each phrase once: the request's list for every
// shot, then what the shot itself must keep out.
function joinAvoid(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) for (const raw of String(list ?? "").split(/\s*,\s*/)) {
    const phrase = raw.trim();
    if (!phrase || seen.has(phrase.toLowerCase())) continue;
    seen.add(phrase.toLowerCase());
    out.push(phrase);
  }
  return out.join(", ");
}

// A clip's length in seconds from its settings, for Claude to write only
// as much action as the clip has time for.
const clipSeconds = (q) => (q?.frames && q?.fps ? Math.round((q.frames / q.fps) * 10) / 10 : null);
// What is in a reference picture, in Claude's words, for a model that takes
// no pictures of its own: who or what to put into the clip.
async function describePicture(file) {
  if (file.size > 5 * 1048576) return { text: "", why: "larger than 5 MB" };
  let image;
  try {
    image = { media_type: file.type || "image/png", data: (await readAsDataUrl(file)).split(",")[1] };
  } catch (err) {
    return { text: "", why: err.message };
  }
  return claudeText({ kind: "prompt", mode: "describe", image });
}
async function expandWords(prompt, clip, model, negative, image = null, seconds = null, loras = null) {
  const got = await claudeText({ kind: "prompt", mode: "expand", clip, model, prompt, negative, ...(clip && seconds ? { seconds } : {}), ...(image ? { image } : {}), ...(loras?.length ? { loras } : {}) });
  if (got.text && got.text.length <= prompt.length) return { text: "", why: "Claude's description was no longer than yours" };
  return got;
}

// What a machine could and could not hold for a model, learned from its
// clips: the smallest load (frames by canvas) that ran out of memory, and
// the largest that was made. Kept in this browser by model.
function memoryLimit(repo) {
  try {
    const o = JSON.parse(localStorage.getItem(`oom:${repo}`) || "null");
    return o && o.load > 0 ? o : null;
  } catch {
    return null;
  }
}
function rememberMemoryLimit(repo, q, text) {
  const load = (q.frames || 1) * q.width * q.height;
  const known = memoryLimit(repo);
  const next = known && known.load <= load ? known : { load, text };
  try {
    localStorage.setItem(`oom:${repo}`, JSON.stringify(next));
  } catch {
    // no storage
  }
  return next;
}
function fitLoad(repo) {
  try {
    const f = JSON.parse(localStorage.getItem(`fit:${repo}`) || "null");
    return f && f.load > 0 ? f : null;
  } catch {
    return null;
  }
}
function rememberFit(repo, q, text) {
  const load = (q.frames || 1) * q.width * q.height;
  const known = fitLoad(repo);
  if (known && known.load >= load) return;
  try {
    localStorage.setItem(`fit:${repo}`, JSON.stringify({ load, text }));
  } catch {
    // no storage
  }
}

// A clip's last frame as a picture: the one the machine kept with it, or,
// for a clip from before that, read from the clip in this browser.
async function lastFrameOf(entry) {
  if (entry.last) return readAsDataUrl(entry.last);
  if (!entry.blob) throw new Error("the clip is no longer kept here");
  return frameFromClip(entry.blob);
}
function frameFromClip(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    let settled = false;
    const done = (fn) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      fn();
    };
    v.addEventListener("error", () => done(() => reject(new Error("the clip's last frame could not be read in this browser"))));
    v.addEventListener("loadedmetadata", () => {
      v.currentTime = Math.max(0, (Number.isFinite(v.duration) ? v.duration : 0) - 0.05);
    });
    v.addEventListener("seeked", () => {
      try {
        const c = document.createElement("canvas");
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        c.getContext("2d").drawImage(v, 0, 0);
        done(() => resolve(c.toDataURL("image/png")));
      } catch (err) {
        done(() => reject(new Error(`the clip's last frame could not be read (${err.message})`)));
      }
    });
    setTimeout(() => done(() => reject(new Error("the clip's last frame could not be read in time"))), 20000);
    v.src = url;
  });
}

// The words for the next clip: Claude writes the next shot from the first
// clip's description and what happens next, with a key; otherwise the
// reply itself, less the "ok, now" that leads into it.
async function continueWords(entry, text, model) {
  const local = { prompt: nextWords(text), by: "words" };
  if (!claudeAvailable()) return local;
  const image = await startingPictureFor({ startFrom: entry.id }, entry.model);
  const got = await claudeText({ kind: "prompt", mode: "continue", clip: true, model, prompt: entry.prompt, request: text, ...(clipSeconds(entry.q) ? { seconds: clipSeconds(entry.q) } : {}), ...(image ? { image } : {}) });
  return got.text ? { prompt: got.text, by: "Claude" } : { ...local, why: got.why };
}
function nextWords(text) {
  let s = String(text).trim();
  for (let i = 0; i < 4; i++) s = s.replace(/^(ok|okay|alright|right|good|great|nice|fine|perfect|love it|now|then|next|and|so|after that|afterwards|from there|please|,|\.|:)\s*/i, "");
  return s.replace(/\s+/g, " ").trim() || String(text).trim();
}

// A seed for one request: the same seed with the same words gives the same
// result, and with revised words one close to it.
function randomSeed() {
  return Math.floor(Math.random() * 2 ** 31);
}

// The revised description for a reply: Claude writes it, with the picture
// in front of it when there is one, when a key is there; otherwise, or
// when Claude gives nothing usable, it comes from the words of the reply.
async function reviseFor(entry, text, model) {
  const local = reviseWords(entry.prompt, entry.negative, text);
  if (!claudeAvailable()) return local;
  let picture = null;
  try {
    picture = entry.kind !== "video" && entry.blob && entry.blob.size <= 5 * 1048576 ? { media_type: "image/png", data: await blobToBase64(entry.blob) } : null;
  } catch {
    picture = null;
  }
  const got = await claudeText({ kind: "image", mode: "reply", clip: entry.kind === "video", model, request: text, prompt: entry.prompt, negative: entry.negative, ...(entry.kind === "video" && clipSeconds(entry.q) ? { seconds: clipSeconds(entry.q) } : {}), ...(picture ? { image: picture } : {}) });
  if (!got.text) return { ...local, why: got.why };
  const description = /^Description:\s*(.+)$/m.exec(got.text)?.[1]?.trim();
  if (!description) return { ...local, why: "Claude wrote no Description line" };
  const avoid = /^Avoid:\s*(.+)$/m.exec(got.text)?.[1]?.trim() ?? "";
  const keep = Number(/^Keep:\s*(\d+)/m.exec(got.text)?.[1]);
  return { prompt: description, negative: /^(nothing|none|-)\.?$/i.test(avoid) ? entry.negative || "" : avoid, keep: Number.isFinite(keep) ? keep : local.keep, by: "Claude" };
}

// A clip made as pieces and joined, or one of its pieces: a change to it is
// a fix, shot by shot, rather than a remake whole.
function piecedClip(entry) {
  return entry?.kind === "video" && Boolean(entry.piece?.group) && (entry.piece.joined > 1 || entry.piece.of > 1);
}

// Which shots of a pieced clip a reply touches, and their revised words:
// Claude's reading with a key, and the reply's own words otherwise or when
// Claude names no shot. `changes` maps a shot's number to its new words;
// `carry` says whether the shots after the last named go again too.
async function fixPlan(entry, shots, text, model) {
  const local = fixFromWords(shots, entry.negative, text);
  if (!claudeAvailable()) return local;
  const got = await claudeText({ kind: "prompt", mode: "fix", clip: true, model, request: text, prompt: entry.prompt, negative: entry.negative, shots: shots.map((s) => ({ index: s.index, seconds: s.seconds, text: s.text })) });
  if (!got.text) return { ...local, why: got.why };
  const changes = new Map();
  for (const m of got.text.matchAll(/^[^\w\n]*Shot\s+(\d+)\s*(?:\([^)]*\))?\s*[:\-–]\s*(.+)$/gim)) {
    const i = Number(m[1]);
    const words = m[2].replace(/[*_`]/g, "").trim();
    if (i >= 1 && i <= shots.length && words) changes.set(i, words);
  }
  const why = /^[^\w\n]*Why:\s*(.+)$/im.exec(got.text)?.[1]?.replace(/[*_`]/g, "").trim() ?? "";
  // No shot named by Claude: the reply's own words say which, if any.
  if (!changes.size) return { ...local, claude: why || got.text.trim().slice(0, 200) || "no Shot line" };
  return { changes, carry: /^[^\w\n]*Carry:\s*yes/im.test(got.text), why, by: "Claude" };
}

// The shot a reply names, read from its words: "in shot 2", "the second
// shot", "the last one", "at 0:12", "12 seconds in"; its words revised
// from the reply as a single clip's would be.
function fixFromWords(shots, negative, text) {
  const s = ` ${String(text)} `;
  const ordinal = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
  const picked = new Set();
  for (const m of s.matchAll(/\b(?:shot|piece|part|section|segment)s?\s*(?:number\s*|no\.?\s*|#)?(\d+)\b/gi)) picked.add(Number(m[1]));
  for (const m of s.matchAll(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|\d+th)\s+(?:shot|piece|part|one|bit|section|segment)\b/gi)) picked.add(ordinal[m[1].toLowerCase()] ?? parseInt(m[1], 10));
  if (/\b(last|final|closing|end)\s+(shot|piece|part|one|bit|section|segment)\b|\b(at|near|towards?) the (end|close)\b/i.test(s)) picked.add(shots.length);
  if (/\b(opening|start|starting|beginning)\s+(shot|piece|part|one|bit|section|segment)\b|\b(at|near) the (start|beginning|opening)\b/i.test(s)) picked.add(1);
  for (const m of s.matchAll(/\b(?:at|around|about|near)\s+(\d+):(\d{2})\b|\b(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\s+in\b/gi)) {
    const at = m[1] != null ? Number(m[1]) * 60 + Number(m[2]) : Number(m[3]);
    let acc = 0;
    for (const sh of shots) {
      acc += sh.seconds;
      if (at < acc) {
        picked.add(sh.index);
        break;
      }
    }
  }
  const changes = new Map();
  for (const i of [...picked].filter((i) => i >= 1 && i <= shots.length).sort((a, b) => a - b)) changes.set(i, reviseWords(shots[i - 1].text, negative, text).prompt);
  return { changes, carry: false, why: changes.size ? "" : "no shot named in the reply", by: "words" };
}

// Numbers as a person lists them: "2", "2 and 3", "1, 3 and 4".
function listText(nums) {
  const a = nums.map(String);
  return a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`;
}

// The revised words from the reply alone. Praise and the framing of the
// complaint go; what is asked for joins the description and what is asked
// away joins the avoid list. "looks good but I asked for two jump ropes,
// you only showed one" adds "two jump ropes" to the description. The size
// of the change is read from the words too: how much of the picture to keep.
function reviseWords(prompt, negative, text) {
  let s = ` ${String(text).trim()} `;
  const keep = keepFromWords(s);
  // Everything before a "but" is the praise; the ask follows it.
  const turn = /\b(but|however|except|although|though|apart from that|other than that)\b[,:\s]*/i.exec(s);
  if (turn && turn.index < 140) s = s.slice(turn.index + turn[0].length);
  const adds = [];
  const avoids = [];
  for (let clause of s.split(/[,.;!?\n]+|\b(?:and|also|plus)\b/i)) {
    clause = clause.trim();
    if (!clause) continue;
    // A complaint about what came rather than an ask: "you only showed one", "there is only one".
    if (/^(you|it|there|this|that|the (picture|clip|image|video|photo))\b.*\b(only|just|one|single|none|no|nothing|missing|wrong)\b/i.test(clause) && !/\b(should|needs?|must|want|make|add|more|give|put|show me)\b/i.test(clause)) continue;
    if (/\b(looks?|is|was|came out|turned out)\b.*\b(good|great|nice|fine|lovely|perfect|close|better|right)\b|^(thanks?|thank you|good|great|nice|ok|okay|love it|i like (it|this|that))\b/i.test(clause)) continue;
    let core = clause
      .replace(/^(and |so |please |also |now |then |well )+/i, "")
      .replace(/^(i|we) (don't|do not|didn't|did not) (want|need|like|ask for)( to see| any)?\s*/i, "without ")
      .replace(/^(i|we)('d| would| only| just| really| actually| had)? (asked|ask|wanted|want|said|meant|need|needed|hoped|expected|was hoping|would like|like)( for| to see| to have| to get| it to be| it to have| there to be| you to)?\s*/i, "")
      .replace(/^(can|could|would|will) (you|it|we)( please)? /i, "")
      .replace(/^(please )?(make|turn|have|let|get|give|show|put) (it|them|him|her|me)( be| have| with)? /i, "")
      .replace(/^(please )?(make|turn|have|let|get|give|show|put|add|include|use|try)\s+/i, "")
      .replace(/^(it|they|there|this|that|he|she) (should|needs? to|must|has to|have to|ought to)( be| have| show| include)?\s*/i, "")
      .replace(/^(there should be|i'd like|i would like|i want|with|needs?)\s+/i, "")
      .replace(/^(a bit|a little|a touch|slightly|much|way|far|a lot) /i, "")
      .trim();
    if (!core) continue;
    const away = /^(no|not|without|remove|get rid of|take (away|out|off)|drop|lose|delete|don't|do not|never|less|fewer|minus)\b\s*/i.exec(core);
    if (away) {
      const rest = core.slice(away[0].length).replace(/^(any|the|a|an|all|of|some|that|this) /i, "").trim();
      if (rest) avoids.push(rest);
      continue;
    }
    core = core.replace(/^(instead|rather)( of)?\s*/i, "").replace(/\s+(instead|too|as well|though)$/i, "").replace(/\bplease\b/gi, "").replace(/\s+/g, " ").trim();
    // The size of the change is not part of the picture.
    if (/^((completely|entirely|totally|very|quite|a bit|slightly) )?(different|changed|new|again|better|more)$/i.test(core)) continue;
    if (core) adds.push(core);
  }
  const extra = adds.filter((a) => !prompt.toLowerCase().includes(a.toLowerCase()));
  const avoid = [negative, ...avoids.filter((a) => !(negative || "").toLowerCase().includes(a.toLowerCase()))].filter(Boolean).join(", ");
  return { prompt: extra.length ? `${prompt}, ${extra.join(", ")}` : prompt, negative: avoid, keep, by: "words" };
}
