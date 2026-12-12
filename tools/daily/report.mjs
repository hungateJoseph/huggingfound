// The daily report, and what counts as slower than usual.
import { spinupLines } from "./spinup.mjs";

const SUITES = { pages: "Pages and buttons", links: "Links", text: "Words", security: "Security", spinup: "Renting a GPU" };
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

// Today's loading times against the middle of the last week's. A page has
// to be both half again as slow and a good half second slower to be named.
export function slowerThanUsual(metrics, history, { days = 7, factor = 1.5, floorMs = 500 } = {}) {
  const slow = [];
  for (const m of metrics) {
    if (typeof m.load !== "number") continue;
    const past = history.slice(-days).map((h) => h.metrics.find((x) => x.profile === m.profile && x.page === m.page)?.load).filter((v) => typeof v === "number");
    if (past.length < 3) continue;
    const usual = median(past);
    if (m.load > usual * factor && m.load - usual > floorMs) slow.push({ where: `${m.profile}, ${m.page}`, detail: `${Math.round(m.load)} ms today, ${Math.round(usual)} ms on a usual day` });
  }
  return slow;
}

// A finding as it is known from one day to the next: what and where, with
// the numbers that wobble (milliseconds, pixels) left out.
export const keyOf = (n) => `${n.suite}|${n.check}|${n.where}|${n.detail.replace(/Picture: \S+/, "").replace(/\d+(\.\d+)?/g, "N")}`;

// The same finding in several browsers is one line that names them.
export function grouped(notes) {
  const groups = new Map();
  for (const n of notes) {
    const key = `${n.suite}|${n.check}|${n.detail.replace(/Picture: \S+/, "").replace(/\d+(\.\d+)?( ?ms|px| KB)/g, "N")}`;
    if (!groups.has(key)) groups.set(key, { ...n, browsers: [], fresh: false });
    if (n.fresh) groups.get(key).fresh = true;
    if (n.profile) groups.get(key).browsers.push(n.profile);
  }
  return [...groups.values()];
}

export function renderReport(run) {
  const fails = run.notes.filter((n) => n.level === "fail");
  const warns = run.notes.filter((n) => n.level === "warn");
  const oks = run.notes.filter((n) => n.level === "ok");
  const fresh = run.notes.filter((n) => n.fresh).length;
  const line = (g) => {
    const where = g.browsers.filter(Boolean);
    const all = where.length && where.length === run.profiles.length;
    return `- ${g.fresh ? "**New.** " : ""}**${g.check}**${where.length ? ` (${all ? "every browser" : [...new Set(where)].join("; ")})` : ""}: ${g.detail || "failed"}`;
  };
  const section = (title, list) => {
    if (!list.length) return [];
    const lines = [`## ${title}`, ""];
    for (const [suite, name] of Object.entries(SUITES)) {
      const mine = grouped(list.filter((n) => n.suite === suite));
      if (!mine.length) continue;
      lines.push(`### ${name}`, "", ...mine.map(line), "");
    }
    return lines;
  };
  const lines = [
    `# HuggingFound daily checks, ${run.date}`,
    "",
    `${run.site}, in ${run.profiles.join("; ")}. ${run.signedIn ? "Signed in with the tester's account for the account checks." : "Signed out throughout: the account checks (signing in, changing the name, signing out) were left out."} Took ${run.minutes.toFixed(1)} minutes and about ${run.requests} requests to the site.`,
    "",
    `**${fails.length} failed, ${warns.length} warnings, ${oks.length} passed.**${run.compared ? ` ${fresh ? `${fresh} of the failures and warnings are new since ${run.compared}; they are marked.` : `Nothing new since ${run.compared}.`}${run.gone?.length ? ` No longer seen: ${run.gone.join("; ")}.` : ""}` : ""}`,
    "",
    ...section("Failed", fails),
    ...section("Warnings", warns),
  ];
  const pages = run.metrics.filter((m) => m.page.startsWith("/"));
  if (pages.length) {
    const ms = (v) => (typeof v === "number" ? `${Math.round(v)} ms` : "");
    lines.push("## How long pages took", "", "| Browser | Page | First byte | Loaded | Largest paint | Layout shift | Weight |", "| --- | --- | ---: | ---: | ---: | ---: | ---: |");
    for (const m of pages) lines.push(`| ${m.profile} | ${m.page} | ${ms(m.firstByte)} | ${ms(m.load)} | ${ms(m.lcp)} | ${typeof m.cls === "number" ? m.cls.toFixed(2) : ""} | ${m.kb ? `${m.kb} KB` : ""} |`);
    const searches = run.metrics.filter((m) => m.page === "search");
    if (searches.length) lines.push("", `A search took ${searches.map((m) => `${Math.round(m.load)} ms in ${m.profile}`).join(", ")}.`);
    lines.push("", "Largest paint and layout shift are only measured by Chrome. The weight is what came over the wire, so a page already in the browser's cache counts for little.", "");
  }
  lines.push(...spinupLines(run.spinups));
  if (oks.length) {
    const counts = new Map();
    for (const n of oks) counts.set(`${SUITES[n.suite]}: ${n.check}`, (counts.get(`${SUITES[n.suite]}: ${n.check}`) ?? 0) + 1);
    lines.push("## Passed", "", ...[...counts].map(([name, n]) => `- ${name}${n > 1 ? ` (${n})` : ""}`), "");
  }
  return lines.join("\n");
}
