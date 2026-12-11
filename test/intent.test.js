import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { attachmentIntent, createIntentReader } from "../src/intent.js";
import { rankModels } from "../src/find.js";

// A stand-in for the Anthropic client: answers with the JSON it is given
// and remembers what it was asked.
function fakeClient(answer, { usage = { input_tokens: 600, output_tokens: 80 }, stop = "end_turn" } = {}) {
  const calls = [];
  return {
    calls,
    messages: {
      async create(params, options) {
        calls.push({ params, options });
        const body = typeof answer === "function" ? answer(params) : answer;
        if (body instanceof Error) throw body;
        return { stop_reason: stop, usage, content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(body) }] };
      },
    },
  };
}

const VIDEO = { wants: "video", pipelines: ["text-to-video", "image-to-video"], terms: ["Snow!", "a", "x".repeat(40)], about: "A model that makes a short video from a description" };

test("a search is read once, shaped into the site's terms, and remembered", async () => {
  const client = fakeClient(VIDEO);
  const reader = createIntentReader({ client, model: "claude-haiku-5-5" });
  const intent = await reader.read("a ten second clip of the first snow");
  assert.equal(intent.kind, "video");
  assert.equal(intent.edit, false);
  assert.deepEqual(intent.pipelines, ["text-to-video", "image-to-video"]);
  assert.deepEqual(intent.terms, ["snow"], "terms are tidied and the useless ones dropped");
  assert.equal(intent.by, "model");
  const asked = client.calls[0].params;
  assert.equal(asked.model, "claude-haiku-5-5");
  assert.equal(asked.output_config.format.type, "json_schema");
  assert.equal(asked.output_config.effort, "low");
  assert.match(asked.messages[0].content, /<request>\na ten second clip of the first snow\n<\/request>/);
  assert.equal(client.calls[0].options.maxRetries, 0);
  await reader.read("A ten second clip of the first snow ");
  assert.equal(client.calls.length, 1, "the same words are not paid for twice");
});

test("the kinds of file attached are told to the model, never the files", async () => {
  const client = fakeClient({ wants: "edit-image", pipelines: ["image-to-image"], terms: ["relight"], about: "A model that brightens a photo you give it" });
  const reader = createIntentReader({ client });
  const intent = await reader.read("Brighten these photos of the mountain lake", { attachments: ["image", "image", "nonsense"] });
  assert.equal(intent.kind, "images");
  assert.equal(intent.edit, true);
  assert.match(client.calls[0].params.messages[0].content, /Files attached: 2 image\.$/);
});

test("the day's budget stops the calls, is kept across restarts, and starts again the next day", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-intent-"));
  const spendFile = path.join(dir, "spend.json");
  let clock = Date.parse("2026-12-01T10:00:00Z");
  // A million tokens in and out a call: 60 cents on Haiku 5.5.
  const usage = { input_tokens: 1e6, output_tokens: 1e6 };
  const client = fakeClient(VIDEO, { usage });
  const reader = createIntentReader({ client, model: "claude-haiku-5-5", budgetUsd: 1, spendFile, now: () => clock });
  assert.ok(await reader.read("one", { capped: true }));
  assert.equal(reader.spent().usd, 0.6);
  assert.ok(await reader.read("two", { capped: true }), "there is still room for a call");
  assert.equal(await reader.read("three", { capped: true }), null, "past the budget nothing is asked");
  assert.equal(client.calls.length, 2);
  assert.ok(await reader.read("three"), "a call that is not capped, a person's own copy, still goes");
  const again = createIntentReader({ client, model: "claude-haiku-5-5", budgetUsd: 1, spendFile, now: () => clock });
  assert.equal(again.spent().calls, 2, "the ledger is read back");
  assert.equal(await again.read("four", { capped: true }), null);
  clock += 24 * 3600e3;
  assert.ok(await again.read("four", { capped: true }), "a new day starts at nothing");
  assert.equal(again.spent().day, "2026-12-02");
});

test("a failed, refused or malformed reading is no reading, and without a key nothing is asked", async () => {
  assert.equal(await createIntentReader({ client: fakeClient(new Error("529 overloaded")) }).read("anything"), null);
  assert.equal(await createIntentReader({ client: fakeClient(VIDEO, { stop: "refusal" }) }).read("anything"), null);
  assert.equal(await createIntentReader({ client: fakeClient({ wants: "nonsense" }) }).read("anything"), null);
  const none = createIntentReader({ apiKey: () => "" });
  assert.equal(none.ready(), false);
  assert.equal(await none.read("anything"), null);
  assert.equal(createIntentReader({ apiKey: () => "sk-ant-test" }).ready(), false, "under the test runner a real key is never used");
});

test("files alone say something when no model reads the search", () => {
  assert.equal(attachmentIntent("brighten these", ["image"]).wants, "edit-image");
  assert.equal(attachmentIntent("describe what is in this", ["image"]).wants, "read-image");
  assert.equal(attachmentIntent("animate this", ["image"]).pipelines[0], "image-to-video");
  assert.equal(attachmentIntent("what did they say", ["audio"]).kind, "speech");
  assert.equal(attachmentIntent("fix the failing test", ["code"]).categories[0], "coding");
  assert.equal(attachmentIntent("anything", []), null);
  // With no file, words that ask for a picture to be changed are read the same way.
  for (const q of ["photo editing", "brighten my holiday photos", "Qwen-Image-Edit", "remove the sign from this picture"]) {
    const read = attachmentIntent(q, []);
    assert.deepEqual([read?.wants, read?.by, read?.pipelines[0]], ["edit-image", "words", "image-to-image"], q);
  }
  for (const q of ["pictures of a lighthouse", "fix the failing tests in my python project", "edit my essay", "a model that writes image prompts"]) assert.equal(attachmentIntent(q, []), null, q);
});

test("a reading decides what fits and puts the models published for the job first", async () => {
  const maker = { id: "stabilityai/stable-diffusion-xl-base-1.0", name: "stable-diffusion-xl-base-1.0", pipeline: "text-to-image", categories: ["easy", "images"], runner: { id: "sd", easy: true }, likes: 9000, downloads: 5e6, summary: null };
  const editor = { id: "Qwen/Qwen-Image-Edit", name: "Qwen-Image-Edit", pipeline: "image-to-image", categories: ["images"], runner: { id: "diffusers", easy: false, gpu: true }, likes: 900, downloads: 2e5, summary: null };
  const chat = { id: "bartowski/Llama-3.2-3B-Instruct-GGUF", name: "Llama-3.2-3B-Instruct-GGUF", pipeline: "text-generation", categories: ["easy", "chat"], runner: { id: "ollama", easy: true }, likes: 400, summary: { long: ["Users: Brighten your day with this one"] } };
  const reader = createIntentReader({ client: fakeClient({ wants: "edit-image", pipelines: ["image-to-image"], terms: [], about: "A model that brightens a photo you give it" }) });
  const intent = await reader.read("Brighten these photos of the mountain lake", { attachments: ["image"] });
  // By the words alone "photos" asks for pictures, and the popular maker of pictures wins.
  assert.equal(rankModels("Brighten these photos of the mountain lake", { hub: [maker, editor], scanned: [chat] }).models[0].id, maker.id);
  const read = rankModels("Brighten these photos of the mountain lake", { hub: [maker, editor], scanned: [chat], intent });
  assert.equal(read.models[0].id, editor.id, "the model that edits a picture comes first");
  assert.ok(read.models[0].why.includes("does this job"));
  assert.ok(!read.models.some((m) => m.id === chat.id), "a chat model is no answer");
  // A picture to change is no job for a model that only draws from words:
  // it is left out, as is a LoRA; one named for editing stays whatever its tag.
  const inpaint = { id: "diffusers/stable-diffusion-xl-1.0-inpainting-0.1", name: "stable-diffusion-xl-1.0-inpainting-0.1", pipeline: "text-to-image", categories: ["easy", "images"], runner: { id: "sd", easy: true }, likes: 300, summary: null };
  const relight = { id: "someone/Qwen-Image-Edit-Relight", name: "Qwen-Image-Edit-Relight", pipeline: "image-to-image", tags: ["lora"], categories: ["images"], runner: { id: "diffusers", easy: false, gpu: true }, likes: 50, summary: null };
  const strict = rankModels("my holiday photo came out too dark, brighten it without washing out the sky", { hub: [maker, editor, inpaint, relight], scanned: [chat], intent: attachmentIntent("brighten it", ["image"]) });
  assert.deepEqual(strict.models.map((m) => m.id).sort(), [editor.id, inpaint.id].sort());
  assert.equal(strict.leftOut, 3);
  // A request with no kind word at all is still understood.
  const snow = await createIntentReader({ client: fakeClient(VIDEO) }).read("the first snow falling on a quiet street, ten seconds");
  const video = { id: "Lightricks/LTX-Video", name: "LTX-Video", pipeline: "text-to-video", categories: ["images"], runner: { id: "diffusers", easy: false, gpu: true }, likes: 2000, summary: null };
  assert.deepEqual(rankModels("the first snow falling on a quiet street, ten seconds", { hub: [video, maker], scanned: [chat], intent: snow }).models.map((m) => m.id), [video.id]);
});
