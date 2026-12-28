import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SEEDS, addUsage, claudeCost, gateRent, loadSettings, pickSeed, renderReport } from "../tools/tester/lib.mjs";
import { fullyAwake, oneAtATime, sleepWatch } from "../tools/tester/awake.mjs";

test("the tester rents only a cheap card, and only while the day's money buys a session", () => {
  const cheap = gateRent({ spentToday: 0, pricePerHour: 0.3, budgetUsd: 1, maxPricePerHour: 0.6 });
  assert.equal(cheap.allow, true);
  assert.equal(cheap.minutes, 30, "never longer than half an hour, however much is left");
  const later = gateRent({ spentToday: 0.9, pricePerHour: 0.3, budgetUsd: 1, maxPricePerHour: 0.6 });
  assert.equal(later.allow, true);
  assert.equal(later.minutes, 18, "what is left buys twenty minutes; a tenth is kept back for the stop");
  const spent = gateRent({ spentToday: 0.96, pricePerHour: 0.3, budgetUsd: 1, maxPricePerHour: 0.6 });
  assert.equal(spent.allow, false);
  assert.match(spent.reason, /budget of \$1\.00 is used up \(\$0\.96 spent\)/);
  const dear = gateRent({ spentToday: 0, pricePerHour: 2.5, budgetUsd: 1, maxPricePerHour: 0.6 });
  assert.equal(dear.allow, false);
  assert.match(dear.reason, /\$2\.50 an hour; the tester rents nothing over \$0\.60/);
  assert.equal(gateRent({ spentToday: 0, pricePerHour: NaN }).allow, false, "an unknown price is not rented");
  assert.equal(gateRent({ spentToday: 1.4, pricePerHour: 0.3, budgetUsd: 1 }).allow, false, "over the budget already");
});

test("Claude's own cost is counted from the usage, cache reads at a tenth", () => {
  const total = {};
  addUsage(total, { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 100000 });
  addUsage(total, { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 20000 });
  assert.deepEqual(total, { input_tokens: 2000, output_tokens: 1000, cache_creation_input_tokens: 20000, cache_read_input_tokens: 100000 });
  // (2000 + 25000 + 10000) in at $4, 1000 out at $20, per million.
  assert.equal(Math.round(claudeCost(total, "claude-opus-5-5") * 1e4) / 1e4, 0.168);
  assert.ok(claudeCost(total, "some-model-not-listed") > claudeCost(total, "claude-opus-5-5"), "an unknown model is counted dear");
});

test("the report puts bugs first and says what the run cost and what was left behind", () => {
  const report = renderReport({
    date: "2026-12-02", site: "https://huggingfound.com", model: "claude-opus-5-5", signedIn: true, seconds: 600, turns: 31,
    scenario: "A student. Fix a failing test", outcome: "Fixed it on a rented GPU.", gpuBudget: 1, gpuSpentToday: 0.12, rented: true, machineAfter: "none", claudeUsd: 1.234,
    findings: [
      { kind: "good", title: "Search understood the request", detail: "It said what it was looking for.", where: "/", shot: "02-good.png" },
      { kind: "bug", title: "The price | was blank", detail: "The tier list showed no price.", where: "/", shot: "01-bug.png" },
    ],
    blocked: ["Today's GPU budget is used up."], steps: ["open /", 'click "Rent a GPU"'],
  });
  assert.ok(report.indexOf("Bug: The price \\| was blank") < report.indexOf("Worked well: Search understood"), "bugs come before praise");
  assert.match(report, /GPU spend today \| \$0\.12 of \$1\.00 \|/);
  assert.match(report, /Machine at the end \| none \|/);
  assert.match(report, /Claude's own cost \| about \$1\.23 \(claude-opus-5-5\)/);
  assert.match(report, /1 bug, 0 page errors, 0 confusing, 0 missing, 1 that worked well/);
  assert.match(report, /!\[The price \\\| was blank\]\(01-bug\.png\)/);
  assert.match(report, /## Held back by the tester's own limits\n\n- Today's GPU budget is used up\./);
  assert.match(renderReport({ date: "2026-12-02", stopped: "it reached its 60 steps" }), /> The run was cut short: it reached its 60 steps/);
});

test("each day plays a different person, none of the last few again", () => {
  const a = pickSeed("2026-12-02");
  assert.ok(SEEDS.includes(a));
  assert.notEqual(pickSeed("2026-12-03"), a);
  assert.notEqual(pickSeed("2026-12-02", [a]), a, "one played lately is passed over");
});

test("the settings file reads the same however a line is spaced or quoted, and the environment wins", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-tester-")), ".env");
  fs.writeFileSync(file, '# the account\nTESTER_EMAIL=tester@example.test\nTESTER_PASSWORD= two words \r\nTESTER_SITE = "https://example.test"\nTESTER_MAX_TURNS=60\nH2_KEY=\'x\'\nnot a setting\n');
  const env = loadSettings(file, { TESTER_MAX_TURNS: "5" });
  assert.deepEqual(env, { TESTER_MAX_TURNS: "5", TESTER_EMAIL: "tester@example.test", TESTER_PASSWORD: "two words", TESTER_SITE: "https://example.test", H2_KEY: "x" });
  assert.deepEqual(loadSettings(path.join(path.dirname(file), "none"), {}), {}, "no file, no settings");
});

test("a run knows when the computer slept, and waits until it has stayed awake", async () => {
  let at = 1e6;
  // Time that passes with the computer awake: a little at a time, seen as it goes.
  const pass = async (ms) => {
    for (let left = ms; left > 0; left -= 40) {
      at += Math.min(40, left);
      await new Promise((r) => setTimeout(r, 12));
    }
  };
  const watch = sleepWatch({ every: 5, late: 50, awakeSince: at, now: () => at });
  await pass(120);
  assert.equal(watch.naps(), 0, "looks that come a little late are not a sleep");
  at += 15 * 60e3;
  assert.equal(watch.naps(), 1, "a quarter of an hour gone between two looks is");
  let steady = false;
  const waited = watch.steady(200).then(() => (steady = true));
  await pass(120);
  assert.equal(steady, false, "awake for less than was asked");
  at += 60e3;
  await pass(120);
  assert.equal(steady, false, "asleep again: the wait starts over");
  assert.equal(watch.naps(), 2);
  await pass(120);
  await waited;
  watch.stop();
  // A run that knows the computer was awake when it began does not wait.
  const sure = sleepWatch({ every: 5, now: () => at });
  await sure.steady(30000);
  sure.stop();
});

test("a run does not begin in a moment of wake it would not be let finish in", async () => {
  let up = false;
  const watch = sleepWatch({ every: 5, ready: () => up });
  let begun = false;
  const waited = watch.steady(40).then(() => (begun = true));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(begun, false, "awake long enough, and still on its battery with the lid shut");
  up = true;
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(begun, false, "ready only just now: the wait starts from here");
  await waited;
  watch.stop();
});

test("a Mac that falls asleep while it is asked whether it is up has not said yes", { skip: process.platform !== "darwin" }, () => {
  const asleep = () => {
    throw new Error("spawnSync pmset ETIMEDOUT");
  };
  assert.equal(fullyAwake(asleep), false);
  assert.equal(fullyAwake((...args) => (args[1] === "systemstate" ? "Current System Capabilities are: CPU Network" : "Now drawing from 'Battery Power'")), false, "lid shut, on its battery");
  assert.equal(fullyAwake((...args) => (args[1] === "systemstate" ? "Current System Capabilities are: CPU Network" : "Now drawing from 'AC Power'")), true, "lid shut, on the charger");
  assert.equal(fullyAwake(() => "Current System Capabilities are: CPU Graphics Audio Network"), true, "screen on");
  for (let i = 0; i < 29; i++) assert.equal(fullyAwake(asleep), false);
  assert.equal(fullyAwake(asleep), true, "one that never answers cannot say, and is not waited for");
});

test("the two daily jobs take turns, and one that died does not hold the other up", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-turn-")), "running.lock");
  const first = await oneAtATime(file, { every: 5, pid: process.pid });
  let second = null;
  // The parent of this process stands in for the other job: it is running too.
  const waiting = oneAtATime(file, { every: 5, pid: process.ppid }).then((release) => (second = release));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(second, null, "the other job waits while the first is at work");
  first();
  await waiting;
  assert.equal(fs.readFileSync(file, "utf8"), String(process.ppid));
  second();
  assert.equal(fs.existsSync(file), false, "and lets go when it is done");
  fs.writeFileSync(file, "999999999");
  const third = await oneAtATime(file, { every: 5 });
  assert.equal(fs.readFileSync(file, "utf8"), String(process.pid), "a job that is gone is not waited for");
  third();
});
