#!/usr/bin/env node
// Stands in for gpu/worker.py in tests: speaks the same line protocol,
// "loads" any folder that has a model_index.json, and answers a generate
// with a tiny PNG, or a tiny "clip" when the model's class name says
// Video. Each generate request is appended to FAKE_WORKER_LOG.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const MP4 = Buffer.from("fake mp4 bytes").toString("base64");
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

if (process.argv.includes("--check")) {
  say(process.env.FAKE_WORKER_BROKEN ? { ok: false, error: "ImportError: no torch" } : { ok: true, torch: "2.5.0", diffusers: "0.33.0", cuda: true, gpu: "Fake A40", vramGb: 48 });
  process.exit(0);
}

let loaded = null;
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.op === "check") return say({ ok: true, cuda: true });
  if (req.op === "load") {
    if (process.env.FAKE_WORKER_LOG) fs.appendFileSync(process.env.FAKE_WORKER_LOG, JSON.stringify(req) + "\n");
    if (req.file) {
      if (!fs.existsSync(req.file)) return say({ ok: false, error: "FileNotFoundError: no such checkpoint" });
      loaded = { file: req.file, kind: "image", adapters: req.adapters ?? [] };
      return say({ ok: true, kind: "image", offloaded: false, weightsGb: 2, vramGb: 48 });
    }
    const index = path.join(req.dir, "model_index.json");
    if (!fs.existsSync(index)) return say({ ok: false, error: "ValueError: that folder has no model_index.json; it is not a diffusers model" });
    const cls = JSON.parse(fs.readFileSync(index, "utf8"))._class_name ?? "";
    loaded = { dir: req.dir, kind: /Video|Wan|LTX|Mochi|CogVideoX|Hunyuan|Lucy/.test(cls) ? "video" : "image" };
    return say({ ok: true, kind: loaded.kind, offloaded: false, weightsGb: 0.1, vramGb: 48 });
  }
  if (req.op === "generate") {
    if (!loaded) return say({ ok: false, error: "ValueError: no model is loaded" });
    if (process.env.FAKE_WORKER_LOG) fs.appendFileSync(process.env.FAKE_WORKER_LOG, JSON.stringify({ ...req, init: req.init ? `${req.init.length} chars` : null, lastInit: req.lastInit ? `${req.lastInit.length} chars` : null, references: req.references ? req.references.map((r) => `${r.length} chars`) : null, ipImage: req.ipImage ? `${req.ipImage.length} chars` : null, video: req.video ? `${req.video.length} chars` : null, region: req.region ?? null }) + "\n");
    if ((loaded.adapters ?? []).some((a) => !["lora", "transformer"].includes(a.kind)) && !req.ipImage) return say({ ok: false, error: "ValueError: this add-on needs a reference picture" });
    if (/fail please/.test(req.prompt)) return say({ ok: false, error: "RuntimeError: the model choked" });
    // Out of memory drops the model, as worker.py does; "quietly" is the
    // older worker, which dropped it without saying so.
    if (/out of memory/.test(req.prompt)) {
      loaded = null;
      return say({ ok: false, error: "the GPU ran out of memory for this model at this size; try a smaller picture, fewer frames, or a bigger card", unloaded: !/quietly/.test(req.prompt) });
    }
    // A slow clip: progress now and then, the answer after a while, so a
    // reset from the page can be seen to stop it.
    if (/slowly/.test(req.prompt)) {
      const kind = loaded.kind;
      setTimeout(() => say({ progress: 0.1 }), 300);
      setTimeout(() => say(kind === "video" ? { ok: true, video: MP4, frames: req.frames ?? 33, fps: 16, last: PNG } : { ok: true, image: PNG, width: 512, height: 512 }), 15000);
      return;
    }
    say({ progress: 0.5 });
    if (loaded.kind === "video") return say({ ok: true, video: MP4, frames: req.frames ?? 33, fps: 16, last: PNG });
    return say({ ok: true, image: PNG, width: req.width ?? 1024, height: req.height ?? 1024 });
  }
  if (req.op === "unload") {
    loaded = null;
    return say({ ok: true });
  }
  say({ ok: false, error: `unknown op ${req.op}` });
});
