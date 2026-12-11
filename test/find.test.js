import assert from "node:assert/strict";
import { test } from "node:test";
import { intentCategories, queryWords, rankModels } from "../src/find.js";

const chat = { id: "bartowski/Llama-3.2-3B-Instruct-GGUF", name: "Llama-3.2-3B-Instruct-GGUF", categories: ["easy", "chat"], runner: { id: "ollama", easy: true }, likes: 400, summary: { long: ["Users: Works well for roleplay and story writing", "Users: Sometimes repeats itself"] } };
const coder = { id: "bartowski/Qwen2.5-Coder-7B-Instruct-GGUF", name: "Qwen2.5-Coder-7B-Instruct-GGUF", categories: ["easy", "coding", "chat"], runner: { id: "ollama", easy: true }, likes: 120, summary: { long: ["Users: Best local model for Rust coding help"] } };
const python = { id: "meta-llama/Llama-3.1-8B-Instruct", name: "Llama-3.1-8B-Instruct", categories: ["chat"], runner: { id: "python-transformers", easy: false }, likes: 4000, summary: null };
const image = { id: "John6666/pony-realism-v23-sdxl", name: "pony-realism-v23-sdxl", categories: ["easy", "images", "nsfw-images"], runner: { id: "sd", easy: true }, likes: 90, summary: { long: ["Users: Realistic people, good hands"] } };

test("query words drop filler and intents come from the wording", () => {
  assert.deepEqual(queryWords("a model good for creative writing"), ["creative", "writing"]);
  assert.deepEqual([...intentCategories("model for porn writing")], ["nsfw-images", "nsfw-writing", "chat"]);
  assert.ok(intentCategories("anime pictures").has("images"));
  assert.ok(intentCategories("transcribe meetings").has("speech"));
  assert.equal(intentCategories("something else").size, 0);
});

test("the small words of a request told as a story are not searched for", () => {
  assert.deepEqual(queryWords("my holiday photo came out too dark, brighten it without washing out the sky"), ["holiday", "photo", "dark", "brighten", "washing", "sky"]);
});

test("a search that is a model's name, typed as its maker writes it, puts the models called that first", () => {
  const sdxl = { id: "stabilityai/stable-diffusion-xl-base-1.0", name: "stable-diffusion-xl-base-1.0", pipeline: "text-to-image", categories: ["easy", "images"], runner: { id: "sd", easy: true }, likes: 9000, downloads: 5e6, summary: { long: ["Users: The standard for images"] } };
  const kontext = { id: "black-forest-labs/FLUX.1-Kontext-dev", name: "FLUX.1-Kontext-dev", pipeline: "image-to-image", categories: ["images"], runner: { id: "diffusers", easy: false, gpu: true }, likes: 900, downloads: 2e5, summary: null };
  const found = rankModels("FLUX.1-Kontext", { hub: [sdxl, kontext], scanned: [] });
  assert.equal(found.models[0].id, kontext.id);
  assert.ok(found.models[0].why.includes("called that"));
});

test("what people say and the category outrank a bare name, and Python-only models sink", () => {
  const { models } = rankModels("good for roleplay and story writing", { hub: [python], scanned: [chat, coder, python, image] });
  assert.equal(models[0].id, chat.id, "the model whose users praise roleplay comes first");
  assert.ok(models[0].why.includes("what people say"));
  assert.ok(models[0].why.includes("category"));
  assert.ok(models.findIndex((m) => m.id === python.id) > models.findIndex((m) => m.id === chat.id));
  assert.ok(!models.some((m) => m.id === image.id), "an image model does not match a writing search");
});

test("category intent finds image models even without the word in their notes", () => {
  const { models } = rankModels("realistic photos", { hub: [], scanned: [chat, coder, image] });
  assert.equal(models[0].id, image.id);
  assert.deepEqual(models.map((m) => m.id), [image.id]);
});

test("Hub name hits, discussions and curated picks all say why they are there", () => {
  const voices = { [coder.id]: { card: "", discussions: [{ title: "rust borrow checker help", comments: 2 }] } };
  const picks = [{ id: "ggerganov/whisper.cpp", runner: "whisper", categories: ["easy", "speech"], why: "Transcribes offline", file: "ggml-base.en.bin", gb: 0.15 }];
  const { models } = rankModels("rust", { hub: [{ ...coder, summary: null }], scanned: [], picks, voices });
  assert.equal(models[0].id, coder.id);
  assert.ok(models[0].why.includes("name") || models[0].why.includes("discussions"));
  const speech = rankModels("transcribe a podcast", { hub: [], scanned: [], picks }).models;
  assert.equal(speech[0].id, "ggerganov/whisper.cpp");
  assert.ok(speech[0].why.includes("curated pick") && speech[0].why.includes("category"));
});

test("a complaint that uses the words ranks below praise and is marked mixed", () => {
  const praised = { id: "a/story-writer", name: "story-writer", categories: ["chat"], runner: { id: "ollama", easy: true }, likes: 10, summary: { long: ["Users: Excellent for creative writing and stories"] } };
  const panned = { id: "b/creative-rogue", name: "creative-rogue", categories: ["chat"], runner: { id: "ollama", easy: true }, likes: 500, summary: { long: ["Users: Not suitable for creative writing, low quality"] } };
  const { models } = rankModels("creative writing", { hub: [], scanned: [panned, praised] });
  assert.equal(models[0].id, praised.id);
  assert.ok(models[1].why.includes("mixed reviews"));
  assert.ok(!models[1].why.includes("what people say"));
});

test("models users report as refusing are hidden unless asked for, and marked when shown", () => {
  const prude = { id: "c/polite-chat", name: "polite-chat", categories: ["chat"], runner: { id: "ollama", easy: true }, likes: 900, summary: { long: ["Users: Great for creative writing", "Users: Refuses anything spicy, says it is against its guidelines"] } };
  const hidden = rankModels("creative writing", { hub: [], scanned: [prude, chat] });
  assert.ok(!hidden.models.some((m) => m.id === prude.id));
  assert.equal(hidden.hiddenRefusing, 1);
  const shown = rankModels("creative writing", { hub: [], scanned: [prude, chat], hideRefusing: false });
  const p = shown.models.find((m) => m.id === prude.id);
  assert.ok(p && p.why.includes("users report refusals"));
  assert.ok(shown.models.findIndex((m) => m.id === chat.id) < shown.models.findIndex((m) => m.id === prude.id), "even when shown it ranks below a model with no such reports");
});

test("a search for video leaves out what cannot make video, add-ons included, unless nothing can", () => {
  const video = { id: "Lightricks/LTX-Video", name: "LTX-Video", pipeline: "text-to-video", categories: ["images"], runner: { id: "diffusers", easy: false, gpu: true }, likes: 2000, downloads: 1500000, summary: null };
  const lora = { id: "someone/Pika-H3-Flex-Turbo-LoRA", name: "Pika-H3-Flex-Turbo-LoRA", pipeline: "text-to-video", categories: ["images"], runner: { id: "diffusers", easy: false, gpu: true }, likes: 209, downloads: 220000, summary: null };
  const talker = { ...chat, summary: { long: ["Users: Wrote a nice script for a clip of the first snow"] } };
  const found = rankModels("a ten second clip of the first snow", { hub: [video, lora], scanned: [talker, image] });
  assert.deepEqual(found.models.map((m) => m.id), [video.id], "only the model that makes video answers");
  assert.equal(found.leftOut, 2, "the add-on and the chat model are counted as left out");
  assert.ok(rankModels("video lora for snow clips", { hub: [video, lora], scanned: [] }).models.some((m) => m.id === lora.id), "a search that names add-ons gets them");
  const none = rankModels("a ten second clip of the first snow", { hub: [], scanned: [talker] });
  assert.deepEqual(none.models.map((m) => m.id), [talker.id], "with nothing that fits, what matched is still shown");
  assert.equal(none.models[0].fits, false);
  const reading = rankModels("describe this photo for me", { hub: [], scanned: [{ ...chat, categories: ["easy", "vision", "chat"], summary: { long: ["Users: Describes a photo well"] } }, image] });
  assert.ok(reading.models.length === 2 && reading.leftOut === 0, "a search about reading pictures keeps the models that read them");
});
