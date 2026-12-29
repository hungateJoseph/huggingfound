import crypto from "node:crypto";
import { isAdult } from "../categorize.js";
import { readScan } from "../hf.js";
import { json, send } from "../http.js";
import { PICKS } from "../picks.js";
import { kindOf } from "../quality.js";
import { settingsAdvice, wantedSettings } from "../settings.js";
import { cleanSummary, collectVoices, SAID_MIN, saidLine, saidMaterial, summarize, summarizerModel } from "../summarize.js";
import { gatherVoices, isFresh, readVoices, writeVoices } from "../voices.js";

// What people say about one model, and the settings they recommend for it.
export function voicesRoutes({ adultAccess, adultFor, adultListing, civitai, fetchImpl, gatherAll, github, hn, hosted, hub, isAdmin, lemmy, NOT_HERE, reddit, scanFile, voicesFile, writerKey, writtenSummaries, youtube }) {
  // Who may hand in the sentences that sum up a model's reviews: anyone on
  // their own copy; on the hosted site its owner, or the owner's computer
  // showing the writer's key (HF_WRITER_KEY), which the site and that
  // computer both hold. Without a key set, the header opens nothing.
  const sameKey = (given) => Boolean(writerKey) && crypto.timingSafeEqual(crypto.createHash("sha256").update(String(given)).digest(), crypto.createHash("sha256").update(writerKey).digest());
  function writer(req, ctx) {
    if (!hosted || isAdmin(ctx)) return true;
    // The key is long and random, so guessing at it is not held back by a
    // count: a count here once shut out the right key partway through a run.
    return sameKey(String(req.headers["x-writer-key"] ?? ""));
  }
  const webOf = (entry) => (isFresh(entry.web) ? entry.web.data : null);

  // The same sources asked about one model by name, plus the prompts people
  // post on Civitai under its best-matching page.
  async function askSourcesForModel(id, wantImages) {
    const out = { civitai: [], civitaiError: null, civitaiPrompts: [], reddit: [], redditError: null, github: [], githubError: null, hn: [], hnError: null, lemmy: [], lemmyError: null, youtube: [], youtubeError: null };
    const jobs = [
      ["civitai", wantImages ? civitai.forModel(id) : Promise.resolve([])],
      ["reddit", reddit().configured() ? reddit().forModel(id) : Promise.resolve([])],
      ["github", github().forModel(id)],
      ["hn", hn.forModel(id)],
      ["lemmy", lemmy.forModel(id)],
      ["youtube", youtube().configured() ? youtube().forModel(id) : Promise.resolve([])],
    ];
    const settled = await Promise.allSettled(jobs.map(([, p]) => p));
    jobs.forEach(([k], i) => {
      if (settled[i].status === "fulfilled") out[k] = settled[i].value;
      else out[`${k}Error`] = settled[i].reason.message;
    });
    const top = out.civitai[0];
    if (top?.versionIds?.length) {
      try {
        out.civitaiPrompts = await civitai.images(top.versionIds[0]);
      } catch (err) {
        out.civitaiError = err.message;
      }
    }
    return out;
  }

  // What kind of model an id is (text, images, video, speech...), from the
  // scan or the curated picks; null when neither knows it.
  function kindFor(id) {
    const m = (readScan(scanFile)?.models ?? []).find((x) => x.id === id) ?? PICKS.find((x) => x.id === id);
    return m ? kindOf(m) : null;
  }

  return async function voices(req, res, url, ctx) {
    // Gathers what people say about every model in the scan (and any
    // search results the page asks for), a card and a discussion list each.
    if (req.method === "POST" && url.pathname === "/api/voices/gather") {
      const body = await json(req);
      const scan = readScan(scanFile) ?? { models: [] };
      const ids = [...new Set([...scan.models.map((m) => m.id), ...(Array.isArray(body.ids) ? body.ids.filter((id) => /^[\w.-]+\/[\w.-]+$/.test(String(id))) : [])])];
      const run = gatherAll(ids);
      return send(res, 200, { id: run.id, todo: run.todo, total: run.total });
    }

    // Off-Hub voices for one model: its Civitai page and Reddit posts, cached for a week.
    if (req.method === "GET" && url.pathname === "/api/voices/web") {
      const id = url.searchParams.get("id") ?? "";
      if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
      if (await adultFor(ctx, id)) return send(res, 403, { error: NOT_HERE });
      const index = readVoices(voicesFile);
      const entry = index[id] ?? { at: null, card: "", discussions: [] };
      const wantImages = url.searchParams.get("images") === "1";
      let out;
      if (isFresh(entry.web) && entry.web.data.version === 2) {
        out = { id, ...entry.web.data, cached: true };
      } else {
        const started = Date.now();
        out = { id, ...(await askSourcesForModel(id, wantImages)), took: Date.now() - started };
        // Cache only when every source answered; an error is asked again next time.
        const errors = ["civitaiError", "redditError", "githubError", "hnError", "lemmyError", "youtubeError"].filter((k) => out[k]);
        if (!errors.length) {
          index[id] = { ...entry, web: { at: new Date().toISOString(), data: { ...out, version: 2 } } };
          writeVoices(index, voicesFile);
        }
      }
      out.redditConfigured = reddit().configured();
      out.youtubeConfigured = youtube().configured();
      // What is kept is whole; what is shown leaves out Civitai's adult pages and pictures.
      if (!adultAccess(ctx)) out = { ...out, civitai: (out.civitai ?? []).filter((i) => !adultListing(i)), civitaiPrompts: (out.civitaiPrompts ?? []).filter((i) => !i.nsfw) };
      return send(res, 200, out);
    }
    // The settings people suggest that HuggingFound has no control for, across
    // every gathered model, the most asked-for first: what to build next.
    if (req.method === "GET" && url.pathname === "/api/settings/wanted") {
      const index = readVoices(voicesFile);
      const kinds = new Map([...(readScan(scanFile)?.models ?? []), ...PICKS].map((m) => [m.id, kindOf(m)]));
      const entries = Object.entries(index).map(([id, e]) => ({ id, kind: kinds.get(id) ?? null, settings: e.summary?.settings ?? settingsAdvice(collectVoices(e, isFresh(e.web) ? e.web.data : null)) }));
      return send(res, 200, { models: entries.length, wanted: wantedSettings(entries) });
    }
    // The full picture for one model: card excerpt and discussions with their first comments.
    if (req.method === "GET" && url.pathname === "/api/voices") {
      const id = url.searchParams.get("id") ?? "";
      if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
      if (await adultFor(ctx, id)) return send(res, 403, { error: NOT_HERE });
      const index = readVoices(voicesFile);
      if (!isFresh(index[id])) {
        index[id] = { ...(await gatherVoices(hub(), id)), ...(index[id]?.said ? { said: index[id].said } : {}) };
        writeVoices(index, voicesFile);
      }
      const entry = index[id];
      const h = hub();
      const threads = await Promise.all(entry.discussions.slice(0, 6).map((d) => h.discussion(id, d.num).catch(() => null)));
      const discussions = entry.discussions.map((d) => ({ ...d, url: `https://huggingface.co/${id}/discussions/${d.num}`, comments_text: threads.find((t) => t?.num === d.num)?.comments?.slice(0, 3) ?? [] }));
      // With the comments in hand the summary can be better than the one from titles alone.
      const withComments = { ...entry, name: id.split("/").pop(), discussions };
      const summary = await summarize(withComments, isFresh(entry.web) ? entry.web.data : null, { model: writtenSummaries ? await summarizerModel(fetchImpl) : null, fetchImpl });
      index[id] = { ...entry, summary };
      writeVoices(index, voicesFile);
      return send(res, 200, { id, card: entry.card, gatheredAt: entry.at, discussions, summary: cleanSummary(summary, kindFor(id)), said: entry.said?.line || null });
    }
    // The models whose reviews have no sentence yet, or have more comments
    // than the sentence was written from, with those comments to read.
    // Adult models are left out: their comments are not sent anywhere.
    if (req.method === "GET" && url.pathname === "/api/voices/unsaid") {
      if (!writer(req, ctx)) return send(res, 404, { error: "Not found" });
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit")) || 20));
      const index = readVoices(voicesFile);
      const adult = new Set((readScan(scanFile)?.models ?? []).filter((m) => m.adult).map((m) => m.id));
      const waiting = [];
      for (const [id, entry] of Object.entries(index)) {
        if (adult.has(id) || isAdult({ id })) continue;
        const material = saidMaterial(entry, webOf(entry));
        if (material.sources < SAID_MIN || entry.said?.sources === material.sources) continue;
        waiting.push({ id, name: id.split("/").pop(), ...material });
      }
      return send(res, 200, { models: waiting.slice(0, limit), left: waiting.length });
    }
    // The sentences handed in, by model. One that does not pass the check
    // is kept as empty, so the same comments are not asked about again.
    if (req.method === "POST" && url.pathname === "/api/voices/said") {
      if (!writer(req, ctx)) return send(res, 404, { error: "Not found" });
      const body = await json(req);
      const given = body.said && typeof body.said === "object" ? Object.entries(body.said).slice(0, 50) : [];
      const index = readVoices(voicesFile);
      let saved = 0;
      for (const [id, line] of given) {
        const entry = Object.hasOwn(index, id) ? index[id] : null;
        if (!entry) continue;
        entry.said = { line: saidLine(line), sources: saidMaterial(entry, webOf(entry)).sources, at: new Date().toISOString() };
        saved++;
      }
      if (saved) writeVoices(index, voicesFile);
      return send(res, 200, { saved });
    }
    return false;
  };
}
