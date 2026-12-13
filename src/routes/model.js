import { otherRuntime } from "../card-says.js";
import { chooseFile, markTables } from "../hf.js";
import { send } from "../http.js";
import { chatServerMachine } from "../machine.js";
import { PICKS } from "../picks.js";
import { buildPlan, diskFor } from "../plans.js";
import { otherBuild } from "../other-build.js";
import { isAddon } from "../quality.js";
import { tierFor } from "../rent.js";
import { agentTaskKey, attachAgentTask, describeImageServer, detect, listRuns, noRunners, readTimings, stepKey } from "../runners.js";
import { guessSizeGb } from "../speed.js";

const RUNNER_NAMES = { ollama: "Ollama", whisper: "whisper.cpp", sd: "stable-diffusion.cpp" };

// One model's window: its files, whether it fits, and the steps to run it.
export function modelRoutes({ adultAccess, details, env, fetchImpl, hosted, hub, imageAgent, machine, machineAsk, NOT_HERE, remoteFor, rentedChat, tokenFor, visible, VISITOR_ONLY, withGpu }) {
  // A model published as pieces often has a twin in the folder the
  // diffusers library loads, named with -Diffusers. Looked up once.
  const twins = new Map();

  async function diffusersTwin(model, token) {
    if (model.runner?.id !== "diffusers" || (model.files ?? []).some((f) => f.name === "model_index.json")) return null;
    if (twins.has(model.id)) return twins.get(model.id);
    let found = null;
    for (const suffix of ["-Diffusers", "-diffusers"]) {
      try {
        const m = await hub().model(`${model.id}${suffix}`, { token });
        if (m && !m.gatedBlocked && (m.files ?? []).some((f) => f.name === "model_index.json")) {
          found = { id: m.id, name: m.name };
          break;
        }
      } catch {
        // no such repository
      }
    }
    twins.set(model.id, found);
    return found;
  }

  // For a model whose page says its files will not load: the same
  // publisher's build that should, when there is one. Looked up once and
  // kept with the details; a lookup that failed is tried again next time.
  async function loadsInstead(model, token, ctx) {
    if (model.other === undefined) {
      try {
        const found = await otherBuild(hub(), model, { token });
        if (found && !details.has(found.id)) details.set(found.id, found);
        model.other = found?.id ?? null;
      } catch {
        return {};
      }
    }
    const other = model.other ? details.get(model.other) : null;
    return other && visible(other, ctx) ? { instead: { id: other.id, name: other.name } } : {};
  }

  // The disk a machine rented for this model should have: what the plan
  // asks for, or room for its file with a margin. Every rental made from a
  // model's window takes it, so the disk is never smaller than the model.
  const wantedDisk = (plan, guessGb) => (plan.needsDisk ? plan.growTo : null) ?? (plan.needsGpu ? plan.diskGb : null) ?? diskFor(plan.file?.gb ?? plan.tierGb ?? guessGb);

  // When the chat server is the rented machine, the plan can say whether it
  // is starting or stopped rather than "check the tunnel".
  function withRental(detected, ctx) {
    if (!rentedChat(ctx)) return detected;
    return { ...detected, ollama: { ...detected.ollama, rented: ctx.rental.cached() } };
  }

  // The remote image server from settings, with what it has loaded, or null.
  async function remoteImageServer() {
    const url = env().IMAGE_SERVER;
    if (!url) return null;
    try {
      return { url, ...(await describeImageServer(url, fetchImpl)) };
    } catch {
      return { url, model: null };
    }
  }

  return async function model(req, res, url, ctx) {
    if (req.method === "GET" && url.pathname === "/api/model") {
      const id = url.searchParams.get("id") ?? "";
      if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
      // Gated refusals are not cached: a token added later should get a fresh answer.
      const own = tokenFor(ctx);
      const model = details.get(id) ?? (await hub().model(id, { token: own }));
      // What a person's own token unlocked is not kept for everyone.
      if (!model.gatedBlocked && !(own && model.gated)) details.set(id, model);
      if (!visible(model, ctx)) return send(res, 403, { error: model.adult && !adultAccess(ctx) ? NOT_HERE : VISITOR_ONLY });
      // Curated picks name their runner and file outright, so a repository
      // the tag rules cannot place still gets a plan.
      const pick = PICKS.find((p) => p.id === id);
      if (pick && !model.gatedBlocked) model.runner = { id: pick.runner, name: RUNNER_NAMES[pick.runner], easy: true };
      // A chat or image model runs here or on the rented GPU; `where` is
      // the choice the page made, and the plan is built for that machine.
      // Without a choice the rented machine wins when there is one.
      const kind = model.runner?.id;
      const remote = remoteFor(kind, ctx);
      // The diffusers families run nowhere but a rented GPU.
      // So does a chat model published as a GGUF in numbered parts, which
      // the machine's agent fetches and llama.cpp loads there.
      // Among the files of a model in numbered parts there may be a lookup
      // table, which changes what counts as a whole set and what the card
      // has to hold: the big files are asked once what they are.
      if (kind === "ollama" && !model.gatedBlocked) await markTables(hub(), model, own);
      const splitChat = kind === "ollama" && !model.gatedBlocked && Boolean(((pick?.file && (model.files ?? []).find((f) => f.name === pick.file)) || chooseFile(model.files ?? [], "ollama"))?.split);
      const gpuOnly = kind === "diffusers" || splitChat || (isAddon(model.name) && (kind === "sd" || kind === "diffusers"));
      const where = gpuOnly ? "rented" : ["ollama", "sd"].includes(kind) ? (url.searchParams.get("where") || (remote ? "rented" : "local")) : "local";
      const useRemote = where === "rented" && remote;
      const planMachine = useRemote ? chatServerMachine(remote, ctx.settings().OLLAMA_SERVER_GB) : machine;
      // The parts of a split model sit with the machine's agent, not in
      // Ollama's store: its plan asks the agent what is there too. So does
      // the plan of any chat model on a machine rented here, for the room
      // on its disk: Ollama would start a pull that cannot fit.
      const chatDetected = async () => {
        const agent = imageAgent(ctx) && (splitChat || rentedChat(ctx)) ? imageAgent(ctx) : "";
        const [d, held] = await Promise.all([detect(fetchImpl, remote), agent ? withGpu({}, agent, ctx, { model: id }) : null]);
        return { ...withRental(d, ctx), ...(held ?? {}) };
      };
      const detected = useRemote && kind === "ollama" ? await chatDetected() : useRemote && (kind === "sd" || kind === "diffusers") ? await withGpu(hosted ? noRunners() : await detect(fetchImpl), remote, ctx, { model: id }) : hosted ? noRunners() : await detect(fetchImpl);
      const plan = model.gatedBlocked
        ? { runnable: false, gated: true, reason: "This model is gated and the request was refused. Accept the licence on Hugging Face and add a token in Settings.", steps: [], link: `https://huggingface.co/${id}` }
        : buildPlan({ model, files: model.files, machine: planMachine, detected, hasToken: Boolean(own), preferredFile: pick?.file, timings: hosted ? {} : readTimings(), imageServer: hosted ? null : await remoteImageServer(), twin: await diffusersTwin(model, own) });
      // The model's own page saying Ollama and llama.cpp cannot load these
      // files: said before anything is rented or downloaded for it. Read
      // once and kept with the model's details.
      if (kind === "ollama" && !model.gatedBlocked && plan.file) {
        if (model.cardSays === undefined) model.cardSays = otherRuntime(await hub().card(id).catch(() => ""));
        if (model.cardSays) plan.caution = { says: model.cardSays, ...(await loadsInstead(model, own, ctx)) };
      }
      // What the page needs to offer the other place: the size of GPU this
      // file wants, and whether a machine is rented already.
      const choice = ["ollama", "sd", "diffusers"].includes(kind) ? { where: useRemote || gpuOnly ? "rented" : "local", rented: Boolean(remote), tier: gpuOnly && plan.addon ? 24 : tierFor(plan.tierGb ?? plan.file?.gb ?? guessSizeGb({ id, runnerId: kind }))?.gb ?? null, hasRunpodKey: Boolean(ctx.settings().RUNPOD_API_KEY || ctx.settings().VAST_API_KEY || ctx.rental?.configured()), diskGb: wantedDisk(plan, guessSizeGb({ id, runnerId: kind })), ...(gpuOnly ? { gpuOnly: true } : {}) } : null;
      // A step whose download is already going (started from this window
      // earlier, or from another tab) shows its progress instead of a button.
      const owner = ctx.user?.id ?? null;
      for (const step of plan.steps ?? []) {
        const active = listRuns(owner).find((r) => r.status === "running" && r.key === stepKey(step.kind, step.args ?? {}));
        if (active) {
          step.running = active.id;
          continue;
        }
        // The machine may have the download going although this server has
        // lost it (a restart, another tab): a run is attached to it, so the
        // window shows its progress rather than offering to start it again.
        const taskKey = agentTaskKey(step.kind, step.args ?? {});
        const onMachine = taskKey && (detected.gpu?.tasks ?? []).find((t) => t.status === "running" && t.key === taskKey);
        if (onMachine) {
          const run = attachAgentTask(detected.gpu.url, onMachine, `${step.title} (found going on the machine)`, fetchImpl, { owner, machine: machineAsk(ctx, detected.gpu.url) });
          run.key = stepKey(step.kind, step.args ?? {});
          run.model = id;
          run.title = step.title;
          step.running = run.id;
        }
      }
      return send(res, 200, { model, plan, choice });
    }
    return false;
  };
}
