import { MODEL_ID_RE } from "../hf.js";
import { json, send, stream } from "../http.js";
import { cancelRun, clearOutputs, describeImageServer, getRun, listRuns, ollamaUrl, pullAddonOnAgent, pullChatSplitOnAgent, pullImageFolderOnAgent, pullImageOnAgent, pullImageRepoOnAgent, pullOnChatServer, removeAgentAddon, removeAgentModel, removeFile, removeFolder, removeOllamaModel, startRun, stepKey, stopImageServer, storage } from "../runners.js";

// Steps: starting one, following its output, stopping it, and removing what it downloaded.
export function runRoutes({ chatServer, civitaiTokenFor, env, fetchImpl, hosted, hubBase, imageAgent, machine, machineAsk, noRoom, rentedChat, shutDownload, stopWhenDone, tokenFor }) {
  // Starts the rented machine again when a step needs it and it has stopped.
  // True when it was started, false when it was running already or is not
  // this account's rental, and the error when RunPod would not start it.
  async function restartForStep(ctx, agent) {
    if (!ctx.rental?.owns(agent)) return false;
    const status = await ctx.rental.status({ probe: false }).catch(() => null);
    if (!status?.rented || status.status !== "EXITED") return false;
    try {
      await ctx.rental.start();
      return true;
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  // Asks the chat server to load a model into memory and keep it there, so
  // the first message after a download answers at once. Best effort.
  async function warm(name, remote) {
    try {
      await fetchImpl(`${ollamaUrl(remote)}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: name, keep_alive: "1h" }), signal: AbortSignal.timeout(90000) });
    } catch {
      // the model loads on the first message instead
    }
  }

  return async function runs(req, res, url, ctx) {
    // A download may be asked, while it runs, to stop the machine when it is
    // over: the money stops the moment the work does, whether or not the page
    // is still open.
    if (req.method === "POST" && url.pathname.startsWith("/api/runs/") && url.pathname.endsWith("/stop-after")) {
      const id = url.pathname.slice("/api/runs/".length, -"/stop-after".length);
      const run = getRun(id);
      if (!run || (hosted && run.owner !== ctx.user?.id)) return send(res, 404, { error: "No such run" });
      const body = await json(req).catch(() => ({}));
      stopWhenDone(ctx, run, body.on !== false);
      return send(res, 200, { ok: true, stopAfter: Boolean(run.stopAfter) });
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/runs/") && url.pathname.endsWith("/cancel")) {
      const id = url.pathname.slice("/api/runs/".length, -"/cancel".length);
      if (hosted && getRun(id)?.owner !== ctx.user?.id) return send(res, 404, { error: "No such run" });
      return cancelRun(id) ? send(res, 200, { ok: true }) : send(res, 404, { error: "No such run" });
    }

    // Every download or run of this person's: what is going now, and what
    // finished in the last minutes, each with the model it was for.
    if (req.method === "GET" && url.pathname === "/api/runs") {
      return send(res, 200, { runs: listRuns(ctx.user?.id ?? null) });
    }
    if (req.method === "GET" && url.pathname === "/api/storage") {
      return send(res, 200, await storage(fetchImpl, chatServer(ctx)));
    }
    if (req.method === "POST" && url.pathname === "/api/remove") {
      const body = await json(req);
      // On the hosted site the only thing to remove is a model on the rented machine.
      if (hosted && !((body.kind === "ollama" && chatServer(ctx)) || (["gpu-file", "gpu-addon"].includes(body.kind) && imageAgent(ctx)))) return send(res, 403, { error: "Only models on your rented GPU can be removed from here." });
      try {
        if (body.kind === "file") removeFile(body.repo, body.file);
        else if (body.kind === "folder") removeFolder(body.repo);
        else if (body.kind === "ollama") await removeOllamaModel(body.name, fetchImpl, chatServer(ctx));
        else if (body.kind === "gpu-file") await removeAgentModel(body.repo, body.file, fetchImpl, imageAgent(ctx));
        else if (body.kind === "gpu-addon") await removeAgentAddon(body.repo, body.file, fetchImpl, imageAgent(ctx));
        else if (body.kind === "outputs") clearOutputs();
        else return send(res, 400, { error: "kind must be file, folder, ollama, gpu-file or outputs" });
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      return send(res, 200, hosted ? { ok: true } : await storage(fetchImpl, chatServer(ctx)));
    }

    // Whether the chat server answers, and what it holds.
    if (req.method === "GET" && url.pathname === "/api/chat-server") {
      const configured = chatServer(ctx);
      if (!configured) return send(res, 200, { configured: "", ok: false });
      try {
        const [version, tags] = await Promise.all([
          fetchImpl(`${configured}/api/version`, { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
          fetchImpl(`${configured}/api/tags`, { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
        ]);
        return send(res, 200, { configured, ok: true, version: version.version ?? "", models: (tags.models ?? []).length });
      } catch (err) {
        return send(res, 200, { configured, ok: false, error: err.name === "TimeoutError" ? "no answer" : err.message });
      }
    }
    if (req.method === "GET" && url.pathname === "/api/image-server") {
      const configured = env().IMAGE_SERVER;
      if (!configured) return send(res, 200, { configured: "", ok: false });
      try {
        return send(res, 200, { configured, ok: true, ...(await describeImageServer(configured, fetchImpl)) });
      } catch (err) {
        return send(res, 200, { configured, ok: false, error: err.message });
      }
    }
    if (req.method === "POST" && url.pathname === "/api/unload") {
      stopImageServer();
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/run") {
      const body = await json(req);
      // What a run is for, so a list of runs can name the model and the plan
      // can find the step again.
      const tag = (run) => {
        run.key = stepKey(String(body.kind ?? ""), body.args ?? {});
        run.model = /^[\w.-]+\/[\w.-]+$/.test(String(body.model ?? "")) ? String(body.model) : null;
        run.title = String(body.title ?? "").slice(0, 200) || null;
        return run;
      };
      try {
        const args = { ...(body.args ?? {}) };
        const remote = chatServer(ctx);
        const agent = imageAgent(ctx);
        // The page says where a step belongs; a rented machine is the
        // default while there is one, this computer otherwise.
        const where = body.where || (remote || agent ? "rented" : "local");
        const agentKinds = ["pull-image-model", "pull-image-folder", "pull-image-repo", "pull-addon", "pull-chat-split"];
        if (hosted && !(where === "rented" && ((remote && body.kind === "pull-model") || (agent && agentKinds.includes(body.kind))))) return send(res, 403, { error: "On this site the only step that runs is a download onto your rented GPU. Everything else runs in HuggingFound on your own computer." });
        if (where === "rented" && agentKinds.includes(body.kind)) {
          if (!agent) return send(res, 400, { error: "No GPU is rented. Rent one in Settings, or run the model on this computer." });
          if (!MODEL_ID_RE.test(String(args.repo ?? ""))) return send(res, 400, { error: "Bad model id" });
          const shut = await shutDownload(ctx, String(body.kind), args);
          if (shut) return send(res, shut.status, { error: shut.error });
          // The same step started twice is one download.
          const going = listRuns(ctx.user?.id ?? null).find((r) => r.status === "running" && r.key === stepKey(String(body.kind ?? ""), args));
          if (going) {
            if (body.stopAfter) stopWhenDone(ctx, getRun(going.id));
            return send(res, 200, { id: going.id, attached: true });
          }
          // A machine that stopped (its idle timer, the daily cap, a Stop) is
          // started again by the step that needs it; the files on its disk
          // are kept, and the download goes on from them.
          const restarted = await restartForStep(ctx, agent);
          if (restarted instanceof Error) return send(res, restarted.status ?? 503, { error: restarted.message, ...(restarted.noGpu ? { noGpu: true } : {}) });
          const machine = machineAsk(ctx, agent);
          const release = ctx.rental?.hold() ?? (() => {});
          const owner = ctx.user?.id ?? null;
          const token = tokenFor(ctx);
          const run = body.kind === "pull-image-folder"
            ? pullImageFolderOnAgent(String(args.repo ?? ""), args.files, String(args.into ?? ""), fetchImpl, agent, { owner, token, machine, restarted })
            : body.kind === "pull-image-repo"
              ? pullImageRepoOnAgent(String(args.repo ?? ""), args.files, fetchImpl, agent, { owner, token, gb: Number(args.gb) || 0, machine, restarted })
            : body.kind === "pull-chat-split"
              ? pullChatSplitOnAgent(String(args.repo ?? ""), args.files, fetchImpl, agent, { owner, token, gb: Number(args.gb) || 0, machine, restarted, table: typeof args.table === "string" ? args.table : "" })
            : body.kind === "pull-addon"
              ? pullAddonOnAgent(String(args.repo ?? ""), args.files, fetchImpl, agent, { owner, token, machine, restarted, sources: args.sources ?? null, civitaiToken: civitaiTokenFor(ctx) })
              : pullImageOnAgent(String(args.repo ?? ""), String(args.file ?? ""), fetchImpl, agent, { owner, token, machine, restarted });
          run.finished.then(release);
          if (body.stopAfter) stopWhenDone(ctx, run);
          return send(res, 200, { id: tag(run).id });
        }
        // The remote address comes from settings, never from the page.
        if (body.kind === "generate-image") {
          const imageRemote = env().IMAGE_SERVER;
          if (imageRemote) args.remote = imageRemote;
          else delete args.remote;
        }
        if (where === "rented" && !remote) return send(res, 400, { error: "No GPU is rented. Rent one in Settings, or run the model on this computer." });
        if (where === "rented" && ["install-ollama", "start-ollama", "create-model"].includes(body.kind)) return send(res, 400, { error: "Chat models run on the chat server from Settings; this step is for running them on this computer." });
        if (where === "rented" && body.kind === "pull-model") {
          // Ollama starts a pull whatever the disk holds and fails when it
          // is full, so the room is weighed here first, as it stands now.
          const gb = Number(args.gb) || 0;
          const named = String(body.model ?? "").split("/").pop() || String(args.name ?? "");
          const weigh = async () => (rentedChat(ctx) ? await noRoom(ctx, agent, named, gb, { key: stepKey("pull-model", args) }) : null);
          const full = await weigh();
          if (full) return send(res, 409, { error: full.reason, needsDisk: true, growTo: full.growTo });
          // A download keeps a rented machine awake, and the model is loaded
          // into the GPU afterwards so the first message is not the slow one.
          const release = ctx.rental?.hold() ?? (() => {});
          // Weighed again by the run itself once the machine answers: one
          // that was stopped or starting could not say what it holds.
          const run = pullOnChatServer(String(args.name ?? ""), fetchImpl, remote, { owner: ctx.user?.id ?? null, gb, room: async () => (await weigh())?.reason ?? null });
          run.finished.then((status) => {
            release();
            if (status === "done" && rentedChat(ctx) && !run.stopAfter) warm(String(args.name ?? ""), remote);
          });
          if (body.stopAfter) stopWhenDone(ctx, run);
          return send(res, 200, { id: tag(run).id });
        }
        const run = startRun(String(body.kind ?? ""), args, machine, { token: env().HF_TOKEN, fetchImpl, hubBase, owner: ctx.user?.id ?? null });
        return send(res, 200, { id: tag(run).id });
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/runs/")) {
      const run = getRun(url.pathname.slice("/api/runs/".length));
      // A run's log is its owner's; on the hosted site nobody else may follow it.
      if (!run || (hosted && run.owner !== ctx.user?.id)) return send(res, 404, { error: "No such run" });
      return stream(res, run);
    }
    return false;
  };
}
