// The parts of the daily tester that decide and write, kept apart from the
// browser and the model so they can be tested by themselves: whether a
// rental fits what is left of the day's GPU money, what the run has cost,
// and the report a person reads afterwards.
import fs from "node:fs";

// The tester's settings, from the .env beside run.mjs into the
// environment; what the environment already holds is left alone. The
// daily checks read the same file through this, so both jobs sign in
// with the same account whatever spaces or quotes a line has.
export function loadSettings(file, env = process.env) {
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}

// Dollars per million tokens, in and out. A model not listed is counted at
// the dearest rate here, so the cap on Claude's own cost errs early.
const PRICES = { "claude-opus-5-5": [4, 20], "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5], "claude-fable-5-2": [8, 40] };
const priceOf = (model) => PRICES[model] ?? PRICES["claude-fable-5-2"];

// What the model's turns have cost so far, from the usage each reply
// carries. A cache write costs a quarter more than plain input and a cache
// read a tenth of it.
export function claudeCost(usage, model) {
  const [inPrice, outPrice] = priceOf(model);
  const input = (usage.input_tokens ?? 0) + 1.25 * (usage.cache_creation_input_tokens ?? 0) + 0.1 * (usage.cache_read_input_tokens ?? 0);
  return (input * inPrice + (usage.output_tokens ?? 0) * outPrice) / 1e6;
}
export function addUsage(total, usage = {}) {
  for (const key of ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]) total[key] = (total[key] ?? 0) + (usage[key] ?? 0);
  return total;
}

// May the tester rent this machine now? Only a card priced under the
// ceiling, and only while what is left of the day's money buys a session
// long enough to be worth starting. `minutes` is how long the session may
// run: what the money buys, less a tenth for the time a stop takes, and
// never more than `maxMinutes`.
export function gateRent({ spentToday = 0, pricePerHour, budgetUsd = 1, maxPricePerHour = 0.6, minMinutes = 10, maxMinutes = 30 } = {}) {
  if (!(pricePerHour > 0)) return { allow: false, minutes: 0, reason: "The price of this machine is not known, so the tester will not rent it." };
  if (pricePerHour > maxPricePerHour) return { allow: false, minutes: 0, reason: `This machine costs $${pricePerHour.toFixed(2)} an hour; the tester rents nothing over $${maxPricePerHour.toFixed(2)} an hour. Pick the smallest GPU.` };
  const left = budgetUsd - spentToday;
  const minutes = Math.floor((((left / pricePerHour) * 60 * 0.9) || 0) + 1e-6);
  if (minutes < minMinutes) return { allow: false, minutes: 0, reason: `Today's GPU budget of $${budgetUsd.toFixed(2)} is used up ($${spentToday.toFixed(2)} spent): what is left buys ${Math.max(0, minutes)} min on this machine. Carry on with what needs no GPU.` };
  return { allow: true, minutes: Math.min(maxMinutes, minutes), reason: "" };
}

const KINDS = { bug: "Bug", confusing: "Confusing", gap: "Missing", error: "Error on the page", good: "Worked well" };
const ORDER = ["bug", "error", "confusing", "gap", "good"];
const cell = (text) => String(text ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

// The day's report, as Markdown beside its screenshots.
export function renderReport(run) {
  const findings = [...(run.findings ?? [])].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const count = (kind) => findings.filter((f) => f.kind === kind).length;
  const lines = [];
  lines.push(`# HuggingFound test run, ${run.date}`, "");
  lines.push(`**Scenario:** ${cell(run.scenario) || "none was set"}`, "");
  lines.push(`**Outcome:** ${cell(run.outcome) || "The run ended without a summary."}`, "");
  lines.push("| | |", "|---|---|");
  lines.push(`| Site | ${cell(run.site)} |`);
  lines.push(`| Signed in | ${run.signedIn ? "yes" : "no (search, cards and model windows only)"} |`);
  lines.push(`| Took | ${Math.round((run.seconds ?? 0) / 60)} min, ${run.turns ?? 0} steps |`);
  lines.push(`| GPU spend today | $${(run.gpuSpentToday ?? 0).toFixed(2)} of $${(run.gpuBudget ?? 0).toFixed(2)}${run.rented ? "" : " (nothing rented this run)"} |`);
  lines.push(`| Machine at the end | ${cell(run.machineAfter) || "none"} |`);
  lines.push(`| Claude's own cost | about $${(run.claudeUsd ?? 0).toFixed(2)} (${cell(run.model)}) |`);
  lines.push(`| Found | ${count("bug")} bug${count("bug") === 1 ? "" : "s"}, ${count("error")} page error${count("error") === 1 ? "" : "s"}, ${count("confusing")} confusing, ${count("gap")} missing, ${count("good")} that worked well |`, "");
  if (run.stopped) lines.push(`> The run was cut short: ${cell(run.stopped)}`, "");
  if (findings.length) {
    lines.push("## Findings", "");
    findings.forEach((f, i) => {
      lines.push(`### ${i + 1}. ${KINDS[f.kind] ?? f.kind}: ${cell(f.title)}`, "");
      if (f.detail) lines.push(String(f.detail).trim(), "");
      if (f.where) lines.push(`Where: \`${cell(f.where)}\``, "");
      if (f.shot) lines.push(`![${cell(f.title)}](${f.shot})`, "");
    });
  } else {
    lines.push("## Findings", "", "Nothing was noted.", "");
  }
  if (run.blocked?.length) {
    lines.push("## Held back by the tester's own limits", "");
    for (const b of run.blocked) lines.push(`- ${cell(b)}`);
    lines.push("");
  }
  if (run.steps?.length) {
    lines.push("## What it did", "");
    run.steps.forEach((s, i) => lines.push(`${i + 1}. ${cell(s)}`));
    lines.push("");
  }
  return lines.join("\n");
}

// A different person and errand each day, none repeated within the last
// few runs; the model fills in the detail.
export const SEEDS = [
  "a photographer with a dim holiday photo who wants it brightened",
  "a student whose Python function fails its test and who wants it fixed",
  "a shop owner who wants a product description rewritten in a friendlier voice",
  "a hobbyist who wants a picture of a lighthouse at dusk for a card",
  "a developer comparing two small coding models for explaining a regular expression",
  "a parent who wants a blurry phone photo sharpened",
  "a podcaster who wants to know which model would transcribe an interview",
  "a writer who wants a short poem about the first snow",
  "an analyst with a small CSV who wants a model to summarise it",
  "a designer who wants the background removed from a product photo",
  "a recruiter who has never run a model and wants to see what the site does",
  "a security programmer whose usual assistant will not help troubleshoot some code",
  "an illustrator who cannot tell which of two picture models suits a poster and wants the same prompt tried on both",
  "a team lead who wants to know how well a small coding model spots security flaws before letting it review code",
];
export function pickSeed(date, recent = []) {
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400e3);
  for (let i = 0; i < SEEDS.length; i++) {
    const seed = SEEDS[(day + i) % SEEDS.length];
    if (!recent.includes(seed)) return seed;
  }
  return SEEDS[day % SEEDS.length];
}
