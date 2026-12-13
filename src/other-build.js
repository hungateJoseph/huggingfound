// Another build of the same model from the same publisher, for a model
// whose own page says its files do not load here. A publisher often puts
// the same weights out again in a layout llama.cpp reads, under a name a
// word or two apart; of those, the one named most alike is offered.

import { otherRuntime } from "./card-says.js";
import { chooseFile, markTables } from "./hf.js";

const words = (name) => new Set(String(name).toLowerCase().split(/[-_]+/).filter(Boolean));

// How alike two names are: the words they share out of the words of both.
export function alike(a, b) {
  const [x, y] = [words(a), words(b)];
  const both = [...x].filter((w) => y.has(w)).length;
  return both / (x.size + y.size - both || 1);
}

// The publisher's other repositories of the model this one was made from
// (the shortest name among its base models), most alike in name first.
async function nearest(hub, model) {
  const base = (model.baseModel ?? []).map((b) => b.split("/").pop()).sort((a, b) => a.length - b.length)[0];
  if (!base) return [];
  const listed = await hub.list({ author: model.author, search: base, limit: 30 });
  const ids = listed.map((m) => m.id).filter((id) => id !== model.id && id.startsWith(`${model.author}/`));
  const near = (id) => alike(id.split("/")[1], model.name);
  return ids.sort((a, b) => near(b) - near(a)).slice(0, 3);
}

// The first of them that is a chat model open to everyone, with a whole
// set of files and a page that does not say the same thing; else null.
export async function otherBuild(hub, model, { token = "" } = {}) {
  for (const id of await nearest(hub, model)) {
    const m = await hub.model(id, { token }).catch(() => null);
    if (!m || m.gatedBlocked || m.gated || m.runner?.id !== "ollama") continue;
    await markTables(hub, m, token);
    if (!chooseFile(m.files ?? [], "ollama")) continue;
    if (otherRuntime(await hub.card(id).catch(() => ""))) continue;
    return m;
  }
  return null;
}
