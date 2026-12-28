import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-used-"));
process.env.HUGGINGFOUND_HOME = home;
const { createServer } = await import("../src/server.js");
const { clearUses, emptyBook, fileBook, forgetUse, noteUse, overview, setFavorite, setKeeping, setNote, UsedError } = await import("../src/used.js");

const dead = "http://127.0.0.1:1";
const NOON = Date.parse("2026-12-27T12:00:00Z");

test("a use is counted by day and by place, and only rented time costs", () => {
  const book = emptyBook();
  noteUse(book, { model: "a/chat", where: "local", seconds: 30 }, NOON);
  noteUse(book, { model: "a/chat", where: "rented", seconds: 1800, costPerHour: 0.5 }, NOON);
  noteUse(book, { model: "a/chat", where: "rented", seconds: 900, costPerHour: 0.5 }, NOON + 86400e3);
  const [m] = overview(book);
  assert.deepEqual(m.local, { n: 1, seconds: 30 });
  assert.deepEqual(m.rented, { n: 2, seconds: 2700, usd: 0.375 });
  assert.deepEqual(m.days.map((d) => d.day), ["2026-12-28", "2026-12-27"]);
  assert.deepEqual(m.days[1], { day: "2026-12-27", local: { n: 1, seconds: 30 }, rented: { n: 1, seconds: 1800, usd: 0.25 } });
  assert.equal(m.used, true);
  assert.equal(m.first, NOON);
  assert.equal(m.last, NOON + 86400e3);
});

test("the page's own day is taken when it is near the server's, and not otherwise", () => {
  const book = emptyBook();
  noteUse(book, { model: "a/b", where: "local", seconds: 1, day: "2026-12-26" }, Date.parse("2026-12-27T03:00:00Z"));
  noteUse(book, { model: "a/b", where: "local", seconds: 1, day: "2019-01-01" }, NOON);
  noteUse(book, { model: "a/b", where: "local", seconds: 1, day: "tomorrow" }, NOON);
  assert.deepEqual(Object.keys(book.models["a/b"].days).sort(), ["2026-12-26", "2026-12-27"]);
});

test("what is not a model, a place or a length of time is refused, and a long use is capped", () => {
  const book = emptyBook();
  assert.throws(() => noteUse(book, { model: "no slash", where: "local", seconds: 1 }), UsedError);
  assert.throws(() => noteUse(book, { model: "__proto__/x y", where: "local", seconds: 1 }), UsedError);
  assert.throws(() => noteUse(book, { model: "a/b", where: "the moon", seconds: 1 }), UsedError);
  assert.throws(() => noteUse(book, { model: "a/b", where: "local", seconds: "long" }), UsedError);
  assert.throws(() => noteUse(book, { model: "a/b", where: "local", seconds: -5 }), UsedError);
  assert.deepEqual(book.models, {});
  noteUse(book, { model: "a/b", where: "rented", seconds: 1e9, costPerHour: 1 }, NOON);
  assert.deepEqual(overview(book)[0].rented, { n: 1, seconds: 21600, usd: 6 });
});

test("a favourite needs no use, keeps its note, and outlives being forgotten", () => {
  const book = emptyBook();
  setFavorite(book, "a/liked", true, NOON);
  setNote(book, "a/liked", "  good at tables  ");
  let [m] = overview(book);
  assert.equal(m.favorite, true);
  assert.equal(m.used, false);
  assert.equal(m.note, "good at tables");
  noteUse(book, { model: "a/liked", where: "local", seconds: 5 }, NOON);
  forgetUse(book, "a/liked");
  [m] = overview(book);
  assert.equal(m.used, false);
  assert.equal(m.favorite, true);
  setNote(book, "a/liked", "");
  setFavorite(book, "a/liked", false);
  assert.deepEqual(overview(book), [], "nothing is left of a model with no use, mark or note");
  assert.throws(() => setNote(book, "a/liked", 5), UsedError);
});

test("with the history turned off nothing is written, and clearing it leaves favorites and notes", () => {
  const book = emptyBook();
  noteUse(book, { model: "a/one", where: "local", seconds: 5 }, NOON);
  noteUse(book, { model: "a/two", where: "local", seconds: 5 }, NOON);
  setFavorite(book, "a/two", true, NOON);
  setKeeping(book, false);
  noteUse(book, { model: "a/three", where: "local", seconds: 5 }, NOON);
  setFavorite(book, "a/four", true, NOON + 1);
  assert.deepEqual(overview(book).map((m) => m.id).sort(), ["a/four", "a/one", "a/two"]);
  clearUses(book);
  assert.deepEqual(overview(book).map((m) => [m.id, m.used]), [["a/four", false], ["a/two", false]]);
  setKeeping(book, true);
  noteUse(book, { model: "a/three", where: "local", seconds: 5 }, NOON);
  assert.equal(overview(book)[0].id, "a/three");
});

test("days past a year fold into one line that keeps the sums", () => {
  const book = emptyBook();
  for (let i = 0; i < 400; i++) noteUse(book, { model: "a/daily", where: "rented", seconds: 60, costPerHour: 0.6 }, NOON + i * 86400e3);
  const [m] = overview(book);
  assert.equal(m.days.length, 367);
  assert.equal(m.days.at(-1).day, "earlier");
  assert.equal(m.days.at(-1).rented.n, 34);
  assert.deepEqual(m.rented, { n: 400, seconds: 24000, usd: 4 });
});

test("the book on a computer is a file that survives being unreadable", () => {
  const file = path.join(home, "sub", "book.json");
  const store = fileBook(file);
  assert.deepEqual(store.read(), { models: {} });
  store.write(noteUse(store.read(), { model: "a/b", where: "local", seconds: 2 }, NOON));
  assert.equal(overview(store.read())[0].id, "a/b");
  fs.writeFileSync(file, "{ not json");
  assert.deepEqual(store.read(), { models: {} });
});

let local;
let site;
const urlOf = (server) => `http://127.0.0.1:${server.address().port}`;
const call = (server, p, body, headers = {}) => fetch(urlOf(server) + p, body === undefined ? { headers } : { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

before(async () => {
  const web = { civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hubBase: dead, intentReader: null, idleWatch: false };
  local = createServer({ ...web, envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), usedFile: path.join(home, "models-used.json") });
  site = createServer({ ...web, hosted: true, refreshHours: 0, envFile: path.join(home, "site.env"), scanFile: path.join(home, "site-scan.json"), accountsDir: path.join(home, "accounts"), accountsSecret: "a-secret-of-some-length" });
  await Promise.all([local, site].map((s) => new Promise((resolve) => s.listen(0, "127.0.0.1", resolve))));
});
after(() => {
  local.close();
  site.close();
});

test("on a computer the book is the owner's: uses, a favourite and a note come back", async () => {
  assert.deepEqual(await (await call(local, "/api/my-models")).json(), { models: [], keeping: true });
  assert.equal((await call(local, "/api/my-models/use", { model: "a/chat", where: "local", seconds: 12.4 })).status, 200);
  assert.equal((await call(local, "/api/my-models/use", { model: "a/chat", where: "rented", seconds: 60 })).status, 200);
  assert.equal((await call(local, "/api/my-models/favorite", { model: "b/other" })).status, 200);
  const noted = await (await call(local, "/api/my-models/note", { model: "a/chat", note: "fast" })).json();
  assert.deepEqual(noted.models.map((m) => m.id), ["a/chat", "b/other"]);
  const { models } = await (await call(local, "/api/my-models")).json();
  assert.deepEqual(models[0].local, { n: 1, seconds: 12 });
  assert.deepEqual(models[0].rented, { n: 1, seconds: 60, usd: 0 }, "no machine is rented, so the time has no price");
  assert.equal(models[0].note, "fast");
  assert.equal(models[1].favorite, true);
  assert.equal((await call(local, "/api/my-models/use", { model: "nope", where: "local", seconds: 1 })).status, 400);
  assert.equal((await call(local, "/api/my-models/forget", { model: "a/chat" })).status, 200);
  const off = await (await call(local, "/api/my-models/keeping", { on: false })).json();
  assert.equal(off.keeping, false);
  await call(local, "/api/my-models/use", { model: "c/unkept", where: "local", seconds: 3 });
  assert.equal((await (await call(local, "/api/my-models")).json()).models.some((m) => m.id === "c/unkept"), false);
  assert.equal((await (await call(local, "/api/my-models/keeping", { on: true })).json()).keeping, true);
  await call(local, "/api/my-models/use", { model: "c/kept", where: "local", seconds: 3 });
  const cleared = await (await call(local, "/api/my-models/clear", {})).json();
  assert.deepEqual(cleared.models.filter((m) => m.used), []);
  assert.equal((await (await call(local, "/api/my-models")).json()).models.find((m) => m.id === "a/chat").used, false);
});

test("on the site the book needs an account, is that account's alone, and is encrypted where it lies", async () => {
  assert.equal((await call(site, "/api/my-models")).status, 401);
  assert.equal((await call(site, "/api/my-models/use", { model: "a/chat", where: "rented", seconds: 5 })).status, 401);
  const signUp = async (email) => (await call(site, "/api/auth/register", { email, password: "a-good-password", name: "N" })).headers.get("set-cookie").split(";")[0];
  const mia = { Cookie: await signUp("mia@example.com") };
  const sam = { Cookie: await signUp("sam@example.com") };
  // Whatever the page says, nothing on the site runs on a person's computer.
  await call(site, "/api/my-models/use", { model: "secret/model-name", where: "local", seconds: 5 }, mia);
  await call(site, "/api/my-models/favorite", { model: "secret/model-name" }, mia);
  const hers = (await (await call(site, "/api/my-models", undefined, mia)).json()).models;
  assert.equal(hers.length, 1);
  assert.deepEqual(hers[0].rented, { n: 1, seconds: 5, usd: 0 });
  assert.deepEqual(hers[0].local, { n: 0, seconds: 0 });
  assert.deepEqual((await (await call(site, "/api/my-models", undefined, sam)).json()).models, []);
  const onDisk = fs.readdirSync(path.join(home, "accounts")).map((f) => fs.readFileSync(path.join(home, "accounts", f), "utf8")).join("\n");
  assert.doesNotMatch(onDisk, /secret\/model-name/);
  // A guest's keys last hours; no book is begun for one.
  const guest = (await call(site, "/api/guest", { HF_TOKEN: "hf_abcdefghijklmnopqrstuvwxyz" })).headers.get("set-cookie").split(";")[0];
  assert.equal((await call(site, "/api/my-models", undefined, { Cookie: guest })).status, 401);
  // Deleting the account takes the book with it.
  await call(site, "/api/account/delete", {}, mia);
  const again = { Cookie: await signUp("mia@example.com") };
  assert.deepEqual((await (await call(site, "/api/my-models", undefined, again)).json()).models, []);
});
