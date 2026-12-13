import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { CARDS, FILES, SPLIT_MODEL, TABLES, TABLE_MODEL, startStubHub } from "./stub-hub.js";
import { startStubAgent } from "./stub-agent.js";
import { startStubOllama } from "./stub-ollama.js";

// A chat model published as a GGUF in numbered parts (DeepSeek V4 Flash),
// through the site's own routes: the plan asks the machine's agent what
// it holds, the one step is the agent's download, and the model is
// removed as the agent's file.

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-split-"));
const { createServer } = await import("../src/server.js");
const { writeEnv } = await import("../src/envfile.js");

const home = process.env.HUGGINGFOUND_HOME;
const dead = "http://127.0.0.1:1";
const ID = SPLIT_MODEL.id;
const FIRST = "DeepSeek-V4-Flash-0731-UD-Q4_K_XL-00001-of-00003.gguf";
// The same files under another name, whose page says they are made for another runtime.
const ELSEWHERE = { ...SPLIT_MODEL, id: "strata-lab/DeepSeek-V4-Flash-0731-Strata-GGUF" };
FILES[ELSEWHERE.id] = FILES[ID];
CARDS[ELSEWHERE.id] = "---\nlicense: mit\n---\n# DeepSeek V4 Flash for Strata\n\nQuantized shards with the lookup table in a file of its own.\n\n## Usage\n\nAs of this writing these files run in **Strata** (a separate lookup file is not yet in llama.cpp).\n";
// The same files again, with the last part of each set a lookup table inside the set.
const WITHIN = { ...SPLIT_MODEL, id: "unsloth/DeepSeek-V4.1-Flash-1017-GGUF" };
FILES[WITHIN.id] = FILES[ID];
for (const f of FILES[ID]) if (/-00003-of-00003\.gguf$/.test(f.rfilename)) TABLES.add(`${WITHIN.id}/${f.rfilename}`);
// One publisher's three builds of one model: the first made for another
// runtime, as its page says; the second the same again; the third in
// files llama.cpp reads, and named nearer the first than the fourth.
const made = (name, card) => {
  const m = { ...SPLIT_MODEL, id: `atomic-lab/${name}`, cardData: { base_model: ["ista-lab/DeepSeek-V4.1-Flash-1017-GSQ-RCO-GGUF", "deepseek-ai/DeepSeek-V4.1-Flash-1017"] } };
  FILES[m.id] = FILES[ID];
  if (card) CARDS[m.id] = card;
  return m;
};
const NOT_YET = "# For Strata\n\nAs of this writing these files run in Strata (a separate lookup file is not yet in llama.cpp).\n";
const OLD = made("DeepSeek-V4.1-Flash-1017-Uncensored-GSQ-RCO-GGUF", NOT_YET);
const BUILDS = [OLD, made("DeepSeek-V4.1-Flash-1017-Uncensored-GSQ-RCO-v0-GGUF", NOT_YET), made("DeepSeek-V4.1-Flash-1017-Uncensored-GGUF", "# Uncensored\n\nRuns in llama.cpp.\n"), made("DeepSeek-V4.1-Flash-1017-Uncensored-DwarfStar-GGUF")];
let stub;
let ollama;
let agent;
let server;
let base;

before(async () => {
  stub = await startStubHub({ extraModels: [SPLIT_MODEL, ELSEWHERE, TABLE_MODEL, WITHIN, ...BUILDS] });
  ollama = await startStubOllama();
  agent = await startStubAgent();
  server = createServer({ adult: true, envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: stub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, writtenSummaries: false });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  stub.server.close();
  ollama.server.close();
  agent.server.close();
});

const get = (p) => fetch(base + p);
const post = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("without a rented machine a split chat model asks for one, sized for the whole set", async () => {
  const { plan, choice } = await (await get(`/api/model?id=${ID}`)).json();
  assert.deepEqual([plan.runnable, plan.needsGpu, plan.file.split], [false, true, true]);
  assert.deepEqual([choice.where, choice.gpuOnly, choice.tier], ["rented", true, 282], "two 141 GB cards hold 144 GB of files");
});

test("a model whose own page says llama.cpp cannot load its files carries that sentence, before anything is rented for it", async () => {
  const { plan } = await (await get(`/api/model?id=${ELSEWHERE.id}`)).json();
  assert.deepEqual([plan.runnable, plan.needsGpu], [false, true]);
  assert.deepEqual(plan.caution, { says: "As of this writing these files run in Strata (a separate lookup file is not yet in llama.cpp)." });
  // A page that says no such thing leaves the plan as it was.
  assert.equal((await (await get(`/api/model?id=${ID}`)).json()).plan.caution, undefined);
});

test("beside the page's warning comes the same publisher's build that carries none, the one named most alike", async () => {
  const { plan } = await (await get(`/api/model?id=${OLD.id}`)).json();
  assert.deepEqual(plan.caution.instead, { id: "atomic-lab/DeepSeek-V4.1-Flash-1017-Uncensored-GGUF", name: "DeepSeek-V4.1-Flash-1017-Uncensored-GGUF" }, "not the one whose page says the same, though its name is nearer");
  // Looked up once: a second opening asks the hub for no list.
  const lists = () => stub.requests.filter((r) => r.path.startsWith("/api/models?author=atomic-lab")).length;
  const before = lists();
  assert.deepEqual((await (await get(`/api/model?id=${OLD.id}`)).json()).plan.caution.instead.id, plan.caution.instead.id);
  assert.deepEqual([before, lists()], [1, 1]);
  // A publisher with nothing else of the model leaves the warning as it was.
  assert.equal((await (await get(`/api/model?id=${ELSEWHERE.id}`)).json()).plan.caution.instead, undefined);
});

test("a lookup table among the files takes room on the disk and none on the card, in a file of its own or inside the set", async () => {
  // Five numbered parts of six, and the table where the sixth would be: one whole set.
  const { plan, choice } = await (await get(`/api/model?id=${TABLE_MODEL.id}`)).json();
  assert.deepEqual([plan.runnable, plan.needsGpu, plan.file.split, plan.file.parts.length], [false, true, true, 5]);
  assert.equal(plan.file.table, "DeepSeek-V4.1-Flash-Engram-IQ4_NL.gguf");
  assert.deepEqual([Math.round(plan.file.gb), Math.round(plan.file.tableGb), Math.round(plan.tierGb)], [175, 103, 72]);
  assert.match(plan.reason, /comes as 6 files that load together \(175\.1 GB\)/);
  assert.match(plan.reason, /103\.0 GB is a lookup table the model reads from the machine's disk as it runs, so the GPU has to hold only the other 72\.1 GB/);
  assert.deepEqual([choice.tier, choice.diskGb], [141, 210], "one 141 GB card for 72 GB of weights, a disk for all 175 GB");
  // Only the big files were asked what they are, each for its first kilobyte.
  const asked = stub.requests.filter((r) => r.path.startsWith(`/${TABLE_MODEL.id}/resolve/`));
  assert.deepEqual(asked.map((r) => [r.path.split("/").pop(), r.range]), [["DeepSeek-V4.1-Flash-Engram-IQ4_NL.gguf", "bytes=0-1023"]]);
  // A table that is a numbered part of the set is counted out of the card's share the same way.
  const within = await (await get(`/api/model?id=${WITHIN.id}`)).json();
  assert.deepEqual([within.plan.file.parts.length, within.plan.file.table, Math.round(within.plan.file.tableGb), Math.round(within.plan.tierGb)], [3, undefined, 72, 72]);
  assert.equal(within.choice.tier, 141, "the same files with no table among them want two cards");
});

test("on a rented machine its one step is the agent's download of every part, and it is removed as the agent's file", async () => {
  writeEnv(path.join(home, ".env"), { OLLAMA_SERVER: ollama.url, OLLAMA_SERVER_GB: "282", GPU_AGENT: agent.url });
  // A machine from before llama.cpp was in the image is replaced first.
  agent.state.version = 34;
  const old = (await (await get(`/api/model?id=${ID}`)).json()).plan;
  assert.deepEqual([old.runnable, old.staleMachine], [false, true]);
  agent.state.version = 35;
  agent.state.diskFreeGb = 400;
  agent.state.diskTotalGb = 500;
  const { plan, choice } = await (await get(`/api/model?id=${ID}`)).json();
  assert.equal(plan.runnable, true, plan.reason);
  assert.deepEqual(plan.steps.map((s) => [s.kind, s.done]), [["pull-chat-split", false]]);
  assert.match(plan.fit.text, /282 GB/);
  assert.equal(choice.where, "rented");
  const step = plan.steps[0];
  const { id } = await (await post("/api/run", { kind: step.kind, args: step.args, model: ID, title: step.title })).json();
  const log = await (await get(`/api/runs/${id}`)).text();
  assert.match(log, /file 1 of 3: DeepSeek-V4-Flash-0731-UD-Q4_K_XL-00001-of-00003\.gguf/);
  assert.deepEqual(agent.state.downloads.at(-1).files, step.args.files, "every part, by its path in the repository");
  assert.equal(agent.state.downloads.at(-1).split, true);
  // Paths that are no parts of a split model never reach the machine.
  const bad = await post("/api/run", { kind: "pull-chat-split", args: { repo: ID, file: FIRST, files: ["../../etc/passwd"] } });
  assert.equal(bad.status, 400);
  // With the set on the machine the step is done and the chat box asks for it by Ollama's name.
  const after = (await (await get(`/api/model?id=${ID}`)).json()).plan;
  assert.equal(after.steps[0].done, true);
  assert.deepEqual(after.tryWith, { kind: "chat", model: `hf.co/${ID}:Q4_K_XL` });
  assert.equal((await post("/api/remove", after.remove[0])).status, 200);
  assert.deepEqual(agent.state.deleted.at(-1), `${ID}/${FIRST}`);
  assert.equal((await (await get(`/api/model?id=${ID}`)).json()).plan.steps[0].done, false);
});

test("the machine is handed the table with the parts, and one from before it could link a table is replaced first", async () => {
  agent.state.version = 36;
  const old = (await (await get(`/api/model?id=${TABLE_MODEL.id}`)).json()).plan;
  assert.deepEqual([old.runnable, old.staleMachine], [false, true]);
  assert.match(old.reason, /lookup table is a file of its own/);
  // A set with its table inside needs nothing new of the machine.
  assert.equal((await (await get(`/api/model?id=${WITHIN.id}`)).json()).plan.runnable, true);
  agent.state.version = 37;
  const { plan } = await (await get(`/api/model?id=${TABLE_MODEL.id}`)).json();
  assert.equal(plan.runnable, true, plan.reason);
  const step = plan.steps[0];
  assert.match(step.title, /^Download the model's 6 files on the rented GPU \(175\.1 GB\)$/);
  assert.deepEqual([step.args.files.length, step.args.table], [5, "DeepSeek-V4.1-Flash-Engram-IQ4_NL.gguf"]);
  const { id } = await (await post("/api/run", { kind: step.kind, args: step.args, model: TABLE_MODEL.id, title: step.title })).json();
  assert.match(await (await get(`/api/runs/${id}`)).text(), /file 1 of 6: /);
  assert.deepEqual([agent.state.downloads.at(-1).files.length, agent.state.downloads.at(-1).table], [5, step.args.table]);
  // A numbered part or a path out of the folder is no table.
  for (const table of ["DeepSeek-V4.1-Flash-1017-Coder-IQ2_XXS-00006-of-00006.gguf", "../Engram.gguf", "notes.txt"]) {
    assert.equal((await post("/api/run", { kind: step.kind, args: { ...step.args, table } })).status, 400, table);
  }
  assert.deepEqual((await (await get(`/api/model?id=${TABLE_MODEL.id}`)).json()).plan.tryWith, { kind: "chat", model: `hf.co/${TABLE_MODEL.id}:IQ2_XXS` });
});
