import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { json, send } from "../http.js";
import { agentFetch } from "../rent.js";
import { OUTPUT_DIR, UPLOAD_DIR, ollamaUrl, recordTiming, which } from "../runners.js";

// What the app on a person's own computer does itself: chat, and the files given to a model or made by one.
export function chatRoutes({ chatServer, fetchImpl }) {
  // whisper.cpp is happiest with 16 kHz wav. Other formats go through
  // ffmpeg when it is installed; otherwise whisper.cpp's own decoder gets
  // a go at the original file.
  async function ensureWav(file) {
    if (file.toLowerCase().endsWith(".wav") || !which("ffmpeg")) return file;
    const wav = `${file}.wav`;
    await new Promise((resolve, reject) => {
      execFile("ffmpeg", ["-y", "-i", file, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], (err) => (err ? reject(new Error("ffmpeg could not read this recording")) : resolve()));
    });
    return wav;
  }

  return async function chat(req, res, url, ctx) {
    if (req.method === "POST" && url.pathname === "/api/chat") {
      const body = await json(req);
      ctx.rental?.touch();
      // Effort travels as Ollama's own knobs: whether the model thinks first,
      // and a few numeric options; nothing else from the page reaches Ollama.
      const options = {};
      for (const key of ["num_predict", "num_ctx", "temperature", "top_p"]) if (Number.isFinite(body.options?.[key])) options[key] = body.options[key];
      // The page leaving or pressing Stop ends the reply at Ollama too, so a
      // reply nobody is reading does not hold the model for the next one.
      const gone = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) gone.abort();
      });
      const messages = Array.isArray(body.messages) ? body.messages.slice(-40) : [];
      const toOllama = JSON.stringify({ model: String(body.model ?? ""), messages, stream: true, ...(typeof body.think === "boolean" ? { think: body.think } : {}), ...(Object.keys(options).length ? { options } : {}) });
      const plain = () => fetchImpl(`${ollamaUrl(chatServer(ctx))}/api/chat`, { method: "POST", signal: gone.signal, headers: { "Content-Type": "application/json" }, body: toOllama });
      // On a rented machine the agent carries the chat from image 28, the
      // request base64-wrapped: the proxy in front of the machine's
      // addresses (Cloudflare, for RunPod's) blocks a plain one whose words
      // read like attack payloads to a web firewall, as a binary file's
      // strings do. An older agent has no such route and says 404.
      const rental = ctx.rental?.cached?.() ?? null;
      const viaAgent = Boolean(rental?.rented && rental.agent && ctx.rental.owns(chatServer(ctx)) && (rental.agentVersion == null || Number(rental.agentVersion) >= 28));
      let upstream = viaAgent ? await agentFetch(fetchImpl)(`${rental.agent}/chat`, { method: "POST", signal: gone.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ b64: Buffer.from(toOllama).toString("base64") }) }) : null;
      if (!upstream || upstream.status === 404 || upstream.status === 405) upstream = await plain();
      if (!upstream.ok) {
        // What a refusal means, said plainly: a web firewall's page is the
        // proxy blocking the request, most likely over an attached file,
        // which the message names from the fenced headings; a bare 403 is
        // Ollama refusing; anything else comes with Ollama's own words.
        const why = await upstream.text().catch(() => "");
        const files = [...new Set(messages.flatMap((m) => [...String(m.content ?? "").matchAll(/^### (.+?)(?: \(an executable[^)]*\))?$/gm)].map((x) => x[1])))];
        const blocked = upstream.status === 403 && /cloudflare|ray id|attention required|<html/i.test(why);
        const named = files.length ? `most likely over ${files.slice(0, 3).join(", ")}${files.length > 3 ? " and the others" : ""}: a binary file's strings, or code, read like attack payloads to it, and the files go with every later message of the conversation` : "most likely over something in the conversation that read like an attack payload to it";
        const error = blocked ? `The proxy in front of the machine (a web firewall, Cloudflare's) blocked this request before it reached the machine: HTTP 403, ${named}.${viaAgent ? " Even carried by the machine's agent it was blocked; start a new chat without that file." : " A machine on the current image carries chats past that filter: replace the machine from the bar. Until then, start a new chat without that file."}` : upstream.status === 403 ? "Ollama on the machine refused this request (HTTP 403), which it does to a page from an address the machine was not rented for; replace the machine from the bar." : `Ollama replied HTTP ${upstream.status}${why.trim() ? `: ${why.trim().slice(0, 300)}` : ""}. Is it running and is the model downloaded?`;
        return send(res, upstream.status === 403 ? 403 : 502, { error, status: upstream.status });
      }
      res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
      const reader = upstream.body.getReader();
      let tail = "";
      for (;;) {
        let chunk;
        try {
          chunk = await reader.read();
        } catch {
          break;
        }
        const { value, done } = chunk;
        if (done) break;
        res.write(value);
        tail = (tail + Buffer.from(value).toString()).slice(-4000);
      }
      // Ollama's last line carries how many tokens it produced and how long
      // that took; that is the measured speed for this model.
      const last = tail.trim().split("\n").pop();
      try {
        const stats = JSON.parse(last);
        if (stats.done && stats.eval_count && stats.eval_duration) {
          recordTiming(String(body.model), { kind: "chat", tokensPerSecond: stats.eval_count / (stats.eval_duration / 1e9), seconds: stats.eval_duration / 1e9 });
        }
      } catch {
        // not a stats line
      }
      return res.end();
    }

    if (req.method === "POST" && url.pathname === "/api/upload") {
      const name = String(req.headers["x-filename"] ?? "audio").replace(/[^\w.+-]/g, "_");
      const dest = path.join(UPLOAD_DIR, `${Date.now()}-${name}`);
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(dest);
        req.pipe(out).on("finish", resolve).on("error", reject);
      });
      const wav = await ensureWav(dest);
      return send(res, 200, { path: wav });
    }
    if (req.method === "GET" && url.pathname === "/api/result") {
      const file = path.basename(url.searchParams.get("file") ?? "");
      const full = path.join(OUTPUT_DIR, file);
      if (!file || !fs.existsSync(full)) return send(res, 404, { error: "Not found" });
      return send(res, 200, { text: file.endsWith(".txt") ? fs.readFileSync(full, "utf8") : null, url: `/output/${file}` });
    }
    return false;
  };
}
