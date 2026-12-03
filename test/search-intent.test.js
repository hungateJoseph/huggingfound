import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startStubHub } from "./stub-hub.js";

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-search-"));
const { createServer } = await import("../src/server.js");
const { createIntentReader } = await import("../src/intent.js");

// The hosted site's search, read by a stand-in for Claude: what was
// understood comes back with the results, the owner's budget and the
// hourly limit an address gets both hold, and past them the search still
// answers, by the rules.
let stub;
let server;
let base;
const asked = [];
const dead = "http://127.0.0.1:1";
const client = {
  messages: {
    async create(params) {
      asked.push(params.messages[0].content);
      const edit = /Files attached/.test(params.messages[0].content);
      return { stop_reason: "end_turn", usage: { input_tokens: 5e5, output_tokens: 5e5 }, content: [{ type: "text", text: JSON.stringify(edit ? { wants: "edit-image", pipelines: ["image-to-image"], terms: [], about: "A model that changes a photo you give it" } : { wants: "text", pipelines: ["text-generation"], terms: ["llama"], about: "A chat model for everyday questions" }) }] };
    },
  },
};

before(async () => {
  stub = await startStubHub();
  const home = process.env.HUGGINGFOUND_HOME;
  // Thirty cents a call on Haiku 5.5 with this usage: a ninety-cent day holds three.
  const intentReader = createIntentReader({ client, model: "claude-haiku-5-5", budgetUsd: 0.9, spendFile: path.join(home, "spend.json") });
  server = createServer({ envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: stub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hosted: true, refreshHours: 0, idleWatch: false, intentReader, searchLimit: 5 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  stub.server.close();
});

const find = async (q, extra = "", headers = {}) => (await fetch(`${base}/api/find?q=${encodeURIComponent(q)}${extra}`, { headers })).json();

test("a visitor's search is read, and what was understood comes back with the results", async () => {
  const found = await find("something to chat with about my day");
  assert.deepEqual(found.understood, { about: "A chat model for everyday questions", wants: "text", by: "model" });
  assert.equal(found.kind, "text");
  assert.ok(found.models.length > 0);
  assert.match(asked[0], /something to chat with about my day/);
});

test("the kinds of file attached go with the search and nothing else about them", async () => {
  const found = await find("brighten these", "&with=image,image,exe");
  assert.deepEqual(found.attached, ["image", "image"]);
  assert.equal(found.understood.wants, "edit-image");
  assert.match(asked.at(-1), /Files attached: 2 image\.$/);
});

test("past the day's budget the search still answers, read by the rules", async () => {
  await find("third paid search");
  assert.equal(asked.length, 3);
  const found = await find("pictures of a lighthouse");
  assert.equal(asked.length, 3, "nothing more is asked of Claude today");
  assert.equal(found.understood, null);
  assert.equal(found.kind, "images", "the words are still read by the rules");
  // Files still say something without a model.
  const withFile = await find("make this brighter", "&with=image");
  assert.deepEqual(withFile.understood, { about: "A model that changes a picture you give it", wants: "edit-image", by: "files" });
});

test("the spend is the owner's to see, not a visitor's", async () => {
  assert.equal((await fetch(`${base}/api/search/spend`)).status, 404);
});
