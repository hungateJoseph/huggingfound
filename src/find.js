import { voiceText } from "./voices.js";
import { refusalSignals } from "./refusals.js";
import { isAddon, kindOf, qualityScore, wantedKind } from "./quality.js";

// Ranks models for a plain-language search ("model good for creative
// writing", "anime images", "porn writing") by how well the name, the
// category and what people say match, with runnable models ahead. Every
// model in the answer says why it is there.

// Words that point at a category, so "pictures" finds image models even
// when nobody wrote the word on the card.
const INTENTS = [
  { cats: ["images", "nsfw-images"], re: /\b(image|images|picture|pictures|photo|photos|art|drawing|drawings|illustration|render|renders|anime|waifu|hentai|txt2img|text-to-image|sdxl|stable diffusion)\b/i },
  { cats: ["nsfw-images", "nsfw-writing"], re: /\b(nsfw|porn|porno|pornographic|adult|erotic|erotica|explicit|uncensored|lewd|hentai|smut|sex|sexual|nude|nudes|nudity)\b/i },
  { cats: ["nsfw-writing", "chat"], re: /\b(roleplay|role-play|rp|story|stories|storytelling|fiction|novel|writer|writing|creative|character|characters|companion|girlfriend|boyfriend)\b/i },
  { cats: ["coding"], re: /\b(code|coding|coder|program|programming|programmer|software|developer|python|javascript|typescript|rust|java|sql|debug|debugging|refactor)\b/i },
  { cats: ["math"], re: /\b(math|maths|mathematics|reasoning|reason|logic|proof|proofs|equation|equations|calculus|algebra)\b/i },
  { cats: ["speech"], re: /\b(speech|voice|audio|transcribe|transcription|transcript|dictation|whisper|subtitle|subtitles|podcast|meeting)\b/i },
  { cats: ["vision"], re: /\b(see|sees|look|vision|screenshot|screenshots|ocr|describe (an? )?image|image understanding|multimodal)\b/i },
  { cats: ["chat"], re: /\b(chat|chatbot|assistant|question|questions|answer|answers|summar(y|ize|ise)|translate|translation|general)\b/i },
];

// Words that name a kind of model rather than a model: a name that merely
// contains one ("stable-video-diffusion") is not much of a match for
// "video generation", where any video model is wanted.
const GENERIC = /^(video-generation|image-generation|image|images|picture|pictures|photo|photos|photograph|video|videos|animation|animations|clip|clips|speech|audio|voice|text|chat|chatbot|assistant|model|models|generation|generator|generate|generating|generated|creation|create|creating|tool|tools|llm|ai|gguf|txt2img|text-to-image|text-to-video|diffusion)$/i;
const STOP = new Set(["a", "an", "the", "for", "of", "to", "in", "on", "with", "and", "or", "that", "this", "is", "are", "be", "model", "models", "good", "best", "great", "at", "about", "knows", "know", "which", "what", "some", "any", "me", "my", "i", "want", "need", "find", "like", "can", "does", "do", "it", "its", "one", "open", "source", "local", "free", "ai", "llm",
  // The small words of a request told as a story ("my photo came out too dark, brighten it without washing out the sky"), which sit inside half the words on any card ("out" in "output", "too" in "tool").
  "out", "too", "came", "come", "comes", "without", "but", "so", "very", "just", "up", "how", "when", "from", "into", "them", "these", "those", "there", "here", "have", "has", "had", "was", "were", "been", "will", "would", "could", "should", "get", "got", "make", "makes", "made", "please", "help", "than", "then", "they", "we", "you", "your", "our", "if", "as", "by", "more", "much", "also", "all"]);
// A request to change a picture is answered by a model published for
// that, or named for it: one that only draws from words cannot take the
// picture the person has.
const TAKES_PICTURE = /^(image-to-image|image-editing|inpainting)$/;
const NAMED_FOR_EDITING = /(^|[^a-z])(edit|kontext|inpaint|inpainting|pix2pix|img2img)([^a-z]|$)/i;
const FOLLOWS_WORDS = /(^|[^a-z])(edit|kontext)([^a-z]|$)/i;
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

export function queryWords(q) {
  return [...new Set(String(q).toLowerCase().split(/[^a-z0-9.+-]+/).filter((w) => w.length > 1 && !STOP.has(w)))];
}

export function intentCategories(q) {
  const cats = new Set();
  for (const { cats: c, re } of INTENTS) if (re.test(q)) for (const x of c) cats.add(x);
  return cats;
}

// How many of the words appear in a text, counting each word once.
function coverage(words, text) {
  const t = String(text).toLowerCase();
  return words.filter((w) => t.includes(w)).length;
}

function summaryText(m) {
  return (m.summary?.long ?? []).join(" ");
}

const NEGATIVE = /\b(not|isn't|isnt|doesn't|doesnt|can't|cant|cannot|never|no|poor|bad|worse|worst|refuse[sd]?|fail(s|ed)?|broken|useless|disappoint\w*|struggle[sd]?|unsuitable|lacks?)\b/i;

// The summary lines that use the words, split into praise and complaint so
// "not suitable for creative work" does not rank a model first for
// "creative writing".
function saidHits(words, m) {
  let positive = 0;
  let negative = 0;
  for (const line of m.summary?.long ?? []) {
    const hits = coverage(words, line);
    if (!hits) continue;
    if (/^Users:/.test(line) && NEGATIVE.test(line)) negative += hits;
    else positive += hits;
  }
  return { positive, negative };
}

// `hub` is the Hub's own name search (in its order), `scanned` the scan with
// summaries attached, `voices` the gathered index by id.
// `intent` is the request as a model read it (intent.js), when one did: it
// then says what kind of output is wanted and which pipelines do the job,
// in place of the word lists here.
export function rankModels(q, { hub = [], scanned = [], picks = [], voices = {}, hideRefusing = true, intent = null }) {
  const words = [...new Set([...queryWords(q), ...(intent?.terms ?? []).flatMap((t) => queryWords(t))])];
  const intents = intentCategories(q);
  for (const c of intent?.categories ?? []) intents.add(c);
  // A search for a kind of output (video, pictures, speech) is answered by
  // models that make it. For video and pictures the rest are left out when
  // anything fits (a chat model is no answer to "a clip of the first snow");
  // otherwise they follow, marked, however well they match.
  const kind = intent ? intent.kind : wantedKind(q);
  const jobs = new Set(intent?.pipelines ?? []);
  // A LoRA or an adapter makes nothing by itself: it answers a search for
  // a kind of output only when the search names add-ons.
  const wantsAddon = isAddon(q);
  // A search that only names a kind ("video generation", "pictures") is
  // answered by capability and standing, not by which card happens to
  // contain those words.
  const kindOnly = Boolean(kind) && words.every((w) => GENERIC.test(w));
  const relevanceWeight = kindOnly ? 0.25 : 1;
  const editsPicture = intent?.wants === "edit-image";
  // A search that is a model's name as its maker writes it, in one piece
  // ("Qwen-Image-Edit", "FLUX.1-Kontext"): the models called that lead.
  const typed = String(q).trim();
  const asName = /^[a-z0-9]+([-_.][a-z0-9]+)+$/i.test(typed) && typed.length >= 5 ? squash(typed) : "";
  const byId = new Map();
  const add = (m, source) => {
    const cur = byId.get(m.id);
    if (cur) {
      cur.sources.add(source);
      if (source === "hub") cur.hubIndex = cur.hubIndex ?? hub.findIndex((h) => h.id === m.id);
      return;
    }
    byId.set(m.id, { m, sources: new Set([source]), hubIndex: source === "hub" ? hub.findIndex((h) => h.id === m.id) : null });
  };
  for (const m of hub) add(m, "hub");
  for (const m of scanned) add(m, "scan");
  for (const p of picks) add({ ...p, name: p.id.split("/").pop(), author: p.id.split("/")[0], summary: null, runner: { id: p.runner, easy: true }, categories: p.categories, likes: 0, downloads: 0, isPick: true }, "pick");

  const ranked = [];
  let hiddenRefusing = 0;
  for (const { m, sources, hubIndex } of byId.values()) {
    const why = [];
    let score = 0;
    // People who report the model refuses requests: hidden by default.
    const refusal = m.refusals ?? refusalSignals({ ...(voices[m.id] ?? {}), name: m.name, id: m.id }, m.summary);
    if (refusal.refuses) {
      hiddenRefusing++;
      if (hideRefusing) continue;
      why.push("users report refusals");
    }
    // What people say weighs most, then the category the words point at,
    // then the name; popularity and being runnable settle ties, and a
    // repository nobody has reviewed cannot outrank one people vouch for.
    const specific = words.filter((w) => !GENERIC.test(w));
    const nameHits = coverage(specific, m.id) + coverage(words.filter((w) => GENERIC.test(w)), m.id) * 0.2;
    if (nameHits) {
      score += 1.5 * nameHits * relevanceWeight;
      why.push("name");
    }
    if (asName && squash(String(m.id ?? "").split("/").pop()).includes(asName)) {
      score += 4;
      why.push("called that");
    }
    if (hubIndex != null && hubIndex >= 0) score += Math.max(0, 1 - hubIndex / 20);
    const said = summaryText(m);
    const { positive, negative } = saidHits(words, m);
    if (positive) {
      score += 3.5 * positive * relevanceWeight;
      why.push("what people say");
    }
    if (negative) {
      score += positive ? 0 : 0.8 * negative;
      why.push("mixed reviews");
    }
    const notes = voiceText(voices[m.id]);
    const noteHits = notes ? coverage(words, notes) : 0;
    if (noteHits && !positive && !negative) {
      score += 1.5 * noteHits * relevanceWeight;
      why.push("discussions");
    }
    const catHit = (m.categories ?? []).some((c) => intents.has(c));
    if (catHit) {
      score += 2;
      why.push("category");
    }
    // Published for the very job asked for. For a request to change a
    // picture or a video that is most of the answer: a model that only
    // makes pictures from words cannot take the one the person has.
    if (jobs.size && jobs.has(String(m.pipeline ?? ""))) {
      score += intent.edit ? 4 : 1.5;
      why.push("does this job");
    }
    // Among models that take a picture, one made to change it as the words
    // say (Qwen-Image-Edit, FLUX Kontext) is the plain answer to "brighten
    // this"; the rest repaint the picture from a description of all of it.
    if (editsPicture && FOLLOWS_WORDS.test(String(m.id ?? "").split("/").pop())) {
      score += 2.5;
      why.push("made for editing");
    }
    if (m.isPick) {
      score += 1;
      why.push("curated pick");
    }
    if (m.runner?.easy) score += 1;
    else score -= 1.5;
    score += Math.log10((m.likes ?? 0) + 1) / 2 + Math.log10((m.downloads ?? 0) + 1) / 6;
    if (!said && !notes) score -= 1;
    // A model that matches nothing but a broad category only stays when the
    // search was mostly about that category.
    const anySaid = positive || negative;
    if (!nameHits && !anySaid && !noteHits && !catHit && !sources.has("hub")) continue;
    if (!nameHits && !anySaid && !noteHits && catHit && words.length > 3 && !sources.has("hub")) score -= 1;
    // Shown on request, a model people say refuses still sits well below the rest.
    if (refusal.refuses) score = score / 2 - 1;
    // How capable the model is likely to be, from its size and family:
    // worth less than any relevance signal, so it orders equals.
    const quality = qualityScore(m);
    score += quality * (kindOnly ? 2 : 0.6);
    const name = String(m.id ?? "").split("/").pop();
    const doesIt = !editsPicture || TAKES_PICTURE.test(String(m.pipeline ?? "")) || NAMED_FOR_EDITING.test(name);
    const addon = isAddon(name) || (m.tags ?? []).includes("lora");
    const fits = !kind || (kindOf(m) === kind && doesIt && (wantsAddon || !addon));
    if (kind && fits) why.push(`makes ${kind}`);
    ranked.push({ ...m, score: Math.round(score * 100) / 100, quality, fits, why });
  }
  ranked.sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score || b.quality - a.quality || (b.likes ?? 0) - (a.likes ?? 0));
  // "Describe this photo" names pictures but wants a model that reads them,
  // so a search that points at vision keeps everything.
  const reads = intent ? false : intents.has("vision") || /\b(describe|describes|caption|captions|captioning|read|reads|understand|understands|analy[sz]e|explain|recogni[sz]e|identify|classify|what is in)\b/i.test(q);
  const strict = (kind === "video" || kind === "images") && !reads;
  const fitting = strict ? ranked.filter((m) => m.fits) : ranked;
  const models = fitting.length ? fitting : ranked;
  // `hiddenRefusing` is the number of models people report as refusing, whether hidden or shown;
  // `leftOut` the number that cannot make what was asked for.
  return { words, intents: [...intents], kind, models, hiddenRefusing, leftOut: ranked.length - models.length };
}
