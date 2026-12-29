import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isAdult, asksForAdult } from "./categorize.js";
import { readEnv, writeEnv } from "./envfile.js";
import { createHub, readScan } from "./hf.js";
import { chatServerMachine, describeMachine, hostedMachine } from "./machine.js";
import { PICKS } from "./picks.js";
import { DATA_DIR, OUTPUT_DIR, listRuns, startCustomRun } from "./runners.js";
import { guessSizeGb, speedOf } from "./speed.js";
import { gatherVoices, isFresh, readVoices, writeVoices } from "./voices.js";
import { createCivitai, createGithub, createHackerNews, createLemmy, createReddit, createYoutube } from "./sources.js";
import { collectVoices, extractiveSummary, summarize, summarizerModel } from "./summarize.js";
import { createIntentReader } from "./intent.js";
import { kindOf, qualityScore } from "./quality.js";
import { settingsAdvice } from "./settings.js";
import { createGrader } from "./grader.js";
import { machineLook } from "./machine-disk.js";
import { createReviewer } from "./review.js";
import { createRental, agentFetch } from "./rent.js";
import { createLoraFinder } from "./loras.js";
import { createStock } from "./stock.js";
import { createLedger } from "./ledger.js";
import { createStripe } from "./stripe.js";
import { createManaged } from "./managed.js";
import { createPush } from "./push.js";
import { createAddressReader } from "./client-address.js";
import { createAccounts } from "./accounts.js";
import { BadRequest, localOrigin, sameHost, send, serveFile } from "./http.js";
import { stateRoutes } from "./routes/state.js";
import { accountRoutes } from "./routes/account.js";
import { searchRoutes } from "./routes/search.js";
import { voicesRoutes } from "./routes/voices.js";
import { modelRoutes } from "./routes/model.js";
import { loraRoutes } from "./routes/loras.js";
import { runRoutes } from "./routes/runs.js";
import { creditRoutes } from "./routes/credit.js";
import { rentRoutes } from "./routes/rent.js";
import { chatRoutes } from "./routes/chat.js";
import { reviewRoutes } from "./routes/review.js";
import { featureTestRoutes } from "./routes/feature-test.js";
import { usedRoutes } from "./routes/used.js";
import { fileBook } from "./used.js";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

// Keys the hosted site takes from the process environment rather than a file.
const HOSTED_ENV_KEYS = ["HF_TOKEN", "GITHUB_TOKEN", "YOUTUBE_API_KEY", "REDDIT_CLIENT_ID"];

// What a public copy of the site must not do: run programs on itself,
// download to its own disk, chat through itself or touch the disk it runs
// on. Those belong on the visitor's own computer, where HuggingFound does
// them, or on the GPU a signed-in person rents, which the browser talks to
// directly so that nothing said to a model passes through this server.
const NOT_HOSTED = new Set(["/api/scan", "/api/voices/gather", "/api/storage", "/api/image-server", "/api/unload", "/api/chat", "/api/upload", "/api/result"]);
// What a signed-in person may do on the hosted site: keep keys, rent a
// machine, have it download models, and follow those downloads.
// The pages beside the front page, each a file of that name in public/.
const PAGES = new Set(["how", "about", "privacy", "credit", "demo"]);
const SIGNED_IN = new Set(["/api/settings", "/api/rent", "/api/run", "/api/remove", "/api/chat-server", "/api/account/delete", "/api/feature-test"]);

export function createServer({ envFile, hubBase, fetchImpl = fetch, scanFile = path.join(DATA_DIR, "scan.json"), stockFile = path.join(DATA_DIR, "stock.json"), pushFile = path.join(DATA_DIR, "push-keys.json"), pushSend = null, voicesFile = path.join(DATA_DIR, "voices.json"), usedFile = path.join(DATA_DIR, "models-used.json"), civitaiBase, redditAuthBase, redditApiBase, githubBase, hnBase, lemmyBase, youtubeBase, writtenSummaries = true, hosted = process.env.HUGGINGFOUND_HOSTED === "1", refreshHours = Number(process.env.HUGGINGFOUND_REFRESH_HOURS || 12), reviewer = null, testGrader = null, testPace = {}, devCode = process.env.REVIEW_DEV_CODE || "", writerKey = process.env.HF_WRITER_KEY || "", reviewLimit = 120, doneStopDelayMs = 45e3, runpodBase, runpodProxy, runpodAgent, runpodImageCheck, runpodStatusTtl, runpodBudget = null, vastBase, vastDirect, vastTunnelCheck, idleWatch = true, accountsDir = path.join(DATA_DIR, "accounts"), accountsSecret = process.env.ACCOUNTS_SECRET || process.env.SESSION_SECRET || "", sessionSecret = process.env.SESSION_SECRET || process.env.ACCOUNTS_SECRET || "", googleClientId = process.env.GOOGLE_CLIENT_ID || "", googleJwks, siteOrigin = process.env.SITE_ORIGIN || "", adminEmails = (process.env.ADMIN_EMAILS || "jbabyjbaby1@gmail.com").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean), adult = process.env.HUGGINGFOUND_ADULT === "1", intentReader, searchBudget = Number(process.env.HF_SEARCH_BUDGET_USD || 10), searchSpendFile = path.join(DATA_DIR, "search-spend.json"), searchLimit = 60, credit = {} } = {}) {
  // Calls to a rented machine's agent carry the secret it was started with.
  fetchImpl = agentFetch(fetchImpl);
  // A hosted copy does not know the visitor's computer; it describes a
  // typical laptop and leaves the running to HuggingFound on their machine.
  const machine = hosted ? hostedMachine() : describeMachine();
  if (hosted) writtenSummaries = false;
  const env = () => {
    const saved = readEnv(envFile);
    if (!hosted) return saved;
    for (const key of HOSTED_ENV_KEYS) if (process.env[key]) saved[key] = process.env[key];
    return saved;
  };
  // Accounts exist on the hosted site only: on a computer the app is its
  // owner's, and settings live in the .env file. Without a secret of its
  // own the site makes one up for this run, which serves guests but loses
  // every saved key at a restart; the blueprint sets a lasting one.
  if (hosted && !accountsSecret) console.error("ACCOUNTS_SECRET is not set: keys saved on this site will not survive a restart.");
  const secret = accountsSecret || (hosted ? crypto.randomBytes(32).toString("hex") : "");
  const accounts = hosted ? createAccounts({ dir: accountsDir, secret, sessionSecret: sessionSecret || secret, googleClientId, jwksUrl: googleJwks, fetchImpl }) : null;
  // The address a request came from, read so that the visitor cannot make it up (client-address.js).
  const addressOf = createAddressReader({ hops: Number(process.env.HF_PROXY_HOPS) || 1, extra: String(process.env.HF_PROXY_RANGES ?? "").split(",").filter(Boolean) });
  // Wrong tries at a password are counted under several names at once: one
  // address at one account, one account from anywhere, one address at any
  // account. Each waits a quarter of an hour once its count is reached, so
  // a guesser who spreads over addresses, or over accounts, is slowed all
  // the same, and nobody is kept out by another address's guessing at
  // other accounts.
  const loginTries = new Map();
  const TRY_WINDOW = 15 * 60e3;
  const triesLeft = (keys) => !keys.some(([k, max]) => {
    const t = loginTries.get(k);
    return t && t.n >= max && Date.now() - t.at < TRY_WINDOW;
  });
  const wrongTry = (keys) => {
    const at = Date.now();
    if (loginTries.size > 20000) for (const [k, t] of loginTries) if (at - t.at > TRY_WINDOW) loginTries.delete(k);
    for (const [k] of keys) {
      const t = loginTries.get(k);
      loginTries.set(k, { n: (t && at - t.at < TRY_WINDOW ? t.n : 0) + 1, at });
    }
  };
  const TOO_MANY_TRIES = "Too many wrong tries; wait a quarter of an hour.";
  // One rental per settings store: the .env file on a computer, each
  // account on the hosted site. A rental owns the chat server setting while
  // its machine exists and stops the machine when idle.
  const rentals = new Map();
  // RunPod's stock of each size as seen over time, shared by every account.
  const stock = createStock({ file: stockFile });
  // Notifications to a person's browser with the tab closed.
  const push = createPush({ file: pushFile, sendImpl: pushSend });
  // A watch that rented a card, or ended, tells the account's browser.
  const tellWatch = (settings) => (e) => {
    const title = e.kind === "rented" ? "Your GPU is rented" : e.kind === "gaveup" ? "Your GPU never came up" : e.kind === "expired" ? "No GPU came free" : "The GPU watch ended";
    push.send(settings().RUNPOD_PUSH, { title, body: e.kind === "rented" ? `${e.text}. Open HuggingFound to use it.` : `${e.text}.`, kind: e.kind }).catch(() => {});
  };
  // Renting on credit, on the hosted site: a signed-in person pays the
  // site through Stripe, and the site rents the machine from its own RunPod
  // or Vast.ai account (managed.js). On with a key of the site's for either
  // (HF_CREDIT_RUNPOD_KEY, HF_CREDIT_VAST_KEY); paying in needs Stripe's
  // two secrets as well. Without them everyone brings a key, as before.
  const creditKeys = { runpod: credit.runpodKey ?? process.env.HF_CREDIT_RUNPOD_KEY ?? "", vast: credit.vastKey ?? process.env.HF_CREDIT_VAST_KEY ?? "" };
  const creditOn = Boolean(hosted && accounts && (creditKeys.runpod || creditKeys.vast));
  const creditDir = credit.dir ?? path.join(DATA_DIR, "credit");
  const ledger = creditOn ? createLedger({ dir: creditDir, ...(credit.now ? { now: credit.now } : {}) }) : null;
  const stripe = createStripe({ secretKey: credit.stripeKey ?? process.env.STRIPE_SECRET_KEY ?? "", webhookSecret: credit.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET ?? "", fetchImpl, ...(credit.stripeBase ? { base: credit.stripeBase } : {}), ...(credit.now ? { now: credit.now } : {}) });
  const envNumber = (name) => (process.env[name] !== undefined && process.env[name] !== "" && Number.isFinite(Number(process.env[name])) ? Number(process.env[name]) : undefined);
  const creditContact = credit.contact ?? process.env.HF_CREDIT_CONTACT ?? "";
  const managed = creditOn
    ? createManaged({
        ledger,
        file: path.join(creditDir, "machines.json"),
        keys: creditKeys,
        policy: { ...(envNumber("HF_CREDIT_FEE") !== undefined ? { markup: envNumber("HF_CREDIT_FEE") } : {}), ...(envNumber("HF_CREDIT_MAX_BURN") !== undefined ? { maxBurn: envNumber("HF_CREDIT_MAX_BURN") } : {}), ...(credit.policy ?? {}) },
        fetchImpl,
        // An address as a mark that says nothing of it: for an account deleted while paused or in debt.
        fingerprint: (email) => crypto.createHmac("sha256", secret).update(`credit-bar:${String(email).trim().toLowerCase()}`).digest("hex").slice(0, 32),
        ...(runpodBase ? { runpodBase } : {}),
        ...(vastBase ? { vastBase } : {}),
        ...(credit.now ? { now: credit.now } : {}),
        contact: creditContact,
        // The owner's own account rents any card on credit.
        owner: (user) => isOwner(user),
        // With a test key only the owner's payments are credit; with a live one, none made on a test page.
        accepts: (session, account) => (stripe.sandbox() ? isOwner(accounts.get(account)) : session.livemode !== false && !String(session.id ?? "").startsWith("cs_test_")),
        // Told through the browser's push service, as a watch that rented is.
        notify: (account, message) => push.send(accounts.settings(account).RUNPOD_PUSH, message).catch(() => {}),
      })
    : null;
  const rentalFor = (key, settings, save) => {
    if (!rentals.has(key)) rentals.set(key, createRental({ env: settings, save, fetchImpl, managed: managed && ledger.validId(key) ? managed.for(key, () => accounts.get(key)) : null, onTiers: stock.record, onWatch: tellWatch(settings), base: runpodBase, proxyUrl: runpodProxy, agentUrl: runpodAgent, ...(vastBase ? { vastBase } : {}), ...(vastDirect ? { vastDirect } : {}), ...(vastTunnelCheck ? { tunnelCheck: vastTunnelCheck } : {}), ...(runpodImageCheck ? { imageCheck: runpodImageCheck } : {}), ...(runpodStatusTtl != null ? { statusTtl: runpodStatusTtl } : {}), ...(runpodBudget ? { budget: runpodBudget } : {}) }));
    return rentals.get(key);
  };
  // Marks a run so that, when it is over, the person's machine stops unless
  // another of their downloads is still going. Asked for from the page while
  // the run goes; the flag can be taken back the same way, up to the stop
  // itself: the stop waits a little after the run, so that a queue which
  // starts the moment the model is ready (or anything else at work on the
  // machine by then) keeps it up, and so that the page can take the flag
  // back on seeing that queue.
  const stopWhenDone = (ctx, run, on = true) => {
    const rental = ctx.rental;
    if (!rental || !run?.finished) return;
    run.stopAfter = on;
    // The machine the flag was set for: a replacement rented meanwhile is
    // not the one asked about, and is left to start.
    run.stopAfterMachine ??= rental.cached()?.id ?? null;
    if (run.stopAfterWatched) return;
    run.stopAfterWatched = true;
    run.finished.then(async (status) => {
      if (!run.stopAfter) return;
      // Only a download that finished stops the machine. One that failed
      // leaves it as it is: a machine that never came up is still starting
      // (a stop then is what a start that failed looks like), and a machine
      // nobody uses is stopped by the idle watch in any case.
      if (status !== "done") return;
      await new Promise((r) => setTimeout(r, doneStopDelayMs));
      if (!run.stopAfter) return;
      if (run.stopAfterMachine && rental.cached()?.id !== run.stopAfterMachine) return;
      if (listRuns(ctx.user?.id ?? null).some((r) => r.status === "running" && r.id !== run.id)) return;
      if ((await rental.machineBusy().catch(() => null)) === true) return;
      await rental.stop({ reason: "done" }).catch(() => {});
    });
  };
  // An account's rental by its id alone, for the work the site does on a timer.
  const rentalOfAccount = (id) => rentalFor(id, () => accounts.settings(id), (updates) => accounts.saveSettings(id, updates));
  const localSettings = () => readEnv(envFile);
  const localSave = (updates) => writeEnv(envFile, updates);
  const rental = hosted ? null : rentalFor("local", localSettings, localSave);
  // Who is asking and where their settings are: the file on a computer, or
  // the signed-in person's account on the hosted site.
  const contextFor = (req) => {
    if (!hosted) return { user: null, settings: localSettings, save: localSave, rental };
    const user = accounts?.userFromRequest(req) ?? null;
    if (!user) return { user: null, settings: () => ({}), save: () => {}, rental: null };
    const settings = () => accounts.settings(user.id);
    const save = (updates) => accounts.saveSettings(user.id, updates);
    return { user, settings, save, rental: rentalFor(user.id, settings, save) };
  };
  // Chat models run through Ollama here, or on the chat server: the rented
  // machine, or an address typed into Settings on a computer. Fit and
  // speed for them follow whichever machine that is.
  const chatServer = (ctx) => ctx.settings().OLLAMA_SERVER || "";
  // Image models go to the rented machine's agent, set and cleared with the chat server.
  const imageAgent = (ctx) => ctx.settings().GPU_AGENT || "";
  const rentedChat = (ctx) => Boolean(ctx.rental?.owns(chatServer(ctx)));
  const remoteFor = (runnerId, ctx) => (runnerId === "ollama" ? chatServer(ctx) : runnerId === "sd" || runnerId === "diffusers" ? imageAgent(ctx) : "");
  const machineFor = (runnerId, ctx) => (remoteFor(runnerId, ctx) ? chatServerMachine(remoteFor(runnerId, ctx), ctx.settings().OLLAMA_SERVER_GB) : machine);
  // What a rented machine holds and the room on its disk (machine-disk.js).
  const { withGpu, noRoom } = machineLook({ fetchImpl, chatServer, rentedChat });
  const hub = () => createHub({ fetchImpl, base: hubBase, token: env().HF_TOKEN });
  // The Hugging Face token for gated models: the person's own on the hosted
  // site (kept with their account), the settings file's in the app.
  const tokenFor = (ctx) => (hosted ? ctx.settings().HF_TOKEN || "" : env().HF_TOKEN || "");
  const civitaiTokenFor = (ctx) => (hosted ? ctx.settings().CIVITAI_TOKEN || "" : env().CIVITAI_TOKEN || "");
  // LoRAs and fine-tunes for a video model, from Hugging Face and Civitai.
  const loraFinder = createLoraFinder({ fetchImpl, ...(hubBase ? { hubBase } : {}), ...(civitaiBase ? { civitaiBase } : {}) });
  const hub_ = hub;
  const civitai = createCivitai({ fetchImpl, base: civitaiBase });
  const hn = createHackerNews({ fetchImpl, base: hnBase });
  const lemmy = createLemmy({ fetchImpl, base: lemmyBase });
  const github = () => createGithub({ fetchImpl, base: githubBase, token: env().GITHUB_TOKEN || "" });
  const youtube = () => createYoutube({ fetchImpl, base: youtubeBase, key: env().YOUTUBE_API_KEY || "" });
  let redditClient = { id: null, client: null };
  const reddit = () => {
    const id = env().REDDIT_CLIENT_ID || "";
    if (redditClient.id !== id) redditClient = { id, client: createReddit({ fetchImpl, clientId: id, authBase: redditAuthBase, apiBase: redditApiBase }) };
    return redditClient.client;
  };
  const details = new Map();
  // The sentences that sum up reviews are kept in a file of their own.
  // Gathering holds the comments file in memory for minutes and writes it
  // back whole, which would undo a sentence saved meanwhile; nothing but
  // the two routes that hand sentences in writes this one.
  const saidFile = path.join(path.dirname(voicesFile), `said-${path.basename(voicesFile)}`);
  let saidCache = null;
  const saidAll = () => {
    if (saidCache) return saidCache;
    try {
      saidCache = JSON.parse(fs.readFileSync(saidFile, "utf8"));
    } catch {
      saidCache = {};
    }
    return saidCache;
  };
  // A model's sentence: from that file, else one kept on its comments before the file was.
  const saidOf = (id, entry = null) => (Object.hasOwn(saidAll(), id) ? saidAll()[id] : (entry?.said ?? null));
  function saidWrite(lines) {
    Object.assign(saidAll(), lines);
    fs.mkdirSync(path.dirname(saidFile), { recursive: true });
    fs.writeFileSync(`${saidFile}.tmp`, JSON.stringify(saidCache));
    fs.renameSync(`${saidFile}.tmp`, saidFile);
  }
  // Claude checks what a local model produced, with the key from Settings
  // (or the environment). Tests hand in a stand-in.
  const claudeKey = () => env().ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";
  // Adult models are shut away from everyone but the site's owner: an account
  // whose address is on the admin list and was verified by Google. A copy on
  // someone's own computer opens them only with HUGGINGFOUND_ADULT=1.
  const admins = new Set(adminEmails);
  const isOwner = (user) => Boolean(user && !user.guest && user.verified && admins.has(String(user.email ?? "").toLowerCase()));
  const isAdmin = (ctx) => isOwner(ctx.user);
  // Paying in. While the site holds one of Stripe's test keys, whose test
  // cards anyone can look up, it is open to the owner alone, to try it out:
  // credit rents real machines, and a test card pays nothing for them.
  const paysIn = (ctx) => stripe.configured() && (!stripe.sandbox() || isAdmin(ctx));
  const payments = (ctx) => ({ payments: paysIn(ctx), ...(paysIn(ctx) && stripe.sandbox() ? { sandbox: true } : {}) });
  const adultAccess = (ctx) => (hosted ? isAdmin(ctx) : adult);
  // Everything else is on show to everyone, signed in or not: video models
  // and LoRAs too, which were once kept for people the site knew.
  const visible = (m, ctx) => !m.adult || adultAccess(ctx);
  // A search that asks for adult material by name is not run for anyone
  // adult models are shut to: not read, not passed to the sources.
  const ADULT_ASK = "HuggingFound does not search for adult content.";
  const shutAsk = (q, ctx) => !adultAccess(ctx) && asksForAdult(q);
  const NOT_HERE = "This model is not available here.";
  // What is searched for is a line or two, not a page: longer is not passed on to the services the site asks.
  const MAX_QUERY = 1000;
  // A Civitai page that is adult: marked so there, or by its name and tags.
  const adultListing = (i) => Boolean(i?.nsfw) || isAdult({ id: String(i?.name ?? ""), tags: i?.tags });
  // What is known of a repository, for a route handed one by name: from
  // what was read of it before, the scan or the picks, else from the Hub.
  // Null when the Hub has none by that name or is not answering.
  async function repoInfo(id, ctx) {
    const known = details.get(id) ?? (readScan(scanFile)?.models ?? []).find((m) => m.id === id) ?? PICKS.find((m) => m.id === id);
    if (known) return known;
    try {
      const own = tokenFor(ctx);
      const model = await hub().model(id, { token: own });
      if (!model.gatedBlocked && !(own && model.gated)) details.set(id, model);
      return model;
    } catch {
      return null;
    }
  }
  // Whether a repository is an adult one, asked by someone adult models are shut to.
  async function adultFor(ctx, id) {
    if (adultAccess(ctx)) return false;
    return isAdult({ id }) || Boolean((await repoInfo(id, ctx))?.adult);
  }
  // A download onto a rented machine, asked for by someone adult models
  // are shut to: refused when it is an adult image, video or add-on model,
  // whichever step asks and whatever name it is asked under. Chat models
  // are left alone: what a person writes with one is plain text, which
  // goes from their browser to the machine and never through the site.
  // Null when the download may go ahead, else the refusal.
  async function shutDownload(ctx, kind, args) {
    if (adultAccess(ctx)) return null;
    // A file that comes from Civitai is what its download address says it is.
    const sources = kind === "pull-addon" && args.sources && typeof args.sources === "object" ? Object.values(args.sources).map(String) : [];
    for (const link of sources) {
      const version = /^https:\/\/civitai\.com\/api\/download\/models\/(\d+)(?:\?|$)/.exec(link)?.[1];
      if (!version) return { status: 400, error: "That is not a Civitai download." };
      const adult = await loraFinder.civitaiAdult({ version });
      if (adult === null) return { status: 502, error: "Civitai did not answer, so this download could not be checked. Try again in a moment." };
      if (adult) return { status: 403, error: NOT_HERE };
    }
    const repo = String(args.repo ?? "");
    if (repo.startsWith("civitai/")) {
      const adult = await loraFinder.civitaiAdult({ model: repo.slice(8) });
      return adult ? { status: 403, error: NOT_HERE } : adult === null && !sources.length ? { status: 502, error: "Civitai did not answer, so this download could not be checked. Try again in a moment." } : null;
    }
    const model = await repoInfo(repo, ctx);
    if (isAdult({ id: repo }) || model?.adult) return kind === "pull-chat-split" && model && kindOf(model) === "text" ? null : { status: 403, error: NOT_HERE };
    // A repository nothing could be learned of is not sent to the machine on trust.
    return model ? null : { status: 502, error: "Hugging Face did not say what this model is, so the download could not be checked. Try again in a moment." };
  }
  const claudeReady = () => Boolean(reviewer || testGrader || claudeKey() || process.env.ANTHROPIC_AUTH_TOKEN);
  const checker = reviewer ?? createReviewer({ apiKey: claudeKey, outputDir: OUTPUT_DIR });
  // Claude marking a model's answers in a feature test (grader.js).
  const grader = testGrader ?? createGrader({ apiKey: claudeKey });
  // A search is read by a small Claude model before it is run (intent.js).
  // On the hosted site the owner's key pays for everyone's searches, so
  // they stop at a sum a day (HF_SEARCH_BUDGET_USD, ten dollars unless
  // set) and each address gets so many an hour; past either, and on a copy
  // with no key, the words are read by the rules instead. HF_SMART_SEARCH=0,
  // or `intentReader: null`, leaves Claude out of search altogether.
  const intents = intentReader === undefined ? (process.env.HF_SMART_SEARCH === "0" ? null : createIntentReader({ apiKey: claudeKey, budgetUsd: hosted ? searchBudget : Infinity, spendFile: hosted ? searchSpendFile : null })) : intentReader;
  // On the hosted site the server's key is the owner's: it answers only to
  // the dev code. Anyone else brings their own key with each check; it is
  // handed to Anthropic for that one call and never stored or logged here.
  // So many of a thing for one account in a stretch of time: for what
  // costs the site a call on its own RunPod account or a page at Stripe.
  // Keyed by account, which nobody can make up, and never emptied wholesale.
  const accountHits = new Map();
  const accountBusy = (id, what, max, windowMs = 3600e3) => {
    const t = Date.now();
    if (accountHits.size > 5000) for (const [k, v] of accountHits) if (!v.length || t - v.at(-1) > 3600e3) accountHits.delete(k);
    const key = `${what}:${id}`;
    const recent = (accountHits.get(key) ?? []).filter((at) => t - at < windowMs);
    const over = recent.length >= max;
    if (!over) recent.push(t);
    accountHits.set(key, recent);
    return over;
  };
  // The models a person has used and their favourites: with the account on
  // the hosted site, in the app's folder on a computer.
  const localUsed = fileBook(usedFile);
  const usedBook = (ctx) => (hosted ? { read: () => accounts.used(ctx.user.id), write: (book) => accounts.saveUsed(ctx.user.id, book) } : localUsed);
  const checkingOut = new Set();
  const hits = new Map();
  const tooMany = (who, what, max) => {
    const now = Date.now();
    const key = `${what}:${who}`;
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 3600e3);
    if (hits.size > 5000) hits.clear();
    if (recent.length >= max) {
      hits.set(key, recent);
      return true;
    }
    recent.push(now);
    hits.set(key, recent);
    return false;
  };
  const sameCode = (given) => {
    const a = crypto.createHash("sha256").update(String(given)).digest();
    const b = crypto.createHash("sha256").update(devCode).digest();
    return Boolean(devCode) && crypto.timingSafeEqual(a, b);
  };
  let wrongCodes = [];
  // Who pays for a hosted check: { apiKey } to use, or { status, error }.
  const hostedAccess = (req, ctx) => {
    const who = addressOf(req);
    const typed = String(req.headers["x-anthropic-key"] ?? "").trim();
    const own = typed || (ctx.user ? ctx.settings().ANTHROPIC_API_KEY || "" : "");
    const code = String(req.headers["x-dev-code"] ?? "").trim();
    if (own) {
      if (!/^sk-ant-[\w-]{20,300}$/.test(own)) return { status: 400, error: "That does not look like an Anthropic API key (they start with sk-ant-)." };
      if (tooMany(ctx.user?.id ?? who, "check", reviewLimit)) return { status: 429, error: "That is a lot of checks in an hour. Try again later." };
      // Which key this is, so a refusal can say so: one typed into the page
      // for this call, or the one saved with the account.
      return { apiKey: own, from: typed ? "typed" : "saved" };
    }
    if (code) {
      // Wrong codes from everywhere are counted too: the address a guess
      // says it comes from is the guesser's to make up, so the limit by
      // address alone stops nobody. Past it no code is looked at, right or
      // wrong, until the hour is out.
      wrongCodes = wrongCodes.filter((t) => Date.now() - t < 3600e3);
      if (wrongCodes.length >= 40) return { status: 429, error: "Too many wrong codes. Try again in an hour." };
      // Only wrong codes count toward the limit, so guessing stops after a few tries.
      if (!sameCode(code)) {
        wrongCodes.push(Date.now());
        return tooMany(who, "code", 8) ? { status: 429, error: "Too many wrong codes from this address. Try again in an hour." } : { status: 401, error: "That dev code is not right." };
      }
      if (!reviewer && !claudeKey()) return { status: 503, error: "The site has no Anthropic key configured for the dev code." };
      return { apiKey: "" };
    }
    return { status: 401, error: ctx.user ? "Save an Anthropic API key in Settings, or enter one above, to have Claude check this." : "Checks on this site need your own Anthropic API key (sign in to save one), or the site owner's dev code." };
  };
  let refreshing = null;
  let lastRefresh = null;
  const lastRefreshed = () => lastRefresh;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) {
        // Only the page itself may call the API: the local addresses, or the
        // host the hosted site is served from.
        const origin = req.headers.origin;
        if (origin && !(hosted ? sameHost(origin, req.headers.host) : localOrigin(origin))) {
          return send(res, 403, { error: "Forbidden" });
        }
        if (hosted && NOT_HOSTED.has(url.pathname)) {
          return send(res, 403, { error: "Not on the hosted site. Run HuggingFound on your own computer to download and try models." });
        }
        const ctx = contextFor(req);
        if (hosted && !ctx.user && (SIGNED_IN.has(url.pathname) || url.pathname.startsWith("/api/runs") || url.pathname.startsWith("/api/rent/"))) {
          return send(res, 401, { error: managed ? "Sign in to rent with HuggingFound credit, or enter a RunPod key in a model's window, to do this on the site; or run HuggingFound on your own computer." : "Enter a RunPod key in a model's window, or sign in, to do this on the site; or run HuggingFound on your own computer." });
        }
        // A guest's keys live on while the guest is active.
        if (ctx.user?.guest && req.method === "POST") accounts.extend(ctx.user.id);
        return await api(req, res, url, ctx);
      }
      if (url.pathname.startsWith("/output/")) return serveFile(res, path.join(OUTPUT_DIR, path.basename(url.pathname)));
      // The pages answer at their plain names (/how). The addresses they had, ending in .html, send people on.
      const named = /^\/([a-z]+)(\.html)?$/.exec(url.pathname);
      if (named && PAGES.has(named[1])) {
        if (named[2]) return res.writeHead(301, { Location: `/${named[1]}${url.search}` }).end();
        return serveFile(res, path.join(PUBLIC, `${named[1]}.html`), PUBLIC);
      }
      return serveFile(res, path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname), PUBLIC);
    } catch (err) {
      send(res, err instanceof BadRequest ? err.status : 500, { error: err.message });
    }
  });

  // The hosted site scans the Hub and gathers what people say by itself, on
  // a timer, since visitors cannot start either.
  if (hosted && refreshHours > 0) {
    const scan = readScan(scanFile, { meta: true });
    const age = scan?.at ? Date.now() - new Date(scan.at).getTime() : Infinity;
    const first = Math.max(5000, refreshHours * 3600e3 - age);
    setTimeout(() => {
      refresh();
      setInterval(refresh, refreshHours * 3600e3).unref();
    }, first).unref();
  }
  server.refresh = refresh;
  server.rental = rental;
  server.accounts = accounts;
  server.rentals = rentals;
  // Machines left from last time, on this computer or in any account: find
  // out what became of each, so a deleted one is forgotten, a running one
  // shows in its owner's banner, and the idle watch covers it.
  if (rental && localSettings().RUNPOD_POD_ID) rental.status({ probe: false }).catch(() => {});
  if (accounts) {
    // Accounts with a machine, or watching for one, are looked after from the start.
    for (const id of new Set([...accounts.withPods(), ...accounts.withWatch()])) {
      const settings = () => accounts.settings(id);
      rentalFor(id, settings, (updates) => accounts.saveSettings(id, updates)).status({ probe: false }).catch(() => {});
    }
  }
  server.checkIdle = () => Promise.all([...rentals.values()].map((r) => r.checkIdle().catch(() => false)));
  // Every machine that was asked to start and has not answered, once a
  // minute: one past its deadline is ended, so it does not bill unseen.
  server.checkStarts = () => Promise.all([...rentals.values()].map((r) => r.checkStart().catch(() => null)));
  // Every watch, once a minute: a size that came free is rented for its account.
  server.checkWatches = () => Promise.all([...rentals.values()].map((r) => r.checkWatch().catch(() => null)));
  // Every machine rented on credit, once a minute: metered, and stopped
  // when its account's credit has run out.
  server.checkCredit = () => (managed ? managed.tickAll([...rentals.keys()], rentalOfAccount) : Promise.resolve());
  server.credit = managed ? { managed, ledger, stripe } : null;
  // A guest whose time is up: their machine is stopped while the key still
  // works, then the keys and the machine are forgotten.
  server.sweepGuests = async () => {
    const gone = [];
    for (const id of accounts?.expiredGuests() ?? []) {
      const settings = () => accounts.settings(id);
      const mine = rentalFor(id, settings, (updates) => accounts.saveSettings(id, updates));
      // The key goes with the guest, so nothing could ever stop or delete the
      // machine again: it is deleted now, before its disk bills for ever.
      if (settings().RUNPOD_POD_ID) await mine.remove().catch(() => mine.stop().catch(() => {}));
      rentals.delete(id);
      accounts.remove(id);
      gone.push(id);
    }
    return gone;
  };
  // One pass at a time: a slow one (a provider not answering) is not doubled by the next minute's.
  let passing = false;
  if (idleWatch)
    setInterval(() => {
      if (passing) return;
      passing = true;
      server.checkWatches().then(server.checkStarts).then(server.checkIdle).then(server.checkCredit).then(server.sweepGuests).catch(() => {}).finally(() => (passing = false));
    }, 60e3).unref();

  // What the routes share. Each group takes the pieces it uses.
  const app = {
    accountBusy, accounts, addressOf, adultAccess, adultFor, adultListing, chatServer, checker, checkingOut, civitai, civitaiTokenFor, claudeReady,
    credit, creditContact, details, devCode, env, envFile, fetchImpl, gatherAll, github, grader, hn, hosted, hostedAccess, hub, hub_, hubBase,
    imageAgent, intents, isAdmin, lastRefreshed, ledger, lemmy, loginTries, loraFinder, machine, machineAsk, machineFor, managed, MAX_QUERY, noRoom, NOT_HERE,
    payments, paysIn, push, reddit, refreshHours, remoteFor, rentalFor, rentalOfAccount, rentals, rentedChat, scanFile, scanHub, searchLimit,
    ADULT_ASK, shutAsk, shutDownload, siteOrigin, stock, stopWhenDone, stripe, testPace, tokenFor, TOO_MANY_TRIES, tooMany, triesLeft, visible, voicesFile, withSpeed,
    saidOf, saidWrite, usedBook, withGpu, writerKey, writtenSummaries, wrongTry, youtube,
  };
  const routes = [stateRoutes, accountRoutes, searchRoutes, voicesRoutes, modelRoutes, loraRoutes, runRoutes, creditRoutes, rentRoutes, chatRoutes, reviewRoutes, featureTestRoutes, usedRoutes].map((group) => group(app));
  return server;

  // One pass: the scan, then the voices for every model in it.
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        await scanHub();
        const scan = readScan(scanFile) ?? { models: [] };
        const run = gatherAll(scan.models.map((m) => m.id));
        await run.finished;
        lastRefresh = new Date().toISOString();
      } catch (err) {
        console.error(`Refresh failed: ${err.message}`);
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  // The scan is shared by everyone, so its speed lines describe this
  // computer (or a typical laptop on the hosted site), not anyone's server.
  async function scanHub() {
    const previous = readScan(scanFile);
    const known = new Set((previous?.models ?? []).map((m) => m.id));
    const models = await hub().scan();
    const scan = { at: new Date().toISOString(), models: models.map((m) => ({ ...withSpeed(m), isNew: previous ? !known.has(m.id) : false })) };
    fs.mkdirSync(path.dirname(scanFile), { recursive: true });
    fs.writeFileSync(scanFile, JSON.stringify(scan));
    return scan;
  }

  // Gathers what people say about these models (and summarizes it) as a
  // cancellable run; models gathered this week are skipped.
  function gatherAll(ids) {
    const index = readVoices(voicesFile);
    const todo = ids.filter((id) => !isFresh(index[id]));
    const run = startCustomRun(`Gathering what people say about ${todo.length} model${todo.length === 1 ? "" : "s"} (${ids.length - todo.length} already gathered this week)`, async (emit, cancelled) => {
      let done = 0;
      const h = hub();
      const worker = async () => {
        for (;;) {
          const id = todo.shift();
          if (!id) return;
          index[id] = await gatherVoices(h, id);
          done++;
          if (done % 10 === 0 || done === ids.length) {
            writeVoices(index, voicesFile);
            emit(`${done} gathered`);
          }
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      writeVoices(index, voicesFile);
      const withTalk = ids.filter((id) => (index[id]?.discussions?.length ?? 0) > 0).length;
      emit(`${ids.length} models covered; ${withTalk} have community discussions.`);
      await summarizeAll(ids, index, emit, cancelled);
    });
    return { ...run, todo: todo.length, total: ids.length };
  }

  // A group of routes answers the requests that are its own and says false
  // to any other, which goes on to the next group.
  async function api(req, res, url, ctx) {
    for (const route of routes) if ((await route(req, res, url, ctx)) !== false) return;
    send(res, 404, { error: "Not found" });
  }

  // How a download run asks after the machine it runs on, when the machine
  // is this account's rental: whether it still exists and whether it runs.
  function machineAsk(ctx, agent) {
    if (!ctx.rental?.owns(agent)) return null;
    return () => ctx.rental.status({ probe: false });
  }

  // Summaries for a list of gathered models: extractive lines for all of
  // them at once, then, when a chat model is installed, written ones in
  // scan order until done or stopped.
  async function summarizeAll(ids, index, emit, cancelled) {
    let extracted = 0;
    for (const id of ids) {
      const entry = index[id];
      if (!entry) continue;
      if (!entry.summary || entry.summary.at < entry.at) {
        entry.summary = { ...extractiveSummary({ ...entry, name: id.split("/").pop() }, isFresh(entry.web) ? entry.web.data : null), at: new Date().toISOString() };
        extracted++;
      } else if (!entry.summary.settings) {
        // A summary from before settings advice was read: add it, keep the lines.
        entry.summary.settings = settingsAdvice(collectVoices(entry, isFresh(entry.web) ? entry.web.data : null));
      }
    }
    writeVoices(index, voicesFile);
    emit(`Summary lines lifted from the text for ${extracted} model${extracted === 1 ? "" : "s"}.`);
    const model = writtenSummaries ? await summarizerModel(fetchImpl) : null;
    if (!model) {
      emit("No chat model is installed in Ollama, so the lines are lifted from the comments rather than written. Set up a chat model and gather again for written summaries.");
      return;
    }
    const todo = ids.filter((id) => index[id] && index[id].summary?.by !== model);
    emit(`Writing summaries with ${model} for ${todo.length} model${todo.length === 1 ? "" : "s"}; stop any time, what is done stays.`);
    let done = 0;
    for (const id of todo) {
      if (cancelled()) break;
      const entry = index[id];
      entry.summary = await summarize({ ...entry, name: id.split("/").pop() }, isFresh(entry.web) ? entry.web.data : null, { model, fetchImpl });
      done++;
      if (done % 5 === 0) {
        writeVoices(index, voicesFile);
        emit(`${done} of ${todo.length} written`);
      }
    }
    writeVoices(index, voicesFile);
    emit(`${done} summaries written by ${model}.`);
  }

  // A rough speed line for a listing card, from the size guessed off the name.
  function withSpeed(m, ctx = null) {
    const quality = qualityScore(m);
    if (!m.runner?.easy) return { ...m, speed: "", quality };
    const sizeGb = guessSizeGb({ id: m.id, runnerId: m.runner.id });
    return { ...m, quality, ...(sizeGb ? speedOf({ runnerId: m.runner.id, sizeGb, fileName: m.name, machine: ctx ? machineFor(m.runner.id, ctx) : machine }) : { speed: "", speedWord: "" }) };
  }

}

