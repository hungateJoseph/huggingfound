// Spelling and plain grammar slips in the words the site shows. No model
// reads anything: a word list and a handful of patterns, so it costs
// nothing and says the same thing every day.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// English as the word-list package has it, and the site's own words.
export function loadWords({ own = path.join(here, "words.txt") } = {}) {
  const words = new Set();
  const files = [own];
  try {
    files.push(path.join(path.dirname(createRequire(import.meta.url).resolve("word-list")), "words.txt"));
  } catch {
    // Not installed: the system's list is better than none.
    files.push("/usr/share/dict/words");
  }
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const w = line.replace(/#.*/, "").trim();
      if (w) words.add(w.toLowerCase());
    }
  }
  return words;
}

// Misspellings common enough to name outright, whatever the word list holds.
const KNOWN_WRONG = {
  teh: "the", recieve: "receive", recieved: "received", seperate: "separate", seperately: "separately", occured: "occurred", occuring: "occurring", untill: "until",
  definately: "definitely", accomodate: "accommodate", adress: "address", alot: "a lot", wich: "which", becuase: "because", begining: "beginning", calender: "calendar",
  enviroment: "environment", existance: "existence", goverment: "government", immediatly: "immediately", neccessary: "necessary", occassion: "occasion",
  publically: "publicly", succesful: "successful", sucessful: "successful", tommorow: "tomorrow", wierd: "weird", acheive: "achieve", beleive: "believe",
  dependancy: "dependency", independant: "independent", persistant: "persistent", priviledge: "privilege", refered: "referred", relevent: "relevant",
  responsability: "responsibility", threshhold: "threshold", transfered: "transferred", usefull: "useful", writting: "writing", lenght: "length", widht: "width",
  heigth: "height", avaliable: "available", availible: "available", compatability: "compatibility", explaination: "explanation", guarentee: "guarantee",
  maintainance: "maintenance", occurence: "occurrence", prefered: "preferred", recomend: "recommend", reccomend: "recommend", suprise: "surprise", thier: "their",
};

// A word as the list holds it: itself, or without a possessive's ending.
function known(word, words) {
  const w = word.toLowerCase().replace(/’/g, "'");
  if (words.has(w)) return true;
  if (/'s$/.test(w)) return words.has(w.slice(0, -2));
  // Shortened forms the list leaves out: "isn't", "you're", "it'll".
  const m = /^([a-z]+)(n't|'re|'ve|'ll|'d|'m)$/.exec(w);
  if (m) return words.has(m[1]) || words.has(`${m[1]}n`) || ["wo", "ca", "sha"].includes(m[1]);
  return false;
}

// The words of a text that are worth checking: not addresses, file names,
// code, model names or anything with a digit in it.
export function wordsOf(text) {
  const out = [];
  const cleaned = String(text)
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\S+@\S+/g, " ")
    .replace(/`[^`]*`/g, " ")
    // The start of a key, shown as a hint of what to paste: "sk-ant-...".
    .replace(/[\w-]+\.\.\.(?=\s|$|[),;])/g, " ")
    .replace(/\b[\w.-]+\/[\w./-]+/g, " ")
    .replace(/\b[\w-]+\.(js|mjs|py|json|md|html|css|cpp|env|txt|png|jpg|gguf|safetensors|ckpt|com|ai|io|net|org)\b/gi, " ");
  for (const m of cleaned.matchAll(/[A-Za-z][A-Za-z'’]*[A-Za-z]|[A-Za-z]/g)) {
    const w = m[0];
    const before = cleaned[m.index - 1] ?? " ";
    const after = cleaned[m.index + w.length] ?? " ";
    // Part of something with digits, dashes or underscores: an identifier, a model's name.
    if (/[\d_-]/.test(before) || /[\d_]/.test(after)) continue;
    if (after === "-" && /[\dA-Z]/.test(cleaned[m.index + w.length + 1] ?? "")) continue;
    if (w.length < 2) continue;
    // A capital in the middle of a sentence is somebody's name, or something's.
    const lead = cleaned.slice(0, m.index).trimEnd().at(-1);
    if (/[A-Z]/.test(w[0]) && lead !== undefined && !/[.!?:…"“(|]/.test(lead)) continue;
    // Capitals inside a word, or all capitals: a name or an abbreviation.
    if (/[a-z][A-Z]/.test(w) || (w.length <= 6 && w === w.toUpperCase())) continue;
    out.push(w);
  }
  return out;
}

export function misspelled(text, words) {
  const found = new Map();
  for (const w of wordsOf(text)) {
    const lower = w.toLowerCase();
    if (KNOWN_WRONG[lower]) found.set(lower, KNOWN_WRONG[lower]);
    else if (!known(w, words)) found.set(lower, "");
  }
  return [...found].map(([word, suggestion]) => ({ word, suggestion }));
}

// Slips a word list cannot see. Each is a pattern with what to say about it.
const SAID_WITH_VOWEL = /^(hour|honest|honou?r|heir|HTML|HTTPS?|HF|LLM|MP3|MP4|NSFW|NVIDIA|RTX|SD|SDXL|SSH|SSD|SVG|XL|FAQ|MIT|RSS|[FHLMNRSX])\b/;
const SAID_WITH_CONSONANT = /^(uni|use|usa|usu|util|euro|one\b|once|ubuntu|url|uuid|ui\b|user)/i;
export function grammarSlips(text) {
  const slips = [];
  const say = (what, at) => slips.push({ what, near: String(text).slice(Math.max(0, at - 30), at + 40).replace(/\s+/g, " ").trim() });
  const t = String(text);
  for (const m of t.matchAll(/\b([A-Za-z]{2,})\s+\1\b/gi)) {
    if (t[m.index - 1] === "-" || t[m.index + m[0].length] === "-") continue;
    if (/^(that|had|is|very|so|bye|no|ha|go|blah|more|far|new)$/i.test(m[1])) continue;
    say(`"${m[1]}" twice in a row`, m.index);
  }
  for (const m of t.matchAll(/[A-Za-z] +[,;!?](?=\s|$)|[A-Za-z] +\.(?=\s|$)/g)) say("a space before punctuation", m.index);
  for (const m of t.matchAll(/[a-z],[A-Za-z]/g)) say("no space after a comma", m.index);
  for (const m of t.matchAll(/\b(a|an)\s+([A-Za-z][\w-]*)/gi)) {
    const article = m[1].toLowerCase();
    const next = m[2];
    const vowelSound = SAID_WITH_CONSONANT.test(next) ? false : SAID_WITH_VOWEL.test(next) || /^[aeiou]/i.test(next);
    if (article === "a" && vowelSound && !/^(a|an)$/i.test(next)) say(`"a ${next}" reads as "an ${next}"`, m.index);
    if (article === "an" && !vowelSound) say(`"an ${next}" reads as "a ${next}"`, m.index);
  }
  for (const m of t.matchAll(/[a-z]{3,}[.!?] +([a-z]{2,})/g)) {
    // Not after an abbreviation, a file ending or a name that starts small.
    const before = t.slice(Math.max(0, m.index - 12), m.index + m[0].length);
    if (/\b(e\.g|i\.e|etc|vs|approx|incl|no|min|max|sec)\. +[a-z]/i.test(before) || /\.(cpp|js|py|ai|io|com)\b/i.test(before)) continue;
    if (/^(huggingface|llama|whisper|stable|ollama|diffusers|npm|node|pip|git|iOS|macOS|eBay)$/i.test(m[1])) continue;
    say("a sentence that starts without a capital", m.index);
  }
  for (const [re, what] of [
    [/\bits a\b/gi, `"its a" reads as "it's a"`],
    [/\bit's own\b/gi, `"it's own" reads as "its own"`],
    [/\b(could|should|would|must) of\b/gi, `"of" where "have" is meant`],
    [/\byour welcome\b/gi, `"your welcome" reads as "you're welcome"`],
    [/\bthere (is|are) (a |an )?lot's\b/gi, `"lot's"`],
    [/\b(less) (models|files|steps|people|machines|requests)\b/gi, `"less" before things that are counted reads as "fewer"`],
    [/\bloose (the|your|its|a)\b/gi, `"loose" where "lose" is meant`],
    [/\bthen (you|it|the) (would|will|can) (?:\w+ ){0,3}than\b/gi, "then and than"],
    [/\b(can not)\b/g, `"can not" reads as "cannot"`],
    [/ {2,}(?=\S)/g, null],
    [/\(\s+\w|\w\s+\)/g, "a space inside a bracket"],
    [/,,|(?<![.\w])\.\.(?!\.)|[a-z]\.\.(?!\.)|;;|!!|\?\?/g, "punctuation doubled"],
  ]) {
    if (!what) continue;
    for (const m of t.matchAll(re)) say(what, m.index);
  }
  // Brackets and quotes left open in one block of text.
  for (const block of t.split(/\n+/)) {
    const count = (c) => block.split(c).length - 1;
    if (count("(") !== count(")") && !/[:;]-?[()]|\d\)/.test(block)) say("a bracket opened or closed without its pair", t.indexOf(block));
    if (count("“") !== count("”")) say("a quotation mark without its pair", t.indexOf(block));
  }
  return slips;
}

// Tags that sit inside a line of words; any other tag ends the line.
const INLINE = "a|b|i|u|em|strong|code|kbd|span|small|sup|sub|mark|abbr|cite|q|s|label";
function withoutTags(html) {
  return String(html)
    // Words in neighbouring tags that touch are still two words.
    .replace(new RegExp(`</(?:${INLINE})>(?=[A-Za-z0-9]|<(?!/))`, "gi"), " ")
    .replace(new RegExp(`</?(?:${INLINE})\\b[^>]*>`, "gi"), "")
    .replace(/<[^>]+>/g, "\n");
}
function decode(s) {
  return s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;|&ndash;/g, "-").replace(/&rarr;|&larr;|&times;|&hellip;|&middot;|&#\d+;|&[a-z]+;/g, " ");
}
const lines = (text) => decode(text).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length > 1);

// The text a served HTML page shows or reads out: its words, and the
// attributes people meet (placeholder, title, alt, aria-label).
export function textOfHtml(html) {
  const body = String(html)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|svg|pre|code)\b[\s\S]*?<\/\1>/gi, "\n");
  const blocks = [];
  for (const m of body.matchAll(/\b(?:placeholder|title|alt|aria-label|content)="([^"]{3,})"/g)) blocks.push(...lines(m[1]));
  blocks.push(...lines(withoutTags(body)));
  return blocks;
}

// The strings of a script, read as the language reads them: quoted text,
// and templates with a mark (…) where something is worked out at run time.
export function stringsOfScript(source) {
  const src = String(source);
  const out = [];
  let i = 0;
  // After these a slash starts a pattern; after anything else it divides.
  const beforePattern = () => {
    let j = i - 1;
    while (j >= 0 && /\s/.test(src[j])) j--;
    if (j < 0 || /[(,=:[!&|?{};+\-*%<>~^]/.test(src[j])) return true;
    return /\b(return|typeof|case|in|of|delete|void|throw|new|else|do)$/.test(src.slice(Math.max(0, j - 10), j + 1));
  };
  const quoted = (q) => {
    let text = "";
    i++;
    while (i < src.length && src[i] !== q && src[i] !== "\n") {
      if (src[i] === "\\") {
        const c = src[i + 1];
        text += c === "n" ? "\n" : c === "t" ? " " : c === "u" || c === "x" ? "" : c;
        i += c === "u" ? 6 : c === "x" ? 4 : 2;
      } else text += src[i++];
    }
    i++;
    return text;
  };
  const template = () => {
    let text = "";
    i++;
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") {
        text += src[i + 1] === "n" ? "\n" : src[i + 1];
        i += 2;
      } else if (src[i] === "$" && src[i + 1] === "{") {
        i += 2;
        code("}");
        text += "…";
      } else text += src[i++];
    }
    i++;
    out.push(text);
  };
  // Code up to the closing bracket it was opened by.
  function code(until) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === until && depth === 0) {
        i++;
        return;
      }
      if (c === "{") depth++;
      else if (c === "}") depth--;
      if (c === '"' || c === "'") out.push(quoted(c));
      else if (c === "`") template();
      else if (c === "/" && src[i + 1] === "/") while (i < src.length && src[i] !== "\n") i++;
      else if (c === "/" && src[i + 1] === "*") i = src.indexOf("*/", i + 2) + 2 || src.length;
      else if (c === "/" && beforePattern()) {
        let inClass = false;
        for (i++; i < src.length && src[i] !== "\n"; i++) {
          if (src[i] === "\\") i++;
          else if (src[i] === "[") inClass = true;
          else if (src[i] === "]") inClass = false;
          else if (src[i] === "/" && !inClass) break;
        }
        i++;
      } else i++;
    }
  }
  code(null);
  return out;
}

// The sentences among those strings: words for people, several of them,
// with any markup taken off.
export function textOfScript(source) {
  const blocks = [];
  for (const raw of stringsOfScript(source)) {
    for (const line of lines(withoutTags(raw.replace(/<(?:script|style|svg)\b[\s\S]*?<\/(?:script|style|svg)>/gi, "\n")))) {
      const words = line.replace(/…/g, " ").match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
      const letters = line.replace(/[^A-Za-z ]/g, "").length;
      // A selector, a pattern, a class list or a line of code is not a sentence.
      if (words.length < 3 || letters < line.length * 0.7 || !/[a-z] [a-z]/i.test(line)) continue;
      if (/^[#.[]|=>|[{}]|\b(function|const|return)\b|^[a-z-]+( [a-z-]+)*$/.test(line) && !/[.!?:]$/.test(line)) continue;
      blocks.push(line);
    }
  }
  return blocks;
}
