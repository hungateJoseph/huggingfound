import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chooseFile, createHub, diffusersFolder, quantTag, repoFiles, splitSets, summarize, tableOnly } from "../src/hf.js";
import { FILES, MODELS, startStubHub } from "./stub-hub.js";

let stub;
before(async () => {
  stub = await startStubHub();
});
after(() => stub.server.close());

test("scan merges the listings and drops duplicates", async () => {
  const hub = createHub({ base: stub.base });
  const models = await hub.scan();
  const ids = models.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, MODELS.length);
  assert.ok(stub.requests.some((r) => r.path.includes("pipeline_tag=automatic-speech-recognition")));
  assert.ok(stub.requests.some((r) => r.path.includes("filter=gguf")));
  assert.ok(stub.requests.some((r) => r.path.includes("sort=likes")));
  assert.ok(stub.requests.some((r) => r.path.includes("not-for-all-audiences")));
  assert.ok(stub.requests.some((r) => r.path.includes("search=uncensored")));
  const llama = models.find((m) => m.id === "bartowski/Llama-3.2-3B-Instruct-GGUF");
  assert.deepEqual(llama.categories, ["easy", "chat"]);
  assert.equal(llama.runner.id, "ollama");
  assert.equal(llama.url, "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF");
});

test("model details carry file names and sizes in GB", async () => {
  const hub = createHub({ base: stub.base });
  const m = await hub.model("bartowski/Llama-3.2-3B-Instruct-GGUF");
  assert.equal(m.name, "Llama-3.2-3B-Instruct-GGUF");
  assert.equal(m.files.length, FILES["bartowski/Llama-3.2-3B-Instruct-GGUF"].length);
  const q4 = m.files.find((f) => f.name.endsWith("Q4_K_M.gguf"));
  assert.ok(Math.abs(q4.gb - 2.0) < 0.01);
});

test("a gated model without a token is reported, not thrown", async () => {
  const hub = createHub({ base: stub.base });
  const m = await hub.model("meta-llama/Llama-3.1-8B-Instruct");
  assert.deepEqual(m, { id: "meta-llama/Llama-3.1-8B-Instruct", gatedBlocked: true });
});

test("a token is sent as a bearer header and unlocks the gated model", async () => {
  const hub = createHub({ base: stub.base, token: "hf_test" });
  const m = await hub.model("meta-llama/Llama-3.1-8B-Instruct");
  assert.equal(m.gated, true);
  assert.equal(stub.requests.at(-1).auth, "Bearer hf_test");
});

test("an unreachable hub surfaces as an error from scan", async () => {
  const hub = createHub({ base: "http://127.0.0.1:1" });
  await assert.rejects(hub.scan());
});

test("chooseFile prefers Q4_K_M for Ollama and skips the vision projector", () => {
  const files = FILES["bartowski/Llama-3.2-3B-Instruct-GGUF"].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 }));
  assert.equal(chooseFile(files, "ollama").name, "Llama-3.2-3B-Instruct-Q4_K_M.gguf");
  const gemma = FILES["unsloth/gemma-3-4b-it-GGUF"].map((f) => ({ name: f.rfilename, gb: 1 }));
  assert.equal(chooseFile(gemma, "ollama").name, "gemma-3-4b-it-Q4_K_M.gguf");
  assert.equal(chooseFile([{ name: "README.md" }], "ollama"), null);
});

test("a chat model in numbered parts is one choice: the whole 4-bit set, never one part or the draft module", () => {
  const files = FILES["unsloth/DeepSeek-V4-Flash-0731-GGUF"].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 }));
  const pick = chooseFile(files, "ollama");
  assert.equal(pick.split, true);
  assert.equal(pick.name, "UD-Q4_K_XL/DeepSeek-V4-Flash-0731-UD-Q4_K_XL-00001-of-00003.gguf", "named by its first part");
  assert.deepEqual(pick.parts.map((p) => p.slice(-19)), ["00001-of-00003.gguf", "00002-of-00003.gguf", "00003-of-00003.gguf"]);
  assert.equal(pick.gb.toFixed(1), "144.4", "the parts weighed together");
  assert.equal(quantTag(pick.name), "Q4_K_XL");
  assert.equal(quantTag("model-Q4_K_M.gguf"), "Q4_K_M", "a single file as before");
  // A set with a part missing is no model; what is left is the whole one.
  const holed = files.filter((f) => !/Q4_K_XL-00002/.test(f.name));
  assert.deepEqual(splitSets(holed).map((s) => quantTag(s.name)), ["IQ2_XXS"]);
  assert.equal(quantTag(chooseFile(holed, "ollama").name), "IQ2_XXS");
  // A single file is still taken before a set of the same quantization.
  assert.equal(chooseFile([...files, { name: "DeepSeek-V4-Flash-0731-Q4_K_M.gguf", gb: 150 }], "ollama").split, undefined);
  // The draft module alone is not a chat model.
  assert.equal(chooseFile([{ name: "dspark-DeepSeek-V4-Flash-0731-Q8_0.gguf", gb: 10 }], "ollama"), null);
});

test("a lookup table in a file of its own stands for a set's last part, and is never a model by itself", () => {
  const part = (n, gb) => ({ name: `DeepSeek-V4.1-Flash-1017-Coder-IQ2_XXS-0000${n}-of-00006.gguf`, gb });
  const table = { name: "DeepSeek-V4.1-Flash-Engram-IQ4_NL.gguf", gb: 103, table: true };
  const files = [part(1, 0.01), part(2, 19.8), part(3, 19.9), part(4, 19.7), part(5, 12.7), table, { name: "mmproj-BF16.gguf", gb: 0.9 }, { name: "lora/Coder-LoRA.gguf", gb: 0.4 }];
  const pick = chooseFile(files, "ollama");
  assert.deepEqual([pick.split, pick.parts.length, pick.table, pick.tableGb, Math.round(pick.gb)], [true, 5, table.name, 103, 175]);
  // Unmarked, the big file is no part of anything and the set stays a part short.
  const plain = files.map((f) => ({ name: f.name, gb: f.gb }));
  assert.deepEqual(splitSets(plain), []);
  // Nor does a table fill a hole anywhere but at the end.
  assert.deepEqual(splitSets(files.filter((f) => f !== files[2])), []);
  // A table inside the numbered set is counted, and nothing else changes.
  const within = [part(1, 0.01), part(2, 19.8), part(3, 19.9), part(4, 19.7), part(5, 12.7), { ...part(6, 103), table: true }];
  assert.deepEqual(splitSets(within).map((s) => [s.parts.length, s.table, s.tableGb]), [[6, undefined, 103]]);
  // A LoRA adapter beside the model is not the model.
  assert.equal(chooseFile([{ name: "lora/Model-LoRA.gguf", gb: 0.4 }], "ollama"), null);
  assert.equal(chooseFile([{ name: "Florabella-7B-Q4_K_M.gguf", gb: 4 }], "ollama").name, "Florabella-7B-Q4_K_M.gguf");
});

test("a GGUF is known for a lookup table by its start: one tensor, llama.cpp's per-layer token embedding", () => {
  const head = (tensors, name) => {
    const b = Buffer.alloc(64 + name.length);
    b.write("GGUF", 0, "latin1");
    b.writeUInt32LE(3, 4);
    b.writeBigUInt64LE(BigInt(tensors), 8);
    b.writeBigUInt64LE(BigInt(name.length), 24);
    b.write(name, 32, "latin1");
    return b;
  };
  assert.equal(tableOnly(head(1, "per_layer_token_embd.weight")), true);
  assert.equal(tableOnly(head(46, "per_layer_token_embd.weight")), false, "a model with the table among its tensors");
  assert.equal(tableOnly(head(1, "token_embd.weight")), false);
  assert.equal(tableOnly(Buffer.from("<html>not found</html>")), false);
  assert.equal(tableOnly(Buffer.alloc(0)), false);
});

test("chooseFile keeps image models at 8 bits and accepts a single safetensors", () => {
  const sd = FILES["second-state/stable-diffusion-v1-5-GGUF"].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 }));
  assert.equal(chooseFile(sd, "sd").name, "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf");
  const turbo = [
    { name: "sd_xl_turbo_1.0_fp16.safetensors", gb: 6.9 },
    { name: "sd_xl_turbo_1.0.safetensors", gb: 13.9 },
    { name: "vae/diffusion_pytorch_model.safetensors", gb: 0.3 },
  ];
  assert.equal(chooseFile(turbo, "sd").name, "sd_xl_turbo_1.0_fp16.safetensors");
});

test("chooseFile picks the base English Whisper model", () => {
  const w = FILES["ggerganov/whisper.cpp"].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 }));
  assert.equal(chooseFile(w, "whisper").name, "ggml-base.en.bin");
  assert.equal(chooseFile([{ name: "ggml-tiny.bin" }], "whisper").name, "ggml-tiny.bin");
});

test("quantTag reads the suffix Ollama needs", () => {
  assert.equal(quantTag("Llama-3.2-3B-Instruct-Q4_K_M.gguf"), "Q4_K_M");
  assert.equal(quantTag("model.IQ4_XS.gguf"), "IQ4_XS");
  assert.equal(quantTag("model-f16.gguf"), "f16");
  assert.equal(quantTag("model.gguf"), null);
});

test("summarize keeps a short, colon-free tag list", () => {
  const s = summarize({ id: "a/b", tags: ["gguf", "license:apache-2.0", "region:us", "conversational"] });
  assert.deepEqual(s.tags, ["gguf", "conversational"]);
  assert.equal(s.author, "a");
  assert.equal(s.gated, false);
});

test("search sends the terms, merges the plain and gguf listings and drops duplicates", async () => {
  const hub = createHub({ base: stub.base });
  const found = await hub.search("  whisper  ");
  assert.deepEqual(found.map((m) => m.id).sort(), ["ggerganov/whisper.cpp", "openai/whisper-large-v3"]);
  assert.ok(stub.requests.some((r) => r.path.includes("search=whisper") && r.path.includes("filter=gguf")));
  assert.deepEqual(await hub.search("   "), []);
});

test("a search with several traits falls back to each word and ranks by words matched", async () => {
  const hub = createHub({ base: stub.base });
  const found = await hub.search("coder whisper gguf");
  const ids = found.map((m) => m.id);
  assert.ok(ids.includes("bartowski/Qwen2.5-Coder-7B-Instruct-GGUF"));
  assert.ok(ids.includes("ggerganov/whisper.cpp"));
  assert.equal(ids[0], "bartowski/Qwen2.5-Coder-7B-Instruct-GGUF", "two words matched beats one");
});

test("a diffusers folder is chosen when there is no single file, taking the half-precision parts", () => {
  const files = FILES["John6666/pony-realism-v23-sdxl"].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 }));
  const pick = chooseFile(files, "sd");
  assert.equal(pick.folder, true);
  assert.equal(pick.xl, true);
  assert.deepEqual(pick.parts.map((p) => [p.from, p.to]), [
    ["unet/diffusion_pytorch_model.fp16.safetensors", "unet/diffusion_pytorch_model.safetensors"],
    ["vae/diffusion_pytorch_model.fp16.safetensors", "vae/diffusion_pytorch_model.safetensors"],
    ["text_encoder/model.fp16.safetensors", "text_encoder/model.safetensors"],
    ["text_encoder_2/model.fp16.safetensors", "text_encoder_2/model.safetensors"],
  ]);
  assert.ok(Math.abs(pick.gb - 6.46) < 0.01);
  assert.equal(diffusersFolder([{ name: "vae/diffusion_pytorch_model.safetensors", gb: 0.1 }]), null, "no unet, no folder");
  const sd15 = diffusersFolder([{ name: "unet/diffusion_pytorch_model.safetensors", gb: 3.4 }, { name: "text_encoder/model.safetensors", gb: 0.5 }]);
  assert.equal(sd15.xl, false);
  assert.equal(sd15.parts.length, 2);
});

test("small add-on files at the top level are never taken for the checkpoint", () => {
  const files = [
    { name: "3d_render.safetensors", gb: 0.08 },
    { name: "Fixhands-unfilteredai.safetensors", gb: 0.002 },
    { name: "model.safetensors", gb: 6.46 },
    { name: "unet/diffusion_pytorch_model.fp16.safetensors", gb: 4.78 },
    { name: "text_encoder/model.safetensors", gb: 0.46 },
  ];
  assert.equal(chooseFile(files, "sd").name, "model.safetensors");
  const addOnsOnly = [{ name: "Fixhands.safetensors", gb: 0.002 }, { name: "unet/diffusion_pytorch_model.safetensors", gb: 4.7 }, { name: "text_encoder/model.safetensors", gb: 0.4 }];
  assert.equal(chooseFile(addOnsOnly, "sd").folder, true, "falls through to the diffusers folder");
  assert.equal(chooseFile([{ name: "tiny.safetensors", gb: 0.1 }], "sd"), null);
  assert.equal(chooseFile([{ name: "sd-lora-Q4_0.gguf", gb: 0.05 }, { name: "model-Q8_0.gguf", gb: 1.7 }], "sd").name, "model-Q8_0.gguf");
});

test("the files a diffusers folder needs: index, configs, one copy of each weight, no pictures or cards", () => {
  const files = [
    { name: ".gitattributes", gb: 0 }, { name: "README.md", gb: 0 }, { name: "model_index.json", gb: 0 }, { name: "images/sample.png", gb: 0.01 },
    { name: "scheduler/scheduler_config.json", gb: 0 }, { name: "tokenizer/tokenizer.json", gb: 0.01 },
    { name: "unet/config.json", gb: 0 }, { name: "unet/diffusion_pytorch_model.safetensors", gb: 10 }, { name: "unet/diffusion_pytorch_model.fp16.safetensors", gb: 5 }, { name: "unet/diffusion_pytorch_model.bin", gb: 10 },
    { name: "vae/diffusion_pytorch_model.bin", gb: 0.3 }, { name: "sd_xl_base_1.0.safetensors", gb: 6.9 },
    // A second copy of the model under its own folder, and helper scripts: not what loads.
    { name: "FL2VA/transformer/model-00001-of-00002.safetensors", gb: 60 }, { name: "scripts/run.py", gb: 0 },
    // MiniMax-H3's reference-to-video partition, which the try box never uses.
    { name: "transformer_ref/config.json", gb: 0 }, { name: "transformer_ref/diffusion_pytorch_model.safetensors", gb: 62 },
    // LTX-2.5's full transformer beside the distilled one, its prompt enhancer and the pieces of its two-stage workflows.
    { name: "transformer_full/diffusion_pytorch_model.safetensors", gb: 110 }, { name: "prompt_enhancer/model.safetensors", gb: 10 }, { name: "latent_upsampler/model.safetensors", gb: 1 }, { name: "temporal_latent_upsampler/model.safetensors", gb: 1 }, { name: "diffusion_decoder/model.safetensors", gb: 0.8 },
    // A tokenizer's merges are part of the model; a text file at the top is notes.
    { name: "tokenizer/merges.txt", gb: 0 }, { name: "NOTICE.txt", gb: 0 },
  ];
  const repo = repoFiles(files);
  assert.deepEqual(repo.files.map((f) => f.from), ["model_index.json", "scheduler/scheduler_config.json", "tokenizer/tokenizer.json", "unet/config.json", "unet/diffusion_pytorch_model.fp16.safetensors", "vae/diffusion_pytorch_model.bin", "tokenizer/merges.txt"], "the half-precision variant over the full one, safetensors over .bin, a .bin alone kept, no single-file checkpoint, no samples, no reference partition, the merges but not the notes");
  assert.equal(repo.files.find((f) => /fp16/.test(f.from)).to, "unet/diffusion_pytorch_model.safetensors");
  assert.equal(repo.gb.toFixed(2), "5.31");
  assert.equal(repoFiles([{ name: "flux1-dev-Q8_0.gguf", gb: 12 }]), null, "no index, no folder");
});

test("a folder carrying the same weights twice is fetched as its index names: the spare sharding and the one-file copy stay on the Hub", async () => {
  const hub = createHub({ base: stub.base });
  const m = await hub.model("Lightricks/LTX-2.5-Diffusers", { token: "hf_mine" });
  const names = m.files.map((f) => f.name);
  assert.ok(names.includes("transformer/diffusion_pytorch_model-00001-of-00008.safetensors") && names.includes("transformer/diffusion_pytorch_model-00004-of-00008.safetensors"), "the eight parts the index names");
  assert.ok(!names.some((n) => /transformer\/diffusion_pytorch_model-\d{5}-of-00004/.test(n)), "the four-part copy is left");
  assert.ok(names.includes("connectors/diffusion_pytorch_model-00001-of-00002.safetensors") && !names.includes("connectors/diffusion_pytorch_model.safetensors"), "the connectors' one-file copy is left");
  assert.ok(names.includes("transformer/diffusion_pytorch_model.safetensors.index.json") && names.includes("text_encoder/model-00001-of-00002.safetensors"), "a folder sharded one way only is untouched");
  const indexAsks = stub.requests.filter((r) => /LTX-2\.5-Diffusers\/resolve\/main\/.*\.index\.json/.test(r.path));
  assert.deepEqual(indexAsks.map((r) => [r.path.split("/resolve/main/")[1], r.auth]), [["connectors/diffusion_pytorch_model.safetensors.index.json", "Bearer hf_mine"], ["transformer/diffusion_pytorch_model.safetensors.index.json", "Bearer hf_mine"]], "only the folders sharded two ways are asked about, with the person's token");
  const repo = repoFiles(m.files);
  assert.equal(repo.files.filter((f) => f.from.startsWith("transformer/")).length, 6, "config, index and the eight parts... less the two this stub lists: four parts, config and index");
});
