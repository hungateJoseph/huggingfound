#!/usr/bin/env node
// The daily checks: the live site looked at the way a visitor meets it, in
// several browsers and on a phone, with its words proofread, its links
// followed and its doors tried. Nothing is paid for and no model is asked
// by those; a run sends about as many requests as a dozen visitors would.
// Last, signed in on the live site, a GPU is rented at each provider to
// see that it comes up, and deleted: a dollar a day each at the most.
//
//   node tools/daily/run.mjs                 the live site, everything
//   node tools/daily/run.mjs --local         a copy started here, with a stand-in Hub
//   node tools/daily/run.mjs --only pages,security --profiles chrome,iphone
//   node tools/daily/run.mjs --signed-out    leave the tester's account out of it
//   node tools/daily/run.mjs --only spinup   only rent the GPUs
//   node tools/daily/run.mjs --no-spinup     everything but renting
//
// The report goes to ~/HuggingFound-tests/<date>-daily/report.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { PROFILES, PAGES, checkProfile, comparePictures } from "./pages.mjs";
import { checkSecurity, checkTypedScript } from "./security.mjs";
import { loadWords, misspelled, grammarSlips, textOfHtml, textOfScript } from "./text.mjs";
import { renderReport, slowerThanUsual, keyOf } from "./report.mjs";
import { checkSpinup } from "./spinup.mjs";
import { loadSettings } from "../tester/lib.mjs";
import { fullyAwake, oneAtATime, sleepWatch, stayAwake } from "../tester/awake.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);

// The tester's account and where reports go are the tester's own settings,
// read the way the tester reads them.
const env = loadSettings(path.join(here, "../tester/.env"));
const only = (value("only") ?? "pages,links,text,security,spinup").split(",").filter((s) => s !== "spinup" || !flag("no-spinup"));
const profiles = PROFILES.filter((p) => !value("profiles") || value("profiles").split(",").includes(p.id));
const out = value("out") ?? env.TESTER_OUT ?? path.join(os.homedir(), "HuggingFound-tests");
// launchd starts this the next time the Mac stirs, which with the lid shut
// is a few seconds at a time: the run begins once the computer has been
// awake for half a minute and will stay so, and its day is the day it
// began. Started at a keyboard, someone is awake at it. The tester signs
// in with the same account, so the two take turns at the live site. The
// turn is taken only once the Mac is up: a job that held it through a
// morning with the lid shut would be waited on for nothing, given up on,
// and then run alongside.
stayAwake();
const clock = sleepWatch({ awakeSince: process.stdout.isTTY ? 0 : Date.now(), ready: fullyAwake });
await clock.steady();
if (!flag("local")) {
  fs.mkdirSync(out, { recursive: true });
  await oneAtATime(path.join(out, "running.lock"));
  await clock.steady();
}
const date = new Date().toLocaleDateString("en-CA");
const dir = path.join(out, `${date}-daily${flag("local") ? "-local" : ""}`);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(path.join(dir, "pictures"), { recursive: true });

let site = (value("site") ?? env.TESTER_SITE ?? "https://huggingfound.com").replace(/\/+$/, "");
let account = !flag("signed-out") && env.TESTER_EMAIL && env.TESTER_PASSWORD ? { email: env.TESTER_EMAIL, password: env.TESTER_PASSWORD } : null;
let stop = async () => {};
if (flag("local")) ({ site, account, stop } = await startLocal());

const started = Date.now();
const notes = [];
const metrics = [];
let spinups = [];
const note = (n) => {
  notes.push(n);
  if (n.level !== "ok") console.log(`${n.level === "fail" ? "FAIL" : "warn"}  ${n.check}${n.where ? ` (${n.where})` : ""}: ${n.detail}`);
};
let requests = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // Is it there at all? If not, the one line says so and the rest is left out.
  const up = await awake("pages", "the first look at the site", () => fetch(`${site}/api/state`, { signal: AbortSignal.timeout(60000) }).then((r) => r.status, (e) => String(e.cause?.code ?? e.message)));
  requests++;
  if (up !== 200) {
    // No answer at all is the computer asleep each time it asked, which awake() has said.
    if (up !== undefined) note({ suite: "pages", level: "fail", check: "the site is up", where: "", detail: `${site}/api/state answered ${up}` });
  } else {
    note({ suite: "pages", level: "ok", check: "the site is up", where: "", detail: "" });
    const links = new Set();
    if (only.includes("pages")) await checkPages(links);
    const served = ["text", "security", "links"].some((s) => only.includes(s)) ? await awake("text", "reading what the site serves", readServed) : {};
    if (served && only.includes("links")) await awake("links", "following the links", (kept) => checkLinks(links, served, kept.note));
    if (served && only.includes("text")) checkText(served);
    if (served && only.includes("security")) {
      console.log("-- security");
      await awake("security", "the security checks", (kept) => tryDoors(served, kept.note));
    }
    // The paid check, last: only on the live site, as the tester's account.
    if (only.includes("spinup") && account && !flag("local")) spinups = await rentGpus();
  }
} finally {
  await stop();
}

// What is new since the last run, and what that run found that this one did not.
const last = flag("local") ? null : lastRun();
if (last) {
  const before = new Set(last.notes.filter((n) => n.level !== "ok").map(keyOf));
  const now = new Set(notes.filter((n) => n.level !== "ok").map(keyOf));
  for (const n of notes) if (n.level !== "ok" && !before.has(keyOf(n))) n.fresh = true;
  last.gone = [...new Set(last.notes.filter((n) => n.level !== "ok" && !now.has(keyOf(n)) && notes.some((m) => m.suite === n.suite)).map((n) => n.check))];
}
const run = { compared: last?.date, gone: last?.gone, site, date, started, minutes: (Date.now() - started) / 60000, notes, metrics, spinups, requests, profiles: profiles.map((p) => p.name), signedIn: Boolean(account), only, dir };
fs.writeFileSync(path.join(dir, "report.md"), renderReport(run));
fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify({ ...run, started: new Date(started).toISOString() }, null, 2));
// One line a day of how long things took; a second run in a day replaces the first.
if (!flag("local") && metrics.length && only.includes("pages") && !value("profiles")) fs.writeFileSync(path.join(out, "daily-history.jsonl"), [...readHistory().slice(-60), { date, metrics }].map((h) => `${JSON.stringify(h)}\n`).join(""));
const failed = notes.filter((n) => n.level === "fail").length;
const fresh = notes.filter((n) => n.fresh).length;
const warned = notes.filter((n) => n.level === "warn").length;
console.log(`\n${failed} failed, ${warned} warnings, ${notes.length - failed - warned} passed in ${run.minutes.toFixed(1)} minutes. Report: ${path.join(dir, "report.md")}`);
// A word on the screen when something failed, or something new turned up.
if ((failed || fresh) && process.platform === "darwin" && !flag("quiet") && !flag("local")) {
  execFile("osascript", ["-e", `display notification "${failed} failed, ${warned} warnings${last ? `, ${fresh} new` : ""}. The report is in HuggingFound-tests/${date}-daily." with title "HuggingFound daily checks"`], () => {});
}
// Whatever a stopped browser or stand-in left open does not keep the run alive.
setTimeout(() => process.exit(failed ? 1 : 0), 1500);

// A check the computer slept through says nothing about the site: what it
// noted is dropped and it is run again once the computer stays awake,
// three times at most. Gives what the check gave, or undefined when it
// was never run awake.
async function awake(suite, what, check) {
  for (let tries = 1; tries <= 3; tries++) {
    await clock.steady();
    const naps = clock.naps();
    const kept = { notes: [], metrics: [] };
    const result = await check({ note: (n) => kept.notes.push(n), metrics: kept.metrics });
    if (clock.naps() === naps) {
      kept.notes.forEach(note);
      metrics.push(...kept.metrics);
      return result;
    }
    console.log(`slept  this computer went to sleep during ${what}; what that found is dropped`);
  }
  note({ suite, level: "warn", check: "this computer stays awake for the checks", where: "", detail: `it went to sleep three times during ${what}, which was left out today` });
  return undefined;
}

// Every browser in turn, then today's pictures and timings against earlier days'.
async function checkPages(links) {
  for (const profile of profiles) {
    console.log(`-- ${profile.name}`);
    const seen = await awake("pages", `the checks in ${profile.name}`, (kept) => checkProfile(profile, { site, dir, ...kept, account, signedInHere: ["chrome", "iphone"].includes(profile.id), out }).catch((err) => {
      kept.note({ suite: "pages", level: err.cannotRun ? "warn" : "fail", check: "the browser runs the checks", profile: profile.name, where: profile.name, detail: `${String(err.message).split("\n")[0].slice(0, 300)}${err.cannotRun ? "; nothing was checked in it" : ""}` });
    }));
    requests += seen?.requests ?? 0;
    for (const l of seen?.links ?? []) links.add(l);
  }
  if (!flag("local")) await comparePictures({ dir, keep: path.join(out, "daily-pictures"), note });
  for (const slow of slowerThanUsual(metrics, readHistory())) note({ suite: "pages", level: "warn", check: "as quick as usual", where: slow.where, detail: slow.detail });
}

// What the site serves, fetched once and read by the checks that follow.
async function readServed() {
  const served = {};
  for (const p of PAGES) served[p] = await get(p);
  const assets = new Set(["/sw.js", "/demo.js", "/llms.txt"]);
  for (const p of PAGES) {
    for (const m of (served[p] ?? "").matchAll(/<(?:script\b[^>]*\bsrc|link\b[^>]*\bhref)="([^"]+\.(?:js|css))"/g)) {
      const at = new URL(m[1], `${site}${p}`);
      if (at.origin === new URL(site).origin) assets.add(at.pathname);
    }
  }
  for (const p of assets) served[p] = await get(p);
  return served;
}

async function tryDoors(served, note) {
  const done = await checkSecurity({ site, note, local: flag("local"), account, repo, served });
  requests += done.sent;
  await checkTypedScript({ site, note, engine: chromium });
}

// Renting is paid for, so it is not begun in a moment of wake and never
// done twice: a sleep in the middle of it is only said.
async function rentGpus() {
  await clock.steady();
  const naps = clock.naps();
  const rented = await checkSpinup({ site, account, note, out, date });
  if (clock.naps() !== naps) note({ suite: "spinup", level: "warn", check: "this computer stays awake for the checks", where: "", detail: "it went to sleep while a GPU was being rented, so the times and any failure here may be its own doing" });
  return rented;
}

async function get(p) {
  await wait(250);
  requests++;
  try {
    const res = await fetch(site + p, { headers: { "User-Agent": "HuggingFound-daily-check" }, signal: AbortSignal.timeout(20000) });
    return res.status === 200 ? await res.text() : null;
  } catch {
    return null;
  }
}

// The most recent earlier run of every suite, to tell what is new today.
function lastRun() {
  const days = fs.readdirSync(out).filter((d) => /^\d{4}-\d\d-\d\d-daily$/.test(d) && d < `${date}-daily`).sort().reverse();
  for (const d of days) {
    try {
      const was = JSON.parse(fs.readFileSync(path.join(out, d, "results.json"), "utf8"));
      if (was.site === site) return was;
    } catch {
      // a run that did not finish
    }
  }
  return null;
}

function readHistory() {
  const file = path.join(out, "daily-history.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((h) => h.date !== date);
}

// Every link on the pages leads somewhere. One request each: the site's
// own must answer 200; someone else's is only called broken when it says
// the page is gone, since many sites turn away anything that is not a person.
async function checkLinks(found, served, note) {
  const origin = new URL(site).origin;
  const all = new Set(found);
  for (const [p, html] of Object.entries(served)) {
    if (!p.endsWith(".html") && p !== "/") continue;
    for (const m of (html ?? "").matchAll(/<a\b[^>]*\bhref="([^"#][^"]*)"/g)) {
      try {
        const at = new URL(m[1].replace(/&amp;/g, "&"), `${site}${p}`);
        if (/^https?:$/.test(at.protocol)) all.add(at.href.split("#")[0]);
      } catch {
        note({ suite: "links", level: "fail", check: "links lead somewhere", where: p, detail: `"${m[1]}" is not an address` });
      }
    }
  }
  const broken = [];
  const unsure = [];
  let checked = 0;
  for (const href of [...all].slice(0, 120)) {
    const own = href.startsWith(origin);
    if (flag("local") && !own) continue;
    await wait(own ? 200 : 400);
    if (own) requests++;
    checked++;
    try {
      const res = await fetch(href, { headers: { "User-Agent": "Mozilla/5.0 (compatible; HuggingFound-daily-check)", Accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
      await res.body?.cancel().catch(() => {});
      if (own ? res.status !== 200 : [404, 410].includes(res.status)) broken.push(`${href} (${res.status})`);
      // 401, 403, 429 and LinkedIn's 999 are a site turning a script away, not a broken link.
      else if (!own && res.status >= 400 && ![401, 403, 405, 429, 999].includes(res.status)) unsure.push(`${href} (${res.status})`);
    } catch (err) {
      const why = String(err.cause?.code ?? err.name);
      if (own || /ENOTFOUND|CERT|ERR_TLS/.test(why)) broken.push(`${href} (${why})`);
      else unsure.push(`${href} (${why})`);
    }
  }
  if (broken.length) note({ suite: "links", level: "fail", check: "links lead somewhere", where: "", detail: `broken: ${broken.join("; ")}` });
  else note({ suite: "links", level: "ok", check: "links lead somewhere", where: "", detail: `${checked} links` });
  if (unsure.length) note({ suite: "links", level: "warn", check: "links to other sites answer", where: "", detail: `these did not answer, which may pass: ${unsure.join("; ")}` });
}

// The words on the pages, and the sentences the scripts hold for them.
function checkText(served) {
  const words = loadWords();
  const wrong = new Map();
  const unknown = new Map();
  const slips = [];
  for (const [p, body] of Object.entries(served)) {
    if (!body || p.endsWith(".css")) continue;
    const blocks = p.endsWith(".js") ? textOfScript(body) : p.endsWith(".txt") ? body.split("\n") : textOfHtml(body);
    for (const block of blocks) {
      for (const { word, suggestion } of misspelled(block, words)) {
        const into = suggestion ? wrong : unknown;
        if (!into.has(word)) into.set(word, { suggestion, where: p, near: nearWord(block, word) });
      }
      for (const slip of grammarSlips(block)) slips.push({ ...slip, where: p });
    }
  }
  if (wrong.size) note({ suite: "text", level: "fail", check: "spelling", where: "", detail: [...wrong].map(([w, v]) => `"${w}" for "${v.suggestion}" in ${v.where} ("${v.near}")`).join("; ") });
  if (unknown.size) note({ suite: "text", level: "warn", check: "spelling", where: "", detail: `words not in the dictionary or in tools/daily/words.txt (a slip, or a new word to add there): ${[...unknown].map(([w, v]) => `"${w}" in ${v.where} ("${v.near}")`).join("; ")}` });
  if (!wrong.size && !unknown.size) note({ suite: "text", level: "ok", check: "spelling", where: "", detail: "" });
  const told = new Set();
  const lines = slips.filter((s) => !told.has(`${s.what}|${s.near}`) && told.add(`${s.what}|${s.near}`)).map((s) => `${s.what} in ${s.where} ("${s.near}")`);
  if (lines.length) note({ suite: "text", level: "warn", check: "grammar and punctuation", where: "", detail: lines.join("; ") });
  else note({ suite: "text", level: "ok", check: "grammar and punctuation", where: "", detail: "" });
}
function nearWord(block, word) {
  const at = block.toLowerCase().indexOf(word);
  return block.slice(Math.max(0, at - 25), at + word.length + 25).trim();
}

// A copy of the hosted site on this computer, with a stand-in Hub and one
// account made for the run, so the checks themselves can be tried
// without a request leaving the machine.
async function startLocal() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-daily-"));
  process.env.HUGGINGFOUND_HOME = home;
  const { createServer } = await import("../../src/server.js");
  const { startStubHub } = await import("../../test/stub-hub.js");
  const stub = await startStubHub();
  const dead = "http://127.0.0.1:1";
  const server = createServer({ intentReader: null, envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: stub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hosted: true, refreshHours: 0, accountsDir: path.join(home, "accounts"), accountsSecret: crypto.randomBytes(24).toString("hex"), googleClientId: "", idleWatch: false });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  await server.refresh();
  const made = { email: `daily-${crypto.randomBytes(4).toString("hex")}@example.test`, password: crypto.randomBytes(12).toString("base64url") };
  server.accounts.register({ ...made, name: "Tester" });
  return {
    site: `http://127.0.0.1:${server.address().port}`,
    account: flag("signed-out") ? null : made,
    stop: async () => {
      server.close();
      server.closeAllConnections?.();
      await stub.close?.();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}
