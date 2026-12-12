import { diskRoom } from "./plans.js";
import { agentAddons, agentHealth, agentModelList, agentTasks, chatStoreGb, pendingPullGb } from "./runners.js";

// A used figure larger than the disk is a miscount (a machine on image
// 21 counted its folders twice); the models' sizes stand in for it.
function plausibleUsed(used, diskGb) {
  return used == null || (diskGb && used > diskGb * 1.05) ? null : used;
}

// What a rented machine holds, asked of its agent: the files on its disk,
// whether it answers, and the room that is left. A model's plan is built
// from it, and a download is weighed against it once more when it starts.
export function machineLook({ fetchImpl, chatServer, rentedChat }) {
  // The agent counts its own folders. Ollama's store lies beside them, so
  // the chat models there are asked of the chat server, and the ones still
  // being pulled are read off the runs. `skip` names the download being
  // weighed, which is not counted against itself.
  async function unseen(ctx, skip) {
    if (!rentedChat(ctx)) return { chatGb: 0, pendingGb: 0 };
    return { chatGb: await chatStoreGb(chatServer(ctx), fetchImpl), pendingGb: pendingPullGb(ctx.user?.id ?? null, skip) };
  }

  async function withGpu(detected, agent, ctx, skip = {}) {
    let files = [];
    const folders = {};
    let addons = [];
    let running = false;
    let health = null;
    let tasks = [];
    let usedGb = null;
    const own = ctx.rental?.owns(agent) ? ctx.rental.cached() : null;
    const beside = unseen(ctx, skip);
    try {
      let models;
      [models, addons, health, tasks] = await Promise.all([agentModelList(agent, fetchImpl), agentAddons(agent, fetchImpl), agentHealth(agent, fetchImpl, { diskGb: own?.diskGb ?? null }), agentTasks(agent, fetchImpl)]);
      files = models.map((m) => `${m.repo}/${m.file}`);
      // What the models on it weigh, for a disk whose free space the machine
      // cannot read (a quota on a larger pool): an older agent says nothing of it.
      usedGb = models.reduce((t, m) => t + (Number(m.gb) || 0), 0);
      // A diffusers folder's own files, where the agent lists them: the plan
      // tells a whole model from a download that stopped partway.
      for (const m of models) if (Array.isArray(m.files)) folders[m.repo] = m.files;
      running = true;
    } catch {
      // not up yet, or stopped
    }
    const gpu = { url: agent, running, files, folders, addons, tasks, version: Number(health?.version) || (running ? 1 : null), diskFreeGb: health?.diskFreeGb ?? null, diskTotalGb: health?.diskTotalGb ?? null, diskUsedGb: plausibleUsed(health?.diskUsedGb, own?.diskGb ?? null) ?? usedGb, ...(await beside), rented: own };
    return { ...detected, gpu };
  }

  // Asked as a download onto the rented machine starts: the refusal when
  // `gb` more has no room there now, else null. A window can be older than
  // the disk it describes, so the plan's own answer is not relied on. A
  // chat server that is not a machine rented here has a disk nobody can
  // read, and is left alone.
  async function noRoom(ctx, agent, name, gb, skip) {
    if (!agent || !ctx.rental?.owns(agent) || !(gb > 0)) return null;
    const { gpu } = await withGpu({}, agent, ctx, skip);
    return diskRoom(gpu, { name }, gb);
  }

  return { withGpu, noRoom };
}
