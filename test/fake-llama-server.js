#!/usr/bin/env node
// Stands in for llama.cpp's llama-server in tests: takes the same flags,
// says 503 on /health until "loaded", then answers a chat as the real one
// streams it, in OpenAI's events, thinking first. Its flags and each
// request body are appended to the file named by FAKE_LLAMA_LOG.
import fs from "node:fs";
import http from "node:http";

const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const port = Number(flag("--port"));
const model = flag("-m");
const log = (o) => (process.env.FAKE_LLAMA_LOG ? fs.appendFileSync(process.env.FAKE_LLAMA_LOG, JSON.stringify(o) + "\n") : null);
log({ started: args });
// A model named broken cannot be loaded, the way the real server says it.
if (/broken/.test(model)) {
  console.error(`0.01.716.700 E llama_model_load: error loading model: missing tensor 'per_layer_token_embd.weight'`);
  console.error("0.01.716.720 E llama_model_load_from_file_impl: failed to load model");
  console.error(`0.01.716.764 E cmn common_init_: failed to load model '${model}'`);
  console.error(`0.01.716.783 E srv    load_model: failed to load model, '${model}'`);
  console.error("0.01.716.790 I srv    operator(): operator(): cleaning up before exit...");
  console.error("0.01.716.801 E main: exiting due to model loading error");
  process.exit(1);
}
const readyAt = Date.now() + 300;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/health") {
      const up = Date.now() >= readyAt;
      res.writeHead(up ? 200 : 503, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(up ? { status: "ok" } : { error: { code: 503, message: "Loading model", type: "unavailable_error" } }));
    }
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const data = JSON.parse(body);
      log({ chat: data });
      const last = data.messages.at(-1)?.content ?? "";
      if (/too-long/.test(last)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { code: 400, message: "the request exceeds the available context size", type: "exceed_context_size_error" } }));
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const say = (o) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-1", object: "chat.completion.chunk", ...o })}\n\n`);
      say({ choices: [{ index: 0, delta: { role: "assistant", content: null }, finish_reason: null }] });
      if (data.reasoning_effort !== "none") say({ choices: [{ index: 0, delta: { reasoning_content: "let me see" }, finish_reason: null }] });
      say({ choices: [{ index: 0, delta: { content: "Hel" }, finish_reason: null }] });
      // Killed midway: what was said has gone out, the rest never comes.
      if (/cut-me-off/.test(last)) return setTimeout(() => res.destroy(), 100);
      say({ choices: [{ index: 0, delta: { content: "lo" }, finish_reason: null }] });
      say({ choices: [{ index: 0, delta: {}, finish_reason: data.max_tokens === 2 ? "length" : "stop" }], timings: { prompt_n: 5, prompt_ms: 10, predicted_n: 2, predicted_ms: 40 } });
      res.write("data: [DONE]\n\n");
      return res.end();
    }
    res.statusCode = 404;
    res.end("{}");
  });
});
server.listen(port, "127.0.0.1", () => console.log(`fake llama-server listening on ${port} with ${model}`));
