import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startStubHub } from "./stub-hub.js";
// What the site sent to a browser's push service.
const pushed = [];
import { startStubAgent } from "./stub-agent.js";
import { startStubOllama } from "./stub-ollama.js";
import { GPUS, KEY, startStubRunpod } from "./stub-runpod.js";
import { machineWait } from "../src/runners.js";

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-rent-"));
const { createServer } = await import("../src/server.js");
const { createRental, GPU_IMAGE, START_LIMITS, TIERS, startDeadline, tierFor, pinnedImage, siteCommit } = await import("../src/rent.js");
const { readEnv, writeEnv } = await import("../src/envfile.js");
// A call straight to the machine's agent, as the page or another tab makes
// it, carries the secret of the machine in force.
const agentAuth = () => ({ Authorization: `Bearer ${readEnv(envFile).RUNPOD_AGENT_TOKEN ?? ""}` });

// Renting a GPU by the hour: HuggingFound asks RunPod for a machine with
// Ollama on it, makes it the chat server, watches it start, stops it when
// idle or on request, and deletes it. The stub RunPod moves a pod along one
// state per poll; the stub Ollama plays the machine's Ollama behind the
// proxy address.

let stub;
let runpod;
let ollama;
let agent;
let server;
let base;
const home = process.env.HUGGINGFOUND_HOME;
const envFile = path.join(home, ".env");
const dead = "http://127.0.0.1:1";
const QWEN = "bartowski/Qwen2.5-Coder-7B-Instruct-GGUF";
const PULLED = `hf.co/${QWEN}:Q4_K_M`;

before(async () => {
  stub = await startStubHub();
  runpod = await startStubRunpod();
  ollama = await startStubOllama();
  agent = await startStubAgent();
  agent.state.ollamaUrl = ollama.url;
  // Each rented machine's agent takes only the secret it was started with:
  // every call from the site has to carry the one for the machine in force.
  agent.state.token = () => Object.values(runpod.state.pods).map((p) => p.env?.HF_AGENT_TOKEN).filter(Boolean);
  // The machine's disk, as its agent reports it: roomy, so only the tests about the disk run into it.
  agent.state.diskFreeGb = 400;
  agent.state.diskTotalGb = 500;
  server = createServer({ adult: true, envFile, scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: stub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, writtenSummaries: false, runpodBase: runpod.base, runpodProxy: () => ollama.url, runpodAgent: () => agent.url, runpodImageCheck: async () => !process.env.HF_TEST_NO_IMAGE, runpodStatusTtl: 0, runpodBudget: { minute: 600, hour: 5000 }, idleWatch: false, pushFile: path.join(home, "push-keys.json"), pushSend: async (subscription, payload) => pushed.push({ subscription, payload }) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  stub.server.close();
  runpod.server.close();
  ollama.server.close();
  agent.server.close();
});

const get = (p) => fetch(base + p);
const post = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const json = async (p) => (await get(p)).json();

test("the sizes on offer match the fit thresholds, and a file picks its size", () => {
  assert.deepEqual(TIERS.map((t) => t.gb), [24, 48, 80, 141, 282, 564]);
  assert.equal(tierFor(4.7).gb, 24);
  assert.equal(tierFor(19.7).gb, 48, "a 20 GB file is tight on 24 GB, so the next size up");
  assert.equal(tierFor(40).gb, 80);
  assert.equal(tierFor(130).gb, 282, "beyond one card: two in a machine");
  assert.equal(tierFor(500), null, "beyond anything on offer");
  assert.equal(tierFor(0), null);
});

test("without a key nothing can be rented, and the page is told so", async () => {
  const s = await json("/api/state");
  assert.deepEqual(s.rental, { rented: false });
  assert.equal(s.runpodKey, "");
  assert.equal(s.rentTiers.length, 6);
  assert.equal(s.stopOnQuit, true);
  const options = await json("/api/rent/options");
  assert.equal(options.configured, false);
  assert.equal(options.tiers[0].gpu, null);
  const res = await post("/api/rent", { gb: 24 });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /RunPod API key/);
  assert.equal((await post("/api/settings", { RUNPOD_API_KEY: "short" })).status, 400);
  assert.equal((await post("/api/settings", { RUNPOD_IDLE_MINUTES: -5 })).status, 400);
});

test("with a key, each size names the cheapest card that is actually free", async () => {
  assert.equal((await post("/api/settings", { RUNPOD_API_KEY: KEY })).status, 200);
  assert.match((await json("/api/state")).runpodKey, /^rpa_\*+cdef$/);
  const { configured, tiers } = await json("/api/rent/options");
  assert.equal(configured, true);
  const by = Object.fromEntries(tiers.map((t) => [t.gb, t]));
  assert.equal(by[24].gpu.name, "RTX 4090", "the cheaper A5000 has no capacity, and the cheaper 5090 and V100 are cards the image server is not built for");
  assert.equal(by[80].gpu.name, "A100 PCIe", "the cheaper RTX PRO 6000 is Blackwell, which the image server is not built for");
  assert.equal(by[24].pricePerHour, 0.44);
  assert.equal(by[24].available, true);
  assert.equal(by[48].gpu.name, "A40");
  assert.equal(by[80].gpu.name, "A100 PCIe", "LOW availability still counts as free");
  assert.equal(by[141].gpu.name, "H200 SXM");
  assert.equal(by[141].available, false, "listed but none free");
  // What the site has seen of each size's stock comes with the sizes, for how long one has been sold out.
  const seen = await json("/api/rent/options");
  assert.equal(seen.stock[141].free, false);
  assert.equal(seen.stock[24].free, true);
  assert.ok(seen.checkedAt > 0);
  // Several cards in one machine, for models no single card holds: the same card, priced per card.
  assert.deepEqual([by[282].count, by[282].label, by[282].gpu.name, by[282].pricePerHour], [2, "2 × 141 GB GPUs", "H200 SXM", by[141].pricePerHour * 2]);
  assert.deepEqual([by[564].count, by[564].label, by[564].files], [4, "4 × 141 GB GPUs", 400]);
  assert.ok(!tiers.some((t) => t.gpu?.name === "MI300X"), "cards outside the secure cloud are left out");
  assert.deepEqual(by[24].cards.map((c) => c.name), ["RTX 4090", "L4"], "every free card of the size, cheapest first, for falling back");
  // Stock is asked per card count and with the image's CUDA floor: a card
  // free on its own may have no host with two free.
  assert.equal(runpod.state.calls.filter((c) => c === "GET /catalog/gpus").length, 3, "once per card count");
  assert.deepEqual(runpod.state.catalogQueries.slice(-3), [1, 2, 4].map((n) => `?include=AVAILABILITY&product=POD&cloud=SECURE&count=${n}&minCudaVersion=12.4`));
  await json("/api/rent/options");
  assert.equal(runpod.state.calls.filter((c) => c === "GET /catalog/gpus").length, 3, "the offer is cached for a while");
});

test("a card RunPod runs out of between the listing and the request is passed over for the next free one of the size", async () => {
  // Two free 24 GB cards are listed; RunPod refuses the first at the moment of renting.
  runpod.state.refuse = new Set(["NVIDIA GeForce RTX 4090"]);
  const podsBefore = runpod.state.calls.filter((c) => c === "POST /pods").length;
  const res = await post("/api/rent", { gb: 24, diskGb: 50 });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  const r = JSON.parse(text);
  assert.equal(r.gpu, "NVIDIA L4", "the next free card of the size");
  assert.equal(r.costPerHour, 0.48, "at that card's price");
  assert.deepEqual(runpod.state.created.slice(-1)[0].gpu, { id: "NVIDIA L4", count: 1, minCudaVersion: "12.4" });
  assert.equal(runpod.state.calls.filter((c) => c === "POST /pods").length - podsBefore, 2, "one refused, one made");
  assert.equal(runpod.state.calls.filter((c) => c === "GET /catalog/gpus").length, 6, "the sizes were fetched again after the refusal");
  assert.equal((await post("/api/rent/delete", {})).status, 200);
  // With every card of the size gone, the person is told plainly and the list is fresh.
  runpod.state.refuse = new Set(["NVIDIA GeForce RTX 4090", "NVIDIA L4"]);
  const none = await post("/api/rent", { gb: 24, diskGb: 50 });
  assert.equal(none.status, 503);
  assert.match((await none.json()).error, /ran out of 24 GB GPU hosts between listing them and renting one \(tried RTX 4090, L4\)\. The sizes have been refreshed/);
  assert.equal(Object.values(runpod.state.pods).filter((p) => p.status !== "TERMINATED").length, 0, "nothing was made");
  runpod.state.refuse = new Set();
  // A size whose cards are free one at a time but not two to a host is
  // not offered as a pair. The Refresh button asks RunPod again.
  runpod.state.stock = { "NVIDIA H200": { 1: "LOW" } };
  const stale = Object.fromEntries((await json("/api/rent/options")).tiers.map((t) => [t.gb, t]));
  assert.equal(stale[141].available, false, "still the kept offer");
  const by = Object.fromEntries((await json("/api/rent/options?fresh=1")).tiers.map((t) => [t.gb, t]));
  assert.deepEqual([by[141].gpu.name, by[141].available, by[141].pricePerHour], ["H200 SXM", true, 3.59]);
  assert.deepEqual([by[282].available, by[564].available], [false, false], "no host has two or four free");
  runpod.state.stock = {};
  await json("/api/rent/options?fresh=1");
  runpod.state.created.length = 0;
});

test("renting makes a machine with Ollama on it and points the chat server at it", async () => {
  assert.equal((await post("/api/rent", { gb: 141 })).status, 503, "no 141 GB card is free");
  assert.equal((await post("/api/rent", { gb: 30 })).status, 400, "not a size on offer");
  assert.equal((await post("/api/rent", { gb: 48, diskGb: 5 })).status, 400, "disk too small");
  ollama.state.down = true;
  const res = await post("/api/rent", { gb: 48, diskGb: 60 });
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.equal(r.rented, true);
  assert.equal(r.status, "PROVISIONING");
  assert.equal(r.ready, false);
  assert.equal(r.costPerHour, 0.4);
  assert.equal(r.gb, 48);
  assert.equal(r.diskGb, 60);
  assert.equal(r.url, ollama.url);
  assert.equal(r.idleMinutes, 30);
  const made = runpod.state.created[0];
  // The image built from this very commit, tagged with it, so no host hands out a cached older "latest".
  assert.equal(made.image, pinnedImage(GPU_IMAGE), "Ollama plus the image agent, the build of this commit");
  assert.match(made.image, new RegExp(`:${siteCommit()}$`));
  assert.equal(pinnedImage("ghcr.io/x/y:latest", "abc123def"), "ghcr.io/x/y:abc123def");
  assert.equal(pinnedImage("ghcr.io/x/y:latest", ""), "", "no commit known: latest as before");
  assert.equal(pinnedImage("ghcr.io/x/y:v2", "abc123def"), "", "a pinned setting is left alone");
  assert.equal(made.name, "huggingfound");
  assert.deepEqual(made.gpu, { id: "NVIDIA A40", count: 1, minCudaVersion: "12.4" }, "a host whose driver the compiled CUDA runtime accepts");
  assert.equal(made.cloud, "SECURE");
  assert.deepEqual(made.ports, ["11434/http", "7860/http"]);
  assert.equal(made.env.OLLAMA_HOST, "0.0.0.0");
  assert.match(made.env.OLLAMA_ORIGINS, /^http:\/\/127\.0\.0\.1:\d+,http:\/\/localhost:\d+$/, "the app's own page may call the machine");
  assert.equal(made.env.HF_ORIGINS, made.env.OLLAMA_ORIGINS);
  assert.match(made.env.HF_AGENT_TOKEN, /^[a-f0-9]{48}$/, "a secret of the machine's own, made at rent");
  assert.deepEqual(made.mounts, { persistent: { size: 60, path: "/root/.ollama" } });
  const saved = readEnv(envFile);
  assert.equal(saved.RUNPOD_POD_ID, r.id);
  assert.equal(saved.RUNPOD_AGENT_TOKEN, made.env.HF_AGENT_TOKEN, "kept with the rental");
  assert.equal(r.agentToken, made.env.HF_AGENT_TOKEN, "and handed to the owner's page");
  assert.equal(saved.OLLAMA_SERVER, ollama.url);
  assert.equal(saved.OLLAMA_SERVER_GB, "48");
  assert.equal(saved.GPU_AGENT, agent.url);
  assert.equal(r.agent, agent.url);
  const s = await json("/api/state");
  assert.deepEqual(s.chatServer, { url: ollama.url, agent: agent.url, gpuGb: 48, comfortableGb: 43, rented: true, direct: false });
  assert.equal(s.rental.id, r.id);
  assert.equal(s.rental.status, "PROVISIONING");
  assert.equal((await post("/api/rent", { gb: 24 })).status, 409, "one machine at a time");
});

test("while it starts, the plan says so; once Ollama answers it is ready", async () => {
  let { plan } = await json(`/api/model?id=${QWEN}`);
  assert.equal(plan.remote, ollama.url);
  assert.match(plan.steps[0].text, /rented GPU is still starting/);
  // Two polls: PROVISIONING to STARTING to RUNNING; Ollama is still down.
  await json("/api/rent");
  const running = await json("/api/rent");
  assert.equal(running.status, "RUNNING");
  assert.equal(running.ready, false);
  ({ plan } = await json(`/api/model?id=${QWEN}`));
  assert.match(plan.steps[0].text, /is up but has not answered yet/);
  ollama.state.down = false;
  const ready = await json("/api/rent");
  assert.equal(ready.ready, true);
  assert.ok(ready.uptimeSeconds >= 900, "the stub adds a quarter of an hour per poll");
  assert.equal(ready.spent, Math.round(0.4 * (ready.uptimeSeconds / 3600) * 100) / 100, "0.4 an hour, for the time it has run");
  ({ plan } = await json(`/api/model?id=${QWEN}`));
  assert.equal(plan.steps[0].done, false);
  assert.doesNotMatch(plan.steps[0].text, /not answering|starting/);
});

test("a download waits for Ollama on a machine that is still starting, then runs there and loads the model afterwards", async () => {
  ollama.state.down = true;
  const res = await post("/api/run", { kind: "pull-model", args: { name: PULLED } });
  assert.equal(res.status, 200);
  const { id } = await res.json();
  // The machine comes up a moment later; the run's log is a live stream that ends with the run.
  await new Promise((r) => setTimeout(r, 200));
  ollama.state.down = false;
  const log = await (await get(`/api/runs/${id}`)).text();
  assert.match(log, /Waiting for Ollama on the machine to start/);
  assert.match(log, /The machine is up\./);
  assert.match(log, /on the chat server/);
  assert.match(log, /Done\./);
  assert.deepEqual(ollama.state.pulls, [PULLED]);
  for (let i = 0; i < 20 && !ollama.state.loaded.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(ollama.state.loaded, [PULLED], "warmed so the first message is quick");
  const chat = await post("/api/chat", { model: PULLED, messages: [{ role: "user", content: "hi" }] });
  assert.match(await chat.text(), /from the server/);
  // Carried by the machine's agent (image 28), base64-wrapped, and on to Ollama there.
  assert.equal(agent.state.chats.at(-1).messages.at(-1).content, "hi", "the chat went through the agent");
  assert.equal(ollama.state.chats.at(-1).messages.at(-1).content, "hi", "and reached Ollama");
  // The proxy's firewall blocking a request is told apart, with the attached file named from the message.
  agent.state.block = true;
  const blocked = await post("/api/chat", { model: PULLED, messages: [{ role: "user", content: "Files attached (1):\n\n### crack.exe (an executable, read as its header and strings; not run)\n```text\nMZ\n```\n\nwhat hwid" }] });
  agent.state.block = false;
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /^The proxy in front of the machine \(a web firewall, Cloudflare's\) blocked this request before it reached the machine: HTTP 403, most likely over crack\.exe: .*Even carried by the machine's agent it was blocked; start a new chat without that file\.$/);
  // Ollama refusing (a bare 403) reads differently.
  agent.state.refuse = true;
  const refused = await post("/api/chat", { model: PULLED, messages: [{ role: "user", content: "hi" }] });
  agent.state.refuse = false;
  assert.deepEqual([refused.status, (await refused.json()).error], [403, "Ollama on the machine refused this request (HTTP 403), which it does to a page from an address the machine was not rented for; replace the machine from the bar."]);
});

test("an image model's plan on the rented GPU is one download, done by the machine, with pictures made there", async () => {
  const SD = "second-state/stable-diffusion-v1-5-GGUF";
  const FILE = "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf";
  const { plan, choice } = await json(`/api/model?id=${SD}`);
  assert.deepEqual(choice, { where: "rented", rented: true, tier: 24, hasRunpodKey: true, diskGb: 50 });
  assert.equal(plan.runnable, true);
  assert.equal(plan.remote, agent.url);
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].kind, "pull-image-model");
  assert.equal(plan.steps[0].done, false);
  assert.match(plan.steps[0].title, /on the rented GPU/);
  assert.match(plan.fit.text, /Fits the server's 48 GB GPU/);
  assert.deepEqual(plan.tryWith, { kind: "image", repo: SD, file: FILE, agent: agent.url, picture: "optional" });
  assert.deepEqual(plan.remove, [{ kind: "gpu-file", repo: SD, file: FILE }]);
  assert.equal(plan.qualities.default.steps, 20);
  assert.deepEqual([plan.qualities.default.size, plan.qualities.default.cfg, plan.qualities.default.sampler, plan.qualities.default.scheduler], [512, 7, "euler_a", "discrete"], "the presets carry the settings the machine needs");
  assert.equal(plan.qualities.fast.sampler, "dpm++2m");
  const local = await json(`/api/model?id=${SD}&where=local`);
  assert.equal(local.choice.where, "local");
  assert.ok(local.plan.steps.length >= 2);
  assert.equal(local.plan.remote, undefined);
  // A gated model cannot be fetched by the machine.
  const gated = await json("/api/model?id=black-forest-labs/FLUX.1-dev");
  assert.equal(gated.plan.runnable, false);
  // A folder-layout model is fetched in parts and merged on the machine into one checkpoint.
  const PONY = "John6666/pony-realism-v23-sdxl";
  const MERGED = "pony-realism-v23-sdxl.safetensors";
  const folder = (await json(`/api/model?id=${PONY}`)).plan;
  assert.equal(folder.runnable, true);
  assert.equal(folder.steps.length, 1);
  assert.equal(folder.steps[0].kind, "pull-image-folder");
  assert.match(folder.steps[0].title, /4 files on the rented GPU and merge them \(6\.5 GB\)/);
  assert.deepEqual(folder.steps[0].args.files.map((f) => f.to), ["unet/diffusion_pytorch_model.safetensors", "vae/diffusion_pytorch_model.safetensors", "text_encoder/model.safetensors", "text_encoder_2/model.safetensors"]);
  assert.equal(folder.steps[0].args.into, MERGED);
  assert.deepEqual(folder.tryWith, { kind: "image", repo: PONY, file: MERGED, agent: agent.url, picture: "optional" });
  assert.deepEqual(folder.remove, [{ kind: "gpu-file", repo: PONY, file: MERGED }]);
  const merged = await post("/api/run", { kind: "pull-image-folder", args: folder.steps[0].args, where: "rented" });
  assert.equal(merged.status, 200);
  const mergeLog = await (await get(`/api/runs/${(await merged.json()).id}`)).text();
  assert.match(mergeLog, /Downloading 4 files of John6666\/pony-realism-v23-sdxl on the rented GPU and merging them/);
  assert.match(mergeLog, /100% of 1\.30 GB \(unet\/diffusion_pytorch_model\.fp16\.safetensors\)/);
  assert.match(mergeLog, /merging the parts into one checkpoint/);
  assert.match(mergeLog, /Done\./);
  assert.equal(agent.state.downloads.at(-1).into, MERGED);
  assert.equal((await json(`/api/model?id=${PONY}`)).plan.steps[0].done, true, "the merged checkpoint on the machine counts as done");
  assert.equal((await post("/api/remove", { kind: "gpu-file", repo: PONY, file: MERGED })).status, 200);
  // The download runs on the machine with progress; afterwards the step is done, and the file can be removed there.
  const res = await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: FILE }, where: "rented" });
  assert.equal(res.status, 200);
  const log = await (await get(`/api/runs/${(await res.json()).id}`)).text();
  assert.match(log, /Downloading stable-diffusion-v1-5-pruned-emaonly-Q8_0\.gguf on the rented GPU/);
  assert.match(log, /50% of 1\.10 GB/);
  assert.match(log, /Done\./);
  assert.deepEqual(agent.state.downloads.filter((d) => d.file).map((d) => d.file), [FILE]);
  assert.equal((await json(`/api/model?id=${SD}`)).plan.steps[0].done, true);
  assert.equal((await post("/api/remove", { kind: "gpu-file", repo: SD, file: FILE })).status, 200);
  assert.deepEqual(agent.state.deleted.at(-1), `${SD}/${FILE}`);
  assert.equal((await post("/api/remove", { kind: "gpu-file", repo: SD, file: FILE })).status, 400, "gone already");
  // A machine still starting: the plan says so.
  agent.state.down = true;
  assert.match((await json(`/api/model?id=${SD}`)).plan.steps[0].text, /rented GPU is up but|still starting|stopped/);
  agent.state.down = false;
});

test("a diffusers-family model is fetched as a folder on the rented GPU, and a video family answers with a clip", async (t) => {
  const QWEN_IMAGE = "Qwen/Qwen-Image";
  // The chat models pulled so far weigh on the machine's 60 GB disk too: set aside here, so this model has its room.
  const chats = ollama.state.models;
  ollama.state.models = [];
  t.after(() => (ollama.state.models = chats));
  const { plan, choice } = await json(`/api/model?id=${QWEN_IMAGE}`);
  assert.deepEqual(choice, { where: "rented", rented: true, tier: 80, hasRunpodKey: true, diskGb: 80, gpuOnly: true }, "rented only; 58 GB of weights load at 8 bits with room on an 80 GB card, and want a disk of 80");
  assert.equal(plan.runnable, true);
  assert.equal(plan.steps[0].kind, "pull-image-repo");
  assert.match(plan.fit.text, /Loads at 8 bits on the server's 48 GB \(57\.6 GB in full precision\)/, "the fit follows the worker's ladder");
  assert.ok(!plan.steps[0].args.files.some((f) => /README|assets\//.test(f)), "no card or demo pictures");
  assert.ok(plan.steps[0].args.files.includes("transformer/diffusion_pytorch_model-00001-of-00002.safetensors"));
  assert.match(plan.steps[0].title, /files on the rented GPU \(57\.6 GB\)/);
  assert.deepEqual(plan.tryWith, { kind: "image", repo: QWEN_IMAGE, file: "model_index.json", agent: agent.url, engine: "diffusers", picture: "optional" });
  const res = await post("/api/run", { kind: "pull-image-repo", args: plan.steps[0].args, where: "rented" });
  assert.equal(res.status, 200);
  const log = await (await get(`/api/runs/${(await res.json()).id}`)).text();
  assert.match(log, /Downloading \d+ files of Qwen\/Qwen-Image on the rented GPU/);
  assert.match(log, /100% of 0\.50 GB \(model_index\.json\)/);
  assert.match(log, /Done\./);
  assert.equal(agent.state.downloads.at(-1).repo, QWEN_IMAGE);
  assert.equal((await json(`/api/model?id=${QWEN_IMAGE}`)).plan.steps[0].done, true);
  // The same machine answers a picture job for it, and a clip for a video family.
  const job = await (await fetch(`${agent.url}/jobs`, { method: "POST", headers: { "Content-Type": "application/json", ...agentAuth() }, body: JSON.stringify({ repo: QWEN_IMAGE, file: "model_index.json", prompt: "a cat" }) })).json();
  let state = await (await fetch(`${agent.url}/jobs/${job.id}`, { headers: agentAuth() })).json();
  assert.equal(state.kind, "image");
  const models = await json("/api/rent/models");
  assert.ok(models.images.some((m) => m.repo === QWEN_IMAGE && m.file === "model_index.json" && m.loaded), "listed on the machine, by its index file, as the loaded one");
  const WAN = "Wan-AI/Wan2.2-TI2V-5B-Diffusers";
  const wan = (await json(`/api/model?id=${WAN}`)).plan;
  assert.equal(wan.tryWith.kind, "video");
  const clip = await (await fetch(`${agent.url}/jobs`, { method: "POST", headers: { "Content-Type": "application/json", ...agentAuth() }, body: JSON.stringify({ repo: WAN, file: "model_index.json", prompt: "waves" }) })).json();
  state = await (await fetch(`${agent.url}/jobs/${clip.id}`, { headers: agentAuth() })).json();
  state = await (await fetch(`${agent.url}/jobs/${clip.id}`, { headers: agentAuth() })).json();
  assert.equal(state.kind, "video");
  assert.ok(state.video);
  assert.equal((await post("/api/remove", { kind: "gpu-file", repo: QWEN_IMAGE, file: "model_index.json" })).status, 200);
});

test("a download already going shows in the model's plan, in the list of runs and in the machine's status, with the model it is for", async () => {
  const SD = "second-state/stable-diffusion-v1-5-GGUF";
  const FILE = "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf";
  agent.state.slowMs = 150;
  const started = await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: FILE }, where: "rented", model: SD, title: "Download the model on the rented GPU (1.1 GB)" });
  const { id } = await started.json();
  // Opening the window again finds the step running rather than offering it again.
  const plan = (await json(`/api/model?id=${SD}`)).plan;
  assert.equal(plan.steps[0].running, id);
  const listed = (await json("/api/runs")).runs;
  assert.equal(listed.length >= 1, true);
  const mine = listed.find((r) => r.id === id);
  assert.deepEqual([mine.status, mine.model, mine.title, mine.kind], ["running", SD, "Download the model on the rented GPU (1.1 GB)", "custom"]);
  assert.match(mine.first, /Downloading stable-diffusion-v1-5-pruned-emaonly-Q8_0\.gguf on the rented GPU/);
  assert.equal((await json("/api/rent")).downloading, 1, "the status counts it, for the bar");
  assert.ok((await json("/api/rent/models")).runs.some((r) => r.id === id), "the machine's listing names it");
  await get(`/api/runs/${id}`).then((r) => r.text());
  agent.state.slowMs = 5;
  const after = (await json("/api/runs")).runs.find((r) => r.id === id);
  assert.equal(after.status, "done");
  assert.equal((await json(`/api/model?id=${SD}`)).plan.steps[0].running, undefined);
  assert.equal((await json("/api/rent")).downloading, undefined, "nothing going: no count");
  await post("/api/remove", { kind: "gpu-file", repo: SD, file: FILE });
});

test("a download the machine already has going is found by the model's window, and starting the same step twice is one run", async () => {
  const SD = "second-state/stable-diffusion-v1-5-GGUF";
  const FILE = "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf";
  agent.state.slowMs = 200;
  // Begun on the machine by someone this server does not remember (another tab, a restart).
  const begun = await (await fetch(`${agent.url}/download`, { method: "POST", headers: { "Content-Type": "application/json", ...agentAuth() }, body: JSON.stringify({ repo: SD, file: FILE, detach: true }) })).json();
  const plan = (await json(`/api/model?id=${SD}`)).plan;
  assert.ok(plan.steps[0].running, "the step is shown running, attached to the machine's task");
  const attached = (await json("/api/runs")).runs.find((r) => r.id === plan.steps[0].running);
  assert.match(attached.first, /found going on the machine/);
  assert.match(attached.title, /^Download the model on the rented GPU/);
  assert.equal(attached.model, SD);
  // Starting the step now joins that run rather than starting a second download.
  const again = await (await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: FILE }, where: "rented", model: SD })).json();
  assert.deepEqual(again, { id: plan.steps[0].running, attached: true });
  const log = await (await get(`/api/runs/${plan.steps[0].running}`)).text();
  assert.match(log, /Done\./);
  assert.equal(agent.state.tasks.get(begun.id).status, "done");
  agent.state.slowMs = 5;
  await post("/api/remove", { kind: "gpu-file", repo: SD, file: FILE });
});

test("a machine from before a feature is told apart by its agent's version, and the plan says to replace it", async () => {
  agent.state.version = 1;
  const addon = (await json("/api/model?id=h94/IP-Adapter-FaceID")).plan;
  assert.equal(addon.runnable, false);
  assert.equal(addon.staleMachine, true);
  assert.match(addon.reason, /older HuggingFound image \(version 1\) from before add-ons could be applied there/);
  assert.equal((await json("/api/model?id=John6666/pony-realism-v23-sdxl")).plan.staleMachine, true);
  assert.equal((await json("/api/model?id=Qwen/Qwen-Image")).plan.staleMachine, true);
  assert.equal((await json("/api/model?id=second-state/stable-diffusion-v1-5-GGUF")).plan.runnable, true, "a single-file model still runs on the old machine");
  assert.equal((await json("/api/rent")).agentCurrent, 36, "the status says which version is current");
  agent.state.version = 9;
  assert.equal((await json("/api/model?id=h94/IP-Adapter-FaceID")).plan.runnable, true);
});

test("a gated folder model runs on the machine with the person's Hugging Face token, and a pieces repository points at its diffusers twin", async () => {
  // The machine is on the current image again: an older one reads its disk as the pool's.
  agent.state.version = undefined;
  const LTX = "Lightricks/LTX-2.5";
  const TWIN = "Lightricks/LTX-2.5-Diffusers";
  const token = `hf_${"x".repeat(30)}`;
  // Without a token the gated twin cannot even be looked at, so the pieces repository has no way forward yet.
  const blocked = (await json(`/api/model?id=${TWIN}`)).plan;
  assert.equal(blocked.gated, true);
  assert.equal((await post("/api/settings", { HF_TOKEN: token })).status, 200);
  const pieces = (await json(`/api/model?id=${LTX}`)).plan;
  assert.equal(pieces.runnable, false);
  assert.deepEqual(pieces.twin, { id: TWIN, name: "LTX-2.5-Diffusers" }, "the -Diffusers twin is found on the Hub");
  const plan = (await json(`/api/model?id=${TWIN}`)).plan;
  assert.equal(plan.runnable, true, plan.reason);
  assert.equal(plan.steps[0].kind, "pull-image-repo");
  assert.match(plan.steps[0].text, /with your Hugging Face token/);
  assert.equal(plan.tryWith.kind, "video");
  assert.equal(plan.tryWith.startPicture, "optional");
  const res = await post("/api/run", { kind: "pull-image-repo", args: plan.steps[0].args, where: "rented" });
  await (await get(`/api/runs/${(await res.json()).id}`)).text();
  assert.equal(agent.state.downloads.at(-1).token, token, "the machine fetches with the token");
  await post("/api/remove", { kind: "gpu-file", repo: TWIN, file: "model_index.json" });
  await post("/api/settings", { HF_TOKEN: "" });
});

test("an add-on is downloaded onto the rented GPU and applied there to a base model", async () => {
  const ADDON = "h94/IP-Adapter-FaceID";
  const { plan, choice } = await json(`/api/model?id=${ADDON}`);
  assert.equal(choice.gpuOnly, true);
  assert.equal(choice.where, "rented");
  assert.equal(plan.runnable, true, plan.reason);
  assert.equal(plan.steps[0].kind, "pull-addon");
  const res = await post("/api/run", { kind: "pull-addon", args: plan.steps[0].args, where: "rented" });
  assert.equal(res.status, 200);
  const log = await (await get(`/api/runs/${(await res.json()).id}`)).text();
  assert.match(log, /Downloading the add-on h94\/IP-Adapter-FaceID on the rented GPU/);
  assert.match(log, /Done\./);
  assert.equal(agent.state.downloads.at(-1).addon, true);
  assert.equal((await json(`/api/model?id=${ADDON}`)).plan.steps[0].done, true);
  assert.equal((await post("/api/remove", { kind: "gpu-addon", repo: ADDON, file: "ip-adapter-faceid_sd15.bin" })).status, 200);
  assert.equal(agent.state.deleted.at(-1), `addon:${ADDON}/ip-adapter-faceid_sd15.bin`);
  assert.equal((await json(`/api/model?id=${ADDON}`)).plan.steps[0].done, false, "a missing file makes the step pending again");
});

test("a touch from the page renews the machine's own lease, so the machine stops itself only when the site has stopped seeing use", async () => {
  assert.equal((await post("/api/rent/touch", {})).status, 200);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(agent.state.leases.length >= 1, "a lease was sent straight to the machine");
  const count = agent.state.leases.length;
  await post("/api/rent/touch", {});
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(agent.state.leases.length, count, "not again within a minute");
});

test("hiding a model also clears it off the machine: its chat model, image files and add-on files", async () => {
  const SD = "second-state/stable-diffusion-v1-5-GGUF";
  const FILE = "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf";
  await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: FILE }, where: "rented" }).then((r) => r.json()).then(({ id }) => get(`/api/runs/${id}`).then((r) => r.text()));
  const ADDON = "h94/IP-Adapter-FaceID";
  await post("/api/run", { kind: "pull-addon", args: { repo: ADDON, files: ["ip-adapter-faceid_sd15.bin", "ip-adapter-faceid_sd15_lora.safetensors"] }, where: "rented" }).then((r) => r.json()).then(({ id }) => get(`/api/runs/${id}`).then((r) => r.text()));
  assert.equal((await post("/api/rent/forget", { id: "nope" })).status, 400);
  const image = await (await post("/api/rent/forget", { id: SD })).json();
  assert.deepEqual(image.removed, [`${SD}/${FILE}`]);
  assert.ok(!agent.state.files.some((f) => f.repo === SD));
  const addon = await (await post("/api/rent/forget", { id: ADDON })).json();
  assert.ok(addon.removed.includes(`${ADDON}/ip-adapter-faceid_sd15.bin`) && addon.removed.includes(`${ADDON}/ip-adapter-faceid_sd15_lora.safetensors`));
  assert.ok(addon.removed.every((k) => k.startsWith(`${ADDON}/`)), "every file of that add-on, and nothing else");
  assert.ok(!agent.state.addons.some((a) => a.repo === ADDON));
  const chat = await (await post("/api/rent/forget", { id: QWEN })).json();
  assert.deepEqual(chat.removed, [PULLED], "the chat model pulled from that repository goes too");
  assert.deepEqual((await (await post("/api/rent/forget", { id: QWEN })).json()).removed, [], "nothing left to remove");
  // Back onto the machine for the tests that follow.
  await post("/api/run", { kind: "pull-model", args: { name: PULLED }, where: "rented" }).then((r) => r.json()).then(({ id }) => get(`/api/runs/${id}`).then((r) => r.text()));
  await post("/api/chat", { model: PULLED, messages: [{ role: "user", content: "hi" }] });
});

test("everything on the machine is listed in one place: chat models with the loaded one, image models with the one in the GPU", async () => {
  const SD = "second-state/stable-diffusion-v1-5-GGUF";
  const FILE = "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf";
  await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: FILE }, where: "rented" }).then((r) => r.json()).then(({ id }) => get(`/api/runs/${id}`).then((r) => r.text()));
  // A picture job on the agent marks the file as loaded; a chat marks the chat model as running.
  await fetch(`${agent.url}/jobs`, { method: "POST", headers: { "Content-Type": "application/json", ...agentAuth() }, body: JSON.stringify({ repo: SD, file: FILE, prompt: "a cat" }) });
  await post("/api/chat", { model: PULLED, messages: [{ role: "user", content: "hi" }] });
  const models = await json("/api/rent/models");
  assert.equal(models.chatOk, true);
  assert.equal(models.imagesOk, true);
  const qwen = models.chat.find((m) => m.name === PULLED);
  assert.deepEqual(qwen, { name: PULLED, id: QWEN, gb: 4, running: true }, "an hf.co name maps back to its repository");
  const llama = models.chat.find((m) => m.name === "llama3.2:3b");
  assert.equal(llama.id, null, "a model not from the Hub has no window to open");
  assert.equal(llama.running, false);
  assert.deepEqual(models.images, [{ repo: SD, file: FILE, id: SD, gb: 1.1, loaded: true }]);
  // The status carries the counts, for the bar.
  const status = await json("/api/rent");
  assert.equal(status.chatModels, 2);
  assert.equal(status.imageModels, 1);
  await post("/api/remove", { kind: "gpu-file", repo: SD, file: FILE });
  assert.deepEqual((await json("/api/rent/models")).images, []);
});

test("a machine whose agent refuses the site's secret is reported as refusing, not waited for", async () => {
  const token = agent.state.token;
  agent.state.token = "some-other-secret";
  let r = await json("/api/rent");
  assert.equal(r.status, "RUNNING");
  assert.equal(r.imagesReady, false);
  assert.equal(r.agentRefused, true, "the agent answered 401");
  const plan = (await json("/api/model?id=second-state/stable-diffusion-v1-5-GGUF")).plan;
  assert.match(JSON.stringify(plan), /refused the secret this site sends it/);
  agent.state.token = token;
  r = await json("/api/rent");
  assert.equal(r.agentRefused, false);
  assert.equal(r.imagesReady, true);
});

test("stopping ends the charge and frees the chat server; starting brings both back", async () => {
  // A stop from the page's still-there check never lands on a machine at
  // work: the request it is on (from this window or another) finishes first.
  agent.state.busy = true;
  const refused = await post("/api/rent/stop", { reason: "away", minutes: 10 });
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { error: "The machine is working on a request, so it stays up; the still-there check never stops one mid-request. It stops when idle, or from the bar.", busy: true });
  assert.deepEqual(runpod.state.actions, [], "not stopped");
  agent.state.busy = false;
  // Idle, a stop from the check says so.
  const stopped = await (await post("/api/rent/stop", { reason: "away", minutes: 10 })).json();
  assert.equal(stopped.rented, true);
  assert.equal(stopped.status, "EXITED");
  assert.equal(stopped.stopReason, "away:10");
  assert.deepEqual(runpod.state.actions, [`${stopped.id}:stop`]);
  assert.equal((await json("/api/state")).presenceMinutes, 30, "the still-there check defaults to half an hour");
  assert.equal((await post("/api/settings", { RUNPOD_PRESENCE_MINUTES: 0.05 })).status, 400, "no shorter than six seconds");
  let s = await json("/api/state");
  assert.equal(s.chatServer, null, "chat models go back to this computer while it is stopped");
  assert.equal(readEnv(envFile).GPU_AGENT, undefined, "and so do image models");
  assert.equal(s.rental.status, "EXITED");
  assert.equal(readEnv(envFile).RUNPOD_POD_ID, stopped.id, "the machine and its disk are kept");
  const { plan } = await json(`/api/model?id=${QWEN}`);
  assert.ok(plan.steps.length >= 3, "the local plan again");
  // Stopping twice is harmless.
  assert.equal((await post("/api/rent/stop", {})).status, 200);
  // A stopped machine whose host has no free card says so, with the way out.
  runpod.state.noGpu = true;
  const busy = await post("/api/rent/start", {});
  assert.equal(busy.status, 503);
  const why = await busy.json();
  assert.match(why.error, /No free GPU on this machine's host right now/);
  assert.equal(why.noGpu, true);
  runpod.state.noGpu = false;
  const started = await (await post("/api/rent/start", {})).json();
  assert.ok(["STARTING", "RUNNING"].includes(started.status), started.status);
  assert.deepEqual(runpod.state.actions.slice(-1), [`${stopped.id}:start`]);
  s = await json("/api/state");
  assert.equal(s.chatServer.url, ollama.url);
  assert.equal(s.chatServer.rented, true);
  // A restart keeps the machine, its card and its disk, and brings a fresh agent.
  for (let i = 0; i < 4 && (await json("/api/rent")).status !== "RUNNING"; i++);
  const restarted = await (await post("/api/rent/restart", {})).json();
  assert.deepEqual(runpod.state.actions.slice(-1), [`${stopped.id}:restart`]);
  assert.ok(["STARTING", "RUNNING"].includes(restarted.status), restarted.status);
  assert.equal(readEnv(envFile).RUNPOD_POD_ID, stopped.id, "the same machine");
  for (let i = 0; i < 4 && (await json("/api/rent")).status !== "RUNNING"; i++);
  const stoppedAgain = await (await post("/api/rent/stop", {})).json();
  assert.equal(stoppedAgain.status, "EXITED");
  const remote = await json(`/api/model?id=${QWEN}`);
  assert.ok(remote.plan.steps.length >= 3);
  // Restarting a stopped machine starts it.
  const fromStopped = await (await post("/api/rent/restart", {})).json();
  assert.deepEqual(runpod.state.actions.slice(-2), [`${stopped.id}:restart`, `${stopped.id}:start`]);
  assert.ok(["STARTING", "RUNNING"].includes(fromStopped.status), fromStopped.status);
  for (let i = 0; i < 4 && (await json("/api/rent")).status !== "RUNNING"; i++);
  assert.equal((await (await post("/api/rent/stop", {})).json()).status, "EXITED");
});

test("a stopped machine's plan note, when the server address is set by hand, says it is stopped", async () => {
  // The user points the chat server at the stopped machine's address themselves.
  const id = readEnv(envFile).RUNPOD_POD_ID;
  ollama.state.down = true;
  assert.equal((await post("/api/settings", { OLLAMA_SERVER: ollama.url, OLLAMA_SERVER_GB: "48" })).status, 200);
  const { plan } = await json(`/api/model?id=${QWEN}`);
  assert.match(plan.steps[0].text, /rented GPU is stopped/);
  ollama.state.down = false;
  assert.equal(readEnv(envFile).RUNPOD_POD_ID, id);
});

test("a machine rented with a key that is then removed is still accounted for: the error names the way out", async () => {
  await post("/api/settings", { RUNPOD_API_KEY: "" });
  const stop = await post("/api/rent/stop", {});
  assert.equal(stop.status, 400);
  assert.match((await stop.json()).error, /The RunPod key is gone but a machine is still rented\. Enter the key of the account that rented it[\s\S]*stops by itself after \d+ minutes/);
  assert.equal((await json("/api/state")).rental.rented, true, "the machine is still shown");
  await post("/api/settings", { RUNPOD_API_KEY: KEY });
});

test("deleting removes the machine, the address and every trace in the settings", async () => {
  const gone = await (await post("/api/rent/delete", {})).json();
  assert.deepEqual(gone, { rented: false });
  const saved = readEnv(envFile);
  assert.equal(saved.RUNPOD_POD_ID, undefined);
  assert.equal(saved.OLLAMA_SERVER, undefined);
  assert.equal(saved.RUNPOD_API_KEY, KEY, "the key stays for next time");
  assert.deepEqual(await json("/api/rent"), { rented: false });
  assert.equal((await json("/api/state")).chatServer, null);
  assert.equal((await post("/api/rent/stop", {})).status, 404);
});

test("a machine deleted at RunPod itself is forgotten on the next look", async () => {
  const r = await (await post("/api/rent", { gb: 24, diskGb: 50 })).json();
  assert.equal(r.status, "PROVISIONING");
  assert.equal(r.costPerHour, 0.44);
  runpod.state.pods[r.id].status = "TERMINATED";
  assert.deepEqual(await json("/api/rent"), { rented: false, gone: true });
  assert.equal(readEnv(envFile).RUNPOD_POD_ID, undefined);
  assert.equal(readEnv(envFile).OLLAMA_SERVER, undefined);
});

test("a refused key is explained and the saved state is kept", async () => {
  const r = await (await post("/api/rent", { gb: 24 })).json();
  runpod.state.badKey = true;
  const status = await json("/api/rent");
  assert.equal(status.rented, true);
  assert.equal(status.id, r.id);
  assert.match(status.error, /refused the API key/);
  assert.equal((await post("/api/rent/stop", {})).status, 401);
  runpod.state.badKey = false;
  await post("/api/rent/delete", {});
});

test("when the full image cannot be pulled, a plain Ollama machine is rented instead and image models stay local", async () => {
  const file = path.join(home, "plain.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => false });
  const r = await rental.rent({ gb: 24, diskGb: 50 });
  const made = runpod.state.created.at(-1);
  assert.equal(made.image, "ollama/ollama");
  assert.deepEqual(made.ports, ["11434/http"]);
  assert.equal(r.images, false);
  assert.equal(r.agent, null);
  assert.equal(readEnv(file).GPU_AGENT, undefined, "no agent to point image models at");
  assert.equal(readEnv(file).OLLAMA_SERVER, ollama.url);
  await rental.remove();
  assert.equal(readEnv(file).RUNPOD_POD_AGENT, undefined);
});

test("a registry login chosen in Settings keeps the image private: it travels with the pod and the public check is skipped", async () => {
  const { registries } = await json("/api/rent/registries");
  assert.deepEqual(registries, [{ id: "reg_abc123", name: "GitHub packages" }, { id: "reg_other", name: "Docker Hub" }]);
  assert.equal((await post("/api/settings", { RUNPOD_REGISTRY_AUTH: "bad id!" })).status, 400);
  const file = path.join(home, "private.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY, RUNPOD_REGISTRY_AUTH: "reg_abc123" });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => false });
  const r = await rental.rent({ gb: 24, diskGb: 50 });
  const made = runpod.state.created.at(-1);
  assert.equal(made.registry, "reg_abc123");
  assert.notEqual(made.image, "ollama/ollama");
  assert.equal(r.images, true);
  await rental.remove();
});

test("a page asking several times at once costs one RunPod call, and a throttled key gets the last known answer", async () => {
  let clock = 1_700_000_000_000;
  const file = path.join(home, "throttle.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => true, now: () => clock });
  await rental.rent({ gb: 24, diskGb: 50 });
  const before = runpod.state.calls.filter((c) => c.startsWith("GET /pods/")).length;
  const [a, b, c] = await Promise.all([rental.status(), rental.status(), rental.status()]);
  assert.equal(runpod.state.calls.filter((cl) => cl.startsWith("GET /pods/")).length, before + 1, "three askers, one call");
  assert.equal(a, b);
  assert.equal(b, c);
  clock += 2000;
  await rental.status({ probe: false });
  assert.equal(runpod.state.calls.filter((cl) => cl.startsWith("GET /pods/")).length, before + 1, "a fresh answer is reused for a few seconds");
  clock += 5000;
  await rental.status({ probe: false });
  assert.equal(runpod.state.calls.filter((cl) => cl.startsWith("GET /pods/")).length, before + 2);
  // RunPod throttles: the catalogue falls back to the last prices, and nothing is asked again for half a minute.
  const tiers = await rental.tiers();
  runpod.state.rateLimited = true;
  clock += 16 * 60e3;
  const calls = runpod.state.calls.length;
  const stale = await rental.tiers();
  assert.deepEqual(stale, tiers, "yesterday's prices beat none");
  assert.equal(runpod.state.calls.length, calls + 1, "the one throttled call");
  await assert.rejects(rental.remove(), /stopped answering this account for now; it accepts requests again in \d+ seconds/);
  const kept = await rental.status();
  assert.equal(kept.rented, true, "the machine is still shown");
  assert.match(kept.error, /stopped answering this account/);
  assert.equal(runpod.state.calls.length, calls + 1, "nothing else reached RunPod during the back-off");
  // A fresh key is not held to the old key's back-off.
  writeEnv(file, { RUNPOD_API_KEY: `${KEY}` });
  runpod.state.rateLimited = false;
  writeEnv(file, { RUNPOD_API_KEY: "rpa_anotherkey_0123456789abcdef" });
  runpod.state.extraKeys = ["rpa_anotherkey_0123456789abcdef"];
  const fresh = await rental.status({ probe: false });
  assert.equal(fresh.rented, true);
  assert.equal(fresh.error, undefined, "the new key is asked straight away");
  clock += 31e3;
  await rental.remove();
});

test("a start has a deadline for each thing it can be waiting on, and a machine that answers has none", () => {
  const at = 2_000_000_000_000;
  const asked = at - 4 * 60e3;
  const min = (d) => Math.round((d.at - at) / 60e3);
  // The host is still fetching the image: counted from when the machine was asked for, longer at Vast.ai.
  assert.deepEqual(startDeadline({ rented: true, status: "STARTING", startAskedAt: asked }, at), { at: asked + 15 * 60e3, why: "container" });
  assert.deepEqual(startDeadline({ rented: true, status: "RUNNING", containerUp: false, startAskedAt: asked }, at), { at: asked + 15 * 60e3, why: "container" });
  assert.equal(startDeadline({ rented: true, provider: "vast", status: "STARTING", startAskedAt: asked }, at).at, asked + 25 * 60e3);
  // The container runs: counted from when it began. A wait on Cloudflare may mend; a shut port or a refusal does not, and gets less.
  const up = { rented: true, provider: "vast", status: "RUNNING", containerUp: true, url: "", startAskedAt: asked, uptimeSeconds: 60 };
  assert.deepEqual([startDeadline({ ...up, tunnelWait: "cloudflare" }, at).why, min(startDeadline({ ...up, tunnelWait: "cloudflare" }, at))], ["address:cloudflare", 4]);
  assert.deepEqual([startDeadline({ ...up, tunnelWait: "unreachable" }, at).why, min(startDeadline({ ...up, tunnelWait: "unreachable" }, at))], ["address:unreachable", 2]);
  assert.deepEqual([startDeadline({ ...up, url: "https://a.trycloudflare.com" }, at).why, min(startDeadline({ ...up, url: "https://a.trycloudflare.com" }, at))], ["silent", 5]);
  assert.deepEqual([startDeadline({ ...up, provider: "runpod", url: "https://x", agentRefused: true }, at).why, min(startDeadline({ ...up, provider: "runpod", url: "https://x", agentRefused: true }, at))], ["refused", 1]);
  // Nothing to wait out: it answers, it is stopped, or it waits for its host's card with no hour billing.
  assert.equal(startDeadline({ ...up, ready: true }, at), null);
  assert.equal(startDeadline({ rented: true, status: "EXITED", startAskedAt: asked }, at), null);
  assert.equal(startDeadline({ ...up, waitingForGpu: true }, at), null);
  assert.equal(startDeadline({ rented: false }, at), null);
  assert.ok(START_LIMITS.address.cloudflare > START_LIMITS.address.unreachable);
});

test("a machine that never comes up is ended by the site: deleted when it has never answered, stopped when it has run before, and the page is told what happened", async (t) => {
  let clock = 1_900_000_000_000;
  const file = path.join(home, "gaveup.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const told = [];
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => false, now: () => clock, onWatch: (e) => told.push(e) });
  t.after(async () => {
    runpod.state.noContainer = false;
    ollama.state.down = false;
    if (readEnv(file).RUNPOD_POD_ID) await rental.remove().catch(() => {});
  });
  // A host that never starts the container: RunPod lists the machine as running, nothing on it answers, and the hour bills.
  runpod.state.noContainer = true;
  ollama.state.down = true;
  const rented = await rental.rent({ gb: 24, diskGb: 50 });
  const asked = clock;
  let r = await rental.status();
  r = await rental.status();
  assert.deepEqual([r.status, r.containerUp, r.giveUpWhy, r.giveUpAt], ["RUNNING", false, "container", asked + START_LIMITS.container.runpod * 60e3], "the status says when it will be given up on");
  clock += 14 * 60e3;
  assert.equal(await rental.checkStart(), null, "not before its time");
  assert.equal((await rental.status({ probe: false })).rented, true);
  clock += 2 * 60e3;
  const gone = await rental.checkStart();
  assert.deepEqual([gone.action, gone.why, gone.provider, gone.gb, gone.diskGb, gone.minutes], ["deleted", "container", "runpod", 24, 50, 16], "never answered: nothing is on it, so it is deleted and its disk does not bill either");
  assert.equal(runpod.state.pods[rented.id]?.status ?? "TERMINATED", "TERMINATED");
  r = await rental.status();
  assert.deepEqual([r.rented, r.gaveUp.action, r.gaveUp.why], [false, "deleted", "container"], "kept for the page, with nothing rented");
  assert.deepEqual(told.map((e) => e.kind), ["gaveup"]);
  assert.match(told[0].text, /never came up: its host never started it\. It was deleted so it stops billing/);
  assert.equal(await rental.checkStart(), null, "nothing left to end");
  // The next one comes up: the start is over, nothing is waited on, and the old outcome is no longer told.
  runpod.state.noContainer = false;
  ollama.state.down = false;
  await rental.rent({ gb: 24, diskGb: 50 });
  for (let i = 0; i < 4 && !r.ready; i++) r = await rental.status();
  assert.deepEqual([r.ready, r.giveUpAt, r.gaveUp], [true, undefined, undefined]);
  assert.equal(readEnv(file).RUNPOD_POD_UP, "1");
  clock += 3 * 3600e3;
  assert.equal(await rental.checkStart(), null, "a machine that answered is not watched");
  // Stopped, started again, and this time nothing on it answers: it has models on its disk, so it is stopped, not deleted.
  clock += 10e3;
  await rental.stop();
  clock += 10e3;
  ollama.state.down = true;
  await rental.start();
  for (let i = 0; i < 4 && r.status !== "RUNNING"; i++) {
    clock += 10e3;
    r = await rental.status();
  }
  clock += 10e3;
  r = await rental.status();
  assert.deepEqual([r.status, r.ready, r.giveUpWhy], ["RUNNING", false, "silent"]);
  clock += START_LIMITS.silent * 60e3;
  const stopped = await rental.checkStart();
  assert.deepEqual([stopped.action, stopped.why], ["stopped", "silent"]);
  ollama.state.down = false;
  clock += 10e3;
  r = await rental.status({ probe: false });
  assert.deepEqual([r.rented, r.status, r.stopReason, r.gaveUp.action], [true, "EXITED", "nostart:silent", "stopped"]);
  await rental.remove();
});

test("one rental can never spend a key: calls beyond the budget are answered from what was last known", async () => {
  let clock = 1_800_000_000_000;
  const file = path.join(home, "budget.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => true, statusTtl: 0, now: () => clock });
  await rental.rent({ gb: 24, diskGb: 50 });
  const before = runpod.state.calls.length;
  // A runaway page: a hundred status requests in a minute.
  let kept = 0;
  for (let i = 0; i < 100; i++) {
    const r = await rental.status({ probe: false });
    if (r.error) kept++;
    clock += 500;
  }
  const made = runpod.state.calls.length - before;
  assert.ok(made <= 60, `at most sixty calls reached RunPod, not ${made}`);
  assert.ok(kept >= 40, "the rest were answered from the last known status");
  // The budget refills with time.
  clock += 61e3;
  assert.equal((await rental.status({ probe: false })).error, undefined);
  await rental.remove();
});

test("the idle watch stops a machine nobody has used, but not during a download or when turned off", async () => {
  let clock = 1_000_000_000_000;
  const file = path.join(home, "idle.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY, RUNPOD_IDLE_MINUTES: "20" });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => true, statusTtl: 0, now: () => clock });
  assert.equal(await rental.checkIdle(), false, "nothing rented");
  const r = await rental.rent({ gb: 24, diskGb: 50 });
  assert.equal(runpod.state.created.at(-1).env.HF_IDLE_MINUTES, "20", "the machine's own watch gets the same idle time");
  await rental.status({ probe: false });
  await rental.status({ probe: false });
  assert.equal((await rental.status({ probe: false })).status, "RUNNING");
  clock += 19 * 60e3;
  assert.equal(await rental.checkIdle(), false, "not idle long enough");
  assert.equal(readEnv(file).RUNPOD_LAST_ACTIVITY !== undefined, true, "the activity clock is kept in the settings, so a restart does not reset it");
  clock += 2 * 60e3;
  const release = rental.hold();
  assert.equal(await rental.checkIdle(), false, "a download keeps it awake");
  release();
  assert.equal(await rental.checkIdle(), false, "the download just ended, so the clock restarted");
  clock += 21 * 60e3;
  rental.touch();
  assert.equal(await rental.checkIdle(), false, "a chat restarted it too");
  // A clip the browser asked the machine for directly: the site never saw
  // it start, but the machine says it is working, and that is activity.
  clock += 21 * 60e3;
  agent.state.busy = true;
  assert.equal(await rental.checkIdle(), false, "a machine at work is never stopped as idle");
  agent.state.busy = false;
  assert.equal(await rental.checkIdle(), false, "seen working a moment ago: the clock started over");
  // A machine that cannot be asked (a dropped link to it) may be mid-clip:
  // not idle, for half an hour of not knowing.
  clock += 21 * 60e3;
  agent.state.down = true;
  assert.equal(await rental.checkIdle(), false, "unknown is not idle");
  assert.equal(runpod.state.pods[r.id].status, "RUNNING");
  agent.state.down = false;
  clock += 21 * 60e3;
  assert.equal(await rental.checkIdle(), true, "reachable and idle: stopped");
  assert.equal(runpod.state.pods[r.id].status, "EXITED");
  assert.equal(readEnv(file).OLLAMA_SERVER, undefined);
  assert.equal(readEnv(file).RUNPOD_LAST_STOP, "idle:20");
  assert.equal((await rental.status({ probe: false })).stopReason, "idle:20", "the card can say why it stopped");
  assert.equal(await rental.checkIdle(), false, "already stopped");
  // A machine last seen stopped is not asked about every minute: that only spends the account's allowance.
  const before = runpod.state.calls.length;
  clock += 60e3;
  await rental.checkIdle();
  clock += 60e3;
  await rental.checkIdle();
  assert.equal(runpod.state.calls.length, before, "no RunPod call while it is known to be stopped");
  clock += 15 * 60e3;
  await rental.checkIdle();
  assert.equal(runpod.state.calls.length, before + 1, "looked at again after a quarter of an hour");
  // A download that never ends cannot keep the machine awake for ever.
  await rental.start();
  await rental.status({ probe: false });
  await rental.status({ probe: false });
  assert.equal((await rental.status({ probe: false })).status, "RUNNING");
  const stuck = rental.hold();
  clock += 5 * 3600e3;
  assert.equal(await rental.checkIdle(), false, "a download of five hours still counts");
  clock += 2 * 3600e3;
  assert.equal(await rental.checkIdle(), true, "after six hours the hold has expired and the idle machine stops");
  stuck();
  // A session that has cost more than the cap stops even while in use.
  await rental.start();
  assert.ok(!readEnv(file).RUNPOD_LAST_STOP, "a start clears the reason");
  await rental.status({ probe: false });
  await rental.status({ probe: false });
  writeEnv(file, { RUNPOD_MAX_SPEND: "0.3" });
  for (let i = 0; i < 6; i++) await rental.status({ probe: false });
  assert.ok((await rental.status({ probe: false })).spent >= 0.3, "the stand-in machine has run long enough to pass the cap");
  rental.touch();
  clock += 6 * 60e3;
  // Not in the middle of a clip, though: the cap stops it as soon as the clip ends.
  agent.state.busy = true;
  assert.equal(await rental.checkIdle(), false, "over the cap but at work: it goes on");
  assert.ok(!readEnv(file).RUNPOD_LAST_STOP);
  agent.state.busy = false;
  clock += 61e3;
  // Just used, so someone is there: the stop at the cap is announced with
  // ten minutes to raise the cap, then comes.
  assert.equal(await rental.checkIdle(), false, "over the cap with someone there: announced first");
  assert.ok((await rental.status({ probe: false })).capGraceUntil > clock, "the time the stop comes is told");
  clock += 11 * 60e3;
  assert.equal(await rental.checkIdle(), true, "stopped at the cap once the notice has run out");
  assert.equal(readEnv(file).RUNPOD_LAST_STOP, "cap:0.3");
  writeEnv(file, { RUNPOD_MAX_SPEND: "0" });
  // Turned off, it never stops; quitting still does unless that is off too.
  await rental.start();
  await rental.status({ probe: false });
  await rental.status({ probe: false });
  writeEnv(file, { RUNPOD_IDLE_MINUTES: "0" });
  clock += 24 * 3600e3;
  assert.equal(await rental.checkIdle(), false);
  assert.equal(await rental.stopOnQuit(), true);
  assert.equal(runpod.state.pods[r.id].status, "EXITED");
  assert.equal(await rental.stopOnQuit(), false, "nothing running");
  await rental.start();
  writeEnv(file, { RUNPOD_STOP_ON_QUIT: "0" });
  assert.equal(await rental.stopOnQuit(), false);
  assert.notEqual(runpod.state.pods[r.id].status, "EXITED");
  await rental.remove();
});

test("what today's machines cost is counted across stops, starts and a restart of the server, and the cap is on that total", async () => {
  let clock = Date.UTC(2026, 9, 12, 10, 0, 0);
  const file = path.join(home, "meter.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const make = () => createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, agentUrl: () => agent.url, imageCheck: async () => true, statusTtl: 0, now: () => clock });
  let rental = make();
  const r = await rental.rent({ gb: 24, diskGb: 50 });
  for (let i = 0; i < 6; i++) await rental.status({ probe: false });
  const first = await rental.status({ probe: false });
  assert.equal(first.status, "RUNNING");
  assert.ok(first.spent > 0 && first.spentToday >= first.spent, "the day's total is at least this stretch");
  assert.equal(first.diskPerDay, Math.round(((50 * 0.1) / 30) * 10000) / 10000, "the disk's cost a day while running");
  await rental.stop();
  const stopped = await rental.status({ probe: false });
  assert.equal(stopped.diskPerDay, Math.round(((50 * 0.2) / 30) * 10000) / 10000, "twice as much a day while stopped");
  assert.equal(stopped.spentToday, first.spentToday, "a stop keeps the count");
  // A new server reads the count back and goes on from it after a start.
  rental = make();
  await rental.start();
  for (let i = 0; i < 2; i++) await rental.status({ probe: false });
  const second = await rental.status({ probe: false });
  assert.ok(second.spent < first.spent, "the stretch starts over");
  assert.ok(second.spentToday > first.spentToday, "the day's total goes on");
  assert.ok(Math.abs(second.spentToday - (first.spentToday + second.spent)) < 0.02, "first stretch plus second");
  // The cap is on the day, not on the stretch since the last start.
  writeEnv(file, { RUNPOD_MAX_SPEND: String(second.spentToday) });
  rental.touch();
  clock += 6 * 60e3;
  // Someone is at it (a touch four minutes ago): the stop is announced, ten
  // minutes' notice to raise the cap, and comes only after that.
  assert.equal(await rental.checkIdle(), false, "at the cap with someone there: announced, not yet stopped");
  const announced = await rental.status({ probe: false });
  assert.equal(announced.status, "RUNNING");
  assert.equal(announced.capGraceUntil, clock + 10 * 60e3, "when the stop comes");
  clock += 11 * 60e3;
  assert.equal(await rental.checkIdle(), true, "stopped at the cap on the day's total");
  assert.equal(readEnv(file).RUNPOD_LAST_STOP, `cap:${second.spentToday}`);
  assert.equal((await rental.status({ probe: false })).capGraceUntil, null);
  // Midnight UTC starts the count again.
  clock = Date.UTC(2026, 9, 13, 0, 1, 0);
  assert.equal((await rental.status({ probe: false })).spentToday, 0);
  await rental.remove();
});

test("half an hour idle whatever the card costs, unless one is set, and the minutes travel to the machine's own watch", async () => {
  const file = path.join(home, "pricey.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, imageCheck: async () => true, statusTtl: 0 });
  assert.equal(rental.idleMinutes(), 30, "nothing rented: the plain default");
  // With the cheaper 80 GB card taken, the H100 at $2.69 an hour is the offer.
  const a100 = GPUS.find((g) => g.name === "A100 PCIe");
  const was = a100.availability;
  a100.availability = "NONE";
  try {
    await rental.rent({ gb: 80, diskGb: 100 });
  } finally {
    a100.availability = was;
  }
  assert.equal(runpod.state.created.at(-1).env.HF_IDLE_MINUTES, "30", "an H100 at $2.69 an hour: half an hour on the machine too");
  assert.equal(rental.idleMinutes(), 30);
  assert.equal((await rental.status({ probe: false })).idleMinutes, 30);
  writeEnv(file, { RUNPOD_IDLE_MINUTES: "45" });
  assert.equal(rental.idleMinutes(), 45, "a setting wins");
  await rental.remove();
  writeEnv(file, { RUNPOD_IDLE_MINUTES: "" });
  await rental.rent({ gb: 24, diskGb: 50 });
  assert.equal(runpod.state.created.at(-1).env.HF_IDLE_MINUTES, "30", "a cheap card keeps half an hour");
  await rental.remove();
});

test("other machines on the account are listed with what their disks cost a day, and deleted on request; the bill tells GPU time from disks", async () => {
  const file = path.join(home, "others.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const rental = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, imageCheck: async () => true, statusTtl: 0 });
  // Two machines from earlier sessions, stopped, that this rental knows nothing of.
  const orphanFile = path.join(home, "orphan.env");
  writeEnv(orphanFile, { RUNPOD_API_KEY: KEY });
  const earlier = createRental({ env: () => readEnv(orphanFile), save: (u) => writeEnv(orphanFile, u), base: runpod.base, proxyUrl: () => ollama.url, imageCheck: async () => true, statusTtl: 0 });
  const a = await earlier.rent({ gb: 24, diskGb: 50 });
  for (let i = 0; i < 3; i++) await earlier.status({ probe: false });
  await earlier.stop();
  writeEnv(orphanFile, { RUNPOD_POD_ID: "" });
  const b = await earlier.rent({ gb: 48, diskGb: 200 });
  await earlier.stop();
  writeEnv(orphanFile, { RUNPOD_POD_ID: "" });
  // Our own machine is not among the others.
  const mine = await rental.rent({ gb: 24, diskGb: 50 });
  const others = await rental.others();
  // Earlier tests left stopped machines of their own on the stand-in account; they count too.
  assert.ok(others.some((o) => o.id === a.id) && others.some((o) => o.id === b.id));
  assert.ok(!others.some((o) => o.id === mine.id), "never this rental's own machine");
  assert.ok(others.every((o) => o.status === "EXITED" && !o.running));
  assert.equal(others.find((o) => o.id === b.id).diskGb, 200);
  assert.equal(others.find((o) => o.id === b.id).diskPerDay, Math.round(((200 * 0.2) / 30) * 10000) / 10000);
  const calls = runpod.state.calls.length;
  await rental.others();
  assert.equal(runpod.state.calls.length, calls, "asked once, then remembered for a while");
  // The bill: one record a pod, GPU apart from disk, ours marked.
  for (let i = 0; i < 3; i++) await rental.status({ probe: false });
  const bill = await rental.spend();
  assert.ok(bill.pods.some((p) => p.id === mine.id && p.ours));
  assert.ok(bill.pods.some((p) => p.id === a.id && !p.ours && p.gpu > 0 && p.disk > 0));
  assert.ok(bill.total.total >= bill.total.gpu + bill.total.disk - 0.01);
  assert.equal(bill.days.length, 1);
  assert.equal(typeof bill.metered, "number");
  // Deleting one leaves the other; deleting with no list clears them all, never ours.
  assert.deepEqual(await rental.removeOthers([a.id]), [a.id]);
  assert.equal(runpod.state.pods[a.id].status, "TERMINATED");
  assert.equal(runpod.state.pods[b.id].status, "EXITED");
  const rest = await rental.removeOthers();
  assert.ok(rest.includes(b.id) && !rest.includes(mine.id));
  assert.equal(runpod.state.pods[mine.id].status !== "TERMINATED", true);
  assert.deepEqual(await rental.others(), []);
  // Through the site: the same two routes.
  writeEnv(envFile, { RUNPOD_API_KEY: KEY });
  const over = await (await get("/api/rent/others")).json();
  assert.ok(Array.isArray(over.others));
  const spend = await (await get("/api/rent/spend")).json();
  assert.ok(Array.isArray(spend.days) && Array.isArray(spend.pods));
  await rental.remove();
});

test("a download asked to stop the machine when it is over does so, unless another download is still going", async () => {
  // A server of its own, whose budget of RunPod calls the tests above have not used.
  const ownEnv = path.join(home, "stopafter.env");
  writeEnv(ownEnv, { RUNPOD_API_KEY: KEY, RUNPOD_IDLE_MINUTES: "0" });
  const own = createServer({ adult: true, envFile: ownEnv, scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: stub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, writtenSummaries: false, runpodBase: runpod.base, runpodProxy: () => ollama.url, runpodAgent: () => agent.url, runpodImageCheck: async () => true, runpodStatusTtl: 0, idleWatch: false, doneStopDelayMs: 60 });
  await new Promise((resolve) => own.listen(0, "127.0.0.1", resolve));
  const ownBase = `http://127.0.0.1:${own.address().port}`;
  const get = (p) => fetch(ownBase + p);
  const post = (p, body) => fetch(ownBase + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = async (p) => (await get(p)).json();
  const rented = await (await post("/api/rent", { gb: 24, diskGb: 50 })).json();
  assert.ok(rented.id);
  for (let i = 0; i < 3; i++) await json("/api/rent");
  assert.equal((await json("/api/rent")).status, "RUNNING");
  // Two downloads; the first asked to stop the machine. It finishes first,
  // but the second, started later, is still going, so the machine stays up.
  agent.state.slowMs = 40;
  const quick = await (await post("/api/run", { kind: "pull-image-model", args: { repo: "stabilityai/stable-diffusion-xl-base-1.0", file: "sd_xl_base_1.0.safetensors" }, where: "rented", stopAfter: true })).json();
  await new Promise((r) => setTimeout(r, 400));
  const slow = await (await post("/api/run", { kind: "pull-image-model", args: { repo: "stabilityai/stable-diffusion-xl-base-1.0", file: "slow.bin" }, where: "rented" })).json();
  assert.ok(quick.id && slow.id);
  const wait = async (id) => {
    for (let i = 0; i < 400; i++) {
      const run = (await json("/api/runs")).runs.find((r) => r.id === id);
      if (run && run.status !== "running") return run.status;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error("never finished");
  };
  await wait(quick.id);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await json("/api/rent")).status, "RUNNING", "the other download keeps it up");
  // The flag can be put on the running one from the page, and taken back.
  assert.equal((await (await post(`/api/runs/${slow.id}/stop-after`, { on: true })).json()).stopAfter, true);
  assert.equal((await (await post(`/api/runs/${slow.id}/stop-after`, { on: false })).json()).stopAfter, false);
  assert.equal((await (await post(`/api/runs/${slow.id}/stop-after`, {})).json()).stopAfter, true);
  // A request at work on the machine when the moment comes (a queue that
  // started as the model arrived) keeps it up: the stop waits a little
  // after the download and looks first.
  agent.state.busy = true;
  await wait(slow.id);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(runpod.state.pods[rented.id].status, "RUNNING", "busy a moment after the download: not stopped");
  agent.state.busy = false;
  const third = await (await post("/api/run", { kind: "pull-image-model", args: { repo: "stabilityai/stable-diffusion-xl-base-1.0", file: "sd_xl_base_1.0.safetensors" }, where: "rented", stopAfter: true })).json();
  await wait(third.id);
  // The stand-in's own record, not the site's status, which spends the per-minute budget of RunPod calls.
  for (let i = 0; i < 80 && runpod.state.pods[rented.id].status === "RUNNING"; i++) await new Promise((r) => setTimeout(r, 25));
  const after = await json("/api/rent");
  assert.equal(after.status, "EXITED", "the last download over, the machine stops");
  assert.equal(after.stopReason, "done");
  assert.equal((await (await post(`/api/runs/nope/stop-after`, {})).status), 404);
  agent.state.slowMs = undefined;
  await post("/api/rent/delete", {});
  own.close();
});

test("a download that failed does not stop the machine, and its flag never reaches a machine rented after it; a balance short of an hour of the card is said before renting", async () => {
  const ownEnv = path.join(home, "stopfailed.env");
  writeEnv(ownEnv, { RUNPOD_API_KEY: KEY, RUNPOD_IDLE_MINUTES: "0" });
  const own = createServer({ adult: true, envFile: ownEnv, scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: stub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, writtenSummaries: false, runpodBase: runpod.base, runpodProxy: () => ollama.url, runpodAgent: () => agent.url, runpodImageCheck: async () => true, runpodStatusTtl: 0, idleWatch: false, doneStopDelayMs: 60 });
  await new Promise((resolve) => own.listen(0, "127.0.0.1", resolve));
  const ownBase = `http://127.0.0.1:${own.address().port}`;
  const post = (p, body) => fetch(ownBase + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = async (p) => (await fetch(ownBase + p)).json();
  const saved = { ...machineWait };
  Object.assign(machineWait, { ceilingMs: 600, mostMs: 1500, noteEveryMs: 300, statusEveryMs: 100, pollMs: 50 });
  try {
    // Short of an hour of the card: refused with the reason, and no machine made.
    runpod.state.balance = 0.4;
    const before = runpod.state.created.length;
    const poor = await post("/api/rent", { gb: 24, diskGb: 50 });
    assert.equal(poor.status, 402);
    assert.match((await poor.json()).error, /RunPod's balance is \$0\.40, short of an hour of this card \(\$\d+\.\d\d\): RunPod stops a machine when the balance runs out, and will not start one without an hour's credit for it\. Add funds at RunPod, then rent again\./);
    assert.equal(runpod.state.created.length, before, "nothing was rented");
    runpod.state.balance = 40;
    assert.deepEqual((await json("/api/rent/options?fresh=1")).balance, { usd: 40, prepaid: true });
    // A host that never starts the container, and a download asked to stop the machine when it is over.
    runpod.state.noContainer = true;
    agent.state.down = true;
    const rented = await (await post("/api/rent", { gb: 24, diskGb: 50 })).json();
    assert.ok(rented.id);
    const run = await (await post("/api/run", { kind: "pull-image-model", args: { repo: "stabilityai/stable-diffusion-xl-base-1.0", file: "sd_xl_base_1.0.safetensors" }, where: "rented", stopAfter: true })).json();
    let status = "running";
    for (let i = 0; i < 200 && status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 25));
      status = (await json("/api/runs")).runs.find((r) => r.id === run.id)?.status ?? "running";
    }
    assert.equal(status, "failed", "the download gave up on a machine that never came up");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(runpod.state.pods[rented.id].status, "RUNNING", "a failed download leaves the machine as it is");
    assert.ok(!runpod.state.actions.includes(`${rented.id}:stop`));
    // A pull that moves is waited for past the ceiling, up to the most.
    runpod.state.pullProgress = true;
    const t = Date.now();
    const slow = await (await post("/api/run", { kind: "pull-image-model", args: { repo: "stabilityai/stable-diffusion-xl-base-1.0", file: "slow.bin" }, where: "rented" })).json();
    status = "running";
    for (let i = 0; i < 400 && status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 25));
      status = (await json("/api/runs")).runs.find((r) => r.id === slow.id)?.status ?? "running";
    }
    assert.equal(status, "failed");
    assert.ok(Date.now() - t > 1400, `a moving pull is waited for past the ceiling (${Date.now() - t} ms)`);
  } finally {
    Object.assign(machineWait, saved);
    runpod.state.noContainer = false;
    runpod.state.pullProgress = false;
    runpod.state.balance = null;
    agent.state.down = false;
    await post("/api/rent/delete", {}).catch(() => {});
    own.close();
  }
});

test("one machine at a time: renting is refused while another HuggingFound machine runs on the account", async () => {
  const file = path.join(home, "second.env");
  writeEnv(file, { RUNPOD_API_KEY: KEY });
  const first = createRental({ env: () => readEnv(file), save: (u) => writeEnv(file, u), base: runpod.base, proxyUrl: () => ollama.url, imageCheck: async () => true, statusTtl: 0 });
  const a = await first.rent({ gb: 24, diskGb: 50 });
  await first.status({ probe: false });
  await first.status({ probe: false });
  assert.equal((await first.status({ probe: false })).status, "RUNNING");
  const other = path.join(home, "second-b.env");
  writeEnv(other, { RUNPOD_API_KEY: KEY });
  const second = createRental({ env: () => readEnv(other), save: (u) => writeEnv(other, u), base: runpod.base, proxyUrl: () => ollama.url, imageCheck: async () => true, statusTtl: 0 });
  await assert.rejects(second.rent({ gb: 24, diskGb: 50 }), /Another HuggingFound machine is already running on this RunPod account \(NVIDIA GeForce RTX 4090, \$0\.44 an hour, pod\d+abc\)\. One machine at a time/);
  assert.equal(Object.values(runpod.state.pods).filter((p) => p.status !== "TERMINATED" && p.status !== "EXITED").length, 1, "nothing new was made");
  await first.stop();
  // Stopped, it no longer blocks; it is only listed as another machine.
  const b = await second.rent({ gb: 24, diskGb: 50 });
  assert.ok(b.id && b.id !== a.id);
  assert.ok((await second.others()).some((o) => o.id === a.id && !o.running));
  await second.remove();
  await first.remove();
});

test("the machine's disk grows for a model that does not fit it, and never shrinks", async () => {
  const res = await post("/api/rent", { gb: 24, diskGb: 50 });
  assert.equal(res.status, 200, await res.text());
  const grown = await post("/api/rent/grow", { diskGb: 160 });
  const text = await grown.text();
  assert.equal(grown.status, 200, text);
  assert.equal(JSON.parse(text).diskGb, 160, "the status carries the new size");
  assert.deepEqual(runpod.state.patched.at(-1).mounts, { persistent: { size: 160, path: "/root/.ollama" } }, "the same mount, bigger");
  assert.equal((await json("/api/rent")).diskGb, 160);
  const smaller = await post("/api/rent/grow", { diskGb: 100 });
  assert.equal(smaller.status, 400);
  assert.match((await smaller.json()).error, /160 GB already; RunPod grows a disk but never shrinks one/);
  assert.equal((await post("/api/rent/delete", {})).status, 200);
});

test("a chat model the machine's disk has no room for is stopped before the pull: in its plan, when the download is pressed, and once a machine that was not answering says what it holds", async () => {
  const LLAMA = "bartowski/Llama-3.2-3B-Instruct-GGUF";
  const kept = ollama.state.models;
  const res = await post("/api/rent", { gb: 24, diskGb: 50 });
  assert.equal(res.status, 200, await res.text());
  // Nothing on the disk: the 4.7 GB model fits, its step carries its size, and a rental made from its window would take a disk that holds it.
  ollama.state.models = [];
  agent.state.diskUsedGb = 0;
  let got = await json(`/api/model?id=${QWEN}`);
  assert.equal(got.plan.runnable, true, got.plan.reason);
  assert.deepEqual(got.plan.steps[0].args, { name: PULLED, gb: got.plan.file.gb });
  assert.equal(got.choice.diskGb, 50);
  const fresh = got.plan.steps[0].args;
  // Chat models lie in Ollama's store, beside the folders the machine counts: 47 GB of them leave no room on a 50 GB disk.
  ollama.state.models = [{ name: "big:latest", size: 47 * 1024 ** 3 }];
  got = await json(`/api/model?id=${QWEN}`);
  assert.deepEqual([got.plan.runnable, got.plan.needsDisk, got.plan.steps.length], [false, true, 0]);
  assert.match(got.plan.reason, /needs 4\.7 GB more on the rented machine's storage disk .* its 50 GB disk has no room for that \(3\.0 GB free of 50\)\. Grow the disk to 70 GB/);
  assert.equal(got.choice.diskGb, 70, "a machine rented in its place would take the bigger disk");
  // A window drawn before the disk filled still has its button: the download is refused when it is pressed, and Ollama is never asked.
  const pulls = ollama.state.pulls.length;
  const refused = await post("/api/run", { kind: "pull-model", args: fresh, where: "rented", model: QWEN });
  assert.equal(refused.status, 409);
  const why = await refused.json();
  assert.deepEqual([why.needsDisk, why.growTo], [true, 70]);
  assert.match(why.error, /has no room for that/);
  assert.equal(ollama.state.pulls.length, pulls);
  // A machine that is not answering cannot say what its store holds, so the download is let through, waits for it, and is weighed again before a byte is pulled.
  ollama.state.down = true;
  const waiting = await post("/api/run", { kind: "pull-model", args: fresh, where: "rented", model: QWEN });
  assert.equal(waiting.status, 200, "the store could not be read");
  const run = (await waiting.json()).id;
  await new Promise((r) => setTimeout(r, 200));
  // While it waits its 4.7 GB are spoken for: another model is weighed against what is left, and the model itself is not held against its own download.
  agent.state.diskUsedGb = 44;
  const other = await json(`/api/model?id=${LLAMA}`);
  assert.deepEqual([other.plan.runnable, other.plan.needsDisk], [false, true]);
  assert.match(other.plan.reason, /\(1\.3 GB free of 50, 4\.7 GB of it spoken for by a download under way\)/);
  assert.equal((await json(`/api/model?id=${QWEN}`)).plan.runnable, true);
  agent.state.diskUsedGb = 0;
  ollama.state.down = false;
  const log = await (await get(`/api/runs/${run}`)).text();
  assert.match(log, /The machine is up\./);
  assert.match(log, /has no room for that/);
  assert.equal(ollama.state.pulls.length, pulls, "stopped before the pull, not partway through it");
  // With room made, the same step runs.
  ollama.state.models = [];
  const ok = await post("/api/run", { kind: "pull-model", args: fresh, where: "rented", model: QWEN });
  assert.equal(ok.status, 200);
  await (await get(`/api/runs/${(await ok.json()).id}`)).text();
  assert.equal(ollama.state.pulls.at(-1), PULLED);
  ollama.state.models = kept;
  delete agent.state.diskUsedGb;
  assert.equal((await post("/api/rent/delete", {})).status, 200);
});

test("a machine that stops under a download: the run says so within seconds, and running the step again starts the machine and goes on from the files it has", async () => {
  const res = await post("/api/rent", { gb: 48, diskGb: 100 });
  assert.equal(res.status, 200, await res.text());
  const id = (await json("/api/rent")).id;
  const QWEN_IMAGE = "Qwen/Qwen-Image";
  const { plan } = await json(`/api/model?id=${QWEN_IMAGE}`);
  agent.state.slowMs = 300;
  const first = await post("/api/run", { kind: "pull-image-repo", args: plan.steps[0].args, where: "rented" });
  assert.equal(first.status, 200);
  const run1 = (await first.json()).id;
  // Partway through, the machine stops (its idle timer, a cap, a Stop) and the agent with it.
  await new Promise((r) => setTimeout(r, 400));
  agent.state.down = true;
  runpod.state.pods[id].status = "EXITED";
  runpod.state.pods[id].runtime = null;
  const log1 = await (await get(`/api/runs/${run1}`)).text();
  assert.match(log1, /the machine stopped while downloading \(it was stopped\)\. What it fetched is kept on its disk: Run this step again starts the machine and goes on from there/);
  assert.ok(!/could not be reached for five minutes/.test(log1), "told apart from a slow link");
  // The plan says what the step does on a stopped machine.
  assert.match((await json(`/api/model?id=${QWEN_IMAGE}`)).plan.steps[0].text, /The rented GPU is stopped\. Run this step starts it again, and a download goes on from the files already on its disk/);
  // Run again: the machine is started by the step, and the download goes on.
  const actions = runpod.state.actions.length;
  agent.state.slowMs = 5;
  const second = await post("/api/run", { kind: "pull-image-repo", args: plan.steps[0].args, where: "rented" });
  const secondText = await second.text();
  assert.equal(second.status, 200, secondText);
  assert.equal(runpod.state.actions.slice(actions).join(","), `${id}:start`, "started by the step");
  await new Promise((r) => setTimeout(r, 200));
  agent.state.down = false;
  const log2 = await (await get(`/api/runs/${JSON.parse(secondText).id}`)).text();
  assert.match(log2, /Starting the rented GPU again; the download goes on from the files already on its disk/);
  assert.match(log2, /Done/);
  assert.equal((await json("/api/rent")).status, "RUNNING");
  assert.equal((await post("/api/rent/delete", {})).status, 200);
});

test("a machine RunPod lists as running with no container on it: the status and the plan say so, and a download waits a bounded while, says why, and names the way out", async () => {
  await post("/api/rent/delete", {}).catch(() => {});
  runpod.state.noContainer = true;
  agent.state.down = true;
  const saved = { ...machineWait };
  Object.assign(machineWait, { ceilingMs: 1200, noteEveryMs: 300, statusEveryMs: 200, pollMs: 100 });
  try {
    const res = await post("/api/rent", { gb: 48, diskGb: 100 });
    assert.equal(res.status, 200, await res.text());
    // The stub moves a new pod along one state a poll: it is listed as running, with no runtime.
    for (let i = 0; i < 3; i++) await json("/api/rent");
    const status = await json("/api/rent");
    assert.deepEqual([status.status, status.imagesReady, status.containerUp, status.podNote], ["RUNNING", false, false, "Pulling image: 23%"], "running by RunPod's word, no container, and RunPod's note on it");
    const { plan } = await json("/api/model?id=Qwen/Qwen-Image");
    assert.match(plan.steps[0].text, /RunPod lists the rented GPU as running, but its container has not started yet \(RunPod: Pulling image: 23%\): a fresh host fetches the 10 GB machine image first, which can take ten minutes or more far from the registry; past fifteen with no progress, the host is not delivering, and Replace the machine from the GPU bar rents one on another host\./);
    const run = await post("/api/run", { kind: "pull-image-repo", args: plan.steps[0].args, where: "rented" });
    const runText = await run.text();
    assert.equal(run.status, 200, runText);
    const runId = JSON.parse(runText).id;
    let log = "";
    for (let i = 0; i < 100 && !/Replace the machine/.test(log); i++) {
      await new Promise((r) => setTimeout(r, 150));
      log = await (await get(`/api/runs/${runId}`)).text();
    }
    assert.match(log, /Waiting for the machine to start \(a new machine takes a few minutes\)[\s\S]*Still waiting: RunPod lists the machine as running, but no container has started on it after 0 min \(RunPod: Pulling image: 23%\)\. A fresh host fetches the 10 GB machine image first, which takes longer far from the registry \(this one is in US-KS-2\); past fifteen minutes with no progress the host is not delivering\.[\s\S]*the rented GPU did not come up in 0 minutes: RunPod lists it as running, but no container has started on it \(RunPod: Pulling image: 23%\)\. This host is not delivering; Replace the machine from the GPU bar rents one on another host \(its disk, and any models on it, go with it\)/);
  } finally {
    Object.assign(machineWait, saved);
    runpod.state.noContainer = false;
    agent.state.down = false;
    await post("/api/rent/delete", {}).catch(() => {});
  }
});

test("an agent that restarts under a download is told from a dropped line: the run says so within seconds and names the way on", async () => {
  await post("/api/rent/delete", {}).catch(() => {});
  const res = await post("/api/rent", { gb: 48, diskGb: 100 });
  assert.equal(res.status, 200, await res.text());
  for (let i = 0; i < 3; i++) await json("/api/rent");
  const { plan } = await json("/api/model?id=Qwen/Qwen-Image");
  agent.state.slowMs = 1500;
  try {
    const run = await post("/api/run", { kind: "pull-image-repo", args: plan.steps[0].args, where: "rented" });
    const runText = await run.text();
    assert.equal(run.status, 200, runText);
    const runId = JSON.parse(runText).id;
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(agent.state.tasks.size > 0, "the download is a task on the machine");
    // The agent comes back fresh: its record of the task is gone.
    agent.state.tasks.clear();
    let log = "";
    for (let i = 0; i < 100 && !/Failed:/.test(log); i++) {
      await new Promise((r) => setTimeout(r, 200));
      log = await (await get(`/api/runs/${runId}`)).text();
    }
    assert.match(log, /Failed: the machine's agent restarted and no longer has this download's record; running the step again fetches whatever is missing from its disk/);
    assert.doesNotMatch(log, /could not be reached for five minutes/);
  } finally {
    agent.state.slowMs = 5;
    await post("/api/rent/delete", {}).catch(() => {});
  }
});

test("a data centre where a machine never started its container is avoided by the next rent, when the card is in stock elsewhere", async () => {
  await post("/api/rent/delete", {}).catch(() => {});
  runpod.state.noContainer = true;
  try {
    const res = await post("/api/rent", { gb: 48, diskGb: 100 });
    assert.equal(res.status, 200, await res.text());
    for (let i = 0; i < 3; i++) await json("/api/rent");
    const status = await json("/api/rent");
    assert.deepEqual([status.containerUp, status.dataCenter, status.slowDataCenters], [false, "US-KS-2", []], "no container yet, but ten minutes have not passed");
    runpod.state.pods[status.id].startedAt = new Date(Date.now() - 16 * 60e3).toISOString();
    const aged = await json("/api/rent");
    assert.deepEqual(aged.slowDataCenters, ["US-KS-2"], `listed as running with no container for a quarter of an hour: its data centre is remembered; got ${JSON.stringify(aged)}`);
    assert.equal((await post("/api/rent/delete", {})).status, 200);
    runpod.state.noContainer = false;
    const again = await post("/api/rent", { gb: 48, diskGb: 100 });
    assert.equal(again.status, 200, await again.text());
    assert.deepEqual(runpod.state.created.at(-1).dataCenterIds, ["EUR-IS-4"], "placed where the card is in stock, away from the slow data centre");
    assert.equal((await json("/api/rent")).dataCenter, "EUR-IS-4");
    assert.equal((await post("/api/rent/delete", {})).status, 200);
    // No stock in the preferred data centres after all: the same card anywhere.
    runpod.state.refusePlacement = true;
    const anywhere = await post("/api/rent", { gb: 48, diskGb: 100 });
    assert.equal(anywhere.status, 200, await anywhere.text());
    assert.equal(runpod.state.created.at(-1).dataCenterIds, undefined);
    assert.equal((await json("/api/rent")).dataCenter, "US-KS-2");
  } finally {
    runpod.state.noContainer = false;
    runpod.state.refusePlacement = false;
    await post("/api/rent/delete", {}).catch(() => {});
  }
});

test("the data centres to place away from can be set by hand, as ids, and read back from the status", async () => {
  await post("/api/rent/delete", {}).catch(() => {});
  assert.equal((await post("/api/settings", { RUNPOD_SLOW_DCS: "nonsense" })).status, 400);
  assert.equal((await post("/api/settings", { RUNPOD_SLOW_DCS: "EUR-IS-4, US-KS-2" })).status, 200);
  try {
    const res = await post("/api/rent", { gb: 48, diskGb: 100 });
    assert.equal(res.status, 200, await res.text());
    assert.equal(runpod.state.created.at(-1).dataCenterIds, undefined, "every data centre with the card is to be avoided: no preference, the scheduler chooses");
    assert.deepEqual((await json("/api/rent")).slowDataCenters, ["EUR-IS-4", "US-KS-2"]);
  } finally {
    await post("/api/rent/delete", {}).catch(() => {});
    await post("/api/settings", { RUNPOD_SLOW_DCS: "" });
  }
});

test("Blackwell cards are offered and rented on a CUDA 12.8 host; the Community Cloud, when switched on, fills in when the Secure Cloud has none", async () => {
  // A Blackwell card in stock is the size's card, rented on a host with CUDA 12.8; a Grace-Blackwell host never is.
  runpod.state.stock = { "NVIDIA RTX PRO 6000 Blackwell": { 1: "HIGH" } };
  let by = Object.fromEntries((await json("/api/rent/options?fresh=1")).tiers.map((t) => [t.gb, t]));
  assert.deepEqual([by[80].gpu.name, by[80].available, by[80].gpu.cloud], ["RTX PRO 6000", true, "SECURE"], "the cheaper free card of the 80 GB size");
  assert.ok(!Object.values(by).some((t) => t.gpu?.name === "GB200"), "an ARM host is never offered");
  let res = await post("/api/rent", { gb: 80, diskGb: 50 });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(runpod.state.created.at(-1).gpu, { id: "NVIDIA RTX PRO 6000 Blackwell", count: 1, minCudaVersion: "12.8" });
  assert.equal(runpod.state.created.at(-1).cloud, "SECURE");
  assert.equal((await post("/api/rent/delete", {})).status, 200);
  runpod.state.stock = {};
  // Off by default: the Community Cloud is not asked.
  const before = runpod.state.catalogQueries.length;
  const off = await json("/api/rent/options?fresh=1");
  assert.equal(off.community, false);
  assert.ok(!runpod.state.catalogQueries.slice(before).some((q) => /cloud=COMMUNITY/.test(q)));
  // Switched on: a size the Secure Cloud has none of is filled from the Community Cloud, labelled.
  assert.equal((await post("/api/settings", { RUNPOD_COMMUNITY: true })).status, 200);
  runpod.state.community = { "NVIDIA H200": { 1: "HIGH" } };
  const on = await json("/api/rent/options?fresh=1");
  assert.equal(on.community, true);
  by = Object.fromEntries(on.tiers.map((t) => [t.gb, t]));
  assert.deepEqual([by[141].available, by[141].gpu.name, by[141].gpu.cloud, by[141].pricePerHour], [true, "H200 SXM", "COMMUNITY", 2.99]);
  assert.equal(by[24].gpu.cloud, "SECURE", "the Secure Cloud stays first where it has a card");
  res = await post("/api/rent", { gb: 141, diskGb: 50 });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(runpod.state.created.at(-1).cloud, "COMMUNITY");
  assert.equal(runpod.state.created.at(-1).dataCenterIds, undefined, "no data-centre placement in the Community Cloud");
  assert.equal((await json("/api/rent")).cloud, "COMMUNITY", "the machine says which cloud it is in");
  assert.equal((await post("/api/rent/delete", {})).status, 200);
  runpod.state.community = {};
  assert.equal((await post("/api/settings", { RUNPOD_COMMUNITY: false })).status, 200);
});

test("a sold-out size can be rented the moment one is free: the site watches with the page closed, rents within the price, holds the machine and tells the browser", async () => {
  // The browser's push subscription is kept with the account.
  assert.equal((await post("/api/push/subscribe", { subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "pk", auth: "au" } } })).status, 200);
  assert.equal((await post("/api/push/subscribe", { subscription: { endpoint: "http://insecure.example" } })).status, 400);
  assert.match((await json("/api/push/key")).key, /\S+/);
  // Watching the 141 GB size at no more than $3 an hour; none is free.
  let res = await post("/api/rent/watch", { gb: 141, diskGb: 120, maxPricePerHour: 3, hours: 2, holdMinutes: 45 });
  assert.equal(res.status, 200, await res.clone().text());
  let body = await res.json();
  assert.deepEqual([body.rented, body.watch.gb, body.watch.diskGb, body.watch.maxPricePerHour, body.watch.holdMinutes], [false, 141, 120, 3, 45]);
  assert.ok(!("origins" in body.watch), "the page is not told the origins the machine will accept");
  // The page loads with the watch too, after a reload or leaving Settings.
  assert.equal((await json("/api/state")).rental.watch?.gb, 141, "the state a page loads with keeps the watch");
  const made = runpod.state.created.length;
  await server.checkWatches();
  assert.equal(runpod.state.created.length, made, "nothing free, nothing rented");
  // Free, but above the price set: still watching, and said why.
  runpod.state.stock = { "NVIDIA H200": { 1: "LOW" } };
  await server.checkWatches();
  assert.equal(runpod.state.created.length, made);
  body = await json("/api/rent");
  assert.match(body.watch.lastNote, /one is free at \$3\.59 an hour, above the \$3\.00 you set/);
  assert.equal((await post("/api/rent/unwatch", {})).status, 200);
  assert.equal((await json("/api/rent")).watch ?? null, null, "the watch can be ended");
  // Within the price: rented at once, held, and the browser told.
  res = await post("/api/rent/watch", { gb: 141, diskGb: 120, maxPricePerHour: 4, hours: 2, holdMinutes: 45 });
  body = await res.json();
  assert.equal(body.rented, true, "a size free when the watch starts is rented straight away");
  assert.deepEqual([runpod.state.created.at(-1).gpu.id, runpod.state.created.at(-1).mounts.persistent.size], ["NVIDIA H200", 120]);
  assert.equal(body.watchResult.kind, "rented");
  assert.match(body.watchResult.text, /H200.* \$3\.59 an hour, with a 120 GB disk; held for you for 45 minutes/);
  assert.ok(body.holdUntil > Date.now() + 40 * 60e3, "held running for the person to come back");
  assert.equal(pushed.at(-1).subscription.endpoint, "https://fcm.googleapis.com/fcm/send/abc");
  assert.equal(pushed.at(-1).payload.title, "Your GPU is rented");
  assert.match(pushed.at(-1).payload.body, /held for you for 45 minutes\. Open HuggingFound to use it\./);
  // With a machine rented, a watch cannot start.
  assert.equal((await post("/api/rent/watch", { gb: 141, diskGb: 120, maxPricePerHour: 4 })).status, 409);
  assert.equal((await post("/api/rent/delete", {})).status, 200);
  runpod.state.stock = {};
});
