import { json, send } from "../http.js";
import { ReviewError } from "../review.js";

// The Claude check, and browser notifications.
export function reviewRoutes({ checker, claudeReady, hosted, hostedAccess, push }) {
  return async function review(req, res, url, ctx) {
    // Asks Claude to check a chat answer or a generated picture. Nothing is
    // sent anywhere until the user clicks for it. The review streams back
    // as lines of JSON: text as it is written, then how it ended.
    // Web Push: the site's public key, and a browser's subscription kept with
    // the account, to tell it what became of its GPU watch with the tab closed.
    if (req.method === "GET" && url.pathname === "/api/push/key") return send(res, 200, { key: await push.publicKey() });
    if (req.method === "POST" && url.pathname === "/api/push/subscribe") {
      if (hosted && !ctx.user) return send(res, 403, { error: "Sign in or enter a key as a guest first." });
      const packed = push.pack((await json(req)).subscription);
      if (!packed) return send(res, 400, { error: "That is not a browser push subscription." });
      ctx.save({ RUNPOD_PUSH: packed });
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/review") {
      let use = {};
      if (hosted) {
        const access = hostedAccess(req, ctx);
        if (access.error) return send(res, access.status, { error: access.error });
        use = { apiKey: access.apiKey, from: access.from };
      } else if (!claudeReady()) {
        return send(res, 400, { error: "Add an Anthropic API key in Settings to have Claude check answers and pictures." });
      }
      // A picked picture travels in the body as base64, so this route takes more than the others.
      const body = await json(req, 8 * 1024 * 1024);
      // The hosted site has no pictures of its own to name.
      if (hosted) delete body.file;
      let started = false;
      const line = (obj) => {
        if (!started) {
          res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
          started = true;
        }
        res.write(`${JSON.stringify(obj)}\n`);
      };
      // Where Claude is, every few seconds from the second second on: the
      // page shows it, and the line is never quiet long enough for anything
      // between to give up on it while Claude thinks.
      const began = Date.now();
      let where = { phase: "waiting", thought: 0 };
      const beat = setInterval(() => {
        if (Date.now() - began >= 2000) line({ status: where.phase, thought: where.thought, seconds: Math.round((Date.now() - began) / 1000) });
      }, 3000);
      try {
        const result = await checker.review(body, (text) => line({ text }), use, (e) => (where = e));
        clearInterval(beat);
        line({ done: true, ...result });
      } catch (err) {
        clearInterval(beat);
        let message = err instanceof ReviewError ? err.message : `The check failed: ${err.message}`;
        // A refused key: which one was sent, since a key typed into the page
        // is used ahead of the one saved, and a stale one there looks like
        // the saved one failing.
        if (err instanceof ReviewError && err.status === 401 && use.from) message += use.from === "typed" ? " The key used was the one typed into the Check an answer panel, not the one saved in Settings; clear that field to use the saved key." : " The key used was the one saved in Settings.";
        if (!started) return send(res, err instanceof ReviewError ? err.status : 500, { error: message });
        line({ error: message });
      }
      return res.end();
    }
    return false;
  };
}
