#!/usr/bin/env node
// Writes the one sentence that sums up each model's reviews, on the
// owner's computer: the site hands over the comments of the models that
// have none yet, Claude Code writes the sentences, and they are handed
// back. The site itself runs no model for this and pays for none.
//
//   npm run said                       the live site, every model waiting
//   node tools/said/run.mjs --dry-run  write and print, hand nothing in
//   node tools/said/run.mjs --limit 20 --site http://localhost:8787
//
// Needs the `claude` command signed in on this computer, and on the
// hosted site HF_WRITER_KEY, the same value the site holds, in the
// environment or in tools/tester/.env. A copy on this computer needs no key.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSettings } from "../tester/lib.mjs";
import { askPrompt, readAnswer } from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = loadSettings(path.join(here, "..", "tester", ".env"));
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const site = (value("site") ?? env.TESTER_SITE ?? "https://huggingfound.com").replace(/\/+$/, "");
const limit = Number(value("limit")) || Infinity;
const model = value("model") ?? env.SAID_MODEL ?? "";
const dry = flag("dry-run");
// How many models one question covers: few enough that a sentence gets care.
const BATCH = 8;
const headers = { "Content-Type": "application/json", ...(env.HF_WRITER_KEY ? { "X-Writer-Key": env.HF_WRITER_KEY } : {}) };

// One question to Claude Code, answered in print mode with no tools, so
// the comments it reads can lead to nothing but text. An Anthropic key in
// the environment is kept from it: the point is the signed-in command,
// not a metered key.
function ask(prompt) {
  return new Promise((resolve, reject) => {
    const childEnv = { ...process.env };
    delete childEnv.ANTHROPIC_API_KEY;
    delete childEnv.ANTHROPIC_AUTH_TOKEN;
    const child = spawn("claude", ["-p", "--tools", "", "--no-session-persistence", ...(model ? ["--model", model] : [])], { env: childEnv, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), 180000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(new Error(e.code === "ENOENT" ? "the claude command is not installed on this computer" : e.message)));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`claude ended with ${code ?? "a timeout"}: ${err.trim().slice(0, 300)}`));
    });
    child.stdin.end(prompt);
  });
}

async function call(pathname, body) {
  const res = await fetch(site + pathname, { method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (res.status === 404) throw new Error(`${site} did not open to this computer: set HF_WRITER_KEY to the value the site holds`);
  if (!res.ok) throw new Error(`${site}${pathname} answered ${res.status}`);
  return res.json();
}

let written = 0;
let empty = 0;
const seen = new Set();
while (written + empty < limit) {
  const { models, left } = await call(`/api/voices/unsaid?limit=${Math.min(BATCH, limit - written - empty)}`);
  // A dry run hands nothing in, so the same models would come back for ever.
  const fresh = models.filter((m) => !seen.has(m.id));
  if (!fresh.length) break;
  for (const m of fresh) seen.add(m.id);
  console.log(`${left} waiting; writing ${fresh.length}`);
  const said = readAnswer(await ask(askPrompt(fresh)), fresh);
  for (const m of fresh) console.log(`  ${m.id}\n    ${said[m.id] ?? "(no line came back; asked again next time)"}`);
  if (!Object.keys(said).length) break;
  if (!dry) await call("/api/voices/said", { said });
  for (const line of Object.values(said)) /^nothing said yet/i.test(line) ? empty++ : written++;
  if (dry && left <= fresh.length) break;
}
console.log(`${written} sentence${written === 1 ? "" : "s"} written${empty ? `, ${empty} model${empty === 1 ? "" : "s"} with nothing to sum up` : ""}${dry ? " (dry run: nothing handed in)" : ""}.`);
