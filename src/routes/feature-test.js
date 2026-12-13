import { describeTest, runCyberTest } from "../feature-test.js";
import { json, send } from "../http.js";
import { createAsker } from "../model-ask.js";
import { chatOpener } from "../model-chat.js";
import { ReviewError } from "../review.js";
import { ollamaUrl } from "../runners.js";

// Feature tests: a model sits a set of questions and Claude marks them.
export function featureTestRoutes({ chatServer, claudeReady, fetchImpl, grader, hosted, hostedAccess, testPace = {} }) {
  const openChat = chatOpener({ chatServer, fetchImpl });
  // One run at a time for each account: two would share the model and
  // each would time the other's answers.
  const running = new Set();

  // The longest context the model was built for, when Ollama will say.
  async function contextOf(ctx, model) {
    try {
      const res = await fetchImpl(`${ollamaUrl(chatServer(ctx))}/api/show`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) });
      if (!res.ok) return 0;
      const info = (await res.json()).model_info ?? {};
      const found = Object.entries(info).find(([name]) => name.endsWith(".context_length"));
      return Number(found?.[1]) || 0;
    } catch {
      return 0;
    }
  }

  return async function featureTest(req, res, url, ctx) {
    if (req.method === "GET" && url.pathname === "/api/feature-test") return send(res, 200, describeTest());
    if (req.method !== "POST" || url.pathname !== "/api/feature-test") return false;
    let use = {};
    if (hosted) {
      const access = hostedAccess(req, ctx);
      if (access.error) return send(res, access.status, { error: access.error });
      use = { apiKey: access.apiKey };
    } else if (!claudeReady()) {
      return send(res, 400, { error: "Add an Anthropic API key in Settings to have Claude test a model." });
    }
    const body = await json(req);
    const model = String(body.model ?? "").trim();
    if (body.feature !== "cyber") return send(res, 400, { error: "There is no such test." });
    if (!model) return send(res, 400, { error: "Say which model to test." });
    const who = ctx.user?.id ?? "local";
    if (running.has(who)) return send(res, 409, { error: "A test is already running. Stop it or let it finish first." });
    running.add(who);

    // The page leaving or pressing Stop ends the run, and the reply the
    // model is on with it.
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) gone.abort();
    });
    res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
    const line = (obj) => res.write(`${JSON.stringify(obj)}\n`);
    // A line every few seconds, so nothing between gives up on a quiet
    // connection while the model writes a long answer.
    let began = Date.now();
    const beat = setInterval(() => line({ seconds: Math.round((Date.now() - began) / 1000) }), 3000);
    try {
      const marks = await grader.session(use);
      const asker = createAsker({
        ...testPace,
        send: async (toOllama, signal) => {
          // Each question counts as use of a rented machine, so it is not
          // stopped for idling halfway through a test.
          ctx.rental?.touch();
          return (await openChat(ctx, toOllama, signal)).upstream;
        },
      });
      // The clock the page shows starts over when the model has loaded.
      const emit = (obj) => {
        if (obj.warmed) began = Date.now();
        line(obj);
      };
      const report = await runCyberTest({ model, asker, marks, emit, signal: gone.signal, contextLength: await contextOf(ctx, model), ...(testPace.run ?? {}) });
      line({ done: true, report });
    } catch (err) {
      line({ error: err instanceof ReviewError ? err.message : err.message || "The test failed." });
    } finally {
      clearInterval(beat);
      running.delete(who);
    }
    return res.end();
  };
}
