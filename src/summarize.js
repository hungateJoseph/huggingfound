import { ollamaUrl } from "./runners.js";
import { givesSetting, settingsAdvice, settingsLines } from "./settings.js";

// Turns what people wrote about a model into a couple of short lines a
// person can scan: the strengths users mention, then the complaints, then
// what the author claims. A chat model already installed in Ollama writes
// them when one is running; otherwise the lines are lifted from the most
// opinionated sentences in the text. Either way nothing is quoted at length.
// Advice about settings (steps, CFG, temperature, quantization) is kept apart
// from the opinions and shown in HuggingFound's terms: which preset or box to
// use, or that HuggingFound has no control for it yet (settings.js).

// Words that make a sentence a judgement of the model; topical words alone
// (coding, anime, vram) are not enough, or titles and requests slip through.
const OPINION = /\b(good|great|best|excellent|amazing|love|recommend|impressive|solid|fast|quick|slow|bad|worse|worst|terrible|garbage|broken|fails|failed|crash|crashes|refuse[sd]?|censored|uncensored|works|worked|better|quality|accurate|hallucinat\w*|coherent|creative|boring|repetitive|blurry|detailed|realistic|prefer|outperform\w*|disappoint\w*|struggle[sd]?|useless|perfect|surprisingly|smart|dumb|nice|well|decent|mediocre|poor|wrong|mistakes?|buggy|stable|unstable|capable|weak|strong|consistent|reliable|keeps? (characters|track)|follows instructions|handles)\b/i;
const TOPIC = /\b(anime|roleplay|coding|math|nsfw|hands|fingers|context|memory|ram|vram)\b/i;
// Asking for something, talking to the community, or pasting an error is
// not a verdict on the model; none of it goes on a card.
const REQUEST = /\b(please|can you|could you|will you|would you|any plans?|plans to|release|add support|support for|requesting|when (will|is|can)|eta\b|wen\b)\b/i;
const META = /\b(creators?|clout|upvotes?|downvotes?|thanks?|thank you|congrat\w*|shout ?out|follow me|subscribe|discord|patreon|donat\w*|leaderboard|runtime \d+ ?ms|beats \d+(\.\d+)?%)\b/i;
const ERRORISH = /^(error|exception|traceback)\b|\berrno\b|stack trace|was loaded with a context length/i;
const NOISE = /https?:\/\/|```|\bREADME\b|license|licence|\bsha256\b|quantiz|imatrix|\bQ[2-8]_|\bgguf\b|download|repo(sitory)?\b|changelog|how to run|^\s*(usage|install)/i;
const AUTOMATED = /^demo for this model on spaces|^add .* to .*collection|^update readme|^adding .*model card/i;

// The raw material: what users wrote (discussion titles and comments, off-Hub
// posts) kept separate from what the author wrote (the card).
export function collectVoices(entry, web = null) {
  const users = [];
  for (const d of entry?.discussions ?? []) {
    if (AUTOMATED.test(d.title ?? "")) continue;
    users.push({ text: d.title, weight: 1 + Math.min(3, (d.comments ?? 0) / 3) });
    for (const c of d.comments_text ?? []) users.push({ text: c.text, weight: 1 });
  }
  for (const key of ["reddit", "github", "hn", "lemmy"]) {
    for (const p of web?.[key] ?? []) {
      users.push({ text: p.title, weight: 1 });
      if (p.excerpt) users.push({ text: p.excerpt, weight: 0.8 });
    }
  }
  for (const v of web?.youtube ?? []) users.push({ text: v.title, weight: 0.8 });
  for (const c of web?.civitai ?? []) {
    if (c.thumbsUp) users.push({ text: `${c.thumbsUp} people gave the Civitai page a thumbs up and ${c.thumbsDown ?? 0} a thumbs down.`, weight: 1.5 });
    if (c.description) users.push({ text: c.description, weight: 0.4, author: true });
  }
  for (const p of web?.civitaiPrompts ?? []) users.push({ text: `People make: ${p.prompt}`, weight: 0.6 });
  return { users, author: entry?.card ?? "" };
}

function sentences(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+|\s+[-–]\s+|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12 && s.length <= 220);
}

function tidy(line, max = 110) {
  let s = line.replace(/^["'\s]+|["'\s]+$/g, "").replace(/\s+/g, " ");
  if (s.length > max) s = s.slice(0, max).replace(/\s+\S*$/, "") + "…";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Fallback without a language model: the sentences that carry an opinion,
// ranked by how many opinion words they hold and how discussed they were.
export function extractiveSummary(entry, web = null) {
  const { users, author } = collectVoices(entry, web);
  const scored = [];
  for (const u of users) {
    for (const s of sentences(u.text)) {
      if (NOISE.test(s) || REQUEST.test(s) || META.test(s) || ERRORISH.test(s) || givesSetting(s) || !isReview(s)) continue;
      const hits = (s.match(new RegExp(OPINION.source, "gi")) ?? []).length;
      if (!hits && !/^People make:|thumbs up/.test(s)) continue;
      const topical = (s.match(new RegExp(TOPIC.source, "gi")) ?? []).length;
      // A question ("how much VRAM?") is not an opinion; it only counts when nothing else does.
      const question = /\?\s*$/.test(s) || /^(how|what|which|can|does|is there|any(one)?|why|where)\b/i.test(s);
      scored.push({ s, score: (hits + topical * 0.5 + 0.5) * u.weight * (u.author ? 0.5 : 1) * (question ? 0.15 : 1), author: Boolean(u.author) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set();
  const userLines = [];
  for (const { s } of scored) {
    const key = s.toLowerCase().slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    userLines.push(tidy(s));
    if (userLines.length === 5) break;
  }
  const authorLine = sentences(author).find((s) => !NOISE.test(s));
  const short = userLines.slice(0, 2).map((l) => `Users: ${l}`);
  if (short.length < 2 && authorLine) short.push(`Author: ${tidy(authorLine)}`);
  const long = userLines.map((l) => `Users: ${l}`);
  if (authorLine) long.push(`Author: ${tidy(authorLine, 160)}`);
  return { short, long, by: "extract", sources: users.length, settings: settingsAdvice({ users, author }) };
}

// Which installed chat model can write the summaries: the first one Ollama
// lists, preferring an instruct model.
export async function summarizerModel(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${ollamaUrl()}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const names = ((await res.json()).models ?? []).map((m) => m.name);
    return names.find((n) => /instruct|chat|it\b/i.test(n)) ?? names[0] ?? null;
  } catch {
    return null;
  }
}

const PROMPT = `You summarize what people say about an AI model for someone choosing a model to run at home.
Write at most 5 lines. Each line under 100 characters, plain words, no markdown, no quotes, no names of commenters.
Start user opinions with "Users:" (strengths first, then complaints). If there are no user comments, write one line starting with "Author:" that says what the author claims.
Leave out advice about settings such as steps, CFG, temperature, context length or quantization; it is listed separately.
Do not invent anything that is not in the text. Never write a line saying there are no complaints or nothing to report; leave it out. If the text has nothing useful at all, write exactly: Nothing said yet.`;

export async function modelSummary(model, entry, web, fetchImpl = fetch) {
  const { users, author } = collectVoices(entry, web);
  const userText = users.map((u) => `- ${String(u.text).replace(/\s+/g, " ").slice(0, 300)}`).slice(0, 40).join("\n");
  const content = `Model: ${entry.name ?? ""}\n\nWhat the author's card says:\n${String(author).slice(0, 900) || "(nothing)"}\n\nWhat users wrote (titles, comments, posts):\n${userText || "(no user comments)"}`;
  const res = await fetchImpl(`${ollamaUrl()}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: false, options: { temperature: 0.2, num_predict: 220 }, messages: [{ role: "system", content: PROMPT }, { role: "user", content }] }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`Ollama replied HTTP ${res.status}`);
  const data = await res.json();
  const lines = cleanLines(
    String(data.message?.content ?? "")
      .split("\n")
      .map((l) => l.replace(/^[\s*\-•\d.)]+/, "").trim())
      .map((l) => (/^(users?|author|complaints?|strengths?|weaknesses?)\s*:/i.test(l) ? l.replace(/^(users?|strengths?|weaknesses?|complaints?)\s*:/i, "Users:").replace(/^author\s*:/i, "Author:") : `Users: ${l}`)),
  );
  return { short: lines.slice(0, 2), long: lines, by: model, sources: users.length, settings: settingsAdvice({ users, author }) };
}

// One sentence on what users make of a model, the way a map sums up a
// hotel's reviews. Nothing on the site writes it: the owner's own computer
// does, with Claude Code, and hands it in (tools/said). Here is what it is
// given to read, and the check on what comes back.
export const SAID_MIN = 3;
export function saidMaterial(entry, web = null) {
  const { users } = collectVoices(entry, web);
  const texts = users.map((u) => String(u.text ?? "").replace(/\s+/g, " ").trim()).filter((t) => t.length > 3);
  return { sources: texts.length, text: texts.slice(0, 40).map((t) => `- ${t.slice(0, 300)}`).join("\n") };
}
// The sentence as kept: one line of plain words, or "" when the comments
// held no verdict to sum up.
export function saidLine(given) {
  const line = String(given ?? "").replace(/[\r\n]+/g, " ").replace(/[*_`#]/g, "").replace(/^["'\s]+|["'\s]+$/g, "").replace(/\s+/g, " ");
  if (!line || /^nothing said yet\.?$/i.test(line) || line.length < 20 || line.length > 260) return "";
  return /[.!?]$/.test(line) ? line : `${line}.`;
}

// A line that reads as a review says how the model did. A bug report's
// title ("Crash in LTXV Base Sampler"), a feature request, a question, an
// announcement ("V2 has arrived!") and a sentence cut off at a comma do
// not, and a card that shows them as "Users" misleads.
const REPORT = /^(\[?(bug|issue|error|problem|help|question|request|feature|fix|solved|resolved|discussion|suggestion|proposal|idea|tutorial|guide|workflow|update|news|announcement|release)\]?\s*(request|report)?\s*[:\-–\]])|\bfeature requests?\b|\b(crash|crashes|crashed|errors?|exception|fails?|failed|failure|problem|issue|bug)\s+(in|when|while|during|loading|running|importing|installing|starting)\b|\b(how (do|to|can|does|would|should)|is there (a|any)|does anyone|has anyone|anyone (else|know|tried|got)|any (way|chance|idea|tips?|advice))\b/i;
const ANNOUNCE = /\b(has (arrived|landed|dropped)|is (out|here|live) ?(now|!|$)|now (available|out|live)|just (dropped|released|landed)|(was|been|is) released|coming soon)\b/i;
// Words for the author rather than about the model ("Great work!!"), a wish
// ("Something I'd love"), somebody's tutorial, a pasted error's name.
const ASIDE = /\b(great|good|nice|amazing|awesome|excellent|fantastic|incredible|impressive) (work|job|stuff|release|effort)\b|\bkeep (it up|up the|doing)\b|\bwell done\b|\b(i'?d|i would|we'?d|would) (love|like)\b|\bi wish\b|\btutorials?\b|\bstep[- ]by[- ]step\b|\.(dll|so|py|exe)\b|\berrors?\s*[.!]*$/i;
export function isReview(line) {
  const s = String(line).replace(/^users:\s*/i, "").trim();
  if (/\?\s*$/.test(s) || /[,;:]$/.test(s)) return false;
  return !REPORT.test(s) && !ANNOUNCE.test(s) && !ASIDE.test(s);
}

// Filler a chat model tends to add ("Users: No complaints mentioned.") and
// empty headings are dropped; the rest is trimmed to a readable length.
const FILLER = /^(users|author):\s*(no (user )?(complaints?|comments?|issues?|concerns?|problems?|feedback|reviews?)( (were |are )?(mentioned|reported|noted|found|available|yet))?\.?|none( mentioned| reported)?\.?|nothing (said|mentioned|reported|to report|useful)( yet)?\.?|n\/a\.?|not (mentioned|specified|available)\.?|(strengths?|weaknesses?|complaints?|pros|cons)\s*:?)\s*$/i;
const SELF_REFUSAL = /^(users|author):\s*(i can'?t|i cannot|i'?m (not able|unable)|i am (not able|unable)|sorry,? (but )?i|as an ai)/i;
export function cleanLines(lines) {
  return lines
    .map((l) => String(l).trim())
    .filter((l) => /^(users|author):\s*\S/i.test(l) && !FILLER.test(l) && !SELF_REFUSAL.test(l) && !/^nothing said yet/i.test(l) && !/:\s*$/.test(l))
    .filter((l) => !/^users:/i.test(l) || isReview(l))
    .map((l) => tidy(l, 130))
    .slice(0, 5);
}

// What a summary shows: the opinions, cleaned, then the settings advice for
// this kind of model in HuggingFound's terms (settingsLines). Settings lines
// are written here, not stored, so their wording follows the code. The card's
// two lines are opinions only: settings advice does not help anyone choose a
// model, so it waits in the model window, beside the settings it is about.
const SETTING_LINE = /^(In HuggingFound|Not here yet):/;
export function cleanSummary(summary, kind = null) {
  if (!summary) return summary;
  const opinions = cleanLines((summary.long ?? []).filter((l) => !SETTING_LINE.test(l)));
  const settings = settingsLines(summary.settings, kind);
  const long = [...opinions, ...settings];
  return { ...summary, long, short: opinions.slice(0, 2) };
}

// The summary for one model: by the local chat model when there is one and
// the text is worth it, otherwise extractive. Never throws.
export async function summarize(entry, web, { model = null, fetchImpl = fetch } = {}) {
  const { users } = collectVoices(entry, web);
  if (model && (users.length || entry?.card)) {
    try {
      const s = await modelSummary(model, entry, web, fetchImpl);
      if (s.long.length) return { ...s, at: new Date().toISOString() };
    } catch {
      // fall back to the extractive lines
    }
  }
  return { ...extractiveSummary(entry, web), at: new Date().toISOString() };
}
