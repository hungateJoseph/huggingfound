import assert from "node:assert/strict";
import { test } from "node:test";
import { summarize } from "../src/hf.js";
import { buildPlan, diskFor, framesFor, imageStyle } from "../src/plans.js";
import { FILES, MODELS, SPLIT_MODEL } from "./stub-hub.js";

const machine = { platform: "darwin", arch: "arm64", os: "macOS", gpu: "Apple Silicon", comfortableGb: 11 };
const nothing = () => ({ brew: true, ffmpeg: false, ollama: { installed: false, running: false, models: [] }, whisper: { installed: false }, sd: { installed: false }, models: [] });
const withFiles = (id) => ({ ...summarize(MODELS.find((m) => m.id === id)), files: FILES[id].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 })) });

test("an open gguf chat model pulls straight through Ollama", () => {
  const model = withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF");
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.equal(plan.runnable, true);
  assert.deepEqual(plan.steps.map((s) => s.kind), ["install-ollama", "start-ollama", "pull-model"]);
  assert.match(plan.steps[0].command, /ollama-darwin\.tgz/);
  assert.match(plan.steps[0].text, /release build for macOS/);
  assert.equal(plan.steps[2].args.name, "hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M");
  assert.equal(plan.fit.level, "good");
  assert.deepEqual(plan.tryWith, { kind: "chat", model: "hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M" });
  assert.deepEqual(plan.remove, [{ kind: "ollama", name: "hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M" }]);
  assert.ok(plan.steps.every((s) => !s.done));
});

test("a chat model with no room on the rented machine's disk is stopped before the pull, with the disk to grow to", () => {
  const model = withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF");
  const files = model.files.map((f) => ({ ...f, gb: 103 }));
  const name = "hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M";
  const big = { ...machine, remote: true, gpuGb: 282 };
  const on = (gpu, models = []) => ({ ...nothing(), ollama: { installed: true, running: true, remote: "http://pod:11434", models }, ...(gpu ? { gpu: { url: "http://pod:8000", running: true, files: [], ...gpu } } : {}) });
  const plan = (gpu, models) => buildPlan({ model, files, machine: big, detected: on(gpu, models), hasToken: false });
  // The disk a rental has when nothing sized it for the model: Ollama would fill it and fail at "no space left on device".
  const small = plan({ diskFreeGb: 50, diskTotalGb: 50, diskUsedGb: 0, rented: { rented: true, diskGb: 50 } });
  assert.deepEqual([small.runnable, small.needsDisk, small.growTo, small.steps.length], [false, true, 130, 0]);
  assert.match(small.reason, /needs 103\.0 GB more on the rented machine's storage disk .* \(50\.0 GB free of 50\)\. Grow the disk to 130 GB/);
  assert.equal(small.file.gb, 103, "the window still says how big it is");
  assert.equal(plan({ diskFreeGb: 50, diskTotalGb: 50, diskUsedGb: 0, rented: { rented: true, diskGb: 50, provider: "vast" } }).replaceForDisk, true);
  // The disk its window asks for holds it, and the step carries the size to be weighed again when it starts.
  const roomy = plan({ diskFreeGb: 130, diskTotalGb: 130, diskUsedGb: 0, rented: { rented: true, diskGb: diskFor(103) } });
  assert.equal(roomy.runnable, true, roomy.reason);
  assert.deepEqual(roomy.steps[0].args, { name, gb: 103 });
  // Chat models already in Ollama's store are not in the machine's count of its folders; they are added to it.
  const stored = plan({ diskFreeGb: 190, diskTotalGb: 200, diskUsedGb: 10, chatGb: 100, rented: { rented: true, diskGb: 200 } });
  assert.deepEqual([stored.needsDisk, stored.growTo], [true, 240]);
  assert.match(stored.reason, /\(90\.0 GB free of 200\)/);
  // So is one still being pulled, which Ollama does not list yet.
  const pulling = plan({ diskFreeGb: 200, diskTotalGb: 200, diskUsedGb: 0, pendingGb: 120, rented: { rented: true, diskGb: 200 } });
  assert.equal(pulling.needsDisk, true);
  assert.match(pulling.reason, /\(80\.0 GB free of 200, 120\.0 GB of it spoken for by a download under way\)/);
  // A model that is there already is not weighed, and a chat server of one's own has a disk nobody can read.
  assert.equal(plan({ diskFreeGb: 1, diskTotalGb: 50, diskUsedGb: 49, rented: { rented: true, diskGb: 50 } }, [name]).steps[0].done, true);
  assert.equal(plan(null).runnable, true);
});

test("steps already taken are marked done", () => {
  const model = withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF");
  const detected = { ...nothing(), ollama: { installed: true, running: true, models: ["hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M"] } };
  const plan = buildPlan({ model, files: model.files, machine, detected, hasToken: false });
  assert.deepEqual(plan.steps.map((s) => s.done), [true, true, true]);
});

test("install commands follow the platform", () => {
  const model = withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF");
  const win = buildPlan({ model, files: model.files, machine: { ...machine, platform: "win32" }, detected: nothing(), hasToken: false });
  assert.match(win.steps[0].command, /ollama-windows-amd64\.zip/);
  const linux = buildPlan({ model, files: model.files, machine: { ...machine, platform: "linux" }, detected: nothing(), hasToken: false });
  assert.match(linux.steps[0].command, /ollama.com\/install.sh/);
});

test("a gated gguf model needs a token, then downloads with it and registers by hand", () => {
  const model = { ...withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF"), gated: true };
  const locked = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.equal(locked.runnable, false);
  assert.equal(locked.gated, true);
  assert.equal(locked.link, model.url);

  const open = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: true });
  assert.equal(open.runnable, true);
  assert.deepEqual(open.steps.map((s) => s.kind), ["install-ollama", "start-ollama", "download-file", "create-model"]);
  assert.equal(open.steps[3].args.name, "llama-3.2-3b-instruct");
  assert.match(open.steps[2].text, /token/);
  assert.equal(open.tryWith.model, "llama-3.2-3b-instruct");
  assert.deepEqual(open.remove, [{ kind: "ollama", name: "llama-3.2-3b-instruct" }, { kind: "file", repo: model.id, file: "Llama-3.2-3B-Instruct-Q4_K_M.gguf" }]);
});

test("a Python-only checkpoint explains itself and points at a GGUF search", () => {
  const model = { ...summarize(MODELS.find((m) => m.id === "meta-llama/Llama-3.1-8B-Instruct")), files: [] };
  const plan = buildPlan({ model, files: [], machine, detected: nothing(), hasToken: true });
  assert.equal(plan.runnable, false);
  assert.match(plan.reason, /Python/);
  assert.match(plan.link, /gguf/);
});

test("whisper plans install whisper.cpp and download the base model", () => {
  const model = withFiles("ggerganov/whisper.cpp");
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.deepEqual(plan.steps.map((s) => s.kind), ["install-whisper", "download-file"]);
  assert.equal(plan.steps[1].args.file, "ggml-base.en.bin");
  assert.equal(plan.tryWith.kind, "transcribe");
  const detected = { ...nothing(), whisper: { installed: true }, models: ["ggerganov/whisper.cpp/ggml-base.en.bin"] };
  assert.deepEqual(buildPlan({ model, files: model.files, machine, detected, hasToken: false }).steps.map((s) => s.done), [true, true]);
});

test("image plans use stable-diffusion.cpp with the 8-bit file", () => {
  const model = withFiles("second-state/stable-diffusion-v1-5-GGUF");
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.deepEqual(plan.steps.map((s) => s.kind), ["install-sd", "download-file"]);
  assert.equal(plan.file.name, "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf");
  assert.equal(plan.tryWith.kind, "image");
  assert.deepEqual(plan.remove, [{ kind: "file", repo: model.id, file: plan.file.name }]);
});

test("a preferred file wins over the default choice", () => {
  const model = withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF");
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false, preferredFile: "Llama-3.2-3B-Instruct-Q8_0.gguf" });
  assert.equal(plan.file.name, "Llama-3.2-3B-Instruct-Q8_0.gguf");
  assert.equal(plan.steps[2].args.name, "hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q8_0");
});

test("a file too big for the machine is still planned but flagged", () => {
  const model = withFiles("bartowski/Llama-3.2-3B-Instruct-GGUF");
  const plan = buildPlan({ model, files: model.files, machine: { ...machine, comfortableGb: 1 }, detected: nothing(), hasToken: false });
  assert.equal(plan.runnable, true);
  assert.equal(plan.fit.level, "no");
});

test("a quantised image model without the diffusers folder is shown but not set up, with the way to the folder version", () => {
  const model = { ...summarize({ id: "unsloth/Qwen-Image-2.1-GGUF", pipeline_tag: "text-to-image", tags: ["gguf"] }), files: [{ name: "qwen-image-Q4_0.gguf", gb: 12 }] };
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.equal(plan.runnable, false);
  assert.match(plan.reason, /loose pieces/);
  assert.match(plan.link, /search=Qwen-Image-2\.1%20diffusers/);
});

test("a repository without a loadable file says so", () => {
  const model = { ...summarize({ id: "stabilityai/stable-diffusion-xl-base-1.0", pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers"] }), files: [{ name: "unet/diffusion_pytorch_model.safetensors", gb: 5 }] };
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.equal(plan.runnable, false);
  assert.match(plan.reason, /no single checkpoint/);
  assert.match(plan.reason, /"Easy to set up" tab \(Browse all models/, "the list it points to is named where the page has it");
});

test("one of the first releases, kept as .ckpt files alone, is not offered as easy and says why it cannot run", () => {
  const model = summarize({ id: "CompVis/stable-diffusion-v-1-3-original", pipeline_tag: "text-to-image", tags: ["stable-diffusion", "text-to-image"] });
  assert.deepEqual([model.runner.id, model.runner.easy], ["sd", false]);
  assert.ok(!model.categories.includes("easy"));
  const plan = buildPlan({ model, files: [{ name: "sd-v1-3.ckpt", gb: 4 }, { name: "sd-v1-3-full-ema.ckpt", gb: 7.2 }], machine, detected: nothing(), hasToken: false });
  assert.equal(plan.runnable, false);
  assert.match(plan.reason, /only as \.ckpt files/);
  // The same family's later repository, with safetensors, still is.
  assert.equal(summarize({ id: "stable-diffusion-v1-5/stable-diffusion-v1-5", pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers", "safetensors", "stable-diffusion"] }).runner.easy, true);
});

test("an image model on the rented GPU takes a picture to change: a model made for editing needs one, any other may be given one", () => {
  const gpu = { url: "http://agent", running: true, rented: true, files: ["Qwen/Qwen-Image-Edit/model_index.json"], folders: {}, addons: [] };
  const files = [{ name: "model_index.json", gb: 0 }, { name: "transformer/diffusion_pytorch_model.safetensors", gb: 20 }, { name: "vae/diffusion_pytorch_model.safetensors", gb: 0.3 }, { name: "text_encoder/model.safetensors", gb: 8 }];
  const editor = summarize({ id: "Qwen/Qwen-Image-Edit", pipeline_tag: "image-to-image", library_name: "diffusers", tags: ["diffusers", "safetensors", "image-to-image"] });
  assert.equal(editor.summary, "changes a picture you give it");
  const plan = buildPlan({ model: editor, files, machine, detected: { ...nothing(), gpu }, hasToken: false });
  assert.equal(plan.runnable, true);
  assert.equal(plan.tryWith.picture, "required");
});

test("a diffusers family runs on a rented GPU only: the plan asks for one, then is one folder download with presets", () => {
  const files = [{ name: "README.md", gb: 0 }, { name: "model_index.json", gb: 0 }, { name: "assets/demo.png", gb: 0.01 }, { name: "transformer/config.json", gb: 0 }, { name: "transformer/diffusion_pytorch_model.safetensors", gb: 20 }, { name: "transformer/diffusion_pytorch_model.fp16.safetensors", gb: 10 }, { name: "text_encoder/model.safetensors", gb: 9 }, { name: "text_encoder/pytorch_model.bin", gb: 9 }, { name: "vae/diffusion_pytorch_model.safetensors", gb: 0.3 }, { name: "flux1-dev.safetensors", gb: 23 }];
  const model = { ...summarize({ id: "someone/Open-Flux", pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers", "flux"] }), files };
  assert.equal(model.runner.id, "diffusers");
  const withoutGpu = buildPlan({ model, files, machine, detected: nothing(), hasToken: false });
  assert.equal(withoutGpu.runnable, false);
  assert.equal(withoutGpu.needsGpu, true);
  assert.match(withoutGpu.reason, /runs only on a rented GPU/);
  const gpu = { ...nothing(), gpu: { url: "http://agent", running: true, files: [] } };
  const plan = buildPlan({ model, files, machine: { ...machine, comfortableGb: 40 }, detected: gpu, hasToken: false });
  assert.equal(plan.runnable, true);
  assert.equal(plan.runner, "diffusers");
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].kind, "pull-image-repo");
  assert.deepEqual(plan.steps[0].args.files, ["model_index.json", "transformer/config.json", "transformer/diffusion_pytorch_model.fp16.safetensors", "text_encoder/model.safetensors", "vae/diffusion_pytorch_model.safetensors"], "the index, configs and one copy of each weight: the half-precision variant over the full one, safetensors over .bin, no single-file duplicate, no demo pictures");
  assert.equal(plan.file.files.find((f) => /fp16/.test(f.from)).to, "transformer/diffusion_pytorch_model.safetensors", "a variant is saved under the plain name");
  assert.match(plan.steps[0].title, /5 files on the rented GPU \(19\.3 GB\)/);
  assert.deepEqual(plan.tryWith, { kind: "image", repo: "someone/Open-Flux", file: "model_index.json", agent: "http://agent", engine: "diffusers", picture: "optional" });
  assert.deepEqual([plan.qualities.default.steps, plan.qualities.default.width, plan.qualities.default.cfg], [28, 1024, 3.5], "FLUX presets");
  assert.equal(plan.qualities.max.expand, true, "a picture's Max preset has the words expanded first");
  assert.equal(plan.qualities.default.expand, undefined);
  assert.deepEqual(plan.remove, [{ kind: "gpu-file", repo: "someone/Open-Flux", file: "model_index.json" }]);
  const done = buildPlan({ model, files, machine, detected: { ...gpu, gpu: { ...gpu.gpu, files: ["someone/Open-Flux/model_index.json"] } }, hasToken: false });
  assert.equal(done.steps[0].done, true);
  // A video family gets clip presets and a video try box.
  const wan = { ...summarize({ id: "Wan-AI/Wan2.2-TI2V-5B-Diffusers", pipeline_tag: "text-to-video", library_name: "diffusers", tags: ["diffusers"] }), files: [{ name: "model_index.json", gb: 0 }, { name: "transformer/diffusion_pytorch_model.safetensors", gb: 10 }] };
  const clip = buildPlan({ model: wan, files: wan.files, machine, detected: gpu, hasToken: false });
  // A clip to edit: a Wan model of one transformer repaints one from a description; the A14B pair cannot yet; Lucy Edit Dev (Wan 2.2's 5B trained to edit) changes one from an instruction, takes no picture, and makes nothing from words alone.
  assert.equal(clip.tryWith.clip, "strength");
  const a14b = { ...summarize({ id: "Wan-AI/Wan2.2-I2V-A14B-Diffusers", pipeline_tag: "image-to-video", library_name: "diffusers", tags: ["diffusers"] }), files: wan.files };
  assert.equal(buildPlan({ model: a14b, files: a14b.files, machine, detected: gpu, hasToken: false }).tryWith.clip, undefined);
  const lucy = { ...summarize({ id: "decart-ai/Lucy-Edit-Dev", pipeline_tag: "video-to-video", library_name: "diffusers", tags: ["diffusers", "video-to-video"] }), files: wan.files };
  const edit = buildPlan({ model: lucy, files: lucy.files, machine, detected: gpu, hasToken: false });
  assert.deepEqual([edit.runnable, edit.tryWith.kind, edit.tryWith.clip, edit.tryWith.startPicture, edit.video.fps, edit.video.maxSeconds, edit.video.frameStep, edit.video.cfg, edit.video.levels.high.expand, framesFor(3, edit.video), framesFor(10, edit.video), edit.qualities.max.frames], [true, "video", "instruction", undefined, 24, 5, 4, 5, undefined, 73, 121, 121]);
  assert.match(edit.speed.text, /^Changes a clip of up to ten seconds that you give it/);
  assert.equal(clip.tryWith.kind, "video");
  assert.deepEqual([clip.qualities.default.frames, clip.qualities.default.width, clip.qualities.default.height], [49, 832, 480]);
  // MiniMax-H3 makes 5 to 15 seconds with sound at 24 fps, 17n + 5 frames on multiples of 32.
  const mm = { ...summarize({ id: "MiniMaxAI/MiniMax-H3", pipeline_tag: "image-text-to-video", library_name: "minimax-h3", tags: ["diffusers", "text-to-video"] }), files: [{ name: "model_index.json", gb: 0 }, { name: "modular_model_index.json", gb: 0 }, { name: "transformer/diffusion_pytorch_model.safetensors", gb: 62 }, { name: "text_encoder/model.safetensors", gb: 62 }, { name: "transformer_ref/diffusion_pytorch_model.safetensors", gb: 62 }] };
  const h3 = buildPlan({ model: mm, files: mm.files, machine: { ...machine, gpuGb: 141 }, detected: gpu, hasToken: false });
  assert.equal(h3.file.gb, 124, "the reference partition is not fetched with the model");
  // The reference-to-video part is a step of its own, optional, and the window knows whether it is there.
  assert.equal(h3.steps.length, 2);
  assert.deepEqual([h3.steps[1].kind, h3.steps[1].optional, h3.steps[1].args.files, h3.steps[1].args.gb, h3.steps[1].done], ["pull-image-repo", true, ["model_index.json", "transformer_ref/diffusion_pytorch_model.safetensors"], 62, false]);
  assert.match(h3.steps[1].title, /^Add clips from reference pictures \(62\.0 GB more\)/);
  assert.ok(h3.steps[1].args.files.includes("model_index.json"), "the machine takes a folder download only with the model's index");
  assert.deepEqual([h3.tryWith.references, h3.tryWith.referenceGb], [false, 62]);
  const withRef = buildPlan({ model: mm, files: mm.files, machine: { ...machine, gpuGb: 141 }, detected: { ...gpu, gpu: { ...gpu.gpu, files: ["MiniMaxAI/MiniMax-H3/model_index.json"], folders: { "MiniMaxAI/MiniMax-H3": ["model_index.json", "modular_model_index.json", "transformer/diffusion_pytorch_model.safetensors", "text_encoder/model.safetensors", "transformer_ref/diffusion_pytorch_model.safetensors"] } } }, hasToken: false });
  assert.deepEqual([withRef.steps[0].done, withRef.steps[1].done, withRef.tryWith.references], [true, true, true]);
  // The model on a disk with no room for the reference part: the window offers to grow it first.
  const noRoom = buildPlan({ model: mm, files: mm.files, machine: { ...machine, gpuGb: 141 }, detected: { ...gpu, gpu: { ...gpu.gpu, rented: { diskGb: 150 }, diskUsedGb: 124, files: ["MiniMaxAI/MiniMax-H3/model_index.json"], folders: { "MiniMaxAI/MiniMax-H3": ["model_index.json", "modular_model_index.json", "transformer/diffusion_pytorch_model.safetensors", "text_encoder/model.safetensors"] } } }, hasToken: false });
  assert.deepEqual([noRoom.steps[0].done, noRoom.tryWith.references, noRoom.tryWith.referenceGrowTo], [true, false, 210]);
  assert.equal(withRef.tryWith.referenceGrowTo, undefined);
  assert.equal(h3.file.modular, true);
  assert.equal(h3.tierGb.toFixed(1), "86.8", "a modular pipeline wants a card with room for most of it, not a second card");
  assert.equal(h3.fit.level, "tight");
  assert.match(h3.fit.text, /take turns on the card/);
  assert.equal(h3.tryWith.kind, "video");
  assert.equal(h3.tryWith.startPicture, "optional");
  assert.deepEqual([h3.qualities.fast.frames, h3.qualities.fast.width, h3.qualities.fast.height, h3.qualities.fast.fps], [124, 960, 544, 24]);
  assert.deepEqual([h3.qualities.max.frames, h3.qualities.max.width, h3.qualities.max.height], [243, 1344, 768]);
  assert.match(h3.qualities.default.text, /5-second clip with sound at 768p/);
  for (const q of Object.values(h3.qualities)) assert.equal((q.frames - 5) % 17, 0, "a frame count the video VAE decodes");
  // A clip is asked for by length and quality: the page gets what the model makes and picks the frames.
  assert.deepEqual([h3.video.fps, h3.video.minSeconds, h3.video.maxSeconds, h3.video.defaultSeconds, h3.video.frameStep, h3.video.frameAdd, h3.video.sound, h3.video.heavy], [24, 5, 15, 5, 17, 5, true, 1.6]);
  assert.deepEqual(Object.keys(h3.video.levels), ["low", "medium", "high"]);
  assert.deepEqual([h3.video.levels.low.width, h3.video.levels.low.steps, h3.video.levels.medium.width, h3.video.levels.medium.steps, h3.video.levels.high.width, h3.video.levels.high.steps, h3.video.levels.high.expand], [960, 20, 1344, 30, 1344, 50, true], "a draft, the full canvas, and the full canvas with more passes and the words expanded");
  assert.equal(h3.video.levels.medium.expand, undefined);
  assert.match(h3.video.avoid, /blurry, low quality/, "the family's standard avoid list");
  assert.match(h3.video.levels.high.text, /words expanded/);
  assert.deepEqual([framesFor(5, h3.video), framesFor(10, h3.video), framesFor(15, h3.video), framesFor(0, h3.video)], [124, 243, 345, 124], "the nearest counts the VAE decodes, within the machine's limit, the default for nonsense");
  assert.deepEqual([clip.video.fps, clip.video.sound, framesFor(3, clip.video), framesFor(99, clip.video), framesFor(1, clip.video)], [16, false, 49, 81, 17]);
  assert.deepEqual([clip.video.levels.low.width, clip.video.levels.medium.width, clip.video.levels.medium.steps, clip.video.levels.high.width, clip.video.levels.high.steps, clip.video.levels.high.expand], [832, 1280, 30, 1280, 50, true], "medium already draws on the full canvas; high adds passes and the expansion");
  // Loose pieces without the folder cannot be assembled by the machine.
  const gguf = { ...summarize({ id: "city96/FLUX.1-dev-gguf", pipeline_tag: "text-to-image", tags: ["gguf"] }), files: [{ name: "flux1-dev-Q8_0.gguf", gb: 12 }] };
  const pieces = buildPlan({ model: gguf, files: gguf.files, machine, detected: gpu, hasToken: false });
  assert.equal(pieces.runnable, false);
  assert.match(pieces.reason, /loose pieces/);
  // With a known twin in the diffusers layout, the plan points at it instead.
  const ltx = { ...summarize({ id: "Lightricks/LTX-2.5", pipeline_tag: "image-to-video", library_name: "diffusion-single-file", tags: ["diffusion-single-file", "image-to-video"], gated: "auto" }), files: [{ name: "diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors", gb: 39 }] };
  const twinned = buildPlan({ model: ltx, files: ltx.files, machine, detected: gpu, hasToken: true, twin: { id: "Lightricks/LTX-2.5-Diffusers", name: "LTX-2.5-Diffusers" } });
  assert.equal(twinned.runnable, false);
  assert.deepEqual(twinned.twin, { id: "Lightricks/LTX-2.5-Diffusers", name: "LTX-2.5-Diffusers" });
  assert.match(twinned.reason, /The same model in the layout the rented GPU runs is LTX-2.5-Diffusers/);
  // A gated folder model runs with a token, fetched by the machine with it; an image-to-video model wants a starting picture.
  const ltxD = { ...summarize({ id: "Lightricks/LTX-2.5-Diffusers", pipeline_tag: "image-to-video", library_name: "diffusers", tags: ["diffusers", "image-to-video", "text-to-video"], gated: "auto" }), files: [{ name: "model_index.json", gb: 0 }, { name: "modular_model_index.json", gb: 0 }, { name: "transformer/diffusion_pytorch_model.safetensors", gb: 39 }, { name: "text_encoder/model.safetensors", gb: 24 }, { name: "connectors/model.safetensors", gb: 6 }, { name: "vae/diffusion_pytorch_model.safetensors", gb: 1.5 }, { name: "transformer_full/diffusion_pytorch_model.safetensors", gb: 110 }, { name: "prompt_enhancer/model.safetensors", gb: 10 }, { name: "latent_upsampler/model.safetensors", gb: 1 }, { name: "diffusion_decoder/model.safetensors", gb: 0.8 }, { name: "ltx-2.5-22b-distilled-lora-450-bf16.safetensors", gb: 9.7 }] };
  assert.equal(buildPlan({ model: ltxD, files: ltxD.files, machine, detected: gpu, hasToken: false }).gated, true);
  const gatedOk = buildPlan({ model: ltxD, files: ltxD.files, machine, detected: gpu, hasToken: true });
  assert.equal(gatedOk.runnable, true);
  assert.match(gatedOk.steps[0].text, /with your Hugging Face token since the model is gated/);
  assert.equal(gatedOk.tryWith.kind, "video");
  assert.equal(gatedOk.tryWith.startPicture, "optional", "it also takes words alone, so the picture is optional");
  assert.equal(buildPlan({ model: { ...ltxD, tags: ["diffusers", "image-to-video"] }, files: ltxD.files, machine, detected: gpu, hasToken: true }).tryWith.startPicture, "required");
  assert.equal(gatedOk.qualities.max.height, 704, "clip sizes are multiples of 32");
  // LTX-2.5: the pipeline's own components only (the full transformer, the
  // prompt enhancer, the upsamplers and the LoRA stay on the Hub), placed
  // whole on a card; clips with sound at 24 fps in 8n + 1 frames, eight
  // passes whatever the level, so the levels differ by canvas.
  assert.equal(gatedOk.file.gb, 70.5, "the distilled transformer, the text encoder, the connectors and the VAE");
  assert.equal(gatedOk.file.modular, true, "the repository carries a modular index");
  assert.equal(gatedOk.tierGb.toFixed(1), "81.1", "but the plain pipeline loads, whole on one card, never in turns");
  assert.match(buildPlan({ model: ltxD, files: ltxD.files, machine: { ...machine, gpuGb: 141 }, detected: gpu, hasToken: true }).fit.text, /^Fits the server's 141 GB \(70\.5 GB\)/);
  assert.match(buildPlan({ model: ltxD, files: ltxD.files, machine: { ...machine, gpuGb: 80 }, detected: gpu, hasToken: true }).fit.text, /Loads at 8 bits on the server's 80 GB/);
  assert.deepEqual([gatedOk.video.fps, gatedOk.video.minSeconds, gatedOk.video.maxSeconds, gatedOk.video.defaultSeconds, gatedOk.video.frameStep, gatedOk.video.frameAdd, gatedOk.video.sound, gatedOk.video.cfg], [24, 2, 10, 5, 8, 1, true, 3]);
  assert.deepEqual([gatedOk.video.levels.low.width, gatedOk.video.levels.low.height, gatedOk.video.levels.low.steps, gatedOk.video.levels.medium.width, gatedOk.video.levels.medium.steps, gatedOk.video.levels.high.steps, gatedOk.video.levels.high.expand], [768, 512, 8, 1280, 8, 8, true]);
  assert.match(gatedOk.video.levels.low.text, /fast draft, 768 by 512/);
  // LTX-2 alone has a fourth level, 4K on the 32-pixel grain, for the largest cards.
  assert.deepEqual(Object.keys(gatedOk.video.levels), ["low", "medium", "high", "ultra"]);
  assert.deepEqual([gatedOk.video.levels.ultra.width, gatedOk.video.levels.ultra.height, gatedOk.video.levels.ultra.width % 32, gatedOk.video.levels.ultra.height % 32, gatedOk.video.levels.ultra.label, gatedOk.video.levels.ultra.minGb, gatedOk.video.levels.ultra.needsAgent, gatedOk.video.levels.ultra.expand], [3840, 2176, 0, 0, "4K", 141, 36, true]);
  assert.deepEqual([gatedOk.qualities.fast.frames, gatedOk.qualities.default.frames, gatedOk.qualities.max.frames, gatedOk.qualities.default.fps], [121, 121, 241, 24]);
  for (const q of Object.values(gatedOk.qualities)) assert.equal((q.frames - 1) % 8, 0, "a frame count the video VAE decodes");
  assert.deepEqual([framesFor(5, gatedOk.video), framesFor(2, gatedOk.video), framesFor(10, gatedOk.video)], [121, 49, 241]);
  assert.match(gatedOk.qualities.default.text, /5-second clip with sound at 720p/);
  // The fit follows the worker's ladder: whole, 8-bit, 4-bit, or not at all; the recommended size has room at 8 bits.
  const big = { ...summarize({ id: "MiniMaxAI/MiniMax-H3", pipeline_tag: "image-text-to-video", library_name: "minimax-h3", tags: ["video"] }), files: [{ name: "model_index.json", gb: 0 }, { name: "transformer/model.safetensors", gb: 62 }, { name: "text_encoder/model.safetensors", gb: 62 }, { name: "vae/model.safetensors", gb: 10 }, { name: "FL2VA/transformer/model.safetensors", gb: 134 }] };
  const on = (gpuGb) => buildPlan({ model: big, files: big.files, machine: { ...machine, remote: true, gpuGb, comfortableGb: gpuGb * 0.9 }, detected: gpu, hasToken: false });
  assert.equal(on(48).file.gb, 134, "the copies under their own folders do not count");
  assert.match(on(24).fit.text, /Too big for the server's 24 GB even at 4 bits/);
  assert.match(on(48).fit.text, /Loads at 4 bits on the server's 48 GB/);
  assert.match(on(80).fit.text, /Loads at 4 bits on the server's 80 GB/, "8 bits of 134 GB is just over 80");
  assert.match(on(141).fit.text, /Loads at 8 bits on the server's 141 GB/);
  assert.match(on(282).fit.text, /^Fits the server's 282 GB/);
  assert.equal(Math.round(on(48).tierGb), 80, "recommended: room for it at 8 bits");
});

test("an add-on such as an IP-Adapter asks for a rented GPU, then is applied there to a base model already on the machine", () => {
  const files = [{ name: "README.md", gb: 0 }, { name: "ip-adapter-faceid.jpg", gb: 0 }, { name: "ip-adapter-faceid_sd15.bin", gb: 0.09 }, { name: "ip-adapter-faceid_sd15_lora.safetensors", gb: 0.05 }, { name: "ip-adapter-faceid-plusv2_sd15.bin", gb: 0.15 }, { name: "ip-adapter-faceid-plusv2_sd15_lora.safetensors", gb: 0.05 }, { name: "ip-adapter-faceid_sdxl.bin", gb: 1 }, { name: "ip-adapter-faceid_sdxl_lora.safetensors", gb: 0.35 }];
  const model = { ...summarize({ id: "h94/IP-Adapter-FaceID", pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers", "stable-diffusion"] }), files };
  const without = buildPlan({ model, files, machine, detected: nothing(), hasToken: false });
  assert.equal(without.runnable, false);
  assert.equal(without.addon, true);
  assert.equal(without.needsGpu, true);
  assert.match(without.reason, /is an IP-Adapter[\s\S]*applied on a rented GPU/);
  const gpu = { ...nothing(), gpu: { url: "http://agent", running: true, files: ["second-state/stable-diffusion-v1-5-GGUF/sd-v1-5.safetensors", "x/some-xl/model_index.json", "y/quant/model-Q8_0.gguf"], addons: [] } };
  const plan = buildPlan({ model, files, machine, detected: gpu, hasToken: false });
  assert.equal(plan.runnable, true);
  assert.equal(plan.runner, "addon");
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].kind, "pull-addon");
  assert.deepEqual(plan.steps[0].args.files, ["ip-adapter-faceid_sd15.bin", "ip-adapter-faceid-plusv2_sd15.bin", "ip-adapter-faceid_sdxl.bin", "ip-adapter-faceid_sd15_lora.safetensors", "ip-adapter-faceid-plusv2_sd15_lora.safetensors", "ip-adapter-faceid_sdxl_lora.safetensors"], "the adapters and their LoRAs, no pictures or card");
  assert.equal(plan.tryWith.engine, "addon");
  assert.equal(plan.tryWith.addonKind, "ip-adapter");
  assert.deepEqual(plan.tryWith.variants.map((v) => [v.file, v.lora, v.xl, v.faceid]), [["ip-adapter-faceid_sd15.bin", "ip-adapter-faceid_sd15_lora.safetensors", false, true], ["ip-adapter-faceid-plusv2_sd15.bin", "ip-adapter-faceid-plusv2_sd15_lora.safetensors", false, true], ["ip-adapter-faceid_sdxl.bin", "ip-adapter-faceid_sdxl_lora.safetensors", true, true]]);
  assert.deepEqual(plan.tryWith.bases.map((b) => [b.repo, b.file, b.xl]), [["second-state/stable-diffusion-v1-5-GGUF", "sd-v1-5.safetensors", false], ["x/some-xl", "model_index.json", true]], "checkpoints and folders on the machine, never a GGUF");
  assert.equal(plan.steps[0].done, false);
  const done = buildPlan({ model, files, machine, detected: { ...gpu, gpu: { ...gpu.gpu, addons: plan.steps[0].args.files.map((f) => `h94/IP-Adapter-FaceID/${f}`) } }, hasToken: false });
  assert.equal(done.steps[0].done, true);
  assert.equal(plan.remove.length, 6);
  // A plain IP-Adapter brings its image encoder along.
  const plain = { ...summarize({ id: "h94/IP-Adapter", pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers"] }), files: [{ name: "models/ip-adapter_sd15.bin", gb: 0.04 }, { name: "models/ip-adapter_sd15.safetensors", gb: 0.04 }, { name: "models/image_encoder/config.json", gb: 0 }, { name: "models/image_encoder/model.safetensors", gb: 2.35 }, { name: "models/image_encoder/pytorch_model.bin", gb: 2.35 }] };
  const plainPlan = buildPlan({ model: plain, files: plain.files, machine, detected: gpu, hasToken: false });
  assert.deepEqual(plainPlan.steps[0].args.files, ["models/ip-adapter_sd15.safetensors", "models/image_encoder/config.json", "models/image_encoder/model.safetensors"], "one copy of the adapter, the encoder's config and safetensors");
  assert.equal(plainPlan.tryWith.variants[0].faceid, false);
});

test("a diffusers folder plans one download of all its parts and loads as a folder", () => {
  const model = withFiles("John6666/pony-realism-v23-sdxl");
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.equal(plan.runnable, true);
  assert.deepEqual(plan.steps.map((s) => s.kind), ["install-sd", "download-files"]);
  assert.equal(plan.steps[1].args.files.length, 4);
  assert.equal(plan.steps[1].args.files[0].to, "unet/diffusion_pytorch_model.safetensors");
  assert.equal(plan.steps[1].args.convert, "diffusers");
  assert.equal(plan.steps[1].args.into, "pony-realism-v23-sdxl.safetensors");
  assert.match(plan.steps[1].title, /4 files and merge them \(6\.5 GB\)/);
  assert.match(plan.speed.text, /768 by 768/);
  assert.deepEqual(plan.tryWith, { kind: "image", repo: model.id, file: "pony-realism-v23-sdxl.safetensors" });
  assert.deepEqual(plan.remove, [{ kind: "folder", repo: model.id }]);
  const have = { ...nothing(), sd: { installed: true }, models: [`${model.id}/pony-realism-v23-sdxl.safetensors`] };
  assert.deepEqual(buildPlan({ model, files: model.files, machine, detected: have, hasToken: false }).steps.map((s) => s.done), [true, true]);
  const partsOnly = { ...have, models: plan.steps[1].args.files.map((f) => `${model.id}/${f.to}`) };
  assert.equal(buildPlan({ model, files: model.files, machine, detected: partsOnly, hasToken: false }).steps[1].done, false, "parts alone are not enough; the merge has to have happened");
});

test("image plans carry the three presets with times, and a remote server empties the steps", () => {
  const model = withFiles("second-state/stable-diffusion-v1-5-GGUF");
  const plan = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.deepEqual(Object.keys(plan.qualities), ["fast", "default", "max"]);
  assert.deepEqual([plan.qualities.fast.steps, plan.qualities.default.steps, plan.qualities.max.steps], [12, 20, 40]);
  assert.ok(plan.qualities.fast.seconds < plan.qualities.default.seconds && plan.qualities.default.seconds < plan.qualities.max.seconds);
  assert.equal(plan.fast, false);
  assert.equal(plan.keepsLoaded, undefined, "no server build in this detection");
  const remote = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false, imageServer: { url: "http://box:1234", model: "sdxl-lightning" } });
  assert.equal(remote.runnable, true);
  assert.deepEqual(remote.steps, []);
  assert.equal(remote.tryWith.remote, "http://box:1234");
  assert.match(remote.speed.text, /sdxl-lightning loaded/);
  assert.deepEqual(remote.remove, []);
});

test("image models are labelled anime or realistic from their names", () => {
  assert.equal(imageStyle({ id: "John6666/wai-nsfw-illustrious-sdxl-v150-sdxl", tags: [] }).kind, "anime");
  assert.equal(imageStyle({ id: "John6666/pony-realism-v23-sdxl", tags: [] }).kind, "realistic", "a realism merge of an anime base is for photographs");
  assert.equal(imageStyle({ id: "someone/pony-diffusion-v6-xl", tags: [] }).kind, "anime");
  assert.equal(imageStyle({ id: "stablediffusionapi/cyberrealistic-v41", tags: [] }).kind, "realistic");
  assert.equal(imageStyle({ id: "second-state/stable-diffusion-v1-5-GGUF", tags: [] }), null);
  const plan = buildPlan({ model: withFiles("John6666/pony-realism-v23-sdxl"), files: withFiles("John6666/pony-realism-v23-sdxl").files, machine, detected: nothing(), hasToken: false });
  assert.equal(plan.style.kind, "realistic");
});

test("a model bigger than the rented machine's disk is stopped before the download, with the disk to grow to", () => {
  const files = [{ name: "model_index.json", gb: 0 }, { name: "transformer/config.json", gb: 0 }, { name: "transformer/diffusion_pytorch_model.safetensors", gb: 62 }, { name: "text_encoder/model.safetensors", gb: 62 }, { name: "vae/diffusion_pytorch_model.safetensors", gb: 10 }];
  const model = { ...summarize({ id: "someone/Huge-Video", pipeline_tag: "text-to-video", library_name: "diffusers", tags: ["diffusers"] }), files };
  const gpu = (extra) => ({ ...nothing(), gpu: { url: "http://agent", running: true, files: [], ...extra } });
  // A newer agent says what is free; the whole model is weighed against it.
  const tight = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 48.9, diskTotalGb: 50, rented: { rented: true, diskGb: 50 } }), hasToken: false });
  assert.equal(tight.runnable, false);
  assert.equal(tight.needsDisk, true);
  assert.equal(tight.growTo, 160, "the model with a margin, over what the disk holds, in tens");
  assert.match(tight.reason, /needs 134\.0 GB more on the rented machine's storage disk \(where model files are kept, apart from the GPU's own memory\), and its 50 GB disk has no room for that \(48\.9 GB free of 50\)\. Grow the disk to 160 GB/);
  assert.equal(tight.link, undefined, "no link that has nothing to do with the disk");
  // A Vast.ai machine's disk cannot be grown: the plan says to replace it with a bigger one.
  const atVast = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 99, diskTotalGb: 99, rented: { rented: true, diskGb: 99, provider: "vast" } }), hasToken: false });
  assert.deepEqual([atVast.needsDisk, atVast.replaceForDisk, atVast.growTo], [true, true, 160]);
  assert.match(atVast.reason, /A Vast\.ai machine's disk cannot be grown: replace the machine with one that has a 160 GB disk/);
  // An older agent leaves only the disk's size, from the rental.
  const old = buildPlan({ model, files, machine, detected: gpu({ rented: { rented: true, diskGb: 100 } }), hasToken: false });
  assert.equal(old.needsDisk, true);
  assert.equal(old.growTo, 160);
  // A machine from before it knew its disk's size reads the pool its volume
  // is a quota on: the rented size less what is on it counts instead.
  const pooled = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 374130, diskTotalGb: 1230222, diskUsedGb: 85.2, rented: { rented: true, diskGb: 90 } }), hasToken: false });
  assert.equal(pooled.needsDisk, true);
  assert.equal(pooled.growTo, 250, "room for what is there and the model with a margin");
  assert.match(pooled.reason, /its 90 GB disk has no room for that \(4\.8 GB free of 90\)\. Grow the disk to 250 GB/);
  // A disk grown since the rent: the machine still says the old size and no room, the rent says 250 GB; the model fits.
  const grown = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 0, diskTotalGb: 160, diskUsedGb: 100, rented: { rented: true, diskGb: 250 } }), hasToken: false });
  assert.equal(grown.runnable, true, grown.reason);
  // A machine that counted its folders twice says more is used than the disk holds: the figure is set aside.
  const miscounted = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 0, diskTotalGb: 160, diskUsedGb: 284, rented: { rented: true, diskGb: 250 } }), hasToken: false });
  assert.equal(miscounted.runnable, true, miscounted.reason);
  const grownTight = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 0, diskTotalGb: 160, diskUsedGb: 160, rented: { rented: true, diskGb: 250 } }), hasToken: false });
  assert.equal(grownTight.needsDisk, true);
  assert.match(grownTight.reason, /its 250 GB disk has no room for that \(90\.0 GB free of 250\)\. Grow the disk to 320 GB/);
  // Room enough: the download goes ahead, the size along for the machine's own check.
  const roomy = buildPlan({ model, files, machine, detected: gpu({ diskFreeGb: 190, diskTotalGb: 200, rented: { rented: true, diskGb: 200 } }), hasToken: false });
  assert.equal(roomy.runnable, true);
  assert.equal(roomy.steps[0].args.gb, 134);
  // A download that stopped partway: the index is there and the weights are not, so the step is not done, and only what is missing is weighed.
  const half = { files: ["someone/Huge-Video/model_index.json"], folders: { "someone/Huge-Video": ["model_index.json", "transformer/config.json", "transformer/diffusion_pytorch_model.safetensors"] } };
  const partial = buildPlan({ model, files, machine, detected: gpu({ ...half, diskFreeGb: 80, diskTotalGb: 150, rented: { rented: true, diskGb: 150 } }), hasToken: false });
  assert.equal(partial.runnable, true);
  assert.equal(partial.steps[0].done, false, "a folder with files missing is not a whole model");
  const partialTight = buildPlan({ model, files, machine, detected: gpu({ ...half, diskFreeGb: 60, diskTotalGb: 150, rented: { rented: true, diskGb: 150 } }), hasToken: false });
  assert.equal(partialTight.needsDisk, true);
  assert.match(partialTight.reason, /needs 72\.0 GB more/);
  // An agent that does not list a folder's files: the index alone still counts as the model, as before.
  const older = buildPlan({ model, files, machine, detected: gpu({ files: ["someone/Huge-Video/model_index.json"], diskFreeGb: 1, diskTotalGb: 150 }), hasToken: false });
  assert.equal(older.steps[0].done, true);
  // Without a GPU the plan says what disk to rent with.
  const none = buildPlan({ model, files, machine, detected: nothing(), hasToken: false });
  assert.equal(none.diskGb, 160);
  assert.equal(diskFor(134.2), 160);
  assert.equal(diskFor(3), 50);
});

test("a LoRA for MiniMax-H3 is applied on the rented GPU to MiniMax-H3 there: a clip from a picture, ending on the same picture, with the LoRA's own words", () => {
  const files = [{ name: "README.md", gb: 0 }, { name: "media/hero.mp4", gb: 0.008 }, { name: "minimax_h3_flf2v_lora_v1.safetensors", gb: 0.14 }];
  const model = { ...summarize({ id: "pablodawson/MiniMax-H3-360-Orbit-LoRA", pipeline_tag: "image-text-to-video", library_name: "minimax-h3", tags: ["lora", "minimax-h3", "image-to-video", "first-last-frame", "flf2v", "orbit", "360"], cardData: { base_model: "MiniMaxAI/MiniMax-H3", instance_prompt: "One frozen instant. Only the camera moves. In a continuous 360 orbit." } }), files };
  assert.deepEqual([model.baseModel, model.triggerPrompt], [["MiniMaxAI/MiniMax-H3"], "One frozen instant. Only the camera moves. In a continuous 360 orbit."]);
  const without = buildPlan({ model, files, machine, detected: nothing(), hasToken: false });
  assert.equal(without.runnable, false);
  assert.match(without.reason, /a LoRA for MiniMax-H3: it changes how that video model moves[\s\S]*to MiniMax-H3 downloaded there/);
  // A machine from before the library LoRAs are set with was in the image.
  const older = buildPlan({ model, files, machine, detected: { ...nothing(), gpu: { url: "http://agent", running: true, version: 18, files: ["MiniMaxAI/MiniMax-H3/model_index.json"], addons: [] } }, hasToken: false });
  assert.equal(older.staleMachine, true);
  assert.match(older.reason, /older HuggingFound image \(version 18\) from before LoRAs could be set there/);
  const bare = buildPlan({ model, files, machine, detected: { ...nothing(), gpu: { url: "http://agent", running: true, version: 19, files: ["x/sdxl-base/model_index.json"], addons: [] } }, hasToken: false });
  assert.equal(bare.runnable, true);
  assert.deepEqual(bare.tryWith.bases, [], "an SDXL folder is no base for it");
  assert.match(bare.speed.text, /Needs MiniMax-H3 on the rented GPU first/);
  const gpu = { ...nothing(), gpu: { url: "http://agent", running: true, version: 19, files: ["MiniMaxAI/MiniMax-H3/model_index.json", "x/sdxl-base/model_index.json"], addons: [] } };
  const plan = buildPlan({ model, files, machine, detected: gpu, hasToken: false });
  assert.equal(plan.runnable, true);
  assert.equal(plan.steps[0].kind, "pull-addon");
  assert.deepEqual(plan.steps[0].args.files, ["minimax_h3_flf2v_lora_v1.safetensors"], "the weights alone; the sample clips stay on the Hub");
  assert.deepEqual([plan.tryWith.kind, plan.tryWith.engine, plan.tryWith.addonKind, plan.tryWith.base, plan.tryWith.startPicture, plan.tryWith.lastPicture, plan.tryWith.strength], ["video", "addon", "video-lora", "MiniMaxAI/MiniMax-H3", "required", "same", 1]);
  assert.deepEqual(plan.tryWith.bases, [{ repo: "MiniMaxAI/MiniMax-H3", file: "model_index.json", xl: false, label: "MiniMax-H3" }]);
  assert.deepEqual(plan.tryWith.variants.map((v) => [v.file, v.label]), [["minimax_h3_flf2v_lora_v1.safetensors", "minimax h3 flf2v lora v1"]]);
  assert.equal(plan.tryWith.triggerPrompt, "One frozen instant. Only the camera moves. In a continuous 360 orbit.");
  assert.deepEqual([plan.video.fps, plan.video.minSeconds, plan.video.defaultSeconds, plan.video.maxSeconds, plan.video.frameStep, plan.video.frameAdd, plan.video.sound], [24, 3, 3, 15, 17, 5, true], "MiniMax-H3's clips, from the three seconds the LoRA was trained on");
  assert.equal(framesFor(3, plan.video), 73, "the LoRA's 73 frames");
  assert.match(plan.speed.text, /Applied to MiniMax-H3 on the rented GPU\./);
});

test("a chat model in numbered parts runs on the rented GPU only: its agent fetches the parts and llama.cpp loads them", () => {
  const model = { ...summarize(SPLIT_MODEL), files: FILES[SPLIT_MODEL.id].map((f) => ({ name: f.rfilename, gb: f.size / 1024 ** 3 })) };
  assert.equal(model.runner.id, "ollama");
  // On this computer it leads to renting, with the set's size for the card to rent.
  const here = buildPlan({ model, files: model.files, machine, detected: nothing(), hasToken: false });
  assert.deepEqual([here.runnable, here.needsGpu, here.file.split, here.file.gb.toFixed(1)], [false, true, true, "144.4"]);
  assert.match(here.reason, /comes as 3 files that load together \(144\.4 GB\), which Ollama cannot fetch/);
  // A chat server of one's own is Ollama and nothing else.
  const own = { ...nothing(), ollama: { installed: true, running: true, remote: "http://box:11434", models: [] } };
  const onOwn = buildPlan({ model, files: model.files, machine: { ...machine, remote: true, gpuGb: 282 }, detected: own, hasToken: false });
  assert.deepEqual([onOwn.runnable, Boolean(onOwn.needsGpu)], [false, false]);
  assert.match(onOwn.reason, /The chat server in Settings is Ollama/);
  // On a rented machine with the current image: one step, the agent's.
  const rented = { ...own, gpu: { url: "http://agent", running: true, version: 35, files: [], rented: { diskGb: 400 }, diskUsedGb: 10 } };
  const plan = buildPlan({ model, files: model.files, machine: { ...machine, remote: true, gpuGb: 282 }, detected: rented, hasToken: false });
  assert.equal(plan.runnable, true);
  assert.deepEqual(plan.steps.map((s) => [s.kind, s.done]), [["pull-chat-split", false]]);
  assert.deepEqual(plan.steps[0].args, { repo: SPLIT_MODEL.id, file: "DeepSeek-V4-Flash-0731-UD-Q4_K_XL-00001-of-00003.gguf", files: model.files.filter((f) => /UD-Q4_K_XL\//.test(f.name)).map((f) => f.name), gb: plan.file.gb });
  assert.match(plan.steps[0].title, /^Download the model's 3 files on the rented GPU \(144\.4 GB\)$/);
  assert.deepEqual(plan.tryWith, { kind: "chat", model: "hf.co/unsloth/DeepSeek-V4-Flash-0731-GGUF:Q4_K_XL" }, "asked for by the name Ollama would have used");
  assert.deepEqual(plan.remove, [{ kind: "gpu-file", repo: SPLIT_MODEL.id, file: "DeepSeek-V4-Flash-0731-UD-Q4_K_XL-00001-of-00003.gguf" }]);
  // Done once the agent lists the set by its first part.
  const done = buildPlan({ model, files: model.files, machine: { ...machine, remote: true, gpuGb: 282 }, detected: { ...rented, gpu: { ...rented.gpu, files: [`${SPLIT_MODEL.id}/DeepSeek-V4-Flash-0731-UD-Q4_K_XL-00001-of-00003.gguf`] } }, hasToken: false });
  assert.equal(done.steps[0].done, true);
  // A machine from before llama.cpp was in the image is replaced first.
  const stale = buildPlan({ model, files: model.files, machine: { ...machine, remote: true, gpuGb: 282 }, detected: { ...rented, gpu: { ...rented.gpu, version: 34 } }, hasToken: false });
  assert.deepEqual([stale.runnable, stale.staleMachine], [false, true]);
  assert.match(stale.reason, /from before chat models published in several files could run there/);
  // A disk too small for the set says so before a byte is fetched.
  const small = buildPlan({ model, files: model.files, machine: { ...machine, remote: true, gpuGb: 282 }, detected: { ...rented, gpu: { ...rented.gpu, rented: { diskGb: 100 } } }, hasToken: false });
  assert.deepEqual([small.runnable, small.needsDisk], [false, true]);
});
