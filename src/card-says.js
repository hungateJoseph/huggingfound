// What a model's own page says about running it, where that decides
// whether it can run here at all. A GGUF is loaded here by Ollama or by
// llama.cpp's server, and some are published for another runtime before
// llama.cpp can read them: the files download, and then do not load. The
// page usually says so in a sentence, and that sentence is found here.

const LOADERS = "(?:llama\\.cpp|llama-cpp|llamacpp|ollama)";
const SAYS = [
  // "not yet in llama.cpp", "not supported by Ollama"
  new RegExp(`\\bnot\\s+(?:yet\\s+|currently\\s+)?(?:supported|available|merged|implemented|loadable|compatible|upstream(?:ed)?|in)\\b[^.]{0,40}${LOADERS}`, "i"),
  // "llama.cpp cannot load these files", "Ollama does not support it yet"
  new RegExp(`${LOADERS}\\b[^.]{0,60}\\b(?:does not|doesn't|do not|don't|cannot|can't|will not|won't)\\s+(?:yet\\s+|currently\\s+)?(?:load|run|read|support|work)`, "i"),
  // "requires a patched build of llama.cpp", "needs a fork of llama.cpp"
  new RegExp(`\\b(?:requires?|needs?)\\b[^.]{0,30}\\b(?:custom|patched|modified|forked?|special)\\b[^.]{0,30}${LOADERS}`, "i"),
];
// A sentence about how things used to be is not about now.
const PAST = /\b(?:now|since|before|prior to|previously|older|used to|no longer|as of (?:version|release|b\d)|fixed|update[sd]?:)\b/i;

// Markdown and HTML down to the words, a sentence to a line.
function sentences(card) {
  const text = String(card ?? "")
    .replace(/^---[\s\S]*?\n---/, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>|]/g, " ");
  return text.split(/\n+|(?<=[.!?])\s+(?=[A-Z(])/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
}

// The sentence on the page that says Ollama or llama.cpp cannot load these
// files, or "" when it says no such thing. Cut to a length a notice holds.
export function otherRuntime(card) {
  for (const s of sentences(card)) {
    if (s.length > 400 || PAST.test(s) || !SAYS.some((re) => re.test(s))) continue;
    return s.length > 220 ? `${s.slice(0, 217).replace(/\s+\S*$/, "")}...` : s;
  }
  return "";
}
