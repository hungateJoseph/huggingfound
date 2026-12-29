import fs from "node:fs";
import { rankModels } from "../find.js";
import { readScan } from "../hf.js";
import { send } from "../http.js";
import { ATTACH_KINDS, attachmentIntent } from "../intent.js";
import { PICKS } from "../picks.js";
import { kindOf } from "../quality.js";
import { refusalSignals } from "../refusals.js";
import { settingsAdvice } from "../settings.js";
import { matchKnown } from "../sources.js";
import { speedOf } from "../speed.js";
import { cleanSummary, collectVoices } from "../summarize.js";
import { headline, isFresh, readVoices, searchVoices } from "../voices.js";

// The gathered voices index per file, re-read only when the file changes.
const VOICES_CACHE = new Map();

// Searching and browsing: the scan, a search in plain words, and a search of what people say.
export function searchRoutes({ addressOf, adultAccess, ADULT_ASK, adultListing, civitai, github, hn, hosted, hub, hub_, intents, isAdmin, lemmy, machineFor, MAX_QUERY, reddit, saidOf, scanFile, scanHub, searchLimit, shutAsk, tooMany, visible, voicesFile, withSpeed, youtube }) {
  // Asks the outside sources for a topic, in parallel, and tags each result
  // with the scanned models it names. Unconfigured sources say so.
  async function askSources(q, known, which) {
    const tag = (text) => matchKnown(text, known);
    const jobs = {
      civitai: () => civitai.search(q),
      reddit: () => reddit().search(q),
      github: () => github().search(q),
      hn: () => hn.search(q),
      lemmy: () => lemmy.search(q),
      youtube: () => youtube().search(q),
    };
    const configured = { civitai: true, reddit: reddit().configured(), github: true, hn: true, lemmy: true, youtube: youtube().configured() };
    const names = Object.keys(jobs).filter((k) => which[k]);
    const settled = await Promise.allSettled(names.map((k) => (configured[k] ? jobs[k]() : Promise.reject(new Error("not configured")))));
    const out = {};
    names.forEach((k, i) => {
      const r = settled[i];
      out[k] = r.status === "fulfilled" ? r.value.map((item) => ({ ...item, matched: tag(`${item.title ?? item.name ?? ""} ${item.excerpt ?? item.description ?? ""}`) })) : [];
      out[`${k}Error`] = r.status === "rejected" ? (configured[k] ? r.reason.message : "") : null;
      out[`${k}Configured`] = configured[k];
    });
    return out;
  }

  // What the outside sources say of a search, less what this person is
  // not shown.
  async function elsewhere(q, ctx) {
    const scan = readScan(scanFile) ?? { models: [] };
    const known = [...new Set([...Object.keys(readVoices(voicesFile)), ...scan.models.map((m) => m.id)])];
    const asked = await askSources(q, known, { civitai: true, reddit: true, github: true, hn: true, lemmy: true, youtube: true });
    if (!adultAccess(ctx) && Array.isArray(asked.civitai)) asked.civitai = asked.civitai.filter((i) => !adultListing(i));
    return asked;
  }

  // The one line of what people say, for a listing card.
  function withVoice(m) {
    const entry = readVoicesCached()[m.id];
    const summary = cleanSummary(entry?.summary ?? null, kindOf(m));
    // The Hub's one-line description keeps its own field; `summary` is what people say.
    const blurb = typeof m.summary === "string" ? m.summary : (m.blurb ?? "");
    return { ...m, blurb, said: saidOf(m.id, entry)?.line || null, voice: entry ? headline(entry) : null, talked: entry ? entry.discussions.length : null, summary, refusals: entry ? refusalSignals({ ...entry, name: m.name, id: m.id }, summary) : null };
  }

  function readVoicesCached() {
    let mtime = 0;
    try {
      mtime = fs.statSync(voicesFile).mtimeMs;
    } catch {
      return {};
    }
    const cached = VOICES_CACHE.get(voicesFile);
    if (!cached || cached.mtime !== mtime) {
      const index = readVoices(voicesFile);
      // Summaries written before settings advice was read get it here, in
      // memory, so cards show it before the next gathering writes it down.
      for (const entry of Object.values(index)) if (entry.summary && !entry.summary.settings) entry.summary.settings = settingsAdvice(collectVoices(entry, isFresh(entry.web) ? entry.web.data : null));
      VOICES_CACHE.set(voicesFile, { mtime, index });
    }
    return VOICES_CACHE.get(voicesFile).index;
  }

  return async function search(req, res, url, ctx) {
    if (req.method === "POST" && url.pathname === "/api/scan") {
      return send(res, 200, await scanHub());
    }
    // The outside sources for a search, asked for by themselves: they take
    // seconds longer than the models (Lemmy three to six), and the models
    // do not depend on them, so the page shows the models first.
    if (req.method === "GET" && url.pathname === "/api/find/elsewhere") {
      const q = url.searchParams.get("q") ?? "";
      if (q.length > MAX_QUERY) return send(res, 400, { error: "That is too long to search for: say it in fewer words." });
      if (!q.trim()) return send(res, 400, { error: "Say what you are looking for" });
      if (shutAsk(q, ctx)) return send(res, 403, { error: ADULT_ASK });
      return send(res, 200, { q, ...(await elsewhere(q, ctx)) });
    }
    // The front-page search: a plain description of what is wanted, answered
    // with models ranked by name, category and what people say, plus the
    // outside sources collapsed underneath, unless they are to be asked
    // for afterwards (elsewhere=later).
    if (req.method === "GET" && url.pathname === "/api/find") {
      const q = url.searchParams.get("q") ?? "";
      if (q.length > MAX_QUERY) return send(res, 400, { error: "That is too long to search for: say it in fewer words." });
      if (!q.trim()) return send(res, 400, { error: "Say what you are looking for" });
      if (shutAsk(q, ctx)) return send(res, 403, { error: ADULT_ASK });
      const started = Date.now();
      const later = url.searchParams.get("elsewhere") === "later";
      const index = readVoices(voicesFile);
      const scan = readScan(scanFile) ?? { models: [] };
      const scanned = scan.models.map(withVoice).filter((m) => visible(m, ctx));
      // What came with the search, by kind only ("image,image,code"): the
      // files themselves never leave the browser for a search.
      const attached = (url.searchParams.get("with") ?? "").split(",").map((k) => k.trim()).filter((k) => ATTACH_KINDS.includes(k)).slice(0, 8);
      let intent = null;
      if (intents?.ready()) {
        const who = ctx.user?.id ?? addressOf(req);
        if (!hosted || !tooMany(who, "search", searchLimit)) intent = await intents.read(q, { attachments: attached, capped: hosted });
      }
      intent = intent ?? attachmentIntent(q, attached);
      let hub = [];
      let hubError = null;
      const [hubResult, asked] = await Promise.all([
        hub_().search(q, intent).then((models) => models.map((m) => withSpeed(m, ctx)).map(withVoice).filter((m) => visible(m, ctx))).catch((err) => {
          hubError = err.message;
          return [];
        }),
        later ? { elsewhere: "later" } : elsewhere(q, ctx),
      ]);
      hub = hubResult;
      // Models users report as refusing are left out, always.
      const hideRefusing = true;
      const ranked = rankModels(q, { hub, scanned, picks: PICKS.map((p) => ({ ...p, ...speedOf({ runnerId: p.runner, sizeGb: p.gb, fileName: p.file, machine: machineFor(p.runner, ctx) }) })).filter((p) => visible(p, ctx)), voices: index, hideRefusing, intent });
      // The adult categories are not named to anyone they are shut to.
      if (!adultAccess(ctx)) ranked.intents = ranked.intents.filter((c) => !c.startsWith("nsfw"));
      return send(res, 200, { q, ...ranked, models: ranked.models.slice(0, 60), understood: intent ? { about: intent.about, wants: intent.wants, by: intent.by } : null, attached, hideRefusing, hubError, gathered: Object.keys(index).length, scanned: scan.models.length, took: Date.now() - started, ...asked });
    }
    // What reading searches has cost today, for the site's owner.
    if (req.method === "GET" && url.pathname === "/api/search/spend") {
      if (hosted && !isAdmin(ctx)) return send(res, 404, { error: "Not found" });
      return send(res, 200, intents ? intents.spent() : { off: true });
    }
    if (req.method === "GET" && url.pathname === "/api/search") {
      const q = url.searchParams.get("q") ?? "";
      if (q.length > MAX_QUERY) return send(res, 400, { error: "That is too long to search for: say it in fewer words." });
      if (!q.trim()) return send(res, 400, { error: "Say what you are looking for" });
      if (shutAsk(q, ctx)) return send(res, 403, { error: ADULT_ASK });
      const models = await hub().search(q);
      return send(res, 200, { q, models: models.map((m) => withSpeed(m, ctx)).map(withVoice).filter((m) => visible(m, ctx)) });
    }
    if (req.method === "GET" && url.pathname === "/api/models") {
      const scan = readScan(scanFile) ?? { at: null, models: [] };
      return send(res, 200, { ...scan, models: scan.models.map(withVoice).filter((m) => visible(m, ctx)) });
    }

    // Which models people describe with these words.
    if (req.method === "GET" && url.pathname === "/api/voices/search") {
      const q = url.searchParams.get("q") ?? "";
      if (q.length > MAX_QUERY) return send(res, 400, { error: "That is too long to search for: say it in fewer words." });
      if (shutAsk(q, ctx)) return send(res, 403, { error: ADULT_ASK });
      const index = readVoices(voicesFile);
      const known = [...new Set([...Object.keys(index), ...((readScan(scanFile)?.models ?? []).map((m) => m.id))])];
      // Every outside source is asked at once; one failing is reported, not fatal.
      const started = Date.now();
      const asked = await askSources(q, known, { civitai: true, reddit: true, github: true, hn: true, lemmy: true, youtube: true });
      const shown = adultAccess(ctx) ? null : new Set((readScan(scanFile)?.models ?? []).filter((m) => visible(m, ctx)).map((m) => m.id));
      if (!adultAccess(ctx) && Array.isArray(asked.civitai)) asked.civitai = asked.civitai.filter((i) => !adultListing(i));
      return send(res, 200, { q, hits: searchVoices(index, q).filter((h) => !shown || shown.has(h.id)).slice(0, 100), took: Date.now() - started, ...asked });
    }
    return false;
  };
}
