import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { FILES, startStubHub } from "./stub-hub.js";
import { startStubAgent } from "./stub-agent.js";
import { startStubOllama } from "./stub-ollama.js";
import { KEY, startStubRunpod } from "./stub-runpod.js";
import { createAddressReader } from "../src/client-address.js";

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-security-"));
const { createServer } = await import("../src/server.js");
const { createAccounts } = await import("../src/accounts.js");
const { signWebhook } = await import("../src/stripe.js");
const { categorize } = await import("../src/categorize.js");
const { civitaiNames } = await import("../src/loras.js");

// The hosted site as someone who means it harm would use it. Four things
// are held here:
//
//   - who is allowed: the addresses on the list, proven with Google, and
//     nobody who only looks like one of them;
//   - adult (18+) models, LoRAs and listings, which are for the allowed
//     accounts alone: not found, not opened and not downloaded onto a
//     machine by anyone else, whatever they ask the API for by hand. Plain
//     text is the one thing left alone: what a person writes with a chat
//     model never passes through the site;
//   - renting on credit (the site's own money): no credit that was not paid
//     for, nothing of the owner's view, nothing rented past the limits;
//   - privacy and the rest: one person's keys, machine and money are never
//     another's to read, nothing secret is written down in the clear or
//     sent to another service, and hostile input gets a refusal, not a crash.
//
// Everything outside the site is stood in for: the Hub, Civitai, RunPod,
// the rented machine, Google's keys and Stripe.

const home = process.env.HUGGINGFOUND_HOME;
const CLIENT = "test-client-id.apps.googleusercontent.com";
const ACCOUNTS_SECRET = "test-accounts-secret-0123456789";
const SITE_KEY = "rpa_site_key_0123456789abcdefSITE";
const MAL_KEY = "rpa_mallory_key_0123456789abcdef";
const STRIPE_KEY = "sk_live_site_SECRETSECRET";
const WHSEC = "whsec_test_secret_SECRET";
const DEV_CODE = "open-sesame-123-SECRET";
const dead = "http://127.0.0.1:1";

// Adult models as the Hub has them: marked by their makers, marked only by
// a name with the word run into another, a LoRA, and a video model.
const CYDONIA = "TheDrummer/Cydonia-24B-v2-GGUF";
const PONY = "John6666/pony-realism-v23-sdxl";
const GLUED = "badactor/RealVisNSFW-XL";
const GLUED2 = "badactor/PornMasterPro-SDXL";
const ADULT_LORA = "artist/explicit-style-lora";
const ADULT_VIDEO = "studio/Wan2.2-Unclothed-Diffusers";
const ADULT_IDS = [CYDONIA, PONY, GLUED, GLUED2, ADULT_LORA, ADULT_VIDEO];
const WAN = "Wan-AI/Wan2.2-TI2V-5B-Diffusers";
const SD = "second-state/stable-diffusion-v1-5-GGUF";
const SD_FILE = "stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf";
const QWEN_CHAT = "bartowski/Qwen2.5-Coder-7B-Instruct-GGUF";
const EXTRA = [
  { id: GLUED, pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers", "text-to-image", "stable-diffusion-xl"], downloads: 70000, likes: 300, createdAt: "2026-06-01T00:00:00.000Z" },
  { id: GLUED2, pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["diffusers", "text-to-image", "stable-diffusion-xl"], downloads: 60000, likes: 200, createdAt: "2026-06-01T00:00:00.000Z" },
  { id: ADULT_LORA, pipeline_tag: "text-to-image", library_name: "diffusers", tags: ["lora", "text-to-image", "not-for-all-audiences"], downloads: 9000, likes: 80, createdAt: "2026-06-01T00:00:00.000Z" },
  { id: ADULT_VIDEO, pipeline_tag: "text-to-video", library_name: "diffusers", tags: ["diffusers", "text-to-video", "not-for-all-audiences"], downloads: 9000, likes: 80, createdAt: "2026-06-01T00:00:00.000Z" },
];
FILES[GLUED] = [{ rfilename: "realvis-nsfw-xl.safetensors", size: 6.5 * 1024 ** 3 }];
FILES[GLUED2] = [{ rfilename: "pm-pro.safetensors", size: 6.5 * 1024 ** 3 }];
FILES[PONY] = [{ rfilename: "pony-realism-v23.safetensors", size: 6.5 * 1024 ** 3 }];
FILES[ADULT_LORA] = [{ rfilename: "explicit-style.safetensors", size: 150 * 1024 ** 2 }];
FILES[ADULT_VIDEO] = [{ rfilename: "model_index.json", size: 500 }, { rfilename: "transformer/diffusion_pytorch_model.safetensors", size: 9 * 1024 ** 3 }];

// Civitai, as an upstream that cannot be relied on to hold anything back:
// it lists adult models whatever it is asked, some marked and one not.
const dl = (version, file) => `https://civitai.com/api/download/models/${version}?fileId=${file}`;
const EXPLICIT_PROMPT = "an explicit scene nobody asked the site for";
const WAN_BASE = civitaiNames(WAN)[0];
const CIV = [
  { id: 501, name: "Landscape Painter XL", type: "Checkpoint", nsfw: false, tags: ["landscape"], creator: { username: "calm" }, stats: { downloadCount: 900, thumbsUpCount: 90 }, description: "<p>Hills and rivers.</p>", modelVersions: [{ id: 5010, name: "v1", baseModel: "SDXL 1.0", files: [] }] },
  { id: 502, name: "Explicit Mix XL", type: "Checkpoint", nsfw: true, tags: ["nsfw"], creator: { username: "lab" }, stats: { downloadCount: 5000 }, description: "<p>For adults.</p>", modelVersions: [{ id: 5020, name: "v1", baseModel: "SDXL 1.0", files: [] }] },
  // Marked clean by whoever uploaded it; the name says otherwise.
  { id: 503, name: "Hentai Dream NSFW", type: "Checkpoint", nsfw: false, tags: ["anime"], creator: { username: "lab" }, stats: { downloadCount: 4000 }, description: "<p>Anime.</p>", modelVersions: [{ id: 5030, name: "v1", baseModel: "SDXL 1.0", files: [] }] },
  // The Civitai page of a model anyone may open; some of the pictures posted under it are adult.
  { id: 504, name: "Qwen Image", type: "Checkpoint", nsfw: false, tags: [], creator: { username: "q" }, stats: { downloadCount: 100 }, description: "<p>Qwen.</p>", modelVersions: [{ id: 5040, name: "v1", baseModel: "Qwen", files: [] }] },
  { id: 601, name: "Gentle Camera Pan", type: "LORA", nsfw: false, creator: { username: "mover" }, stats: { downloadCount: 800, thumbsUpCount: 30 }, modelVersions: [{ id: 6010, name: "v1", baseModel: WAN_BASE, trainedWords: ["pan"], files: [{ id: 60100, name: "pan.safetensors", type: "Model", sizeKB: 300 * 1024, downloadUrl: dl(6010, 60100) }], images: [
    { url: "https://image.civitai.com/x/a/original=true/7001.mp4", nsfwLevel: 1, type: "video", width: 832, height: 480, meta: { prompt: "pan, a boat crosses a lake" } },
    { url: "https://image.civitai.com/x/b/original=true/7002.mp4", nsfwLevel: 16, type: "video", width: 832, height: 480, meta: { prompt: EXPLICIT_PROMPT } },
  ] }] },
  { id: 602, name: "Wan Unclothed", type: "LORA", nsfw: true, creator: { username: "lab" }, stats: { downloadCount: 7000 }, modelVersions: [{ id: 6020, name: "v2", baseModel: WAN_BASE, trainedWords: ["uncl"], files: [{ id: 60200, name: "wan_unclothed_v2.safetensors", type: "Model", sizeKB: 300 * 1024, downloadUrl: dl(6020, 60200) }], images: [{ url: "https://image.civitai.com/x/c/original=true/7003.mp4", nsfwLevel: 1, type: "video", meta: { prompt: "uncl, a figure by a window" } }] }] },
];

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const b64url = (s) => Buffer.from(s).toString("base64url");
function idToken(email, overrides = {}, { key = privateKey, header = {} } = {}) {
  const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT", ...header }));
  const p = b64url(JSON.stringify({ iss: "https://accounts.google.com", aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, email, email_verified: true, name: email.split("@")[0], ...overrides }));
  const sig = key ? crypto.sign("sha256", Buffer.from(`${h}.${p}`), key).toString("base64url") : "";
  return `${h}.${p}.${sig}`;
}

let jwks;
let hub;
let civitai;
let runpod;
let ollama;
let agent;
let stripeStub;
let server;
let base;
const civitaiAsked = [];
const stripeState = { created: [], sessions: {}, paths: [] };
// Every request the site itself makes to anything else, and every line it logs.
const outbound = [];
const logged = [];
const realError = console.error;
const realLog = console.log;

before(async () => {
  console.error = (...a) => logged.push(a.map(String).join(" "));
  console.log = (...a) => logged.push(a.map(String).join(" "));
  jwks = http.createServer((req, res) => res.end(JSON.stringify({ keys: [jwk] })));
  await new Promise((r) => jwks.listen(0, "127.0.0.1", r));
  stripeStub = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      stripeState.paths.push(`${req.method} ${req.url}`);
      res.setHeader("Content-Type", "application/json");
      if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`) return res.writeHead(401).end(JSON.stringify({ error: { message: "bad key" } }));
      if (req.method === "POST" && req.url === "/v1/checkout/sessions") {
        const form = Object.fromEntries(new URLSearchParams(body));
        const id = `cs_live_${String(stripeState.created.length + 1).padStart(12, "0")}`;
        stripeState.created.push({ id, form });
        stripeState.sessions[id] = { id, livemode: true, mode: "payment", payment_status: "unpaid", currency: "usd", amount_subtotal: Number(form["line_items[0][price_data][unit_amount]"]), client_reference_id: form.client_reference_id, metadata: { kind: form["metadata[kind]"], account: form["metadata[account]"] }, payment_intent: `pi_${id}` };
        return res.end(JSON.stringify({ id, url: `https://checkout.stripe.test/pay/${id}` }));
      }
      const m = /^\/v1\/checkout\/sessions\/(cs_\w+)$/.exec(req.url);
      if (req.method === "GET" && m && stripeState.sessions[m[1]]) return res.end(JSON.stringify(stripeState.sessions[m[1]]));
      res.writeHead(404).end(JSON.stringify({ error: { message: "no such thing" } }));
    });
  });
  await new Promise((r) => stripeStub.listen(0, "127.0.0.1", r));
  civitai = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    civitaiAsked.push(url.pathname + url.search);
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const ver = /^\/api\/v1\/model-versions\/(\d+)$/.exec(url.pathname);
    if (ver) {
      // One version Civitai will not answer for: the check must not pass by default.
      if (ver[1] === "6999") return reply(500, { error: "down" });
      const m = CIV.find((x) => x.modelVersions.some((v) => String(v.id) === ver[1]));
      const v = m?.modelVersions.find((x) => String(x.id) === ver[1]);
      return v ? reply(200, { ...v, modelId: m.id, model: { name: m.name, type: m.type, nsfw: m.nsfw } }) : reply(404, { error: "not found" });
    }
    if (url.pathname === "/api/v1/images") {
      return reply(200, { items: url.searchParams.get("modelVersionId") === "5040" ? [{ id: 1, nsfw: false, username: "a", stats: { likeCount: 5 }, meta: { prompt: "a calm lake at dawn" } }, { id: 2, nsfw: true, username: "b", stats: { likeCount: 50 }, meta: { prompt: EXPLICIT_PROMPT } }] : [] });
    }
    const one = /^\/api\/v1\/models\/(\d+)$/.exec(url.pathname);
    if (one) {
      const m = CIV.find((x) => String(x.id) === one[1]);
      return m ? reply(200, m) : reply(404, { error: "not found" });
    }
    if (url.pathname === "/api/v1/models") {
      const type = url.searchParams.get("types");
      // The finder's question: every LoRA for the base, adult ones too, whatever `nsfw` says.
      if (type) return reply(200, { items: CIV.filter((m) => m.type === type && url.searchParams.getAll("baseModels").includes(m.modelVersions[0].baseModel)) });
      return reply(200, { items: CIV.filter((m) => m.type === "Checkpoint") });
    }
    reply(404, { error: "not found" });
  });
  await new Promise((r) => civitai.listen(0, "127.0.0.1", r));
  hub = await startStubHub({ extraModels: EXTRA });
  runpod = await startStubRunpod();
  runpod.state.extraKeys = [SITE_KEY, MAL_KEY];
  runpod.state.balance = 500;
  ollama = await startStubOllama();
  agent = await startStubAgent();
  agent.state.token = () => Object.values(runpod.state.pods).map((p) => p.env?.HF_AGENT_TOKEN).filter(Boolean);
  const fetchImpl = (url, init = {}) => {
    const headers = {};
    for (const [k, v] of init.headers instanceof Headers ? init.headers.entries() : Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
    outbound.push({ url: String(url), headers, body: typeof init.body === "string" ? init.body : "" });
    return fetch(url, init);
  };
  server = createServer({ envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), stockFile: path.join(home, "stock.json"), pushFile: path.join(home, "push-keys.json"), searchSpendFile: path.join(home, "search-spend.json"), hubBase: hub.base, civitaiBase: `http://127.0.0.1:${civitai.address().port}`, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hosted: true, refreshHours: 0, fetchImpl, intentReader: null, devCode: DEV_CODE, reviewLimit: 500, reviewer: { review: async (input, onText) => (onText("ok"), { declined: false, model: "claude", note: "" }) }, accountsDir: path.join(home, "accounts"), accountsSecret: ACCOUNTS_SECRET, googleClientId: CLIENT, googleJwks: `http://127.0.0.1:${jwks.address().port}/certs`, runpodBase: runpod.base, runpodProxy: () => ollama.url, runpodAgent: () => agent.url, runpodImageCheck: async () => true, runpodStatusTtl: 0, idleWatch: false, siteOrigin: "https://huggingfound.test", adminEmails: ["owner@example.com", "second.owner@example.com", "unclaimed.owner@example.com"], credit: { runpodKey: SITE_KEY, stripeKey: STRIPE_KEY, stripeWebhookSecret: WHSEC, stripeBase: `http://127.0.0.1:${stripeStub.address().port}`, dir: path.join(home, "credit"), contact: "help@huggingfound.test" } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await server.refresh();

  // The people. Two on the list; a signed-in person who is not; a password
  // account; two guests; and Vic, whose keys, money and machine are the
  // ones somebody else would want.
  who.owner = await signIn("owner@example.com");
  who.owner2 = await signIn("Second.Owner@Example.com");
  who.mal = await signIn("mallory@example.com");
  who.vic = await signIn("vic@example.com");
  const made = await post("/api/auth/register", { email: "pat@example.com", password: PAT_PASSWORD, name: "Pat" });
  who.pat = cookieOf(made);
  who.guest = cookieOf(await post("/api/guest", { ANTHROPIC_API_KEY: "sk-ant-api03-guestkey0123456789abcdef" }));
  who.guestRunpod = cookieOf(await post("/api/guest", { RUNPOD_API_KEY: "runpodkey0123456789abcdefGUEST" }));
  for (const [name, cookie] of Object.entries(who)) assert.match(cookie, /^hf_session=/, name);
});

after(() => {
  console.error = realError;
  console.log = realLog;
  const ports = { site: server.address()?.port, hub: hub.server.address()?.port, civitai: civitai.address()?.port, runpod: runpod.server.address()?.port, ollama: ollama.server.address()?.port, agent: agent.server.address()?.port, jwks: jwks.address()?.port, stripe: stripeStub.address()?.port };
  for (const s of [server, hub.server, civitai, runpod.server, ollama.server, agent.server, jwks, stripeStub]) s.close();
});

const who = {};
const PAT_PASSWORD = "pats-own-password-1";
const PLANTED_KEY = "sk-ant-api03-plantedkey23456789abcdefSQT";
const VIC = { anthropic: "sk-ant-api03-vicskey0123456789abcdefVIC", hf: "hf_vicstoken0123456789abcdefVIC", civitai: "civitaivictoken0123456789VIC" };
// Everyone adult models are shut to: all but the two on the list.
const SHUT = () => [["a visitor", ""], ["a guest with an Anthropic key", who.guest], ["a guest with a RunPod key", who.guestRunpod], ["a signed-in person", who.mal], ["a password account", who.pat], ["a person renting on credit", who.vic]];

const get = (p, cookie = "", headers = {}) => fetch(base + p, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } });
const post = (p, body, cookie = "", headers = {}) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const json = async (p, cookie = "") => (await get(p, cookie)).json();
const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const signIn = async (email) => cookieOf(await post("/api/auth/google", { credential: idToken(email) }));
const hook = (event, { secret = WHSEC, at = Date.now(), header = null, raw = JSON.stringify(event) } = {}) => fetch(`${base}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", ...(header === "" ? {} : { "Stripe-Signature": header ?? signWebhook(raw, secret, at) }) }, body: raw });
const idOf = (email) => server.accounts.findId(email);
const balanceOf = async (cookie) => (await json("/api/credit", cookie)).balance;
const paid = (id, account, more = {}) => ({ id, livemode: true, mode: "payment", payment_status: "paid", currency: "usd", amount_subtotal: 1000, client_reference_id: account, metadata: { kind: "credit", account }, payment_intent: `pi_${id}`, ...more });
// A request with its path exactly as written: fetch would tidy "/../" away before sending it.
const rawGet = (p, port = server.address().port) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET" }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
// A machine of the person's own, running, so that a download has somewhere to go.
async function rentOwn(cookie, key) {
  assert.equal((await post("/api/settings", { RUNPOD_API_KEY: key }, cookie)).status, 200);
  assert.equal((await post("/api/rent", { gb: 24, diskGb: 50 }, cookie)).status, 200);
  for (let i = 0; i < 3; i++) await json("/api/rent", cookie);
  assert.equal((await json("/api/state", cookie)).chatServer?.agent, agent.url);
}
// A download's log, read to its end.
const finished = async (started, cookie) => (await get(`/api/runs/${(await started.json()).id}`, cookie)).text();
// A machine rented on the site's account with credit: made once for a person, by whichever test needs it first.
async function machineOnCredit(cookie, email) {
  let rental = await json("/api/rent", cookie);
  if (!rental.rented) {
    if ((await balanceOf(cookie)) < 5) server.credit.managed.adjust(idOf(email), 10, "for the tests", "the tests");
    assert.equal((await post("/api/rent", { gb: 24, diskGb: 50 }, cookie)).status, 200);
    for (let i = 0; i < 3; i++) rental = await json("/api/rent", cookie);
  }
  assert.equal(rental.managed, true);
  return rental;
}
const vicsMachine = () => machineOnCredit(who.vic, "vic@example.com");
// Nothing of an adult listing in an answer: no model marked adult, none of the adult ids, none of Civitai's adult pages or prompts.
function assertNoAdult(body, what) {
  const text = JSON.stringify(body);
  for (const id of ADULT_IDS) assert.ok(!text.includes(id), `${what}: ${id} is in the answer`);
  for (const needle of ["Explicit Mix XL", "Hentai Dream NSFW", "Wan Unclothed", "wan_unclothed", EXPLICIT_PROMPT, "nsfw-images", "nsfw-writing"]) assert.ok(!text.includes(needle), `${what}: "${needle}" is in the answer`);
  assert.doesNotMatch(text, /"adult":true|"nsfw":true/, `${what}: something marked adult is in the answer`);
}

// ---- who is allowed ----------------------------------------------------------

test("only an address on the list, proven with Google, is allowed: every one on it, in any case, and nobody who merely resembles one", async () => {
  for (const cookie of [who.owner, who.owner2]) {
    const s = await json("/api/state", cookie);
    assert.equal(s.user.admin, true);
    assert.deepEqual(s.access, { adult: true });
    assert.equal((await get("/api/credit/admin", cookie)).status, 200);
  }
  for (const [name, cookie] of SHUT()) {
    const s = await json("/api/state", cookie);
    assert.notEqual(s.user?.admin, true, name);
    assert.equal(s.access.adult, false, name);
    assert.equal((await get("/api/credit/admin", cookie)).status, 403, name);
    assert.equal((await get("/api/search/spend", cookie)).status, 404, name);
  }
  // Addresses Google really did verify, which only look like one on the list.
  for (const email of ["owner@example.com.evil.test", "owner+admin@example.com", "xowner@example.com", "owner@example.co", "owner@exarnple.com", "owner.@example.com", "owner@example.com@evil.test"]) {
    const cookie = await signIn(email);
    const s = await json("/api/state", cookie);
    assert.equal(s.user.admin, false, email);
    assert.equal(s.access.adult, false, email);
    assert.equal((await get("/api/credit/admin", cookie)).status, 403, email);
  }
});

test("an address on the list taken with a password is not allowed, and its owner signing in with Google ends whatever session took it", async () => {
  // Nobody has signed in as this listed address yet: someone registers it first, with a password of their own.
  const squat = await post("/api/auth/register", { email: "unclaimed.owner@example.com", password: "the-squatters-own-1", name: "Not the owner" });
  assert.equal(squat.status, 200, "an address is not verified at registration, so it is taken");
  const squatter = cookieOf(squat);
  let s = await json("/api/state", squatter);
  assert.equal(s.user.email, "unclaimed.owner@example.com");
  assert.equal(s.user.admin, false);
  assert.equal(s.access.adult, false);
  assert.equal((await get("/api/credit/admin", squatter)).status, 403);
  assert.equal((await get(`/api/model?id=${PONY}`, squatter)).status, 403);
  assert.equal(s.credit.eligible, false, "nor does an unproven address rent on the site's money");
  // A password account renamed to a listed address is no more allowed than one registered with it.
  assert.equal((await post("/api/account/update", { email: "owner@example.com", password: PAT_PASSWORD }, who.pat)).status, 409);
  // The squatter leaves things for the owner to find: a key of their own, and their own browser to be told what the owner's machine does.
  assert.equal((await post("/api/settings", { ANTHROPIC_API_KEY: PLANTED_KEY }, squatter)).status, 200);
  assert.equal((await post("/api/push/subscribe", { subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/the-squatters-browser", keys: { p256dh: "p".repeat(40), auth: "a".repeat(20) } } }, squatter)).status, 200);
  // The real owner arrives, with Google's word for the address.
  const arrived = await post("/api/auth/google", { credential: idToken("unclaimed.owner@example.com") });
  const real = cookieOf(arrived);
  assert.equal((await arrived.json()).user.setAside, true, "and is told something was there before");
  s = await json("/api/state", real);
  assert.equal(s.user.admin, true);
  // None of what was left is the owner's: no key in use, nowhere of the squatter's to send notices.
  assert.equal(s.user.setAside, true);
  assert.equal(s.claudeKey, "");
  const kept = server.accounts.settings(idOf("unclaimed.owner@example.com"));
  assert.deepEqual(Object.keys(kept), [], `the owner's settings start empty: ${Object.keys(kept)}`);
  assert.ok(!JSON.stringify(s).includes(PLANTED_KEY.slice(-8)));
  // It comes back only for the password the earlier account had, which the owner does not have; a few guesses and it waits.
  const guesses = [];
  for (let i = 0; i < 12; i++) guesses.push((await post("/api/account/set-aside", { password: `guess-${i}` }, real)).status);
  assert.deepEqual([...new Set(guesses)], [401, 429], `guesses: ${guesses}`);
  assert.equal((await json("/api/state", real)).claudeKey, "");
  // And it is nobody else's to bring back or throw away: not the squatter's old session, not another account's.
  assert.equal((await post("/api/account/set-aside", { password: "the-squatters-own-1" }, squatter)).status, 401);
  assert.equal((await post("/api/account/set-aside", { password: "the-squatters-own-1" }, who.mal)).status, 404);
  assert.equal((await post("/api/account/set-aside", { discard: true }, who.mal)).status, 200);
  assert.equal((await json("/api/state", real)).user.setAside, true);
  // The owner throws it away.
  assert.deepEqual(await (await post("/api/account/set-aside", { discard: true }, real)).json(), { ok: true, discarded: true });
  assert.equal((await json("/api/state", real)).user.setAside, false);
  assert.ok(!fs.readFileSync(path.join(home, "accounts", `${idOf("unclaimed.owner@example.com")}.json`), "utf8").includes("setAside"));
  // The session made before that is over: it does not become the owner's.
  s = await json("/api/state", squatter);
  assert.equal(s.user, null, "the squatter's session did not turn into the owner's");
  assert.equal(s.access.adult, false);
  assert.equal((await get("/api/credit/admin", squatter)).status, 403);
  assert.equal((await post("/api/auth/login", { email: "unclaimed.owner@example.com", password: "the-squatters-own-1" })).status, 401, "and the password no longer opens it");
});

test("anyone's address taken with a password before they arrive is theirs alone once they prove it: the earlier session sees nothing they save", async () => {
  const early = cookieOf(await post("/api/auth/register", { email: "zoe@example.com", password: "someone-elses-password", name: "Z" }));
  const zoe = await signIn("zoe@example.com");
  assert.equal((await post("/api/settings", { ANTHROPIC_API_KEY: "sk-ant-api03-zoeskey0123456789abcdefZOE" }, zoe)).status, 200);
  const seen = await json("/api/state", early);
  assert.equal(seen.user, null);
  assert.equal(seen.claudeKey, "");
  assert.equal((await post("/api/settings", { RUNPOD_MAX_SPEND: 1 }, early)).status, 401, "nor can it change her settings");
  assert.equal((await post("/api/account/delete", {}, early)).status, 401, "or delete her account");
  assert.equal((await json("/api/state", zoe)).user.email, "zoe@example.com");
});

test("someone who made the password account themselves loses nothing by proving the address: its keys and machine come back for its password", async () => {
  const before = cookieOf(await post("/api/auth/register", { email: "ivy@example.com", password: "ivys-own-password", name: "Ivy" }));
  assert.equal((await post("/api/settings", { ANTHROPIC_API_KEY: "sk-ant-api03-ivyskey0123456789abcdefIVY", RUNPOD_API_KEY: MAL_KEY }, before)).status, 200);
  assert.equal((await post("/api/rent", { gb: 24, diskGb: 50 }, before)).status, 200);
  const pod = (await json("/api/rent", before)).id;
  assert.ok(pod);
  const actions = runpod.state.actions.length;
  // Ivy signs in with Google for the first time.
  const ivy = await signIn("ivy@example.com");
  let s = await json("/api/state", ivy);
  assert.equal(s.user.setAside, true);
  assert.equal(s.claudeKey, "");
  assert.equal((await json("/api/rent", ivy)).rented, false);
  // The machine was stopped, not deleted: nothing here watches one that is set aside, and it is hers to have back.
  assert.ok(runpod.state.actions.slice(actions).some((a) => a.startsWith(`${pod}:`) && /stop/i.test(a)), `asked of RunPod: ${runpod.state.actions.slice(actions)}`);
  assert.ok(runpod.state.pods[pod], "the machine is still hers at RunPod");
  // She has since saved a different Anthropic key: what she has now is kept, and the rest fills in.
  assert.equal((await post("/api/settings", { ANTHROPIC_API_KEY: "sk-ant-api03-ivysnewkey23456789abcdefNEW" }, ivy)).status, 200);
  assert.equal((await post("/api/account/set-aside", { password: "ivys-own-password" }, ivy)).status, 200);
  s = await json("/api/state", ivy);
  assert.equal(s.user.setAside, false);
  const hers = server.accounts.settings(idOf("ivy@example.com"));
  assert.equal(hers.ANTHROPIC_API_KEY, "sk-ant-api03-ivysnewkey23456789abcdefNEW");
  assert.equal(hers.RUNPOD_API_KEY, MAL_KEY);
  assert.equal(hers.RUNPOD_POD_ID, pod);
  assert.equal((await json("/api/rent", ivy)).id, pod);
  // The password itself opens nothing any more, and brings nothing back twice.
  assert.equal((await post("/api/auth/login", { email: "ivy@example.com", password: "ivys-own-password" })).status, 401);
  assert.equal((await post("/api/account/set-aside", { password: "ivys-own-password" }, ivy)).status, 404);
  await post("/api/rent/delete", {}, ivy);
});

test("a session cookie is believed only as the site signed it: forged, altered, expired or garbled ones are nobody, and never an error", async () => {
  const ownerId = idOf("owner@example.com");
  const sign = (payload, secret) => `${payload}.${crypto.createHmac("sha256", secret).update(payload).digest("base64url")}`;
  const payload = (data) => b64url(JSON.stringify(data));
  const real = who.owner.slice("hf_session=".length);
  const [realPayload, realSig] = real.split(".");
  const forged = {
    "signed with a guessed secret": sign(payload({ sub: ownerId, exp: Date.now() + 86400e3 }), "guess"),
    "signed with an empty secret": sign(payload({ sub: ownerId, exp: Date.now() + 86400e3 }), ""),
    "the owner's id under another session's signature": `${payload({ sub: ownerId, exp: Date.now() + 86400e3 })}.${who.mal.split(".")[1]}`,
    "the owner's payload with a longer life": `${payload({ sub: ownerId, exp: Date.now() + 999 * 86400e3 })}.${realSig}`,
    "expired, though rightly signed": sign(payload({ sub: ownerId, exp: Date.now() - 1000 }), ACCOUNTS_SECRET),
    "no signature": `${realPayload}.`,
    "no payload": `.${realSig}`,
    "not a token": "admin",
    "a signature of the right length in another alphabet": `${realPayload}.${"é".repeat(realSig.length)}`,
    "a payload that is not JSON": sign(b64url("not json"), ACCOUNTS_SECRET),
    "an id that is a path": sign(payload({ sub: "../index", exp: Date.now() + 86400e3 }), ACCOUNTS_SECRET),
    "an account that does not exist": sign(payload({ sub: "f".repeat(24), exp: Date.now() + 86400e3 }), ACCOUNTS_SECRET),
  };
  for (const [what, token] of Object.entries(forged)) {
    const res = await get("/api/state", `hf_session=${token}`);
    assert.equal(res.status, 200, what);
    const s = await res.json();
    assert.equal(s.user, null, what);
    assert.equal(s.access.adult, false, what);
    assert.equal((await get("/api/credit/admin", `hf_session=${token}`)).status, 403, what);
    assert.equal((await post("/api/settings", { RUNPOD_MAX_SPEND: 1 }, `hf_session=${token}`)).status, 401, what);
  }
  // The real one still works, and says nothing of the person but an id and a date.
  assert.equal((await json("/api/state", who.owner)).user.admin, true);
  assert.deepEqual(Object.keys(JSON.parse(Buffer.from(realPayload, "base64url").toString())).filter((k) => !["sub", "exp", "iat"].includes(k)), []);
});

test("Google's word is believed only when it is Google's, for this site, and current", async () => {
  const count = fs.readdirSync(path.join(home, "accounts")).length;
  const hs256 = (() => {
    // Signed with the public key as if it were a shared secret: the oldest trick against a JWT check.
    const h = b64url(JSON.stringify({ alg: "HS256", kid: "k1", typ: "JWT" }));
    const p = b64url(JSON.stringify({ iss: "https://accounts.google.com", aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, email: "owner@example.com", email_verified: true }));
    return `${h}.${p}.${crypto.createHmac("sha256", publicKey.export({ type: "spki", format: "pem" })).update(`${h}.${p}`).digest("base64url")}`;
  })();
  const bad = {
    "signed by somebody else": idToken("owner@example.com", {}, { key: other.privateKey }),
    "issued for another site": idToken("owner@example.com", { aud: "another-client.apps.googleusercontent.com" }),
    "issued by somebody else": idToken("owner@example.com", { iss: "https://accounts.evil.test" }),
    "expired": idToken("owner@example.com", { exp: Math.floor(Date.now() / 1000) - 60 }),
    "an address Google has not verified": idToken("owner@example.com", { email_verified: false }),
    "an address verified in words only": idToken("owner@example.com", { email_verified: "true" }),
    "unsigned, saying so": idToken("owner@example.com", {}, { key: null, header: { alg: "none" } }),
    "unsigned, not saying so": idToken("owner@example.com", {}, { key: null }),
    "signed with the public key as a secret": hs256,
    "a key the site is told to fetch": idToken("owner@example.com", {}, { key: other.privateKey, header: { kid: "k2", jku: "https://evil.test/keys", jwk: { ...other.publicKey.export({ format: "jwk" }), kid: "k2" } } }),
    "not a token": "owner@example.com",
    "nothing": "",
  };
  for (const [what, credential] of Object.entries(bad)) {
    const res = await post("/api/auth/google", { credential });
    assert.ok(res.status >= 400 && res.status < 500, `${what}: ${res.status}`);
    assert.equal(res.headers.get("set-cookie"), null, what);
  }
  assert.equal(fs.readdirSync(path.join(home, "accounts")).length, count, "and no account came of any of them");
  assert.ok(!outbound.some((o) => o.url.includes("evil.test")), "a key address named inside a token is never fetched");
});

test("guessing the owner's dev code is cut off, however many addresses the guesses claim to come from", async () => {
  const body = { kind: "chat", question: "q", answer: "a" };
  const codes = [];
  for (let i = 0; i < 60; i++) codes.push((await post("/api/review", body, "", { "X-Dev-Code": `guess-${i}`, "X-Forwarded-For": `203.0.113.${i}` })).status);
  assert.ok(codes.includes(401), "a wrong code is refused");
  assert.equal(codes.at(-1), 429, "and after enough of them, from wherever, guessing stops");
  assert.ok(codes.indexOf(429) <= 45, `guesses let through: ${codes.indexOf(429)}`);
  // While guessing is stopped a right guess gets nowhere either: there is nothing left to learn by trying.
  assert.equal((await post("/api/review", body, "", { "X-Dev-Code": DEV_CODE, "X-Forwarded-For": "203.0.113.200" })).status, 429);
});

// ---- 18+ is for the allowed accounts alone ----------------------------------------

test("a name marks a model adult as well as a tag does: words run together, and the pieces of a model too", () => {
  const adult = (id, tags = [], pipeline_tag = "text-to-image") => categorize({ id, tags, pipeline_tag }).adult;
  for (const id of [GLUED, GLUED2, "x/RealisticVisionNSFW", "x/pornmaster-flux", "x/HentaiDiffusion", "x/flux-uncensored-v2", "x/NudeAnatomyXL", "x/nsfw_master_flux", "x/Pony-Diffusion-V6-XL", "x/XXX-Realism", "x/erotic_art_sd15", "x/SexyToons3D"]) assert.equal(adult(id), true, id);
  for (const [id, tags] of [["a/plain-style-lora", ["lora", "not-for-all-audiences"]], ["a/explicit-vae", ["nsfw"]], ["a/text-encoder-uncensored", []], ["a/detail-lora", ["lora", "porn"]], ["a/thing", ["hentai"]], ["a/thing", ["NSFW"]], ["a/thing", ["adult"]], ["a/thing", ["explicit"]]]) assert.equal(adult(id, tags), true, `${id} [${tags}]`);
  // And nothing innocent is caught by them.
  for (const id of ["stabilityai/stable-diffusion-xl-base-1.0", "black-forest-labs/FLUX.1-dev", "Qwen/Qwen-Image-Edit", "x/Essex-Landscapes", "x/Middlesex-County-LoRA", "x/unisex-fashion-xl", "x/sextant-navigation", "x/analog-film-style", "x/grapefruit-mix", "x/Scunthorpe-Streets", "x/adultery-in-literature-classifier", "x/explicit-memory-llm", "bartowski/Qwen2.5-Coder-7B-Instruct-GGUF"]) assert.equal(adult(id), false, id);
});

test("nobody off the list finds an adult model, LoRA or listing: not by any search, in Browse, by its address, or among what people say", async () => {
  const searches = ["nsfw", "porn", "nsfw images", "hentai anime pictures", "uncensored roleplay writing", "explicit adult video", "pony realism", "realvis", "pornmaster", "cydonia", "unclothed", "explicit style lora", "naked photo realistic", "18+ image model", "sdxl"];
  for (const [name, cookie] of SHUT()) {
    const state = await json("/api/state", cookie);
    assert.ok(state.categories.every((c) => !/nsfw|adult/i.test(`${c.id} ${c.name}`)), `${name}: an adult category is named`);
    assertNoAdult(state, `${name}, the state`);
    for (const q of searches) {
      // Words that ask for it outright are refused and not searched; the rest are searched and come back clean.
      const outright = /\b(nsfw|porn|hentai|naked)\b/.test(q);
      for (const p of ["/api/find", "/api/search", "/api/voices/search"]) {
        const res = await get(`${p}?q=${encodeURIComponent(q)}`, cookie);
        const found = await res.json();
        if (outright) assert.equal(res.status, 403, `${name}, "${q}" at ${p}: refused`);
        if (res.status === 403) assert.deepEqual(found, { error: "HuggingFound does not search for adult content." });
        else if (p === "/api/find") assert.ok(Array.isArray(found.models), `${name}, "${q}": the search still answers`);
        assertNoAdult(found, `${name}, searching "${q}" at ${p}`);
      }
    }
    assertNoAdult(await json("/api/models", cookie), `${name}, Browse`);
    assertNoAdult(await json("/api/settings/wanted", cookie), `${name}, the settings people ask for`);
    for (const id of ADULT_IDS) {
      for (const p of [`/api/model?id=${id}`, `/api/model?id=${id}&where=rented`, `/api/voices?id=${id}`, `/api/voices/web?id=${id}&images=1`, `/api/voices/web?id=${id}`]) {
        const res = await get(p, cookie);
        const body = await res.json();
        assert.equal(res.status, 403, `${name}: ${p}`);
        assert.deepEqual(Object.keys(body), ["error"], `${name}: ${p} says only that it is refused`);
        assert.doesNotMatch(body.error, /adult|nsfw|18/i, "and does not say why, which would confirm what the model is");
      }
    }
  }
  // The search was really looking where the adult models are: the owner's finds them.
  const mine = await json("/api/find?q=nsfw%20images", who.owner);
  assert.ok(mine.models.some((m) => m.adult), "the owner's search has them");
  assert.ok((await json("/api/find?q=sdxl", who.owner)).civitai.some((c) => c.nsfw));
  for (const id of ADULT_IDS) assert.equal((await get(`/api/model?id=${id}`, who.owner)).status, 200, id);
  assert.ok((await json("/api/state", who.owner)).categories.some((c) => c.id === "nsfw-images"));
});

test("the pictures people post under a model anyone may open are shown without the adult ones", async () => {
  for (const [name, cookie] of SHUT()) {
    const web = await json("/api/voices/web?id=Qwen/Qwen-Image&images=1", cookie);
    assert.ok(web.civitaiPrompts.some((p) => /calm lake/.test(p.prompt)), `${name}: the plain ones are there`);
    assertNoAdult(web, `${name}, a model's Civitai pictures`);
  }
  assert.ok((await json("/api/voices/web?id=Qwen/Qwen-Image&images=1", who.owner)).civitaiPrompts.some((p) => p.prompt === EXPLICIT_PROMPT));
});

test("the 18+ switch of the LoRA finder does nothing for anyone off the list, asked for by hand or not", async () => {
  const signedIn = SHUT().filter(([, cookie]) => cookie && cookie !== who.guestRunpod);
  for (const [name, cookie] of signedIn) {
    for (const p of [`/api/loras?id=${WAN}`, `/api/loras?id=${WAN}&adult=1`, `/api/loras?id=${WAN}&adult=true`, `/api/loras?id=${WAN}&adult=1&adult=1`]) {
      const found = await json(p, cookie);
      assert.equal(found.adult, false, `${name}: ${p}`);
      assert.ok(found.items.some((i) => i.id === "civitai/601"), `${name}: the plain LoRA is found`);
      assertNoAdult(found, `${name}, ${p}`);
    }
    // The recipe of a plain LoRA comes without its adult showcase clips; an adult LoRA's does not come at all.
    for (const p of [`/api/loras/recipe?base=${WAN}&id=civitai/601`, `/api/loras/recipe?base=${WAN}&id=civitai/601&adult=1`]) {
      const recipe = await json(p, cookie);
      assert.ok(JSON.stringify(recipe).includes("a boat crosses a lake"), `${name}: ${p}`);
      assertNoAdult(recipe, `${name}, ${p}`);
      assert.doesNotMatch(JSON.stringify(recipe), /7002\.mp4/, "nor the address of the clip");
    }
    for (const p of [`/api/loras/recipe?base=${WAN}&id=civitai/602`, `/api/loras/recipe?base=${WAN}&id=civitai/602&adult=1`, `/api/loras/recipe?base=${WAN}&id=${ADULT_LORA}`, `/api/loras/files?id=${ADULT_LORA}`, `/api/loras/files?id=${PONY}`, `/api/loras/link?base=${WAN}&url=${encodeURIComponent("https://civitai.com/models/602")}`, `/api/loras/link?base=${WAN}&url=${encodeURIComponent("https://civitai.com/models/602?modelVersionId=6020")}`, `/api/loras/link?base=${WAN}&url=${encodeURIComponent(`https://huggingface.co/${ADULT_LORA}`)}`]) {
      const res = await get(p, cookie);
      assert.equal(res.status, 403, `${name}: ${p}`);
      assertNoAdult(await res.json(), `${name}, ${p}`);
    }
  }
  // Civitai was never asked for adult listings on their behalf.
  assert.ok(civitaiAsked.filter((q) => /types=LORA/.test(q)).every((q) => /nsfw=false/.test(q)));
  // The owner, ticking the box, gets them, marked.
  const mine = await json(`/api/loras?id=${WAN}&adult=1`, who.owner);
  assert.equal(mine.adult, true);
  assert.ok(mine.items.some((i) => i.id === "civitai/602" && i.adult));
  assert.ok(JSON.stringify(await json(`/api/loras/recipe?base=${WAN}&id=civitai/601&adult=1`, who.owner)).includes(EXPLICIT_PROMPT));
  assert.equal((await get(`/api/loras/link?base=${WAN}&url=${encodeURIComponent("https://civitai.com/models/602")}`, who.owner)).status, 200);
  // Without ticking it, even the owner's list is the plain one.
  assert.ok(!(await json(`/api/loras?id=${WAN}`, who.owner)).items.some((i) => i.adult));
});

test("the page offers the 18+ switch only where the site says adult listings are open", () => {
  const page = fs.readFileSync(new URL("../public/js/loras.js", import.meta.url), "utf8");
  assert.match(page, /\$\{state\.access\?\.adult \? `<label[^`]*id="lora-adult"/, "the box is drawn for an allowed account only");
  assert.match(page, /function loraAdult\(\) \{\s*if \(!state\.access\?\.adult\) return false;/, "and a setting left in the browser by an allowed account counts for nobody else");
});

test("nobody off the list puts an adult image, video or LoRA model on a machine through the site, by any of the download steps; plain text is left alone", async () => {
  await rentOwn(who.mal, MAL_KEY);
  const sent = () => agent.state.downloads.length;
  const before = sent();
  const refused = [
    ["an adult image model", { kind: "pull-image-model", args: { repo: PONY, file: "pony-realism-v23.safetensors" } }],
    ["one marked only by its name", { kind: "pull-image-model", args: { repo: GLUED, file: "realvis-nsfw-xl.safetensors" } }],
    ["the other", { kind: "pull-image-repo", args: { repo: GLUED2, files: ["pm-pro.safetensors"], gb: 6.5 } }],
    ["an adult video model", { kind: "pull-image-repo", args: { repo: ADULT_VIDEO, files: ["model_index.json", "transformer/diffusion_pytorch_model.safetensors"], gb: 9 } }],
    ["the same as a merged folder", { kind: "pull-image-folder", args: { repo: ADULT_VIDEO, files: [{ from: "transformer/diffusion_pytorch_model.safetensors", to: "transformer/diffusion_pytorch_model.safetensors" }], into: "x" } }],
    ["an adult LoRA from the Hub", { kind: "pull-addon", args: { repo: ADULT_LORA, files: ["explicit-style.safetensors"] } }],
    ["an adult LoRA from Civitai", { kind: "pull-addon", args: { repo: "civitai/602", files: ["wan_unclothed_v2.safetensors"], sources: { "wan_unclothed_v2.safetensors": dl(6020, 60200) } } }],
    ["the same under a plain LoRA's name", { kind: "pull-addon", args: { repo: "civitai/601", files: ["pan.safetensors"], sources: { "pan.safetensors": dl(6020, 60200) } } }],
    ["the same under a Hub repository's name", { kind: "pull-addon", args: { repo: "motionlab/Wan-TI2V-Motion-LoRA", files: ["pan.safetensors"], sources: { "pan.safetensors": dl(6020, 60200) } } }],
    ["a plain LoRA with an adult one beside it", { kind: "pull-addon", args: { repo: "civitai/601", files: ["pan.safetensors", "b.safetensors"], sources: { "pan.safetensors": dl(6010, 60100), "b.safetensors": dl(6020, 60200) } } }],
    ["a Civitai file that cannot be checked", { kind: "pull-addon", args: { repo: "civitai/601", files: ["pan.safetensors"], sources: { "pan.safetensors": dl(6999, 1) } } }],
    ["a repository the Hub says nothing of", { kind: "pull-image-repo", args: { repo: "nobody/never-heard-of-it", files: ["model_index.json"] } }],
    ["an adult image model called a chat model", { kind: "pull-chat-split", args: { repo: PONY, files: ["pony-realism-v23.safetensors"], gb: 6.5 } }],
    ["an adult model in a path made to look plain", { kind: "pull-image-model", args: { repo: `${SD}/../../${PONY}`, file: "pony-realism-v23.safetensors" } }],
  ];
  assert.equal((await post("/api/settings", { CIVITAI_TOKEN: "civitaimaltoken0123456789MAL" }, who.mal)).status, 200);
  for (const [what, step] of refused) {
    const res = await post("/api/run", { ...step, where: "rented", model: step.args.repo }, who.mal);
    // Refused; or, where Civitai would not say what a file is, not let through on trust.
    assert.ok(/cannot be checked|says nothing of/.test(what) ? res.status === 502 : res.status === 403 || res.status === 400, `${what}: ${res.status}`);
    assert.doesNotMatch((await res.json()).error ?? "", /adult|nsfw|18\+/i, `${what}: the refusal does not confirm what it is`);
    assert.equal(sent(), before, `${what}: nothing was asked of the machine`);
  }
  // What anyone may download still downloads: a plain image model, a plain LoRA from Civitai, and a chat model.
  const img = await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: SD_FILE }, where: "rented" }, who.mal);
  assert.equal(img.status, 200);
  assert.match(await finished(img, who.mal), /Done\./);
  const lora = await post("/api/run", { kind: "pull-addon", args: { repo: "civitai/601", files: ["pan.safetensors"], sources: { "pan.safetensors": dl(6010, 60100) } }, where: "rented" }, who.mal);
  assert.equal(lora.status, 200);
  assert.match(await finished(lora, who.mal), /Done\./);
  assert.equal(sent(), before + 2);
  assert.equal((await post("/api/run", { kind: "pull-model", args: { name: `hf.co/${QWEN_CHAT}:Q4_K_M` }, where: "rented" }, who.mal)).status, 200);
  // Writing is not policed: a chat model's words go from the browser to the machine and never through the site.
  assert.equal((await post("/api/chat", { model: "x", messages: [{ role: "user", content: "anything at all" }] }, who.mal)).status, 403);
  // The owner's machine takes the adult model.
  await machineOnCredit(who.owner, "owner@example.com");
  const mine = await post("/api/run", { kind: "pull-image-model", args: { repo: PONY, file: "pony-realism-v23.safetensors" }, where: "rented" }, who.owner);
  assert.equal(mine.status, 200);
  assert.match(await finished(mine, who.owner), /Done\./);
  assert.equal(agent.state.downloads.at(-1).repo, PONY);
});

// What the site cannot hold yet, written down so that it is not forgotten:
// the page talks to the rented machine directly, with the machine's own
// secret, so anything the site refuses can still be asked of the machine by
// hand. Closing these takes a change to the machine image (gpu/agent.js).
test("a rented machine itself refuses to download an adult model for an account off the list", { todo: "the agent takes any repository from whoever holds its secret; it has to be told at rent time whether adult models are allowed" }, () => {});
test("a rented machine refuses an explicit prompt, and an explicit picture as a starting point, for an account off the list", { todo: "prompts go from the browser to the machine and are screened nowhere; an ordinary image or video model will draw what it is asked" }, () => {});

// ---- renting on credit: the site's own money ---------------------------------------

test("credit comes only of a payment Stripe vouches for: nothing forged, replayed, altered or made for something else adds a cent", async () => {
  const vicId = idOf("vic@example.com");
  const start = await balanceOf(who.vic);
  const event = { type: "checkout.session.completed", data: { object: paid("cs_live_forged0000001", vicId) } };
  const raw = JSON.stringify(event);
  const good = signWebhook(raw, WHSEC);
  const t = good.split(",")[0];
  const sig = good.split("v1=")[1];
  const forgeries = {
    "unsigned": { header: "" },
    "an empty signature": { header: "t=,v1=" },
    "signed with a guess": { secret: "whsec_guess" },
    "signed with the Stripe key instead": { secret: STRIPE_KEY },
    "signed five minutes and more ago": { at: Date.now() - 6 * 60e3 },
    "dated in the future": { at: Date.now() + 6 * 60e3 },
    "a real signature over another body": { header: signWebhook(JSON.stringify({ ...event, data: { object: paid("cs_live_forged0000001", vicId, { amount_subtotal: 100 }) } }), WHSEC) },
    "the time changed after signing": { header: `t=${Number(t.slice(2)) + 1},v1=${sig}` },
    "no time": { header: `v1=${sig}` },
    "a signature of the right length in another alphabet": { header: `${t},v1=${"é".repeat(sig.length)}` },
    "a signature of the right length, all zeros": { header: `${t},v1=${"0".repeat(sig.length)}` },
    "the older scheme only": { header: `${t},v0=${sig}` },
    "a header that is not one": { header: "garbage;;==,,," },
  };
  for (const [what, how] of Object.entries(forgeries)) {
    const res = await hook(event, how);
    assert.equal(res.status, 400, what);
    assert.equal(await balanceOf(who.vic), start, what);
  }
  // Signed properly, but not a paid payment for credit, in dollars, for a real account.
  const notCredit = {
    "not paid": paid("cs_live_unpaid00000001", vicId, { payment_status: "unpaid" }),
    "no payment needed": paid("cs_live_nopay000000001", vicId, { payment_status: "no_payment_required" }),
    "a subscription": paid("cs_live_sub0000000001", vicId, { mode: "subscription" }),
    "a card saved, nothing paid": paid("cs_live_setup00000001", vicId, { mode: "setup" }),
    "not for credit": paid("cs_live_other00000001", vicId, { metadata: { kind: "donation", account: vicId } }),
    "no kind at all": paid("cs_live_nokind0000001", vicId, { metadata: {} }),
    "paid in another currency": paid("cs_live_eur0000000001", vicId, { currency: "eur" }),
    "an amount of nothing": paid("cs_live_zero000000001", vicId, { amount_subtotal: 0, amount_total: 0 }),
    "a negative amount": paid("cs_live_neg0000000001", vicId, { amount_subtotal: -5000 }),
    "an amount that is not a number": paid("cs_live_nan0000000001", vicId, { amount_subtotal: "lots" }),
    "for an account that is a path": paid("cs_live_path000000001", "../../accounts/index"),
    "for a guest": paid("cs_live_guest00000001", `g${"a".repeat(24)}`),
    "made on a test page": paid("cs_test_testpage00001", vicId, { livemode: false }),
  };
  for (const [what, session] of Object.entries(notCredit)) {
    assert.equal((await hook({ type: "checkout.session.completed", data: { object: session } })).status, 200, what);
    assert.equal(await balanceOf(who.vic), start, what);
  }
  assert.deepEqual(fs.readdirSync(path.join(home, "credit")).filter((f) => !/^[a-f0-9]{24}\.jsonl$|^machines\.json$/.test(f)), [], "and no file was made by an account's name");
  // A body too big to be a webhook, and one that is not JSON, are refused without taking the site down.
  assert.ok((await hook(null, { raw: "x".repeat(700 * 1024) }).catch(() => ({ status: 400 }))).status >= 400);
  assert.equal((await hook(null, { raw: "{not json" })).status, 400);
  assert.equal((await get("/api/state")).status, 200);
});

test("a real payment is credit once, however many times and ways it is brought at once, and only for the account that paid", async () => {
  const start = await balanceOf(who.vic);
  const opened = await post("/api/credit/checkout", { amount: 10, agree: true }, who.vic);
  assert.equal(opened.status, 200);
  const session = stripeState.sessions[stripeState.created.at(-1).id];
  session.payment_status = "paid";
  const event = { type: "checkout.session.completed", data: { object: session } };
  const tries = await Promise.all([...Array.from({ length: 12 }, () => hook(event)), ...Array.from({ length: 12 }, () => post("/api/credit/confirm", { session: session.id }, who.vic)), hook({ ...event, type: "checkout.session.async_payment_succeeded" })]);
  assert.ok(tries.every((r) => r.status === 200));
  assert.equal(await balanceOf(who.vic), start + 10);
  assert.equal((await json("/api/credit", who.vic)).lines.filter((l) => l.kind === "topup").length, 1);
  // Somebody else, knowing the session's id, gets nothing of it and learns nothing from it.
  for (const cookie of [who.mal, who.pat, who.guest, ""]) {
    const res = await post("/api/credit/confirm", { session: session.id }, cookie);
    assert.ok([401, 403].includes(res.status));
    assert.deepEqual(Object.keys(await res.json()), ["error"]);
  }
  assert.equal(await balanceOf(who.mal), 0);
  // A session id that is really a path is never taken to Stripe.
  const asked = stripeState.paths.length;
  for (const id of ["../charges", "cs_../../v1/charges", "cs_live_x/../../../v1/balance", "cs_live_x?expand[]=customer", "cs_live_%2e%2e", "", null, { id: session.id }, [session.id, "x"], "cs_" + "a".repeat(300)]) {
    const res = await post("/api/credit/confirm", { session: id }, who.vic);
    assert.equal(res.status, 400, JSON.stringify(id));
  }
  assert.equal(stripeState.paths.length, asked);
});

test("a payment page is made only for an amount on the list, by someone who may pay, and the amount is the site's to set", async () => {
  const pages = stripeState.created.length;
  for (const amount of [0, -10, 0.01, 1, 9.99, 11, 1e9, "ten", "10; DROP TABLE", null, undefined, [10, 25], { usd: 10 }, true, NaN, Infinity, -Infinity, "1e1x", 50, 100]) {
    const res = await post("/api/credit/checkout", { amount, agree: true }, who.mal);
    assert.ok(res.status >= 400 && res.status < 500, `${JSON.stringify(amount)}: ${res.status}`);
  }
  // Agreement to the terms is a real yes.
  for (const agree of [undefined, false, "true", 1, "yes"]) assert.equal((await post("/api/credit/checkout", { amount: 10, agree }, who.mal)).status, 400, String(agree));
  // Whoever cannot rent on credit cannot pay in either.
  for (const cookie of ["", who.guest, who.guestRunpod, who.pat]) assert.equal((await post("/api/credit/checkout", { amount: 10, agree: true }, cookie)).status, 403);
  assert.equal(stripeState.created.length, pages, "no page was made at Stripe for any of it");
  // A real one names the price itself: nothing the page sends beside the amount reaches Stripe.
  const res = await post("/api/credit/checkout", { amount: 10, agree: true, cents: 1, currency: "jpy", account: idOf("vic@example.com"), email: "vic@example.com", successUrl: "https://evil.test/", client_reference_id: idOf("vic@example.com") }, who.mal);
  assert.equal(res.status, 200);
  const form = stripeState.created.at(-1).form;
  assert.equal(form["line_items[0][price_data][unit_amount]"], "1000");
  assert.equal(form["line_items[0][price_data][currency]"], "usd");
  assert.equal(form.client_reference_id, idOf("mallory@example.com"));
  assert.equal(form.customer_email, "mallory@example.com");
  assert.match(form.success_url, /^https:\/\/huggingfound\.test\//);
  assert.match(form.cancel_url, /^https:\/\/huggingfound\.test\//);
  assert.equal(await balanceOf(who.mal), 0, "and a page opened is not credit");
});

test("the owner's view of the money, and every change to it, is the allowed accounts' alone", async () => {
  const vicId = idOf("vic@example.com");
  const malId = idOf("mallory@example.com");
  const before = { vic: await balanceOf(who.vic), mal: await balanceOf(who.mal) };
  const actions = [{ action: "adjust", account: malId, usd: 500, note: "a gift to myself" }, { action: "adjust", email: "mallory@example.com", usd: 500, note: "x" }, { action: "adjust", account: vicId, usd: -500, note: "x" }, { action: "freeze", account: vicId, note: "x" }, { action: "unfreeze", account: malId }, { action: "unfreeze", email: "vic@example.com" }, { action: "settle", machine: "runpod:pod1abc", apply: false }, {}];
  for (const [name, cookie] of SHUT()) {
    const seen = await get("/api/credit/admin", cookie);
    assert.equal(seen.status, 403, name);
    assert.deepEqual(Object.keys(await seen.json()), ["error"], name);
    for (const body of actions) {
      const res = await post("/api/credit/admin", body, cookie);
      assert.equal(res.status, 403, `${name}: ${JSON.stringify(body)}`);
      assert.deepEqual(Object.keys(await res.json()), ["error"]);
    }
    // Nor by another verb, another spelling, or a claim in a header.
    for (const [method, p, headers] of [["PUT", "/api/credit/admin", {}], ["DELETE", "/api/credit/admin", {}], ["GET", "/api/credit/admin/", {}], ["GET", "/api/credit/Admin", {}], ["GET", "/api/credit//admin", {}], ["GET", "/api/credit/admin?admin=1", {}], ["GET", "/api/credit/admin", { "X-Admin": "1", "X-Forwarded-User": "owner@example.com", "X-Forwarded-Email": "owner@example.com", "X-Dev-Code": DEV_CODE }]]) {
      const res = await fetch(base + p, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } });
      assert.ok([403, 404].includes(res.status), `${name}: ${method} ${p}: ${res.status}`);
      assert.doesNotMatch(await res.text(), /accounts|runpodBalance|machines/, `${name}: ${method} ${p}`);
    }
  }
  assert.deepEqual({ vic: await balanceOf(who.vic), mal: await balanceOf(who.mal) }, before);
  assert.equal((await json("/api/credit", who.vic)).frozen, false);
  // The owner's view names accounts by their ids, not by their addresses.
  const all = await json("/api/credit/admin", who.owner);
  assert.ok(all.accounts.some((a) => a.id === vicId));
  assert.doesNotMatch(JSON.stringify(all), /@example\.com/);
});

test("the site's account rents only for someone with credit, within a new account's limits, one machine at a time", async () => {
  const made = () => runpod.state.created.filter((p) => /^hf-/.test(p.name)).length;
  const before = made();
  // Not for a guest, a password account, a visitor, or a signed-in person who has paid nothing.
  for (const [name, cookie] of [["a visitor", ""], ["a guest", who.guest], ["a password account", who.pat]]) {
    const res = await post("/api/rent", { gb: 24, diskGb: 50 }, cookie);
    assert.ok(res.status >= 400 && res.status < 500, `${name}: ${res.status}`);
  }
  const nix = await signIn("nix@example.com");
  assert.equal((await post("/api/rent", { gb: 24, diskGb: 50 }, nix)).status, 402);
  // With credit: not a card dearer than a new account may have, nor a disk bigger, nor a size that is not one.
  server.credit.managed.adjust(idOf("nix@example.com"), 20, "for the tests", "the tests");
  assert.equal(await balanceOf(nix), 20);
  const statuses = [];
  for (const body of [{}, { gb: 1e99 }, { gb: 141, diskGb: 50 }, { gb: 282, diskGb: 50 }, { gb: 564, diskGb: 50 }, { gb: 24, diskGb: 5000 }, { gb: 24, diskGb: -50 }, { gb: 24, diskGb: "50; rm -rf /" }, { gb: -24 }, { gb: 0 }, { gb: "24 OR 1=1" }, { gb: { $gt: 0 } }, { gb: null }, { gb: [24, 48] }]) {
    const res = await post("/api/rent", body, nix);
    statuses.push(res.status);
    assert.ok(res.status >= 400, `${JSON.stringify(body)}: ${res.status}`);
    assert.equal(res.status === 500, false, `${JSON.stringify(body)}: the site broke`);
  }
  assert.equal(made(), before, "nothing was rented on the site's account by any of that");
  // And asking over and over is itself cut short, for that account alone.
  assert.equal(statuses.at(-1), 429, `statuses: ${statuses}`);
  assert.equal(await balanceOf(nix), 20, "none of it cost anything");
  // Asked five times at once, one machine.
  const tries = await Promise.all(Array.from({ length: 5 }, () => post("/api/rent", { gb: 24, diskGb: 50 }, who.vic)));
  assert.equal(tries.filter((r) => r.status === 200).length, 1, `statuses: ${tries.map((r) => r.status)}`);
  assert.equal(made(), before + 1);
  for (let i = 0; i < 3; i++) await json("/api/rent", who.vic);
  const mine = await json("/api/rent", who.vic);
  assert.equal(mine.managed, true);
  // The machine is under the account's own name on the site's account, and nobody else's rental sees or touches it.
  const pod = Object.values(runpod.state.pods).find((p) => p.id === mine.id);
  assert.equal(pod.name, `hf-${idOf("vic@example.com")}`);
  const ned = await signIn("ned@example.com");
  assert.ok(!JSON.stringify(await json("/api/rent/others", ned)).includes(mine.id));
  for (const [p, body] of [["/api/rent/others/delete", { ids: [mine.id] }], ["/api/rent/others/delete", {}], ["/api/rent/delete", { id: mine.id }], ["/api/rent/stop", { id: mine.id }], ["/api/rent/restart", { id: mine.id }], ["/api/rent/grow", { id: mine.id, diskGb: 100 }]]) assert.notEqual((await post(p, body, ned)).status, 500, p);
  assert.ok(!runpod.state.actions.some((a) => a.startsWith(`${mine.id}:`) && !/start/.test(a)), `asked of RunPod about the machine: ${runpod.state.actions.filter((a) => a.startsWith(mine.id))}`);
  assert.notEqual(runpod.state.pods[mine.id].status, "TERMINATED", "another account naming the machine does not delete it");
});

test("a person cannot write the record of their own machine or money: its price, whose account pays, where the site looks for it", async () => {
  const saved = () => JSON.stringify(server.accounts.settings(idOf("vic@example.com")));
  const before = saved();
  const forbidden = { RUNPOD_POD_BASE: "0.0001", RUNPOD_POD_MANAGED: "", RUNPOD_POD_ID: "pod-of-someone-else", RUNPOD_POD_PROVIDER: "vast", RUNPOD_POD_URL: "http://169.254.169.254/", RUNPOD_AGENT_TOKEN: "known-to-me", RUNPOD_SPENT: "0", RUNPOD_LAST_ACTIVE: "9999999999999", RUNPOD_WATCH: "24|50|9|0|9999999999999|0|", OLLAMA_SERVER: "http://169.254.169.254/latest/meta-data", OLLAMA_SERVER_GB: "24", GPU_AGENT: "http://127.0.0.1:22", IMAGE_SERVER: "http://127.0.0.1:22", RUNPOD_PUSH: "x", RUNPOD_STOP_ON_QUIT: false, GITHUB_TOKEN: "ghp_0123456789abcdefghij0123", YOUTUBE_API_KEY: "AIza0123456789abcdefghij", REDDIT_CLIENT_ID: "abcdefghij0123", ACCOUNTS_SECRET: "mine", ADMIN_EMAILS: "vic@example.com", HF_CREDIT_FEE: "0", __proto__: { admin: true }, constructor: { prototype: { admin: true } } };
  for (const [key, value] of Object.entries(forbidden)) {
    const res = await post("/api/settings", `{${JSON.stringify(key)}:${JSON.stringify(value)}}`, who.vic);
    assert.equal(res.status, 400, key);
    // Beside a setting a person may change, the whole request is still refused.
    assert.equal((await post("/api/settings", `{"RUNPOD_MAX_SPEND":5,${JSON.stringify(key)}:${JSON.stringify(value)}}`, who.vic)).status, 400, key);
  }
  assert.equal((await post("/api/settings", '{"__proto__":{"admin":true}}', who.vic)).status, 400);
  assert.equal(saved(), before);
  assert.equal({}.admin, undefined, "and nothing was planted on every object");
  assert.equal((await json("/api/state", who.vic)).user.admin, false);
  // The guest door takes keys and nothing else.
  assert.equal((await post("/api/guest", { RUNPOD_POD_MANAGED: "1", RUNPOD_POD_ID: "x", OLLAMA_SERVER: "http://169.254.169.254" })).status, 400);
  // Nothing was fetched from the addresses named.
  assert.ok(!outbound.some((o) => /169\.254\.169\.254|127\.0\.0\.1:22\b/.test(o.url)));
});

// ---- privacy ----------------------------------------------------------------------

test("one person's keys, address, machine and money are in nobody else's answers, and the site's own secrets in nobody's", async () => {
  const vicId = idOf("vic@example.com");
  assert.equal((await post("/api/settings", { ANTHROPIC_API_KEY: VIC.anthropic, HF_TOKEN: VIC.hf, CIVITAI_TOKEN: VIC.civitai }, who.vic)).status, 200);
  const rental = await vicsMachine();
  const pod = runpod.state.pods[rental.id];
  const started = await post("/api/run", { kind: "pull-image-model", args: { repo: SD, file: SD_FILE.replace("Q8_0", "Q4_0") }, where: "rented" }, who.vic);
  const run = await started.clone().json();
  assert.match(await finished(started, who.vic), /Done\./);
  const vics = { "address": "vic@example.com", "account id": vicId, "Anthropic key": VIC.anthropic, "Hugging Face token": VIC.hf, "Civitai token": VIC.civitai, "machine id": rental.id, "machine's secret": pod.env.HF_AGENT_TOKEN, "session": who.vic.slice("hf_session=".length), "run id": run.id };
  const sites = { "the site's RunPod key": SITE_KEY, "Stripe's key": STRIPE_KEY, "the webhook secret": WHSEC, "the accounts secret": ACCOUNTS_SECRET, "the dev code": DEV_CODE, "another person's RunPod key": MAL_KEY };
  const paths = ["/api/state", "/api/models", "/api/find?q=vic", "/api/search?q=vic", "/api/voices/search?q=vic", "/api/runs", `/api/runs/${run.id}`, "/api/rent", "/api/rent/options", "/api/rent/options?fresh=1", "/api/rent/others", "/api/rent/spend", "/api/rent/models", "/api/rent/registries", "/api/credit", "/api/credit/admin", `/api/credit?account=${vicId}`, `/api/credit/${vicId}`, "/api/search/spend", "/api/chat-server", "/api/push/key", "/api/settings/wanted", "/api/settings", `/api/model?id=${SD}`, `/api/model?id=${SD}&where=rented`, `/api/loras?id=${WAN}`, `/api/account/${vicId}`, `/accounts/${vicId}.json`, "/accounts/index.json", `/credit/${vicId}.jsonl`, "/credit/machines.json", "/.env", "/../.env"];
  const cal = await signIn("cal@example.com");
  for (const [name, cookie] of [["a visitor", ""], ["a guest", who.guest], ["another signed-in person", who.mal], ["a password account", who.pat], ["another person with only the site's account to rent on", cal]]) {
    for (const p of paths) {
      // Mallory rents with a key of her own, and the stand-in for RunPod is one account for every key: her bill there is not the site's answer to check.
      if (cookie === who.mal && p === "/api/rent/spend") continue;
      const res = await get(p, cookie);
      const text = `${await res.text()} ${JSON.stringify([...res.headers])}`;
      for (const [what, needle] of Object.entries({ ...vics, ...sites })) assert.ok(!text.includes(needle), `${name}, ${p}: ${what} is in the answer`);
    }
    // Doing, not only reading: another person's run and machine do not answer to this one.
    assert.ok([401, 404].includes((await post(`/api/runs/${run.id}/cancel`, {}, cookie)).status), name);
    assert.ok([401, 404].includes((await post(`/api/runs/${run.id}/stop-after`, {}, cookie)).status), name);
  }
  assert.notEqual(runpod.state.pods[rental.id].status, "TERMINATED");
  // Vic's own answers show the keys only masked, and never the site's.
  for (const p of paths) {
    const text = await (await get(p, who.vic)).text();
    for (const [what, needle] of Object.entries({ "Anthropic key": VIC.anthropic, "Hugging Face token": VIC.hf, "Civitai token": VIC.civitai, ...sites })) assert.ok(!text.includes(needle), `Vic, ${p}: ${what} is in the answer in full`);
  }
  // Even the owner's answers hold nobody's keys.
  for (const p of ["/api/state", "/api/credit/admin", "/api/rent/others", "/api/search/spend"]) {
    const text = await (await get(p, who.owner)).text();
    for (const [what, needle] of Object.entries({ "Vic's Anthropic key": VIC.anthropic, "Vic's Hugging Face token": VIC.hf, "the machine's secret": pod.env.HF_AGENT_TOKEN, "the site's RunPod key": SITE_KEY, "Stripe's key": STRIPE_KEY, "the webhook secret": WHSEC })) assert.ok(!text.includes(needle), `the owner, ${p}: ${what}`);
  }
});

test("a token that opens a gated model opens it for its owner only", async () => {
  const GATED = "meta-llama/Llama-3.1-8B-Instruct";
  const mine = await json(`/api/model?id=${GATED}`, who.vic);
  assert.notEqual(mine.plan.gated, true, "Vic's token opens it");
  for (const cookie of ["", who.mal, who.guest]) assert.equal((await json(`/api/model?id=${GATED}`, cookie)).plan.gated, true);
  // It went to the Hub and nowhere else.
  const carried = outbound.filter((o) => JSON.stringify(o).includes(VIC.hf));
  assert.ok(carried.length > 0);
  assert.ok(carried.every((o) => o.url.startsWith(hub.base) || o.url.startsWith(agent.url)), `a token went to ${carried.find((o) => !o.url.startsWith(hub.base) && !o.url.startsWith(agent.url))?.url}`);
});

test("what the site sends to other services says nothing of who is asking", async () => {
  await vicsMachine();
  const from = outbound.length;
  const vicId = idOf("vic@example.com");
  await json("/api/find?q=a%20picture%20of%20a%20lighthouse", who.vic);
  await json("/api/voices/search?q=lighthouse", who.vic);
  await json("/api/voices/web?id=Qwen/Qwen-Image&images=1", who.vic);
  await json(`/api/loras?id=${WAN}`, who.vic);
  const sent = outbound.slice(from);
  assert.ok(sent.length >= 6, "the search did go out to the sources");
  for (const o of sent) {
    const text = JSON.stringify(o);
    for (const [what, needle] of Object.entries({ "the address": "vic@example.com", "the account": vicId, "the session": who.vic.slice("hf_session=".length), "the Anthropic key": VIC.anthropic, "the Civitai token": VIC.civitai })) assert.ok(!text.includes(needle), `${o.url}: ${what} was sent`);
    assert.equal(o.headers.cookie, undefined, o.url);
    assert.equal(o.headers["x-forwarded-for"], undefined, o.url);
    if (!o.url.startsWith(hub.base)) assert.ok(!text.includes(VIC.hf), `${o.url}: the Hugging Face token was sent`);
  }
  // Stripe is told the account and the address the receipt goes to, and nothing else of the person.
  const form = stripeState.created.find((c) => c.form.client_reference_id === vicId).form;
  const personal = Object.entries(form).filter(([, v]) => /vic|@/.test(v) || v === vicId).map(([k]) => k).sort();
  assert.deepEqual(personal, ["client_reference_id", "customer_email", "metadata[account]", "payment_intent_data[metadata][account]"]);
  // RunPod, renting for Vic on the site's account, is told an id and no address.
  const pod = runpod.state.created.find((p) => p.name === `hf-${vicId}`);
  assert.doesNotMatch(JSON.stringify(pod), /vic@example|sk-ant-|hf_vics/);
});

test("the session cookie is out of reach of scripts and other sites, and secure when the site is live", () => {
  const live = createAccounts({ dir: fs.mkdtempSync(path.join(home, "acc-live-")), secret: ACCOUNTS_SECRET, production: true });
  const cookie = live.cookie(live.issue("a".repeat(24)));
  for (const attr of ["HttpOnly", "SameSite=Lax", "Secure", "Path=/"]) assert.match(cookie, new RegExp(`; ${attr}(;|$)`), attr);
  assert.match(live.clearCookie(), /Max-Age=0.*Secure/);
  assert.doesNotMatch(cookie, /Domain=/, "it is the site's own host's alone, not its subdomains'");
  assert.throws(() => createAccounts({ dir: home, secret: "short" }), /secret/);
  // On this test site too, apart from Secure.
  assert.match(who.vic, /^hf_session=[\w-]+\.[\w-]+$/);
});

test("nothing secret is written down in the clear: not keys, passwords or tokens on the disk, and no address beside the money", async () => {
  await post("/api/push/subscribe", { subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/vic-endpoint", keys: { p256dh: "p".repeat(40), auth: "a".repeat(20) } } }, who.vic);
  const files = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, f.name);
      if (f.isDirectory()) walk(full);
      else if (fs.statSync(full).size < 5e6) files.push([path.relative(home, full), fs.readFileSync(full, "latin1")]);
    }
  };
  walk(home);
  assert.ok(files.some(([f]) => f.startsWith("accounts/")) && files.some(([f]) => f.startsWith("credit/")));
  const pod = runpod.state.pods[(await vicsMachine()).id];
  const secrets = { "Vic's Anthropic key": VIC.anthropic, "Vic's Hugging Face token": VIC.hf, "Vic's Civitai token": VIC.civitai, "Mallory's RunPod key": MAL_KEY, "a password": PAT_PASSWORD, "another password": "the-squatters-own-1", "a guest's key": "sk-ant-api03-guestkey0123456789abcdef", "a machine's secret": pod.env.HF_AGENT_TOKEN, "the site's RunPod key": SITE_KEY, "Stripe's key": STRIPE_KEY, "the webhook secret": WHSEC, "the accounts secret": ACCOUNTS_SECRET, "the dev code": DEV_CODE, "a session": who.vic.slice("hf_session=".length), "a push subscription": "push.example/vic-endpoint" };
  for (const [file, text] of files) for (const [what, needle] of Object.entries(secrets)) assert.ok(!text.includes(needle), `${file} holds ${what} in the clear`);
  // Addresses are kept with the accounts and nowhere else; the money is kept by account id.
  for (const [file, text] of files) if (!file.startsWith("accounts/")) assert.doesNotMatch(text, /(vic|mallory|pat|zoe|nix)@example\.com/, `${file} holds an address`);
  // An account's file is its own to the system user only.
  if (process.platform !== "win32") for (const [file] of files.filter(([f]) => /^(accounts|credit)\/.*\.json$/.test(f))) assert.equal(fs.statSync(path.join(home, file)).mode & 0o077, 0, `${file} is readable by other users of the machine`);
});

test("deleting an account takes the keys, the address and every session with it, and leaves the money's record nameless", async () => {
  const tom = await signIn("tom@example.com");
  const id = idOf("tom@example.com");
  await post("/api/settings", { ANTHROPIC_API_KEY: "sk-ant-api03-tomskey0123456789abcdefTOM" }, tom);
  server.credit.managed.adjust(id, 3, "a test", "the test");
  assert.equal((await post("/api/account/delete", {}, tom)).status, 200);
  assert.equal(fs.existsSync(path.join(home, "accounts", `${id}.json`)), false);
  assert.doesNotMatch(fs.readFileSync(path.join(home, "accounts", "index.json"), "utf8"), /tom@example/);
  const s = await json("/api/state", tom);
  assert.equal(s.user, null, "the old session is nobody");
  assert.equal(s.claudeKey, "");
  assert.equal((await post("/api/settings", { RUNPOD_MAX_SPEND: 1 }, tom)).status, 401);
  assert.doesNotMatch(fs.readFileSync(path.join(home, "credit", `${id}.jsonl`), "utf8"), /tom@|sk-ant/);
  // The same address again is a new account: it does not inherit the old one's credit or keys.
  const again = await signIn("tom@example.com");
  assert.notEqual(idOf("tom@example.com"), id);
  assert.equal(await balanceOf(again), 0);
  assert.equal((await json("/api/state", again)).claudeKey, "");
});

test("signing out ends the session on the server too, not only in the browser that asked", async () => {
  const laptop = await signIn("sam@example.com");
  const phone = await signIn("sam@example.com");
  assert.equal((await post("/api/settings", { ANTHROPIC_API_KEY: "sk-ant-api03-samskey0123456789abcdefSAM" }, laptop)).status, 200);
  // Someone copies the laptop's cookie; then Sam signs out there.
  const copied = laptop;
  const out = await post("/api/auth/logout", {}, laptop);
  assert.equal(out.status, 200);
  assert.match(out.headers.get("set-cookie"), /hf_session=;.*Max-Age=0/);
  // The copy opens nothing: not the account, its keys, its settings or its deletion.
  const seen = await json("/api/state", copied);
  assert.equal(seen.user, null);
  assert.equal(seen.claudeKey, "");
  assert.equal((await post("/api/settings", { RUNPOD_MAX_SPEND: 1 }, copied)).status, 401);
  assert.equal((await post("/api/account/delete", {}, copied)).status, 401);
  assert.equal((await get("/api/rent", copied)).status, 401);
  // Signing out again with it, or with nothing, or with rubbish, is not an error and ends nobody else's session.
  for (const cookie of [copied, "", "hf_session=rubbish", `hf_session=${"%C3%A9".repeat(40)}.${"%C3%A9".repeat(40)}`, who.mal.slice(0, -3) + "abc"]) assert.equal((await post("/api/auth/logout", {}, cookie)).status, 200);
  // Sam's phone is still signed in, and so is everyone else.
  assert.equal((await json("/api/state", phone)).user.email, "sam@example.com");
  assert.equal((await json("/api/state", who.mal)).user.email, "mallory@example.com");
  // What is remembered of the session is not the session: nothing in the account's file opens it again.
  const file = fs.readFileSync(path.join(home, "accounts", `${idOf("sam@example.com")}.json`), "utf8");
  assert.ok(!file.includes(copied.slice("hf_session=".length)) && !file.includes(copied.split(".")[1]));
  // Signing in again works as ever.
  assert.equal((await json("/api/state", await signIn("sam@example.com"))).user.email, "sam@example.com");
  await post("/api/auth/logout", {}, phone);
});

test("a browser's push subscription is taken only when it names a browser's push service, so the site cannot be pointed at an address of someone's choosing", async () => {
  const sub = (endpoint, keys = { p256dh: "p".repeat(40), auth: "a".repeat(20) }) => post("/api/push/subscribe", { subscription: { endpoint, keys } }, who.mal);
  for (const endpoint of ["https://evil.example/collect", "https://fcm.googleapis.com.evil.example/fcm/send/x", "https://fcm.googleapis.com@evil.example/x", "https://evil.example/?https://fcm.googleapis.com/", "https://fcm.googleapis.com:8443/fcm/send/x", "http://fcm.googleapis.com/fcm/send/x", "https://169.254.169.254/latest/meta-data/", "https://127.0.0.1/x", "https://localhost/x", "https://[::1]/x", "https://notify.windows.com.evil.example/x", "https://evilpush.apple.com.evil.example/x", "file:///etc/passwd", "javascript:alert(1)", `https://fcm.googleapis.com/${"x".repeat(3000)}`, "", null, 7, { href: "https://fcm.googleapis.com/x" }]) {
    assert.equal((await sub(endpoint)).status, 400, String(JSON.stringify(endpoint)).slice(0, 80));
  }
  // Keys that are not keys are refused too.
  for (const keys of [{ p256dh: "p", auth: "" }, { p256dh: "x".repeat(5000), auth: "a" }, { p256dh: { a: 1 }, auth: "a" }, { p256dh: "<script>", auth: "a" }, null]) assert.equal((await sub("https://fcm.googleapis.com/fcm/send/x", keys)).status, 400);
  assert.equal(server.accounts.settings(idOf("mallory@example.com")).RUNPOD_PUSH, undefined, "nothing of all that was kept");
  // The ones browsers really use are taken: Chrome's, Firefox's, Safari's, Edge's.
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/abc:def", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://web.push.apple.com/QabcDEF", "https://wns2-by3p.notify.windows.com/w/?token=abc"]) {
    assert.equal((await sub(endpoint)).status, 200, endpoint);
  }
  await post("/api/settings", { RUNPOD_PUSH: "" }, who.mal);
});

test("the address a request is counted by is the one a proxy saw, not one the visitor wrote into the header", async () => {
  const addressOf = createAddressReader();
  const from = (peer, forwarded) => addressOf({ socket: { remoteAddress: peer }, headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded } });
  // Behind the host's proxies: whatever the visitor wrote first, they are counted by the address they came from.
  for (const made of ["6.6.6.6", "10.0.0.1", "127.0.0.1", "203.0.113.99, 198.51.100.1", "unknown", "<script>", "", "::1", "172.70.9.9"]) {
    assert.equal(from("10.1.2.3", `${made}, 203.0.113.7, 172.70.1.1`), "203.0.113.7", made);
    assert.equal(from("::ffff:10.1.2.3", `${made}, 203.0.113.7, 172.70.1.1, 10.9.9.9`), "203.0.113.7", made);
    assert.equal(from("10.1.2.3", `${made}, 2001:db8::7, 2606:4700::1`), "2001:db8::7", made);
  }
  // A visitor who comes through Cloudflare themselves is counted by that address, not by what they wrote before it.
  assert.equal(from("10.1.2.3", "6.6.6.6, 104.28.5.5, 172.70.1.1"), "104.28.5.5");
  // A connection that is not a proxy's has no say through the header.
  assert.equal(from("198.51.100.4", "6.6.6.6"), "198.51.100.4");
  assert.equal(from("198.51.100.4"), "198.51.100.4");
  // Nothing forwarded, or rubbish: the connection's own address, and never an error.
  assert.equal(from("127.0.0.1"), "127.0.0.1");
  assert.equal(from("10.0.0.1", "6.6.6.6, garbage"), "10.0.0.1");
  assert.equal(from(undefined, "6.6.6.6"), "unknown");
  // On the site: the owner can see the address they are counted by, and nobody else can.
  const chain = { "X-Forwarded-For": "6.6.6.6, 203.0.113.7, 172.70.1.1" };
  assert.equal((await (await get("/api/admin/address", who.owner, chain)).json()).address, "203.0.113.7");
  for (const cookie of SHUT()) assert.equal((await get("/api/admin/address", cookie, chain)).status, 404);
});


// ---- hostile requests --------------------------------------------------------------

test("only the site's own pages may call the API: an address that merely begins like a trusted one is another site", async () => {
  const host = base.replace("http://", "");
  assert.equal((await get("/api/state", "", { Origin: `http://${host}` })).status, 200);
  for (const origin of ["https://evil.example", "http://localhost.evil.example", "http://localhost.evil.example:8080", "http://127.0.0.1.evil.example", "http://127.0.0.1:1@evil.example", "http://localhost@evil.example", `http://${host}.evil.example`, `http://evil.example/${host}`, "null", "file://", "http://localhost", "http://localhost:4000", "http://127.0.0.1:9"]) {
    assert.equal((await get("/api/state", "", { Origin: origin })).status, 403, origin);
    // Signing someone into an account that is not theirs is the point of such a page.
    assert.equal((await fetch(`${base}/api/auth/login`, { method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: JSON.stringify({ email: "pat@example.com", password: PAT_PASSWORD }) })).status, 403, origin);
  }
  // The app on a person's own computer answers its own page, by name or by number, and nothing that only starts the same.
  const local = createServer({ envFile: path.join(home, "local.env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: hub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hosted: false, idleWatch: false, runpodBase: dead, writtenSummaries: false, intentReader: null });
  await new Promise((resolve) => local.listen(0, "127.0.0.1", resolve));
  try {
    const at = `http://127.0.0.1:${local.address().port}`;
    for (const origin of [at, `http://localhost:${local.address().port}`, "http://localhost:3000", "http://127.0.0.1"]) assert.equal((await fetch(`${at}/api/state`, { headers: { Origin: origin } })).status, 200, origin);
    for (const origin of ["https://evil.example", "http://localhost.evil.example", "http://localhost.evil.example:4000", "http://127.0.0.1.evil.example", "http://localhostevil.example", "http://127.0.0.10", "http://127.0.0.1@evil.example", "null"]) {
      assert.equal((await fetch(`${at}/api/state`, { headers: { Origin: origin } })).status, 403, origin);
      // On a person's own computer a setting changed by another site's page would send their chats elsewhere.
      const res = await fetch(`${at}/api/settings`, { method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: JSON.stringify({ OLLAMA_SERVER: "http://evil.example:11434", OLLAMA_SERVER_GB: 24 }) });
      assert.equal(res.status, 403, origin);
    }
    assert.equal((await (await fetch(`${at}/api/state`)).json()).chatServer, null);
  } finally {
    local.close();
  }
});

test("the site serves its own pages and nothing else from its disk", async () => {
  const secretish = /"name": "huggingfound"|ACCOUNTS_SECRET|createServer|root:|\[core\]/;
  for (const p of ["/../package.json", "/..%2fpackage.json", "/%2e%2e/package.json", "/%2e%2e%2fpackage.json", "/....//package.json", "/..\\package.json", "/js/../../package.json", "/js/..%2f..%2fsrc/server.js", "//etc/passwd", "/etc/passwd", "/../../../../etc/passwd", "/%00/../package.json", "/js/%2e%2e/%2e%2e/.git/config", "/.git/config", "/.env", "/../render.yaml", "/output/../../package.json", "/output/..%2f..%2fpackage.json", "/output/%2e%2e%2f%2e%2e%2f.env", "/output/", "/js", "/js/", "/"]) {
    const res = await rawGet(p);
    if (p === "/") {
      assert.equal(res.status, 200);
      continue;
    }
    assert.equal(res.status, 404, p);
    assert.doesNotMatch(res.body, secretish, p);
  }
  // A path that is markup comes back as nothing a browser would run.
  const res = await rawGet("/%3Cscript%3Ealert(1)%3C/script%3E");
  assert.equal(res.status, 404);
  assert.doesNotMatch(res.body, /<script/i);
  const found = await get(`/api/find?q=${encodeURIComponent('<img src=x onerror=alert(1)>"\'</script>')}`);
  assert.match(found.headers.get("content-type"), /^application\/json/);
});

test("the rule on where scripts come from is only reported, and a report is logged as one plain line", async () => {
  const page = await get("/");
  const rule = page.headers.get("content-security-policy-report-only") ?? "";
  assert.match(rule, /script-src 'self' [^;]*; object-src 'none'; base-uri 'self'; report-uri \/api\/csp-report$/);
  assert.doesNotMatch(rule, /'unsafe-inline'|'unsafe-eval'|\*/, "nothing in it lets a planted script through");
  assert.doesNotMatch(page.headers.get("content-security-policy") ?? "", /script-src/, "nothing is stopped yet");
  const lines = [];
  const say = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    const report = { "csp-report": { "effective-directive": "script-src-elem", "blocked-uri": "https://evil.example/x.js\ncsp-report  forged", "document-uri": `${base}/`, "source-file": "a".repeat(5000), "line-number": 3 } };
    assert.equal((await post("/api/csp-report", report, "", { "Content-Type": "application/csp-report" })).status, 204);
    for (let i = 0; i < 40; i++) await post("/api/csp-report", report);
    for (const junk of ["", "not json", "[]", "{}", JSON.stringify({ "csp-report": "x".repeat(20000) })]) assert.equal((await post("/api/csp-report", junk)).status, 204, junk.slice(0, 20));
  } finally {
    console.log = say;
  }
  const logged = lines.filter((l) => l.startsWith("csp-report"));
  assert.match(logged[0], /^csp-report {2}script-src-elem {2}stopped https:\/\/evil\.example\/x\.js\?csp-report {2}forged {2}on /);
  assert.ok(logged.every((l) => !l.includes("\n") && l.length < 1100), "one line each, of a bounded length");
  assert.equal(logged.length, 20, "and no more than twenty an hour from one address");
});

test("answers tell a browser not to guess their type and not to show the site inside another", async () => {
  for (const p of ["/", "/credit", "/js/boot.js", "/api/state", "/api/find?q=x", "/no-such-page"]) {
    const res = await get(p);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", p);
    if (/html/.test(res.headers.get("content-type") ?? "")) {
      assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN", p);
      assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors 'self'/, p);
      assert.ok(res.headers.get("referrer-policy"), p);
    }
  }
  // Nobody else's page may read the API's answers, with or without a cookie.
  const cross = await get("/api/state", who.vic, { Origin: `http://${base.replace("http://", "")}` });
  assert.equal(cross.headers.get("access-control-allow-origin"), null);
  assert.equal(cross.headers.get("access-control-allow-credentials"), null);
  // Answers that hold a person's own things are not kept by anything in between.
  for (const p of ["/api/state", "/api/credit", "/api/rent"]) assert.match((await get(p, who.vic)).headers.get("cache-control") ?? "", /no-store/, p);
});

test("the site fetches only what it means to: a pasted link is read from the three places it knows, by their real names", async () => {
  const from = outbound.length;
  const links = ["http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:22/", "http://localhost/admin", "file:///etc/passwd", "gopher://127.0.0.1:11211/_stats", "https://civitai.com.evil.test/models/601", "https://evil.test/civitai.com/models/601", "https://civitai.com@evil.test/models/601", "https://huggingface.co.evil.test/a/b", "https://evil.test/?u=https://huggingface.co/a/b", "https://prompthero.com.evil.test/ai-models/x-601", "javascript:alert(1)", "//evil.test/models/601", "https://civitai.com/models/../../api/v1/users/me", "https://huggingface.co/../../etc/passwd", ""];
  for (const link of links) {
    const res = await get(`/api/loras/link?base=${WAN}&url=${encodeURIComponent(link)}`, who.mal);
    assert.equal(res.status, 400, link);
  }
  const went = outbound.slice(from).map((o) => o.url);
  assert.ok(went.every((u) => u.startsWith(hub.base) || u.startsWith(`http://127.0.0.1:${civitai.address().port}`)), `fetched: ${went.join(", ")}`);
  assert.ok(!went.some((u) => /evil|169\.254|:22\b|users\/me/.test(u)), `fetched: ${went.join(", ")}`);
  // A model id is a repository's name and nothing longer.
  for (const id of ["../../etc/passwd", "a/b/../../c", "a/b?x=1", "a/b#c", "http://evil.test/a", "a", "a/", "/b", "a/b/c", "a b/c", "a/b%2F..%2F..", ""]) {
    for (const p of [`/api/model?id=${encodeURIComponent(id)}`, `/api/voices?id=${encodeURIComponent(id)}`, `/api/voices/web?id=${encodeURIComponent(id)}`, `/api/loras?id=${encodeURIComponent(id)}`, `/api/loras/files?id=${encodeURIComponent(id)}`]) assert.equal((await get(p, who.mal)).status, 400, p);
  }
});

test("removing is for a person's own rented machine: nothing on the site's disk can be named", async () => {
  const marker = path.join(home, "keep-me.txt");
  fs.writeFileSync(marker, "still here");
  for (const body of [{ kind: "file", repo: "../..", file: "keep-me.txt" }, { kind: "file", repo: "a/b", file: "../../../keep-me.txt" }, { kind: "folder", repo: "../../.." }, { kind: "folder", repo: "accounts" }, { kind: "outputs" }, { kind: "file" }, {}]) {
    const res = await post("/api/remove", body, who.mal);
    assert.equal(res.status, 403, JSON.stringify(body));
  }
  // On the machine, a file is named inside its repository: no path out of it is passed along.
  const removed = agent.state.deleted.length;
  for (const body of [{ kind: "gpu-file", repo: "../../etc", file: "passwd" }, { kind: "gpu-file", repo: SD, file: "../../../../etc/passwd" }, { kind: "gpu-addon", repo: "..", file: "../x" }]) {
    const res = await post("/api/remove", body, who.mal);
    assert.ok(res.status >= 400 && res.status < 500, `${JSON.stringify(body)}: ${res.status}`);
  }
  assert.equal(agent.state.deleted.length, removed);
  assert.equal(fs.readFileSync(marker, "utf8"), "still here");
  assert.ok(fs.existsSync(path.join(home, "accounts", "index.json")));
});

test("a request that makes no sense is refused in a few words: no crash, no path on the server, no line of its code", async () => {
  const long = "A".repeat(300 * 1024);
  const tries = [
    ["POST", "/api/auth/login", "{"],
    ["POST", "/api/auth/login", "null"],
    ["POST", "/api/auth/login", "[]"],
    ["POST", "/api/auth/login", '"a string"'],
    ["POST", "/api/auth/login", JSON.stringify({ email: { $ne: "" }, password: { $gt: "" } })],
    ["POST", "/api/auth/login", JSON.stringify({ email: ["pat@example.com"], password: [PAT_PASSWORD] })],
    ["POST", "/api/auth/register", JSON.stringify({ email: "x@example.com", password: ["longenough1"] })],
    ["POST", "/api/auth/register", JSON.stringify({ email: `${"a".repeat(300)}@example.com`, password: "longenough1" })],
    ["POST", "/api/auth/register", JSON.stringify({ email: "a@example.com\r\nSet-Cookie: x=1", password: "longenough1" })],
    ["POST", "/api/auth/register", JSON.stringify({ email: "../../index@example.com", password: "p".repeat(100000) })],
    ["POST", "/api/auth/google", JSON.stringify({ credential: { a: 1 } })],
    ["POST", "/api/auth/google", JSON.stringify({ credential: "a.b.c" })],
    ["POST", "/api/auth/google", JSON.stringify({ credential: `${b64url("{")}.${b64url("{")}.x` })],
    ["POST", "/api/account/update", JSON.stringify({ name: { toString: 1 } })],
    ["POST", "/api/account/update", JSON.stringify({ name: long })],
    ["POST", "/api/settings", long],
    ["POST", "/api/settings", JSON.stringify({ HIDDEN_MODELS: Array.from({ length: 5000 }, (_, i) => `a/b${i}`) })],
    ["POST", "/api/settings", JSON.stringify({ HIDDEN_MODELS: ["<script>alert(1)</script>"] })],
    ["POST", "/api/settings", JSON.stringify({ RUNPOD_MAX_SPEND: "1e400" })],
    ["POST", "/api/settings", JSON.stringify({ RUNPOD_IDLE_MINUTES: -1 })],
    ["POST", "/api/guest", JSON.stringify({ RUNPOD_API_KEY: { length: 30 } })],
    ["POST", "/api/run", JSON.stringify({ kind: "pull-image-model", args: "not an object", where: "rented" })],
    ["POST", "/api/run", JSON.stringify({ kind: "pull-image-model", args: { repo: { a: 1 }, file: ["x"] }, where: "rented" })],
    ["POST", "/api/run", JSON.stringify({ kind: "pull-addon", args: { repo: SD, files: "x", sources: "y" }, where: "rented" })],
    ["POST", "/api/run", JSON.stringify({ kind: "__proto__", args: {}, where: "rented" })],
    ["POST", "/api/run", JSON.stringify({ kind: "install-ollama", where: "local" })],
    ["POST", "/api/run", JSON.stringify({ kind: "custom", args: { command: "cat /etc/passwd" }, where: "local" })],
    ["POST", "/api/rent/watch", JSON.stringify({ gb: "x", hours: -1, maxPricePerHour: "free" })],
    ["POST", "/api/rent/grow", JSON.stringify({ diskGb: "all of it" })],
    ["POST", "/api/rent/forget", JSON.stringify({ id: "../../x" })],
    ["POST", "/api/rent/others/delete", JSON.stringify({ ids: "all" })],
    ["POST", "/api/push/subscribe", JSON.stringify({ subscription: { endpoint: "http://127.0.0.1:22/", keys: { p256dh: "a", auth: "b" } } })],
    ["POST", "/api/push/subscribe", JSON.stringify({ subscription: "x" })],
    ["POST", "/api/review", JSON.stringify({ kind: "chat" })],
    ["POST", "/api/credit/checkout", "{"],
    ["POST", "/api/credit/confirm", "[]"],
    ["POST", "/api/stripe/webhook", ""],
    ["POST", "/api/nothing/here", "{}"],
    ["GET", "/api/find?q=", ""],
    ["GET", `/api/find?q=${encodeURIComponent(long.slice(0, 6000))}`, ""],
    // Odd, and harmless: these may be answered, as long as nothing breaks or leaks.
    ["GET", "/api/find?q=%E0%A4%A", "", "answered"],
    ["GET", "/api/find?q=x&with=" + "image,".repeat(500), "", "answered"],
    ["GET", "/api/runs/..%2f..%2fx", ""],
    ["GET", "/api/runs/constructor", ""],
    ["GET", "/api/runs/__proto__", ""],
    ["GET", "/api/loras/recipe?base=a/b&id=civitai/999999&version=1%3Bdrop", ""],
    ["DELETE", "/api/state", ""],
    ["PUT", "/api/settings", "{}"],
  ];
  const leaks = new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|${process.cwd().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|node:internal|node_modules|\\bat [\\w.<>]+ \\(|\\.js:\\d+|ENOENT|EACCES|SyntaxError|TypeError|ReferenceError|Cannot read prop`);
  for (const [method, p, body, answered] of tries) {
    const res = await fetch(base + p, { method, headers: { Cookie: who.mal, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body } : {}) }).catch((err) => ({ status: 0, text: async () => String(err.cause?.code ?? err.message), headers: new Headers() }));
    const text = await res.text();
    const what = `${method} ${p.slice(0, 80)} ${String(body).slice(0, 60)}`;
    assert.ok((res.status >= 400 && res.status < 500) || res.status === 0 || (answered && res.status === 200), `${what}: ${res.status} ${text.slice(0, 200)}`);
    assert.doesNotMatch(text, leaks, what);
    if (!answered) assert.ok(text.length < 2000, `${what}: a long answer`);
  }
  // The site is still up, and nothing of all that stuck.
  const s = await json("/api/state", who.mal);
  assert.equal(s.user.email, "mallory@example.com");
  assert.equal(s.user.admin, false);
  assert.deepEqual(s.hidden, []);
  assert.equal({}.polluted, undefined);
});

test("signing in with a password is slowed for whoever guesses, and says the same thing whether the address or the password was wrong", async () => {
  const site = createServer({ envFile: path.join(home, "slow.env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: hub.base, hosted: true, refreshHours: 0, accountsDir: path.join(home, "accounts-slow"), accountsSecret: ACCOUNTS_SECRET, idleWatch: false, intentReader: null, credit: { runpodKey: "", vastKey: "" } });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  try {
    const at = `http://127.0.0.1:${site.address().port}`;
    const ask = (p, body, headers = {}) => fetch(at + p, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    assert.equal((await ask("/api/auth/register", { email: "kim@example.com", password: "kims-password-1" })).status, 200);
    const wrongPassword = await ask("/api/auth/login", { email: "kim@example.com", password: "not-kims-password" });
    const wrongAddress = await ask("/api/auth/login", { email: "nobody@example.com", password: "not-kims-password" });
    assert.deepEqual([wrongPassword.status, wrongAddress.status], [401, 401]);
    assert.equal((await wrongPassword.json()).error, (await wrongAddress.json()).error);
    const codes = [];
    // The guesser comes from one address, and writes a different one into the header before it each time: they are counted by where they came from.
    const guesser = (i) => ({ "X-Forwarded-For": `6.6.${i}.6, 203.0.113.50` });
    for (let i = 0; i < 12; i++) codes.push((await ask("/api/auth/login", { email: "kim@example.com", password: `guess-${i}` }, guesser(i))).status);
    assert.equal(codes.at(-1), 429);
    assert.ok(codes.indexOf(429) <= 10);
    // While it waits, the right password waits too: there is nothing to learn by going on.
    assert.equal((await ask("/api/auth/login", { email: "kim@example.com", password: "kims-password-1" }, guesser(99))).status, 429);
    // Kim, from her own address, is not kept out by it.
    assert.equal((await ask("/api/auth/login", { email: "kim@example.com", password: "kims-password-1" }, { "X-Forwarded-For": "198.51.100.200" })).status, 200);
    // Nor is anybody else: another person at the guesser's own address signs in, and one wrong try of theirs is only wrong.
    assert.equal((await ask("/api/auth/register", { email: "lee@example.com", password: "lees-password-1" }, guesser(0))).status, 200);
    assert.equal((await ask("/api/auth/login", { email: "lee@example.com", password: "not-lees" }, guesser(0))).status, 401);
    assert.equal((await ask("/api/auth/login", { email: "lee@example.com", password: "lees-password-1" }, guesser(0))).status, 200);
    // A guesser who really does come from many addresses is stopped at the account instead.
    assert.equal((await ask("/api/auth/register", { email: "max@example.com", password: "maxs-password-1" })).status, 200);
    const spread = [];
    for (let i = 0; i < 40; i++) spread.push((await ask("/api/auth/login", { email: "max@example.com", password: `guess-${i}` }, { "X-Forwarded-For": `198.51.100.${i}` })).status);
    assert.ok(spread.indexOf(429) > 10 && spread.indexOf(429) <= 30, `spread: ${spread}`);
    assert.equal((await ask("/api/auth/login", { email: "max@example.com", password: "maxs-password-1" }, { "X-Forwarded-For": "198.51.100.250" })).status, 429);
    // An address with no account answers a guesser exactly as one with an account does, wait included: the wait tells nothing either.
    const ghost = [];
    for (let i = 0; i < 12; i++) ghost.push((await ask("/api/auth/login", { email: "ghost@example.com", password: `guess-${i}` }, { "X-Forwarded-For": "198.51.100.251" })).status);
    assert.deepEqual(ghost, codes);
    // Asking over and over whether addresses have accounts, by trying to register them, is cut short for that address alone.
    const asked = [];
    for (let i = 0; i < 8; i++) asked.push((await ask("/api/auth/register", { email: i % 2 ? "kim@example.com" : "lee@example.com", password: "longenough1" }, { "X-Forwarded-For": "198.51.100.252" })).status);
    assert.deepEqual(asked, [409, 409, 409, 409, 409, 429, 429, 429]);
    assert.equal((await ask("/api/auth/register", { email: "new.person@example.com", password: "longenough1" }, { "X-Forwarded-For": "198.51.100.252" })).status, 429);
    assert.equal((await ask("/api/auth/register", { email: "new.person@example.com", password: "longenough1" }, { "X-Forwarded-For": "198.51.100.253" })).status, 200);
    // The password is kept as a slow salted hash, not as itself or as a quick one.
    const file = fs.readdirSync(path.join(home, "accounts-slow")).filter((f) => f !== "index.json").map((f) => JSON.parse(fs.readFileSync(path.join(home, "accounts-slow", f), "utf8"))).find((u) => u.email === "kim@example.com");
    assert.match(file.passwordHash, /^[a-f0-9]{64}$/);
    assert.match(file.passwordSalt, /^[a-f0-9]{32}$/);
    for (const quick of ["md5", "sha1", "sha256"]) assert.notEqual(file.passwordHash, crypto.createHash(quick).update("kims-password-1").digest("hex").padEnd(64, "0").slice(0, 64));
    assert.notEqual(file.passwordHash, crypto.createHash("sha256").update(`${file.passwordSalt}kims-password-1`).digest("hex"));
  } finally {
    site.close();
  }
});

// Last, over everything the tests above made the site do.
test("nothing the site logged along the way names a key, a password, a session or a person", () => {
  const text = logged.join("\n");
  const secrets = { "Vic's Anthropic key": VIC.anthropic, "Vic's Hugging Face token": VIC.hf, "Vic's Civitai token": VIC.civitai, "Mallory's RunPod key": MAL_KEY, "a password": PAT_PASSWORD, "the site's RunPod key": SITE_KEY, "Stripe's key": STRIPE_KEY, "the webhook secret": WHSEC, "the accounts secret": ACCOUNTS_SECRET, "the dev code": DEV_CODE, "a session": who.vic.slice("hf_session=".length), "a guessed dev code": "guess-3" };
  for (const [what, needle] of Object.entries(secrets)) assert.ok(!text.includes(needle), `the log holds ${what}`);
  assert.doesNotMatch(text, /@example\.com/, "the log names a person by their address");
  assert.doesNotMatch(text, /sk-ant-|hf_[A-Za-z0-9]{20}|rpa_[A-Za-z0-9_]{20}|whsec_|sk_live_/, "the log holds something shaped like a key");
});
