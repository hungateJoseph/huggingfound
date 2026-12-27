import { GUEST_HOURS } from "../accounts.js";
import { CATEGORIES } from "../categorize.js";
import { mask } from "../envfile.js";
import { MODEL_ID_RE, readScan } from "../hf.js";
import { json, rawBody, send } from "../http.js";
import { chatServerMachine } from "../machine.js";
import { PICKS } from "../picks.js";
import { TIERS } from "../rent.js";
import { detect, noRunners } from "../runners.js";
import { speedOf, speedTier } from "../speed.js";
import { summarizerModel } from "../summarize.js";
import { readVoices } from "../voices.js";

// The keys a hosted account may keep; everything else is for the local app.
const ACCOUNT_KEYS = new Set(["RUNPOD_API_KEY", "VAST_API_KEY", "RENT_PAY", "CIVITAI_TOKEN", "ANTHROPIC_API_KEY", "RUNPOD_IDLE_MINUTES", "RUNPOD_MAX_SPEND", "RUNPOD_PRESENCE_MINUTES", "HIDDEN_MODELS", "RUNPOD_REGISTRY_AUTH", "RUNPOD_SLOW_DCS", "RUNPOD_COMMUNITY", "HF_TOKEN"]);

// Models a person has hidden from search and Browse: ids, comma-separated.
const hiddenList = (raw) => String(raw ?? "").split(",").map((x) => x.trim()).filter((x) => MODEL_ID_RE.test(x));

function tildify(p) {
  const home = process.env.HOME || process.env.USERPROFILE || "";
  return home && p.startsWith(home) ? "~" + p.slice(home.length) : p;
}

// What the page starts from, and the settings a person saves.
export function stateRoutes({ accounts, addressOf, adultAccess, chatServer, claudeReady, creditContact, details, devCode, envFile, fetchImpl, fullAccess, hosted, imageAgent, isAdmin, lastRefreshed, machine, machineFor, managed, payments, refreshHours, rentedChat, scanFile, siteOrigin, voicesFile, writtenSummaries, tooMany }) {
  function voicesMeta() {
    const index = readVoices(voicesFile);
    const ids = Object.keys(index);
    const latest = ids.map((id) => index[id].at).sort().pop() ?? null;
    return { count: ids.length, at: latest };
  }

  // One line of what a browser said the script rule would have stopped,
  // with nothing in it that could pass for a line of its own.
  const plain = (v) => String(v ?? "").replace(/[^\x20-\x7e]/g, "?").slice(0, 200);

  return async function state(req, res, url, ctx) {
    // What a browser reports of the script rule (http.js): written to the
    // log and nothing else, a few an hour from one address, and answered
    // the same whatever was sent.
    if (req.method === "POST" && url.pathname === "/api/csp-report") {
      const sent = await rawBody(req, 8 * 1024).catch(() => "");
      if (sent && !tooMany(addressOf(req), "csp-report", 20)) {
        let report = {};
        try {
          const read = JSON.parse(sent);
          report = read["csp-report"] ?? (Array.isArray(read) ? read[0]?.body : read) ?? {};
        } catch {
          // not a report
        }
        const what = report["effective-directive"] ?? report["violated-directive"] ?? report.effectiveDirective;
        if (what) console.log(`csp-report  ${plain(what)}  stopped ${plain(report["blocked-uri"] ?? report.blockedURL)}  on ${plain(report["document-uri"] ?? report.documentURL)}  at ${plain(report["source-file"] ?? report.sourceFile)}:${plain(report["line-number"] ?? report.lineNumber)}`);
      }
      res.writeHead(204, { "Cache-Control": "no-store" });
      return res.end();
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const saved = ctx.settings();
      const remote = chatServer(ctx);
      return send(res, 200, {
        machine,
        hosted,
        // Who is signed in on the hosted site, and whether anyone can.
        user: ctx.user ? { email: ctx.user.email, name: ctx.user.name, picture: ctx.user.picture, guest: ctx.user.guest, expiresAt: ctx.user.expiresAt ?? null, admin: isAdmin(ctx), password: Boolean(ctx.user.password), setAside: Boolean(ctx.user.setAside) } : null,
        // Whether video models and LoRAs are on show for this visitor, and whether adult models are (the owner only).
        access: { full: fullAccess(ctx), adult: adultAccess(ctx) },
        auth: hosted ? { google: accounts.googleClientId() || "", ready: true, guestHours: GUEST_HOURS } : null,
        refresh: hosted ? { hours: refreshHours, last: lastRefreshed() } : null,
        categories: adultAccess(ctx) ? CATEGORIES : CATEGORIES.filter((c) => !c.id.startsWith("nsfw")),
        // On the hosted site the runners are the rented machine's, if any.
        runners: hosted ? (remote ? await detect(fetchImpl, remote) : noRunners()) : await detect(fetchImpl, remote),
        token: saved.HF_TOKEN ? mask(saved.HF_TOKEN) : "",
        imageServer: saved.IMAGE_SERVER || "",
        // `direct` tells the page to talk to the machine itself, so what is
        // said to a model never passes through this server.
        chatServer: remote ? { url: remote, agent: imageAgent(ctx) || null, gpuGb: chatServerMachine(remote, saved.OLLAMA_SERVER_GB).gpuGb, comfortableGb: chatServerMachine(remote, saved.OLLAMA_SERVER_GB).comfortableGb, rented: rentedChat(ctx), direct: hosted } : null,
        // The site's own address, for the page to name when a machine rented for it refuses another.
        siteOrigin: hosted ? siteOrigin || "" : "",
        runpodKey: saved.RUNPOD_API_KEY ? mask(saved.RUNPOD_API_KEY) : "",
        vastKey: saved.VAST_API_KEY ? mask(saved.VAST_API_KEY) : "",
        // Renting on credit, when the site offers it: what this person has and may do.
        // `pay` is set where the person has a key of their own as well: which of the two pays.
        credit: managed ? { ...managed.summary(ctx.user), ...payments(ctx), contact: creditContact, pay: ctx.rental?.payChoice() ?? null } : null,
        civitaiToken: saved.CIVITAI_TOKEN ? mask(saved.CIVITAI_TOKEN) : "",
        registryAuth: saved.RUNPOD_REGISTRY_AUTH || "",
        rental: ctx.rental ? ctx.rental.cached() : hosted ? null : { rented: false },
        rentTiers: TIERS,
        // The two safeguards every rental has, for the page to say so before renting.
        idleMinutes: ctx.rental ? ctx.rental.idleMinutes() : 30,
        // Whether the idle time was set by hand; unset, it depends on the machine's price.
        idleSet: saved.RUNPOD_IDLE_MINUTES !== undefined && saved.RUNPOD_IDLE_MINUTES !== "",
        // Minutes without a click or key before the page asks whether anyone is there; short by default.
        presenceMinutes: Number(saved.RUNPOD_PRESENCE_MINUTES) > 0 ? Number(saved.RUNPOD_PRESENCE_MINUTES) : 30,
        maxSpend: ctx.rental ? ctx.rental.maxSpend() : 50,
        hidden: hiddenList(saved.HIDDEN_MODELS),
        stopOnQuit: !hosted && saved.RUNPOD_STOP_ON_QUIT !== "0",
        redditApp: saved.REDDIT_CLIENT_ID ? mask(saved.REDDIT_CLIENT_ID) : "",
        githubToken: saved.GITHUB_TOKEN ? mask(saved.GITHUB_TOKEN) : "",
        youtubeKey: saved.YOUTUBE_API_KEY ? mask(saved.YOUTUBE_API_KEY) : "",
        claudeKey: saved.ANTHROPIC_API_KEY ? mask(saved.ANTHROPIC_API_KEY) : "",
        claudeReady: hosted ? Boolean(saved.ANTHROPIC_API_KEY) : claudeReady(),
        // The hosted site checks with a visitor's own key (saved to their account or typed in), or the owner's dev code when one is set.
        claudeHosted: hosted ? { devCode: Boolean(devCode), saved: Boolean(saved.ANTHROPIC_API_KEY) } : null,
        envFile: tildify(envFile),
        scan: readScan(scanFile, { meta: true }),
        voices: voicesMeta(),
        summarizer: writtenSummaries ? await summarizerModel(fetchImpl) : null,
        picks: PICKS.map((p) => ({ ...p, ...speedOf({ runnerId: p.runner, sizeGb: p.gb, fileName: p.file, machine: machineFor(p.runner, ctx) }) })),
        speedTier: speedTier(machine),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/settings") {
      if (hosted && !ctx.user) return send(res, 401, { error: "Enter a key as a guest, or sign in, before saving settings here." });
      const body = await json(req);
      const updates = {};
      if (hosted) {
        const stray = Object.keys(body).find((k) => !ACCOUNT_KEYS.has(k));
        if (stray) return send(res, 400, { error: `${stray} is a setting of the app on your own computer, not of this site.` });
      }
      if ("HF_TOKEN" in body) {
        if (typeof body.HF_TOKEN !== "string") return send(res, 400, { error: "HF_TOKEN must be a string" });
        updates.HF_TOKEN = body.HF_TOKEN.trim();
      }
      for (const [key, pattern, what] of [["GITHUB_TOKEN", /^[\w-]{20,255}$/, "a GitHub token"], ["YOUTUBE_API_KEY", /^[\w-]{20,80}$/, "a YouTube API key"], ["ANTHROPIC_API_KEY", /^sk-ant-[\w-]{20,300}$/, "an Anthropic API key (they start with sk-ant-)"], ["RUNPOD_API_KEY", /^[\w-]{20,200}$/, "a RunPod API key"], ["VAST_API_KEY", /^[\w-]{20,200}$/, "a Vast.ai API key"], ["CIVITAI_TOKEN", /^[\w-]{20,200}$/, "a Civitai API key"]]) {
        if (key in body) {
          if (typeof body[key] !== "string") return send(res, 400, { error: `${key} must be a string` });
          const value = body[key].trim();
          if (value && !pattern.test(value)) return send(res, 400, { error: `That does not look like ${what}` });
          updates[key] = value;
        }
      }
      if ("REDDIT_CLIENT_ID" in body) {
        if (typeof body.REDDIT_CLIENT_ID !== "string") return send(res, 400, { error: "REDDIT_CLIENT_ID must be a string" });
        const value = body.REDDIT_CLIENT_ID.trim();
        if (value && !/^[\w-]{10,40}$/.test(value)) return send(res, 400, { error: "That does not look like a Reddit app id" });
        updates.REDDIT_CLIENT_ID = value;
      }
      if ("OLLAMA_SERVER" in body) {
        if (typeof body.OLLAMA_SERVER !== "string") return send(res, 400, { error: "OLLAMA_SERVER must be a string" });
        const value = body.OLLAMA_SERVER.trim().replace(/\/+$/, "");
        if (value && !/^https?:\/\/[\w.\-:[\]]+(\/[\w./-]*)?$/.test(value)) return send(res, 400, { error: "The chat server must be an http or https address" });
        updates.OLLAMA_SERVER = value;
        const gb = Number(body.OLLAMA_SERVER_GB);
        if (value && !(gb >= 1 && gb <= 2000)) return send(res, 400, { error: "Say how much GPU memory the server has, in GB" });
        updates.OLLAMA_SERVER_GB = value ? String(Math.round(gb)) : "";
      }
      // Which pays for a rented GPU where there is a key of one's own and credit both.
      if ("RENT_PAY" in body) {
        if (!["own", "credit", ""].includes(body.RENT_PAY)) return send(res, 400, { error: "RENT_PAY is \"own\", \"credit\" or empty" });
        updates.RENT_PAY = body.RENT_PAY;
      }
      if ("RUNPOD_IDLE_MINUTES" in body) {
        const minutes = Number(body.RUNPOD_IDLE_MINUTES);
        if (!(Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440)) return send(res, 400, { error: "The idle time must be a whole number of minutes, 0 to 1440; 0 never stops the machine" });
        updates.RUNPOD_IDLE_MINUTES = String(minutes);
      }
      if ("RUNPOD_PRESENCE_MINUTES" in body) {
        const minutes = Number(body.RUNPOD_PRESENCE_MINUTES);
        if (!(Number.isFinite(minutes) && minutes >= 0.1 && minutes <= 240)) return send(res, 400, { error: "The still-there check must be between 1 and 240 minutes" });
        updates.RUNPOD_PRESENCE_MINUTES = String(minutes);
      }
      if ("RUNPOD_MAX_SPEND" in body) {
        const dollars = Number(body.RUNPOD_MAX_SPEND);
        if (!(Number.isFinite(dollars) && dollars >= 0 && dollars <= 10000)) return send(res, 400, { error: "The spend cap must be a number of dollars, 0 to 10000; 0 removes the cap" });
        updates.RUNPOD_MAX_SPEND = String(Math.round(dollars * 100) / 100);
      }
      if ("RUNPOD_STOP_ON_QUIT" in body) updates.RUNPOD_STOP_ON_QUIT = body.RUNPOD_STOP_ON_QUIT ? "" : "0";
      // RunPod's Community Cloud asked as well as the Secure Cloud: on or off.
      if ("RUNPOD_COMMUNITY" in body) updates.RUNPOD_COMMUNITY = body.RUNPOD_COMMUNITY ? "1" : "";
      if ("RUNPOD_REGISTRY_AUTH" in body) {
        const value = String(body.RUNPOD_REGISTRY_AUTH ?? "").trim();
        if (value && !/^[\w-]{1,120}$/.test(value)) return send(res, 400, { error: "That does not look like a RunPod registry credential id" });
        updates.RUNPOD_REGISTRY_AUTH = value;
      }
      // Data centres to place the next rent away from, for a day each:
      // RunPod's ids, with the time each was noted ("EUR-IS-4@<ms>"), or
      // bare ids, taken as noted now; empty clears the list.
      if ("RUNPOD_SLOW_DCS" in body) {
        const items = String(body.RUNPOD_SLOW_DCS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        if (!items.every((s) => /^[A-Z]{2,3}-[A-Z]{2,4}-\d{1,2}(@\d{13})?$/.test(s))) return send(res, 400, { error: "Data centres are RunPod ids such as EUR-IS-4, comma-separated" });
        updates.RUNPOD_SLOW_DCS = items.map((s) => (s.includes("@") ? s : `${s}@${Date.now()}`)).join(",");
      }
      if ("HIDDEN_MODELS" in body) {
        const ids = Array.isArray(body.HIDDEN_MODELS) ? body.HIDDEN_MODELS : String(body.HIDDEN_MODELS ?? "").split(",");
        const clean = [...new Set(ids.map((x) => String(x).trim()).filter(Boolean))];
        if (clean.some((x) => !MODEL_ID_RE.test(x))) return send(res, 400, { error: "Hidden models must be repository ids like owner/name" });
        if (clean.length > 1000) return send(res, 400, { error: "That is more hidden models than can be kept" });
        updates.HIDDEN_MODELS = clean.join(",");
      }
      if ("IMAGE_SERVER" in body) {
        if (typeof body.IMAGE_SERVER !== "string") return send(res, 400, { error: "IMAGE_SERVER must be a string" });
        const value = body.IMAGE_SERVER.trim().replace(/\/+$/, "");
        if (value && !/^https?:\/\/[\w.\-:[\]]+(\/[\w./-]*)?$/.test(value)) return send(res, 400, { error: "IMAGE_SERVER must be an http or https address" });
        updates.IMAGE_SERVER = value;
      }
      if (!Object.keys(updates).length) return send(res, 400, { error: "Nothing to save" });
      ctx.save(updates);
      // A new token can change what the Hub is willing to show.
      details.clear();
      return send(res, 200, { ok: true });
    }
    return false;
  };
}
