// The image demo's worker: two small text-to-image models, run in the
// browser on WebGPU. SD-Turbo goes through ONNX Runtime Web with the
// one-step Euler maths written out below; Janus-Pro goes through
// Transformers.js. Weights come from Hugging Face once and are kept in
// this browser's cache.
const ORT = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs";
const ORT_WASM = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";
const CACHE = "huggingfound-demo-v1";

const post = (m, transfer) => self.postMessage(m, transfer || []);
let engine = null;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      engine = data.engine === "sdturbo" ? await loadSdTurbo() : await loadJanus();
      post({ type: "ready" });
    } else if (data.type === "generate") {
      if (!engine) throw new Error("No model is loaded.");
      const t0 = performance.now();
      const blob = await engine.generate(data.prompt, data.seed, (pct) => post({ type: "step", id: data.id, pct }));
      post({ type: "image", id: data.id, blob, ms: performance.now() - t0 });
    }
  } catch (err) {
    post({ type: "error", id: data.id, message: friendly(err) });
  }
};

function friendly(err) {
  const m = String(err?.message || err);
  if (/out of memory|OOM|buffer size|exceeds/i.test(m)) return "The browser ran out of graphics memory for this model. Close other tabs, or try the smaller model.";
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "The download was interrupted. Check the connection and try again.";
  return m;
}

// A file from Hugging Face, kept in the Cache API after the first time,
// with bytes-so-far reported while it comes down.
async function fetchCached(url, onBytes) {
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { cache = null; }
  const hit = cache ? await cache.match(url) : null;
  if (hit) {
    const buf = new Uint8Array(await hit.arrayBuffer());
    onBytes(buf.byteLength, buf.byteLength, true);
    return buf;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status} for ${url.split("/").slice(-2).join("/")}`);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    onBytes(got, total, false);
  }
  const buf = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.byteLength; }
  if (cache) {
    try { await cache.put(url, new Response(buf, { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(got) } })); } catch { /* the cache is full or unavailable; the model still runs this time */ }
  }
  return buf;
}

// Seeded Gaussian noise, so the same words and seed draw the same picture.
function gaussians(n, seed) {
  let s = (seed >>> 0) || 1;
  const rand = () => { s += 0x6d2b79f5; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const u = Math.max(rand(), 1e-12);
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    out[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < n) out[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  return out;
}

async function toPngBlob(rgb, size) {
  // rgb is [3, size, size] in -1..1
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(size, size);
  const plane = size * size;
  for (let i = 0; i < plane; i++) {
    img.data[i * 4] = Math.max(0, Math.min(255, Math.round((rgb[i] / 2 + 0.5) * 255)));
    img.data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round((rgb[plane + i] / 2 + 0.5) * 255)));
    img.data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round((rgb[2 * plane + i] / 2 + 0.5) * 255)));
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

// SD-Turbo: Stability AI's one-step distillation of Stable Diffusion 2.1,
// exported to ONNX for the browser by the ONNX Runtime team.
async function loadSdTurbo() {
  const ort = await import(ORT);
  ort.env.wasm.wasmPaths = ORT_WASM;
  ort.env.wasm.numThreads = 1;
  const base = "https://huggingface.co/schmuell/sd-turbo-ort-web/resolve/main";
  const files = [
    { key: "text_encoder", path: "text_encoder/model.onnx", mb: 681 },
    { key: "unet", path: "unet/model.onnx", mb: 1733 },
    { key: "vae_decoder", path: "vae_decoder/model.onnx", mb: 99 },
  ];
  const totalMb = files.reduce((a, f) => a + f.mb, 0);
  const have = {};
  let doneMb = 0;
  const bytes = {};
  for (const f of files) {
    have[f.key] = await fetchCached(`${base}/${f.path}`, (got, total, cached) => {
      bytes[f.key] = got / 1e6;
      const mb = doneMb + bytes[f.key];
      post({ type: "progress", pct: (mb / totalMb) * 92, text: cached ? `Loading ${f.key.replace("_", " ")} from this browser's cache` : `Downloading ${f.key.replace("_", " ")}`, note: `${Math.round(mb)} of ${totalMb} MB` });
    });
    doneMb += f.mb;
  }
  post({ type: "progress", pct: 93, text: "Preparing the model on your graphics chip", note: "A minute the first time; quicker after that." });
  const { AutoTokenizer, env } = await import(TRANSFORMERS);
  env.allowLocalModels = false;
  const tokenizer = await AutoTokenizer.from_pretrained("Xenova/clip-vit-base-patch16");
  const opt = (extra) => ({ executionProviders: ["webgpu"], enableMemPattern: false, enableCpuMemArena: false, extra: { session: { disable_prepacking: "1", use_device_allocator_for_initializers: "1", use_ort_model_bytes_directly: "1", use_ort_model_bytes_for_initializers: "1" } }, ...extra });
  const textEncoder = await ort.InferenceSession.create(have.text_encoder, opt({ freeDimensionOverrides: { batch_size: 1 } }));
  post({ type: "progress", pct: 95, text: "Preparing the model on your graphics chip", note: "The main network is the big one." });
  const unet = await ort.InferenceSession.create(have.unet, opt({ freeDimensionOverrides: { batch_size: 1, num_channels: 4, height: 64, width: 64, sequence_length: 77 } }));
  post({ type: "progress", pct: 99, text: "Almost ready", note: "" });
  const vae = await ort.InferenceSession.create(have.vae_decoder, opt({ freeDimensionOverrides: { batch_size: 1, num_channels_latent: 4, height_latent: 64, width_latent: 64 } }));
  have.unet = have.text_encoder = have.vae_decoder = null;
  const SIGMA = 14.6146;
  const SCALE = 0.18215;
  return {
    async generate(prompt, seed, onStep) {
      onStep(10);
      const enc = tokenizer(prompt, { truncation: true, max_length: 77, padding: false });
      const ids = Array.from(enc.input_ids.data, Number).slice(0, 77);
      while (ids.length < 77) ids.push(0);
      let hidden;
      try {
        ({ last_hidden_state: hidden } = await textEncoder.run({ input_ids: new ort.Tensor("int32", Int32Array.from(ids), [1, 77]) }));
      } catch {
        ({ last_hidden_state: hidden } = await textEncoder.run({ input_ids: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, 77]) }));
      }
      onStep(30);
      const n = 4 * 64 * 64;
      const noise = gaussians(n, seed);
      const latent = new Float32Array(n);
      const scaled = new Float32Array(n);
      const k = 1 / Math.sqrt(SIGMA * SIGMA + 1);
      for (let i = 0; i < n; i++) { latent[i] = noise[i] * SIGMA; scaled[i] = latent[i] * k; }
      const { out_sample } = await unet.run({ sample: new ort.Tensor("float32", scaled, [1, 4, 64, 64]), timestep: new ort.Tensor("int64", [999n], [1]), encoder_hidden_states: hidden });
      onStep(75);
      const out = out_sample.data;
      const next = new Float32Array(n);
      for (let i = 0; i < n; i++) next[i] = (latent[i] - SIGMA * out[i]) / SCALE;
      const { sample } = await vae.run({ latent_sample: new ort.Tensor("float32", next, [1, 4, 64, 64]) });
      onStep(95);
      const blob = await toPngBlob(sample.data, 512);
      hidden.dispose?.(); out_sample.dispose?.(); sample.dispose?.();
      return blob;
    },
  };
}

// Janus-Pro-1B: DeepSeek's small model that draws a picture as a sequence of
// image tokens, through Transformers.js.
async function loadJanus() {
  const tf = await import(TRANSFORMERS);
  const { AutoProcessor, MultiModalityCausalLM, BaseStreamer, env } = tf;
  env.allowLocalModels = false;
  const id = "onnx-community/Janus-Pro-1B-ONNX";
  const adapter = await navigator.gpu?.requestAdapter();
  const f16 = Boolean(adapter?.features.has("shader-f16"));
  const dtype = f16
    ? { prepare_inputs_embeds: "q4", language_model: "q4f16", lm_head: "fp16", gen_head: "fp16", gen_img_embeds: "fp16", image_decode: "fp32" }
    : { prepare_inputs_embeds: "fp32", language_model: "q4", lm_head: "fp32", gen_head: "fp32", gen_img_embeds: "fp32", image_decode: "fp32" };
  const device = { prepare_inputs_embeds: "wasm", language_model: "webgpu", lm_head: "webgpu", gen_head: "webgpu", gen_img_embeds: "webgpu", image_decode: "webgpu" };
  const seen = new Map();
  const totalGuess = f16 ? 2420e6 : 4800e6;
  const progress = (e) => {
    if (e.status === "progress") seen.set(e.file, { loaded: e.loaded || 0, total: e.total || 0 });
    else if (e.status === "done") { const s = seen.get(e.file); if (s) s.loaded = s.total; }
    else if (e.status === "ready") return;
    let loaded = 0;
    for (const s of seen.values()) loaded += s.loaded;
    const mb = Math.round(loaded / 1e6);
    post({ type: "progress", pct: Math.min(92, (loaded / totalGuess) * 92), text: e.status === "progress" ? `Downloading ${String(e.file).split("/").pop()}` : "Downloading the model", note: `${mb} of about ${Math.round(totalGuess / 1e6)} MB` });
  };
  const processor = await AutoProcessor.from_pretrained(id, { progress_callback: progress });
  const model = await MultiModalityCausalLM.from_pretrained(id, { dtype, device, progress_callback: progress });
  post({ type: "progress", pct: 99, text: "Almost ready", note: "" });
  class Steps extends BaseStreamer {
    constructor(total, cb) { super(); this.total = total; this.count = 0; this.cb = cb; }
    put() { if (this.count++ > 0) this.cb(Math.min(95, (this.count / this.total) * 95)); }
    end() {}
  }
  return {
    async generate(prompt, seed, onStep) {
      const inputs = await processor([{ role: "User", content: prompt }], { chat_template: "text_to_image" });
      const n = processor.num_image_tokens;
      const outputs = await model.generate_images({ ...inputs, min_new_tokens: n, max_new_tokens: n, do_sample: true, streamer: new Steps(n, onStep) });
      return outputs[0].toBlob();
    },
  };
}
