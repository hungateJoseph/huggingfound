// The daily checks' own parts: the proofreader, the script reader and the
// report. The browsers and the probes are tried against the site itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadWords, misspelled, grammarSlips, textOfHtml, textOfScript, stringsOfScript } from "../tools/daily/text.mjs";
import { slowerThanUsual, grouped, keyOf, renderReport } from "../tools/daily/report.mjs";
import { grade, BUDGETS, SPENDS } from "../tools/daily/budgets.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const words = loadWords();
const wrong = (text) => misspelled(text, words).map((m) => m.word);
const slips = (text) => grammarSlips(text).map((s) => s.what);

test("a misspelled word is named, with the word meant when it is a common slip", () => {
  assert.deepEqual(misspelled("Recieve the file, then wait untill it loads.", words), [{ word: "recieve", suggestion: "receive" }, { word: "untill", suggestion: "until" }]);
  assert.deepEqual(wrong("Seting up your acount takes a minute"), ["seting", "acount"]);
});

test("names, code and addresses are not taken for misspellings", () => {
  assert.deepEqual(wrong("Qwen2.5-Coder-7B-Instruct-GGUF by TheDrummer runs on llama.cpp at https://example.com/a_b"), []);
  assert.deepEqual(wrong("Paste a key (sk-ant-...) and send it to someone@example.com or run `npx huggingfound`."), []);
  assert.deepEqual(wrong("It was made by Zbigniew, who isn't here; the model's files weren't."), []);
  assert.deepEqual(wrong("Claude reads it. Ollama runs it. Untick the GPUs."), []);
});

test("grammar slips a word list cannot see", () => {
  assert.deepEqual(slips("Send the the file , please."), ['"the" twice in a row', "a space before punctuation"]);
  assert.deepEqual(slips("Rent an GPU for a hour."), ['"an GPU" reads as "a GPU"', '"a hour" reads as "an hour"']);
  assert.deepEqual(slips("It worked. it should of stopped."), ["a sentence that starts without a capital", '"of" where "have" is meant']);
  assert.deepEqual(slips("its a start, and it's own end"), ['"its a" reads as "it\'s a"', '"it\'s own" reads as "its own"']);
  assert.deepEqual(slips("Models that fit ( in memory are shown first.."), ["a space inside a bracket", "punctuation doubled", "a bracket opened or closed without its pair"]);
});

test("sound grammar is left alone", () => {
  for (const fine of ["Use a LoRA, an RTX card, a user, an hour, an NVIDIA card, an HTML page and a one-off.", "Wait... then try again (it may take a minute).", "Paste the key (sk-ant-...) here.", "That is that. He said that that was fine.", "See e.g. the first one, i.e. this.", "Step-by-step, side by side."]) assert.deepEqual(slips(fine), [], fine);
});

test("a page's words are read without its markup, scripts or styles", () => {
  const blocks = textOfHtml('<html><head><style>.a{color:red}</style><script>var teh = 1;</script></head><body><h1>Find a model</h1><p>Models that <b>fit</b>, and <a href="/x">those that do not</a>.</p><button><b>Scene</b><span>up to 30 s</span></button><input placeholder="Say what you need" title="The search box"></body></html>');
  assert.deepEqual(blocks, ["Say what you need", "The search box", "Find a model", "Models that fit, and those that do not.", "Scene up to 30 s"]);
});

test("a script's sentences are read, with a mark where something is worked out", () => {
  const src = 'const a = `Signed in as ${user.email}. ${n ? `You have ${n} keys` : "No keys saved yet"} on file.`;\nconst half = a / 2; const re = /ab"c/.test(s) ? "Delete my account now" : `<b>Sign out</b><span>of this browser now</span>`; // not "a comment in quotes here"\n$("#account .name span").hidden = true;';
  assert.deepEqual(textOfScript(src), ["You have … keys", "No keys saved yet", "Signed in as …. … on file.", "Delete my account now", "Sign out of this browser now"]);
  assert.deepEqual(stringsOfScript("x = '/'; y = a / b / c; z = \"it's\"; w = 'say \\'hi\\'';"), ["/", "it's", "say 'hi'"]);
});

test("the site's own words pass the proofreader", () => {
  const found = [];
  const files = [...fs.readdirSync(path.join(root, "public")).filter((f) => /\.(html|txt)$/.test(f)), ...fs.readdirSync(path.join(root, "public/js")).map((f) => `js/${f}`)];
  for (const f of files) {
    const body = fs.readFileSync(path.join(root, "public", f), "utf8");
    for (const block of f.endsWith(".js") ? textOfScript(body) : f.endsWith(".txt") ? body.split("\n") : textOfHtml(body)) {
      for (const m of misspelled(block, words)) found.push(`${f}: "${m.word}" in "${block.slice(0, 80)}"`);
      for (const s of grammarSlips(block)) found.push(`${f}: ${s.what} near "${s.near}"`);
    }
  }
  assert.deepEqual(found, [], "a slip to fix, or a new word for tools/daily/words.txt");
});

test("a time is graded against its budget", () => {
  assert.equal(grade(1200, BUDGETS.load), "ok");
  assert.equal(grade(BUDGETS.load[0] + 1, BUDGETS.load), "warn");
  assert.equal(grade(BUDGETS.load[1] + 1, BUDGETS.load), "fail");
});

test("what costs money is known for what it is, and what is free is let through", () => {
  for (const p of ["/api/rent", "/api/rent/start", "/api/rent/grow", "/api/rent/watch", "/api/run", "/api/feature-test", "/api/credit", "/api/credit/checkout"]) assert.ok(SPENDS.test(p), p);
  for (const p of ["/api/rent/stop", "/api/rent/delete", "/api/rent/options", "/api/remove", "/api/search", "/api/model", "/api/auth/login", "/api/account/update", "/api/runs"]) assert.ok(!SPENDS.test(p), p);
});

test("a page is slower than usual only when it is well past the week's middle", () => {
  const day = (load) => ({ metrics: [{ profile: "Chrome, desktop", page: "/", load }] });
  const history = [day(900), day(1000), day(1100), day(950)];
  assert.deepEqual(slowerThanUsual([{ profile: "Chrome, desktop", page: "/", load: 1300 }], history), []);
  assert.deepEqual(slowerThanUsual([{ profile: "Chrome, desktop", page: "/", load: 2400 }], history), [{ where: "Chrome, desktop, /", detail: "2400 ms today, 1000 ms on a usual day" }]);
  assert.deepEqual(slowerThanUsual([{ profile: "Chrome, desktop", page: "/", load: 9000 }], history.slice(0, 2)), [], "too few days to know what is usual");
});

test("the report names a finding once, with the browsers it was seen in, and marks what is new", () => {
  const note = (where, extra = {}) => ({ suite: "pages", level: "fail", check: "nothing out of place", profile: where.split(", ").slice(0, 2).join(", "), where, detail: "/: the page scrolls sideways by 40px", ...extra });
  const notes = [note("Chrome, desktop, /"), note("Firefox, desktop, /", { fresh: true }), { suite: "security", level: "ok", check: "private files are not handed out", where: "", detail: "" }];
  assert.equal(grouped(notes.slice(0, 2)).length, 1);
  assert.equal(keyOf(note("Chrome, desktop, /")), keyOf({ ...note("Chrome, desktop, /"), detail: "/: the page scrolls sideways by 52px" }), "a number that wobbles does not make a finding new");
  const report = renderReport({ site: "https://example.test", date: "2026-01-02", minutes: 3.2, notes, metrics: [{ profile: "Chrome, desktop", page: "/", firstByte: 80, load: 900, lcp: 700, cls: 0.01, kb: 300 }], requests: 120, profiles: ["Chrome, desktop", "Firefox, desktop"], signedIn: false, compared: "2026-01-01", gone: [] });
  assert.match(report, /\*\*2 failed, 0 warnings, 1 passed\.\*\* 1 of the failures and warnings are new since 2026-01-01/);
  assert.match(report, /- \*\*New\.\*\* \*\*nothing out of place\*\* \(every browser\): \/: the page scrolls sideways by 40px/);
  assert.match(report, /\| Chrome, desktop \| \/ \| 80 ms \| 900 ms \| 700 ms \| 0\.01 \| 300 KB \|/);
  assert.match(report, /Signed out throughout/);
});
