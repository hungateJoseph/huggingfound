import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-sum-"));
const { cleanSummary, collectVoices, extractiveSummary, isReview, modelSummary, summarize } = await import("../src/summarize.js");

const entry = {
  name: "Llama-3.2-3B-Instruct-GGUF",
  card: "Llama 3.2 3B Instruct A small assistant that is great for quick answers and summaries. Runs on a laptop. Download the GGUF from the files tab.",
  discussions: [
    { num: 3, title: "Works well for roleplay and story writing", comments: 4, comments_text: [{ author: "sam", text: "Tried it for roleplay and it keeps characters straight." }] },
    { num: 2, title: "Demo for this model on Spaces", comments: 0 },
    { num: 1, title: "Refuses some prompts and repeats itself", comments: 2 },
  ],
};

test("collectVoices keeps user words apart from the author's and drops automated threads", () => {
  const { users, author } = collectVoices(entry);
  assert.ok(users.some((u) => u.text === "Works well for roleplay and story writing"));
  assert.ok(!users.some((u) => /Demo for this model/.test(u.text)));
  assert.match(author, /great for quick answers/);
  const withWeb = collectVoices(entry, { github: [{ title: "Crashes on load", excerpt: "with the Q4" }], civitai: [{ thumbsUp: 100, thumbsDown: 2 }], civitaiPrompts: [{ prompt: "a portrait" }] });
  assert.ok(withWeb.users.some((u) => /thumbs up/.test(u.text)));
  assert.ok(withWeb.users.some((u) => /People make: a portrait/.test(u.text)));
});

test("extractiveSummary lifts opinionated lines, users first, and never quotes noise", () => {
  const s = extractiveSummary(entry);
  assert.equal(s.by, "extract");
  assert.equal(s.short.length, 2);
  assert.ok(s.short.every((l) => l.startsWith("Users: ")));
  assert.ok(s.short.some((l) => /roleplay/.test(l)));
  assert.ok(s.long.some((l) => /Refuses some prompts/.test(l)));
  assert.ok(s.long.at(-1).startsWith("Author: "), "the author's claim comes last");
  assert.ok(!s.long.some((l) => /Download the GGUF/.test(l)), "download instructions are noise");
  const asked = extractiveSummary({ card: "", discussions: [{ num: 1, title: "How much VRAM does the Q4 need?", comments: 5 }, { num: 2, title: "Great quality at Q4, fast on a laptop", comments: 1 }] });
  assert.match(asked.short[0], /Great quality/, "an opinion outranks a question, however discussed");
  const quiet = extractiveSummary({ card: "A tiny test model for the unit suite.", discussions: [] });
  assert.deepEqual(quiet.short, ["Author: A tiny test model for the unit suite."]);
  assert.deepEqual(extractiveSummary({ card: "", discussions: [] }).short, []);
});

test("modelSummary asks the chat model and normalises its lines", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ message: { content: "- Users: Good at roleplay, keeps characters consistent\n* complaint: refuses some prompts\nAuthor: a small assistant for quick answers\n\n" } }) };
  };
  const s = await modelSummary("llama3.2:3b", entry, null, fetchImpl);
  assert.deepEqual(s.long, ["Users: Good at roleplay, keeps characters consistent", "Users: refuses some prompts", "Author: a small assistant for quick answers"]);
  assert.equal(s.short.length, 2);
  assert.equal(s.by, "llama3.2:3b");
  assert.equal(calls[0].body.model, "llama3.2:3b");
  assert.equal(calls[0].body.stream, false);
  assert.match(calls[0].body.messages[1].content, /Works well for roleplay/);
  assert.ok(!/sam/.test(calls[0].body.messages[0].content), "the prompt tells the model to leave names out");
});

test("summarize falls back to extractive lines when the model fails or is absent", async () => {
  const failing = async () => ({ ok: false, status: 500 });
  const s = await summarize(entry, null, { model: "x", fetchImpl: failing });
  assert.equal(s.by, "extract");
  const none = await summarize(entry, null, { model: null });
  assert.equal(none.by, "extract");
  assert.ok(none.at);
});

test("cleanSummary drops empty headings and filler lines", () => {
  const cleaned = cleanSummary({ short: ["Users:", "Users: No complaints mentioned."], long: ["Users:", "Users: Great at roleplay", "Users: No complaints mentioned.", "Users: Nothing said yet.", "Author: A small assistant.", "Complaints: none", "Users: No user comments.", "Users: Strengths:", "Users: Weaknesses"], by: "x" });
  assert.deepEqual(cleaned.long, ["Users: Great at roleplay", "Author: A small assistant."]);
  assert.deepEqual(cleanSummary({ long: ["Users: I can't provide information about a model that promotes explicit content."] }).long, [], "the summarizer's own refusal is dropped");
  assert.deepEqual(cleaned.short, ["Users: Great at roleplay", "Author: A small assistant."]);
  assert.equal(cleanSummary(null), null);
});

test("modelSummary drops the filler a model adds", async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ message: { content: "Users:\n- Good for coding\nUsers: No complaints mentioned.\nAuthor: Trained on code." } }) });
  const s = await modelSummary("m", entry, null, fetchImpl);
  assert.deepEqual(s.long, ["Users: Good for coding", "Author: Trained on code."]);
});

test("a card's lines are reviews: no bug titles, requests, questions, announcements or settings advice", () => {
  for (const line of ["Diffusers fails loading 0.9.7", "Crash in LTXV Base Sampler", "Feature Request: Project-Based Character Memory with Smart Extend", "LTX-2.5 on an RTX 3060 12 GB: how do you keep lips and eyes stable in dialogue shots?", "Nice V2 has arrived!", "The result is great,", "Great work!!", "Keep doing a good job!", "Something I'd love", "2x Wan 2.1 Step by Step Tutorials for Windows", "Torch_cpu.dll crash error"]) assert.equal(isReview(line), false, line);
  for (const line of ["Great at roleplay and keeps characters consistent.", "Refuses some prompts", "Fails at hands", "Crashes on 8 GB cards", "Users: Works well for anime", "Works as low as 4GB VRAM", "Incredible model much better than Veo 3 or even Sora 2", "Distilled works fine, base doesn't"]) assert.equal(isReview(line), true, line);
  const s = extractiveSummary({ name: "LTX-Video", card: "", discussions: [{ num: 1, title: "Crash in LTXV Base Sampler", comments: 3 }, { num: 2, title: "Nice V2 has arrived!", comments: 1 }, { num: 3, title: "Motion is smooth and faces stay consistent", comments: 2 }] });
  assert.deepEqual(s.long, ["Users: Motion is smooth and faces stay consistent"]);
  // A summary stored before the filter is cleaned when it is served.
  const stored = cleanSummary({ long: ["Users: Diffusers fails loading 0.9.7", "Users: Motion is smooth"], settings: [{ id: "steps", values: { "4–8": 1 }, users: 1, author: 0, asked: 0 }] }, "video");
  assert.deepEqual(stored.short, ["Users: Motion is smooth"], "the card shows the review and no settings advice");
  assert.ok(stored.long.includes("Users: Motion is smooth") && !stored.long.some((l) => /fails loading/.test(l)));
  assert.ok(stored.long.some((l) => /^In HuggingFound:/.test(l)), "the settings advice is still there for the model window");
});
