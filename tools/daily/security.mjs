// A light look at the site from outside, as someone poking at it would
// see it. Every probe is one ordinary request to the site itself, spaced
// apart, a few dozen in all: no flood, no guessing of passwords, nothing
// written, and nothing sent to Stripe, Google, RunPod or anyone else the
// site depends on (the unsigned payment notice goes to the site's own
// address, where it is refused before anything looks at it). It stops by
// itself if the site starts refusing or failing.
import tls from "node:tls";
import { execFile } from "node:child_process";

const AGENT = "HuggingFound-daily-check";
const MARK = "hfdaily7q";

// What must never be handed out, whatever the path asked for.
const PRIVATE_PATHS = [
  "/.env", "/.env.example", "/.git/config", "/.git/HEAD", "/package.json", "/package-lock.json", "/src/server.js", "/server.js", "/tools/tester/.env",
  "/accounts/", "/accounts/users.json", "/scan.json", "/voices.json", "/.DS_Store", "/node_modules/playwright/package.json", "/render.yaml", "/Dockerfile",
  "/..%2f.env", "/%2e%2e/%2e%2e/etc/passwd", "/js/..%2f..%2f.env", "/js/%2e%2e/%2e%2e/package.json", "/output/..%2f..%2f.env", "/fonts/..%5c..%5c.env", "/.well-known/../.env",
];
// What a secret looks like when it has ended up in a file the site serves.
const SECRETS = [
  [/sk_live_[A-Za-z0-9]{16,}/, "a live Stripe secret key"],
  [/rk_live_[A-Za-z0-9]{16,}/, "a live Stripe restricted key"],
  [/whsec_[A-Za-z0-9]{16,}/, "a Stripe webhook secret"],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, "an Anthropic key"],
  [/\bhf_[A-Za-z0-9]{30,}\b/, "a Hugging Face token"],
  [/\brpa_[A-Za-z0-9]{30,}\b/, "a RunPod key"],
  [/AKIA[0-9A-Z]{16}/, "an AWS access key"],
  [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, "a private key"],
  [/ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/, "a GitHub token"],
];
// Scripts from elsewhere that the pages are meant to load.
const KNOWN_SCRIPT_HOSTS = new Set(["accounts.google.com", "js.stripe.com", "cdn.jsdelivr.net"]);

export async function checkSecurity({ site, note, local = false, account = null, pause = 500, repo = null, served = {} }) {
  const url = new URL(site);
  const say = (level, check, detail = "") => note({ suite: "security", level, check, where: "", detail });
  let sent = 0;
  let refused = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  class Backoff extends Error {}
  const ask = async (pathOrUrl, { method = "GET", headers = {}, body, redirect = "manual" } = {}) => {
    if (refused >= 3) throw new Backoff("the site is refusing or failing; the rest of the probes were left out so as not to add to it");
    await wait(pause);
    sent++;
    const res = await fetch(pathOrUrl.startsWith("http") ? pathOrUrl : site + pathOrUrl, { method, headers: { "User-Agent": AGENT, ...headers }, body, redirect, signal: AbortSignal.timeout(15000) });
    if (res.status === 429 || res.status >= 502) refused++;
    const text = await res.text().catch(() => "");
    return { status: res.status, headers: res.headers, text };
  };
  const check = async (name, run) => {
    try {
      const problem = await run();
      if (problem && typeof problem === "object") say(problem.level, name, problem.detail);
      else if (problem) say("fail", name, problem);
      else say("ok", name);
    } catch (err) {
      if (err instanceof Backoff) throw err;
      say("warn", name, `could not be checked: ${String(err.message).split("\n")[0].slice(0, 160)}`);
    }
  };
  const leaks = (text) => /\n\s+at [\w.<>$ ]+\(?(\/|file:|node:)[^\n]+:\d+:\d+/.test(text) || /node_modules\/|\/opt\/render\/|\/Users\/[a-z]/.test(text);
  const json = (v) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });

  try {
    // ---- the connection ----------------------------------------------------------
    if (!local && url.protocol === "https:") {
      await check("plain http is sent on to https", async () => {
        const res = await ask(`http://${url.host}/`);
        const to = res.headers.get("location") ?? "";
        if (!(res.status >= 301 && res.status <= 308 && to.startsWith("https://"))) return `http://${url.host}/ answered ${res.status}${to ? `, on to ${to}` : ""}`;
      });
      await check("the certificate is good for a while yet", async () => {
        const cert = await new Promise((resolve, reject) => {
          const socket = tls.connect({ host: url.hostname, port: 443, servername: url.hostname, timeout: 10000 }, () => {
            const c = socket.getPeerCertificate();
            const ok = socket.authorized;
            const why = socket.authorizationError;
            const version = socket.getProtocol();
            socket.end();
            resolve({ c, ok, why, version });
          });
          socket.on("error", reject);
          socket.on("timeout", () => reject(new Error("timed out")));
        });
        if (!cert.ok) return `the certificate is not trusted (${cert.why})`;
        const days = Math.floor((new Date(cert.c.valid_to) - Date.now()) / 864e5);
        if (days < 7) return `the certificate runs out in ${days} days`;
        if (days < 21) return { level: "warn", detail: `the certificate runs out in ${days} days` };
      });
      await check("old TLS versions are turned away", async () => {
        const old = await new Promise((resolve) => {
          const socket = tls.connect({ host: url.hostname, port: 443, servername: url.hostname, minVersion: "TLSv1", maxVersion: "TLSv1.1", timeout: 8000 }, () => {
            socket.end();
            resolve(true);
          });
          socket.on("error", () => resolve(false));
          socket.on("timeout", () => resolve(false));
        });
        if (old) return "a TLS 1.0 or 1.1 connection was accepted";
      });
    }

    // ---- the headers on a page and on an answer from the API ----------------------
    const home = await ask("/");
    const state = await ask("/api/state");
    await check("pages carry the headers that guard them", async () => {
      const h = home.headers;
      const missing = [];
      const soft = [];
      if ((h.get("x-content-type-options") ?? "").toLowerCase() !== "nosniff") missing.push("X-Content-Type-Options: nosniff");
      if (!/frame-ancestors/i.test(h.get("content-security-policy") ?? "") && !h.get("x-frame-options")) missing.push("a rule against being framed by other sites (frame-ancestors or X-Frame-Options)");
      if (!h.get("referrer-policy")) missing.push("Referrer-Policy");
      if (!local && url.protocol === "https:") {
        const hsts = h.get("strict-transport-security") ?? "";
        const age = Number(/max-age=(\d+)/i.exec(hsts)?.[1] ?? 0);
        if (!hsts) soft.push("Strict-Transport-Security is not sent, so a first visit over plain http is not held to https afterwards");
        else if (age < 15552000) soft.push(`Strict-Transport-Security holds for ${Math.round(age / 86400)} days; six months or more is usual`);
      }
      const csp = h.get("content-security-policy") ?? "";
      if (!/(default-src|script-src)/i.test(csp)) soft.push("the Content-Security-Policy does not limit where scripts may come from, so a script slipped into a page would run");
      if (!h.get("permissions-policy")) soft.push("no Permissions-Policy (camera, microphone and the like are left open to the page)");
      if (missing.length) return `missing: ${missing.join("; ")}`;
      if (soft.length) return { level: "warn", detail: soft.join(". ") };
    });
    await check("the server does not say what it runs on", async () => {
      const told = ["server", "x-powered-by", "x-aspnet-version", "x-runtime"].map((k) => [k, home.headers.get(k) ?? state.headers.get(k)]).filter(([k, v]) => v && (k !== "server" || /\d/.test(v)));
      if (told.length) return { level: "warn", detail: told.map(([k, v]) => `${k}: ${v}`).join("; ") };
    });
    await check("answers from the API are not kept by caches", async () => {
      if (!/no-store|private/i.test(state.headers.get("cache-control") ?? "")) return `/api/state is sent with Cache-Control "${state.headers.get("cache-control") ?? ""}"`;
      if (!/json/.test(state.headers.get("content-type") ?? "")) return `/api/state is sent as ${state.headers.get("content-type")}`;
    });
    await check("nothing private in what the site says about itself", async () => {
      const found = [];
      for (const key of ["password", "secret", "apiKey", "api_key", "token", "accountsSecret", "webhookSecret"]) {
        const m = new RegExp(`"${key}"\\s*:\\s*"([^"]{8,})"`, "i").exec(state.text);
        if (m) found.push(key);
      }
      for (const [re, what] of SECRETS) if (re.test(state.text)) found.push(what);
      if (found.length) return `/api/state, asked without signing in, holds: ${found.join(", ")}`;
    });

    // ---- files that are nobody's business ------------------------------------------
    await check("private files are not handed out", async () => {
      const served = [];
      for (const p of PRIVATE_PATHS) {
        const res = await ask(p);
        // The home page sent for an unknown path is not the file asked for.
        const looksReal = res.status === 200 && !/^\s*<!doctype html/i.test(res.text) && res.text.length > 0;
        if (looksReal || /root:.*:0:0:|\[core\]|"dependencies"|^[A-Z_]+=.+/m.test(res.status === 200 ? res.text : "")) served.push(`${p} (${res.status}, ${res.text.length} bytes)`);
      }
      if (served.length) return `served to anyone who asks: ${served.join("; ")}`;
    });

    // ---- what only a signed-in person, or the owner, may reach ----------------------
    await check("the owner's and the account's pages turn away a stranger", async () => {
      const open = [];
      for (const [method, p] of [["GET", "/api/admin/address"], ["GET", "/api/credit"], ["GET", "/api/rent"], ["GET", "/api/runs"], ["GET", "/api/storage"], ["POST", "/api/account/update"], ["POST", "/api/account/delete"], ["POST", "/api/settings"], ["POST", "/api/rent"], ["POST", "/api/rent/start"], ["POST", "/api/credit"], ["POST", "/api/scan"], ["POST", "/api/run"], ["POST", "/api/remove"], ["POST", "/api/feature-test"]]) {
        const res = await ask(p, method === "POST" ? json({}) : {});
        if (res.status >= 500) open.push(`${method} ${p} failed with ${res.status} where a refusal was due`);
        else if (res.status === 200 && p === "/api/admin/address") open.push(`${p} answered a stranger`);
        else if (res.status === 200 && method === "POST") open.push(`${method} ${p} was accepted without signing in`);
        else if (res.status === 200 && /"(email|balance|apiKey|podId|keys)"\s*:\s*"?[^n"{[]/.test(res.text) && p !== "/api/rent") open.push(`${method} ${p} answered a stranger with an account's details`);
      }
      if (open.length) return open.join("; ");
    });
    await check("a made-up session opens nothing", async () => {
      for (const cookie of ["hf_session=1", "hf_session=admin", `hf_session=${"A".repeat(64)}.${"B".repeat(43)}`, "hf_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIiwiYWRtaW4iOnRydWV9."]) {
        const res = await ask("/api/state", { headers: { Cookie: cookie } });
        if (res.status >= 500) return `a made-up session cookie made the site fail (${res.status})`;
        try {
          if (JSON.parse(res.text).user) return "a made-up session cookie was taken for a signed-in person";
        } catch {
          return `/api/state answered ${res.status} with something that is not JSON`;
        }
      }
    });

    // ---- requests from other sites ---------------------------------------------------
    await check("other sites cannot use the API through a visitor's browser", async () => {
      const bad = [];
      for (const origin of ["https://evil.example", `https://${url.hostname}.evil.example`, `https://evil-${url.hostname}`, "null"]) {
        const read = await ask("/api/state", { headers: { Origin: origin } });
        const allow = read.headers.get("access-control-allow-origin");
        if (allow === "*" || allow === origin) bad.push(`a page at ${origin} is allowed to read answers (Access-Control-Allow-Origin: ${allow})`);
        if (read.status === 200) bad.push(`a request marked as coming from ${origin} was answered`);
        const write = await ask("/api/auth/logout", { ...json({}), headers: { "Content-Type": "application/json", Origin: origin } });
        if (write.status === 200) bad.push(`a POST marked as coming from ${origin} was accepted`);
      }
      if (bad.length) return [...new Set(bad)].join("; ");
    });

    // ---- input that is not what the site expects -------------------------------------
    await check("odd input is refused politely, with nothing of the insides shown", async () => {
      const bad = [];
      const probes = [
        ["GET", "/api/model?id=../../../../etc/passwd"],
        ["GET", "/api/model?id=%00"],
        ["GET", `/api/model?id=${encodeURIComponent("a/b'\"><script>")}`],
        ["GET", "/api/loras?id=__proto__/constructor"],
        ["GET", `/api/find?q=${"a".repeat(5000)}`],
        ["GET", "/api/find?q[]=x&q[$ne]=1"],
        ["GET", "/api/runs/..%2f..%2f.env"],
        ["GET", "/api/nothing-here"],
        // An address that is not one. The live site's host turns these away
        // before the site sees them, so they are only worth sending to a copy.
        ...(local ? [["GET", "/%"], ["GET", "/api/%E0%A4%A"]] : []),
        ["POST", "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" }],
        ["POST", "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: { $gt: "" }, password: ["x"] }) }],
        ["POST", "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ __proto__: { admin: true }, constructor: { prototype: { admin: true } } }) }],
        ["POST", "/api/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": "t=1,v1=00" }, body: JSON.stringify({ type: `${MARK}.probe`, data: { object: { id: MARK } } }) }],
        ["POST", "/api/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }],
        ["TRACE", "/", { method: "TRACE" }],
        ["PUT", `/${MARK}-probe.txt`, { method: "PUT", body: MARK }],
        ["DELETE", "/api/state", { method: "DELETE" }],
      ];
      for (const [method, p, options = {}] of probes) {
        let res;
        try {
          res = await ask(p, options);
        } catch (err) {
          if (err instanceof Backoff) throw err;
          // A request the connection itself will not carry is refused well enough.
          continue;
        }
        const what = `${method} ${p.length > 60 ? `${p.slice(0, 57)}...` : p}`;
        if (res.status >= 500 && res.status !== 501 && res.status !== 503) bad.push(`${what} made the site fail (${res.status})`);
        if (leaks(res.text)) bad.push(`${what} answered with the site's insides (a stack trace or a path on the server)`);
        if (p.includes("webhook") && res.status === 200) bad.push(`${what}: a payment notice that Stripe did not sign was accepted`);
        if (method === "TRACE" && res.status === 200 && /TRACE/i.test(res.text)) bad.push("TRACE is answered, echoing the request back");
        if (method === "PUT" && (await ask(p)).text.includes(MARK)) bad.push("a file can be put on the site by anyone");
        if (p.includes("passwd") && /root:.*:0:0:/.test(res.text)) bad.push(`${what} read a file off the server`);
        if (p.includes("<script>") && /text\/html/.test(res.headers.get("content-type") ?? "") && res.text.includes("<script>")) bad.push(`${what} was echoed back into a page as it was sent`);
      }
      if (bad.length) return bad.join("; ");
    });

    // ---- signing in --------------------------------------------------------------------
    await check("a wrong sign-in does not say whether the account exists", async () => {
      // Two wrong tries a day, far under the limit that locks an address out.
      const unknown = await ask("/api/auth/login", json({ email: `nobody-${MARK}@example.com`, password: `wrong-${MARK}` }));
      if (unknown.status === 200) return "a made-up email and password signed in";
      if (unknown.status === 503) return { level: "ok", detail: "" };
      if (unknown.headers.get("set-cookie")) return "a refused sign-in still set a cookie";
      if (!account) return;
      const known = await ask("/api/auth/login", json({ email: account.email, password: `wrong-${MARK}` }));
      if (known.status === 200) return "a wrong password signed in to the tester's account";
      if (known.status !== unknown.status || known.text !== unknown.text) return "the answer to a wrong password differs between an account that exists and one that does not, which tells an outsider which emails have accounts";
    });

    // ---- what the pages load, and what the files hold -----------------------------------
    const scripts = [...home.text.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
    await check("pages load scripts only from places that are known", async () => {
      const other = [];
      for (const src of scripts) {
        const host = new URL(src, site).host;
        if (host !== url.host && !KNOWN_SCRIPT_HOSTS.has(host)) other.push(src);
        if (/^http:/.test(src)) other.push(`${src} (over plain http)`);
      }
      if (other.length) return `scripts from somewhere new: ${other.join(", ")}`;
    });
    await check("no key or secret is in a file the site serves", async () => {
      const found = [];
      for (const [p, body] of Object.entries({ ...served, "/": home.text })) {
        if (!body) continue;
        for (const [re, what] of SECRETS) if (re.test(body)) found.push(`${what} in ${p}`);
        if (/\.(js|css)$/.test(p) && /sourceMappingURL=/.test(body)) found.push(`${p} points at a source map`);
      }
      if (found.length) return found.join("; ");
    });

    // ---- the packages the site is built on ----------------------------------------------
    if (repo) {
      await check("no known hole in the packages the site runs on", async () => {
        const out = await new Promise((resolve) => execFile("npm", ["audit", "--omit=dev", "--json"], { cwd: repo, timeout: 60000, maxBuffer: 8e6 }, (err, stdout) => resolve(stdout)));
        const found = JSON.parse(out).metadata?.vulnerabilities ?? {};
        if (found.critical || found.high) return `npm audit reports ${found.critical ?? 0} critical and ${found.high ?? 0} high; run "npm audit" in the repo for the list`;
        if (found.moderate) return { level: "warn", detail: `npm audit reports ${found.moderate} moderate` };
      });
    }
    return { sent };
  } catch (err) {
    if (!(err instanceof Backoff)) throw err;
    say("warn", "the probes were cut short", err.message);
    return { sent };
  }
}

// In a browser: what is typed into the search box is shown as words, never run.
export async function checkTypedScript({ site, note, engine }) {
  const browser = await engine.launch();
  const page = await browser.newPage();
  let dialog = false;
  page.on("dialog", (d) => {
    dialog = true;
    d.dismiss().catch(() => {});
  });
  try {
    // One search a day, the same words each time, so the site reads it once.
    for (const typed of [`"><svg onload=window.${MARK}=1><img src=x onerror="window.${MARK}=1">${MARK}`]) {
      await page.goto(`${site}/`, { waitUntil: "load", timeout: 30000 });
      await page.waitForSelector("#trait", { timeout: 15000 });
      await page.fill("#trait", typed);
      await page.press("#trait", "Enter");
      await page.waitForFunction(() => !document.querySelector("#results")?.hidden || document.querySelector("#notice")?.textContent.trim(), null, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(800);
      const ran = await page.evaluate((mark) => Boolean(window[mark]) || Boolean(document.querySelector(`img[src="x"], svg[onload]`)), MARK);
      if (ran || dialog) {
        note({ suite: "security", level: "fail", check: "what is typed into the search box is shown, never run", where: "", detail: `searching for ${typed} put it into the page as markup` });
        return;
      }
    }
    // And the same handed in through the address, as a link from elsewhere would.
    await page.goto(`${site}/?q=${encodeURIComponent(`<img src=x onerror="window.${MARK}=1">`)}#${encodeURIComponent(`<img src=x onerror="window.${MARK}=1">`)}`, { waitUntil: "load", timeout: 30000 });
    await page.waitForTimeout(800);
    if (await page.evaluate((mark) => Boolean(window[mark]), MARK)) {
      note({ suite: "security", level: "fail", check: "what is typed into the search box is shown, never run", where: "", detail: "markup in the page's address was run" });
      return;
    }
    note({ suite: "security", level: "ok", check: "what is typed into the search box is shown, never run", where: "", detail: "" });
  } catch (err) {
    note({ suite: "security", level: "warn", check: "what is typed into the search box is shown, never run", where: "", detail: `could not be checked: ${String(err.message).split("\n")[0].slice(0, 160)}` });
  } finally {
    await browser.close();
  }
}
