// The daily check that rents a GPU for real (tools/daily/spinup.mjs), run
// here against stand-ins for RunPod, the machine and the Hub: what it
// rents, how it judges a start, that the machine is always deleted, and
// that the day's dollar is kept.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startStubHub } from "./stub-hub.js";
import { startStubAgent } from "./stub-agent.js";
import { startStubOllama } from "./stub-ollama.js";
import { KEY, startStubRunpod } from "./stub-runpod.js";
import { SPINUP, pickCard, worstCase } from "../tools/daily/budgets.mjs";
import { checkSpinup, ledger, spinupLines } from "../tools/daily/spinup.mjs";

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-spinup-"));
const { createServer } = await import("../src/server.js");

const home = process.env.HUGGINGFOUND_HOME;
const dead = "http://127.0.0.1:1";
const MODEL = "bartowski/Qwen2.5-Coder-7B-Instruct-GGUF";
const account = { email: "tester@example.test", password: "a-long-test-password" };
const date = "2026-12-11";
let hub;
let runpod;
let ollama;
let agent;
let server;
let site;

before(async () => {
  hub = await startStubHub();
  runpod = await startStubRunpod();
  ollama = await startStubOllama();
  agent = await startStubAgent();
  agent.state.token = () => Object.values(runpod.state.pods).map((p) => p.env?.HF_AGENT_TOKEN).filter(Boolean);
  server = createServer({ envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: hub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, intentReader: null, hosted: true, refreshHours: 0, accountsDir: path.join(home, "accounts"), accountsSecret: "test-accounts-secret-0123456789", runpodBase: runpod.base, runpodProxy: () => ollama.url, runpodAgent: () => agent.url, runpodImageCheck: async () => true, runpodStatusTtl: 0, runpodBudget: { minute: 6000, hour: 50000 }, idleWatch: false });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  await server.refresh();
  site = `http://127.0.0.1:${server.address().port}`;
  const user = server.accounts.register({ ...account, name: "Tester" });
  server.accounts.saveSettings(user.id, { RUNPOD_API_KEY: KEY });
});

after(() => {
  server.close();
  server.closeAllConnections?.();
  for (const s of [hub, runpod, ollama, agent]) s.server.close();
});

const live = () => Object.values(runpod.state.pods).filter((p) => p.status !== "TERMINATED");
async function run(name, extra = {}) {
  const out = path.join(home, name);
  const notes = [];
  const results = await checkSpinup({ site, account, note: (n) => notes.push(n), out, date, model: MODEL, every: 15, limits: { ...SPINUP, minutes: { runpod: 0.1, vast: 0.1 } }, ...extra });
  const file = path.join(out, "spinup-spend.json");
  const book = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  return { notes, results, book, bad: notes.filter((n) => n.level !== "ok") };
}

test("the worst a test can cost is the card for its whole time limit, and a card today's dollar does not cover is not picked", () => {
  assert.equal(worstCase(0.6, 8), 0.1);
  assert.equal(worstCase(3, 15), 0.94);
  const tiers = [
    { gb: 24, available: true, pricePerHour: 0.44, gpu: { name: "RTX 4090" }, vast: { available: true, pricePerHour: 0.3, gpu: { name: "RTX 3090" } } },
    { gb: 48, available: true, pricePerHour: 0.4, gpu: { name: "A40" }, vast: { available: false, pricePerHour: null } },
    { gb: 80, available: false, pricePerHour: 0.1, gpu: { name: "sold out" } },
  ];
  assert.deepEqual(pickCard(tiers, "runpod", 1), { gb: 48, name: "A40", pricePerHour: 0.4, worst: 0.07 });
  assert.equal(pickCard(tiers, "vast", 1).name, "RTX 3090");
  // Six cents left covers neither card for eight minutes.
  assert.equal(pickCard(tiers, "runpod", 0.06), null);
  // A dear card is rented all the same when the dollar covers its few minutes.
  assert.equal(pickCard([{ gb: 80, available: true, pricePerHour: 2.69, gpu: { name: "H100" } }], "runpod", 1).worst, 0.45);
  assert.equal(pickCard([{ gb: 141, available: true, pricePerHour: 7, gpu: { name: "too dear" } }], "runpod", 1), null);
});

test("a GPU is rented, timed until it answers, given a small model and a question, and deleted; what it cost is kept", async () => {
  const { notes, results, book, bad } = await run("fine", { limits: { ...SPINUP, minutes: { runpod: 2 } } });
  assert.deepEqual(bad, []);
  assert.deepEqual(notes.map((n) => n.check), ["a GPU is rented", "the machine answers within its time", "a small model downloads and replies", "the machine is deleted afterwards, and nothing is left billing", "the test stays within its dollar a day"]);
  assert.equal(results.length, 1);
  const [r] = results;
  assert.deepEqual([r.provider, r.outcome], ["RunPod", "up"]);
  assert.ok(r.running <= r.ollama && r.ollama <= r.readyMs, "the marks are in order");
  assert.ok(r.cost >= 0.01 && r.cost < 0.1);
  assert.deepEqual(live(), [], "nothing is left on the account");
  const [kept] = book[date].runpod;
  assert.deepEqual([kept.cost, kept.ended, typeof kept.id], [r.cost, "up", "string"]);
  assert.equal(r.left, Math.round((1 - r.cost) * 100) / 100);
  assert.match(spinupLines(results).join("\n"), /\| RunPod \| .* \| \$0\.\d\d \|/);
});

test("a machine that does not answer in the test's few minutes is a failure that says what the start was waiting on, and it is deleted", async (t) => {
  runpod.state.noContainer = true;
  ollama.state.down = true;
  t.after(() => {
    runpod.state.noContainer = false;
    ollama.state.down = false;
  });
  const { results, bad } = await run("late");
  assert.deepEqual(bad.map((n) => [n.level, n.check]), [["fail", "the machine answers within its time"]]);
  assert.match(bad[0].detail, /not answering after 0\.1 minutes: its host had not started the container \(Pulling image: 23%\)\. It was deleted/);
  assert.equal(results[0].outcome, "late");
  assert.deepEqual(live(), []);
});

const signIn = async () => (await fetch(`${site}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(account) })).headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const asTester = async (p, body = {}) => (await fetch(site + p, { method: "POST", headers: { "Content-Type": "application/json", Cookie: await signIn() }, body: JSON.stringify(body) })).json();

test("today's dollar is kept: with it set aside nothing is rented, and a machine already on the account is left alone", async (t) => {
  t.after(() => asTester("/api/rent/delete").catch(() => {}));
  const out = path.join(home, "spent");
  ledger(path.join(out, "spinup-spend.json"), date).add("runpod", { at: 1, provider: "runpod", card: "A40", pricePerHour: 0.4, reserved: 0.97 });
  const made = runpod.state.calls.filter((c) => c.startsWith("POST /pods")).length;
  const first = await run("spent");
  assert.deepEqual(first.bad.map((n) => [n.level, n.check]), [["warn", "a GPU is rented"]]);
  assert.match(first.bad[0].detail, /not rented: \$0\.03 is left of today's \$1\.00 for this test/);
  assert.equal(runpod.state.calls.filter((c) => c.startsWith("POST /pods")).length, made, "RunPod was not asked for a machine");
  // Another day starts from nothing.
  assert.equal(ledger(path.join(out, "spinup-spend.json"), "2026-12-12").spent("runpod"), 0);
  // Someone's machine on the account is not the test's to delete.
  const theirs = await asTester("/api/rent", { gb: 24, diskGb: 50 });
  assert.equal(theirs.rented, true);
  const second = await run("theirs");
  assert.match(second.bad[0].detail, /already rented on the tester's account; it was left alone/);
  assert.equal(live().length, 1);
});

test("a machine left by a run that never finished is deleted by the next one, and its worst case stays counted", async () => {
  const out = path.join(home, "swept");
  const left = await asTester("/api/rent", { gb: 24, diskGb: 50 });
  ledger(path.join(out, "spinup-spend.json"), "2026-12-10").add("runpod", { at: 5, id: left.id, provider: "runpod", card: "RTX 4090", pricePerHour: 0.44, reserved: 0.08 });
  const { notes, book } = await run("swept", { limits: { ...SPINUP, minutes: { runpod: 2 } } });
  const swept = notes.find((n) => n.check === "no machine is left from an earlier run");
  assert.deepEqual([swept.level, /was still on the account, and was deleted/.test(swept.detail)], ["warn", true]);
  assert.deepEqual([book["2026-12-10"].runpod[0].cost, book["2026-12-10"].runpod[0].ended], [0.08, "swept"]);
  assert.deepEqual(live(), [], "the old machine and today's are both gone");
});
