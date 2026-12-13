import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { CARDS, FILES, SPLIT_MODEL, startStubHub } from "./stub-hub.js";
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
let stub;
let ollama;
let agent;
let server;
let base;

before(async () => {
  stub = await startStubHub({ extraModels: [SPLIT_MODEL, ELSEWHERE] });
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
