import { SPLIT_RE, quantTag } from "../hf.js";
import { BadRequest, json, send } from "../http.js";
import { toUsd } from "../ledger.js";
import { RentError, TIERS } from "../rent.js";
import { agentAddons, listRuns, removeAgentAddon, removeAgentModel, removeOllamaModel } from "../runners.js";
import { VastError } from "../vast.js";

// Renting a GPU and looking after the machine.
export function rentRoutes({ accountBusy, chatServer, fetchImpl, hosted, imageAgent, managed, siteOrigin, stock }) {
  // The browser addresses a rented machine must accept, since the page
  // talks to it directly: on the hosted site, the site's configured address
  // and the one this request came through, each with and without "www" (a
  // visitor arrives by either, and Ollama answers 403 to any other); in the
  // app, its own address by name and by number.
  function pageOrigins(req) {
    const here = `${String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0]}://${req.headers.host}`;
    if (!hosted) return [...new Set([here, here.replace("127.0.0.1", "localhost"), here.replace("localhost", "127.0.0.1")])];
    const out = new Set();
    for (const o of [siteOrigin, here].filter(Boolean)) {
      out.add(o);
      const m = /^(https?:\/\/)(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(o);
      if (m && !/^\d+\.\d+\.\d+\.\d+$/.test(m[2])) {
        out.add(`${m[1]}${m[2]}`);
        out.add(`${m[1]}www.${m[2]}`);
      }
    }
    return [...out];
  }

  // The models on the rented machine, named so the page can open each one's
  // window: an Ollama name like hf.co/owner/repo:Q4_K_M is the Hub
  // repository owner/repo; an image file is kept under its repository.
  async function machineModels(ctx) {
    const remote = chatServer(ctx);
    const agent = imageAgent(ctx);
    const out = { chat: [], images: [], chatOk: false, imagesOk: false, loaded: null };
    const ask = async (url, timeout = 4000) => {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeout) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    if (remote) {
      try {
        const [tags, ps] = await Promise.all([ask(`${remote}/api/tags`), ask(`${remote}/api/ps`).catch(() => ({ models: [] }))]);
        const running = new Set((ps.models ?? []).map((m) => m.name));
        out.chat = (tags.models ?? []).map((m) => {
          const hub = /^hf\.co\/([\w.-]+\/[\w.-]+)(?::|$)/.exec(m.name);
          return { name: m.name, id: hub ? hub[1] : null, gb: Math.round(((m.size ?? 0) / 1024 ** 3) * 10) / 10, running: running.has(m.name) };
        });
        out.chatOk = true;
      } catch {
        // not answering
      }
    }
    if (agent) {
      try {
        const [list, health] = await Promise.all([ask(`${agent}/models`), ask(`${agent}/health`).catch(() => ({}))]);
        out.loaded = health.loaded ?? null;
        // A chat model in numbered parts is kept by the agent and run by
        // llama.cpp there: it belongs with the chat models, under the name
        // it is asked for by, and is removed as the agent's file it is.
        const isSplit = (m) => m.engine === "llama" || SPLIT_RE.test(m.file ?? "");
        out.images = (list.models ?? []).filter((m) => !isSplit(m)).map((m) => ({ repo: m.repo, file: m.file, id: m.repo, gb: Math.round((m.gb ?? 0) * 10) / 10, loaded: health.loaded === `${m.repo}/${m.file}` }));
        for (const m of (list.models ?? []).filter(isSplit)) {
          const quant = quantTag(m.file);
          out.chat.push({ name: quant ? `hf.co/${m.repo}:${quant}` : `${m.repo}/${m.file}`, id: m.repo, repo: m.repo, file: m.file, engine: "llama", gb: Math.round((m.gb ?? 0) * 10) / 10, running: health.llama?.file === `${m.repo}/${m.file}` });
        }
        out.chatOk = out.chatOk || list.models?.some(isSplit) || false;
        out.imagesOk = true;
      } catch {
        // not answering
      }
    }
    return out;
  }

  return async function rent(req, res, url, ctx) {
    // Renting a GPU by the hour: what is on offer, what is rented, and
    // starting, stopping and deleting it.
    if (url.pathname === "/api/rent" || url.pathname.startsWith("/api/rent/")) {
      const action = url.pathname.slice("/api/rent".length).replace(/^\//, "");
      const mine = ctx.rental;
      // On credit every stop, start and rent is a call on the site's own
      // account, which all its people share: one account gets so many a minute.
      if (managed && req.method === "POST" && ctx.user && !ctx.user.guest && ["", "stop", "start", "restart", "delete", "grow", "others/delete"].includes(action) && accountBusy(ctx.user.id, "rent", 12, 60e3)) return send(res, 429, { error: "That is a lot of starts and stops in a minute. Try again in a moment." });
      try {
        if (req.method === "GET" && action === "options") {
          const tiers = mine.configured() ? await mine.tiers({ fresh: url.searchParams.get("fresh") === "1" }) : TIERS.map((t) => ({ ...t, gpu: null, pricePerHour: null, available: false }));
          // With each size, what the site has seen of its stock: how long it
          // has been sold out and how long it took to come back before.
          // RunPod's balance beside the sizes: a machine stops the moment it runs out.
          const balance = mine.configured() ? await mine.balance({ fresh: url.searchParams.get("fresh") === "1" }).catch(() => null) : null;
          return send(res, 200, { configured: mine.configured(), providers: mine.providers(), community: mine.usesCommunity(), tiers, stock: stock.summaries(tiers.map((t) => t.gb)), checkedAt: Date.now(), balance });
        }
        if (req.method === "GET" && action === "registries") return send(res, 200, { registries: mine.configured() ? await mine.registries() : [] });
        // The other HuggingFound machines on the RunPod account, each still
        // charging for its disk, and the way to be rid of them.
        if (req.method === "GET" && action === "others") return send(res, 200, { others: await mine.others() });
        if (req.method === "POST" && action === "others/delete") {
          const body = await json(req).catch(() => ({}));
          // No list means every one of them; a list that is not one means nothing, and is refused.
          if (body.ids != null && !Array.isArray(body.ids)) return send(res, 400, { error: "Bad list of machines" });
          const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
          return send(res, 200, { deleted: await mine.removeOthers(ids) });
        }
        // The account's pod bill for the week, GPU time apart from disks.
        if (req.method === "GET" && action === "spend") return send(res, 200, await mine.spend());
        // Everything on the machine right now: chat models (and which are
        // loaded) from Ollama, image models (and the loaded one) from the agent.
        if (req.method === "GET" && action === "models") return send(res, 200, { ...(await machineModels(ctx)), runs: listRuns(ctx.user?.id ?? null) });
        if (req.method === "GET" && action === "") {
          const status = await mine.status();
          const downloading = listRuns(ctx.user?.id ?? null).filter((r) => r.status === "running").length;
          // On credit, what is left comes with the status, so the page's count is to the minute.
          const left = status.managed && managed ? { credit: toUsd(managed.available(ctx.user.id)) } : {};
          return send(res, 200, { ...status, ...left, ...(downloading ? { downloading } : {}) });
        }
        if (req.method === "POST" && action === "") {
          const body = await json(req);
          // The browser talks to the machine itself (chat on the site, pictures
          // everywhere), so Ollama and the agent there must accept requests
          // from this page's address: the site's, or the app's own.
          const origins = pageOrigins(req);
          return send(res, 200, await mine.rent({ gb: body.gb, diskGb: body.diskGb ?? 50, origins, provider: body.provider === "vast" ? "vast" : "runpod" }));
        }
        // A message sent straight from the browser to the machine tells the
        // idle watch the machine is in use; nothing of the message comes here.
        if (req.method === "POST" && action === "touch") {
          mine.touch();
          return send(res, 200, { ok: true });
        }
        // A hidden model leaves the machine too: its chat model, its image
        // files and its add-on files, whichever of them are there.
        if (req.method === "POST" && action === "forget") {
          const body = await json(req);
          const id = String(body.id ?? "");
          if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
          const removed = [];
          const onMachine = await machineModels(ctx);
          const remote = chatServer(ctx);
          const agent = imageAgent(ctx);
          for (const m of onMachine.chat.filter((c) => c.id === id)) {
            try {
              await removeOllamaModel(m.name, fetchImpl, remote);
              removed.push(m.name);
            } catch {
              // gone already, or not answering
            }
          }
          for (const m of onMachine.images.filter((f) => f.repo === id)) {
            try {
              await removeAgentModel(m.repo, m.file, fetchImpl, agent);
              removed.push(`${m.repo}/${m.file}`);
            } catch {
              // gone already
            }
          }
          if (agent) {
            const addons = await agentAddons(agent, fetchImpl).catch(() => []);
            for (const key of addons.filter((k) => k.startsWith(`${id}/`))) {
              try {
                await removeAgentAddon(id, key.slice(id.length + 1), fetchImpl, agent);
                removed.push(key);
              } catch {
                // gone already
              }
            }
          }
          return send(res, 200, { removed });
        }
        if (req.method === "POST" && action === "stop") {
          const body = await json(req).catch(() => ({}));
          return send(res, 200, await mine.stop({ reason: body.reason === "away" ? `away:${Number(body.minutes) || ""}` : body.reason === "done" ? "done" : "" }));
        }
        if (req.method === "POST" && action === "start") return send(res, 200, await mine.start());
        // Rent a size the moment it is free: the site watches RunPod for it,
        // even with this page closed, and rents it at no more than the price set.
        if (req.method === "POST" && action === "watch") {
          const body = await json(req);
          const origins = pageOrigins(req);
          const out = mine.watchFor({ gb: body.gb, diskGb: body.diskGb, maxPricePerHour: body.maxPricePerHour, hours: body.hours, holdMinutes: body.holdMinutes, origins });
          // Checked straight away, not a minute from now.
          await mine.checkWatch().catch(() => null);
          return send(res, 200, { ...out, ...(await mine.status({ probe: false }).catch(() => ({}))) });
        }
        if (req.method === "POST" && action === "unwatch") return send(res, 200, mine.cancelWatch());
        // The same machine, restarted in place: its agent starts afresh, its disk and card stay.
        if (req.method === "POST" && action === "restart") return send(res, 200, await mine.restart());
        // A bigger disk for the same machine, when a model does not fit the one it has.
        if (req.method === "POST" && action === "grow") {
          const body = await json(req);
          return send(res, 200, await mine.grow(Number(body.diskGb)));
        }
        if (req.method === "POST" && action === "delete") return send(res, 200, await mine.remove());
        return send(res, 404, { error: "Not found" });
      } catch (err) {
        return send(res, err instanceof RentError || err instanceof VastError || err instanceof BadRequest ? err.status : 500, { error: err.message, ...(err.noGpu ? { noGpu: true } : {}), ...(err.busy ? { busy: true } : {}), ...(err.credit ? { credit: err.credit } : {}) });
      }
    }
    return false;
  };
}
