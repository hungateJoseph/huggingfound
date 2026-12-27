import fs from "node:fs";
import { wantedKind } from "./quality.js";
import { categorize, describe } from "./categorize.js";

// Talks to the Hugging Face Hub API. `fetchImpl` and `base` are injectable so
// tests can point the client at a local stub.

export function createHub({ fetchImpl = fetch, base = "https://huggingface.co", token = "" } = {}) {
  const headers = () => {
    const h = { Accept: "application/json", "User-Agent": "huggingfound" };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  };

  async function list(params) {
    const url = new URL("/api/models", base);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetchImpl(url, { headers: headers() });
    if (!res.ok) throw new Error(`Hugging Face replied HTTP ${res.status} for ${url.pathname}${url.search}`);
    return res.json();
  }

  // The scan: several listings merged, so every category has candidates
  // even when the overall trending list is dominated by one kind of model.
  // Coding, math and classic image models get their own searches because
  // the trending list rarely surfaces them.
  async function scan() {
    const queries = [
      { sort: "trendingScore", direction: "-1", limit: "60" },
      { sort: "trendingScore", direction: "-1", limit: "40", filter: "gguf", pipeline_tag: "text-generation" },
      { sort: "createdAt", direction: "-1", limit: "30", filter: "gguf", pipeline_tag: "text-generation" },
      { sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf", pipeline_tag: "image-text-to-text" },
      { sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf", pipeline_tag: "text-generation", search: "coder" },
      { sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf", pipeline_tag: "text-generation", search: "math" },
      { sort: "trendingScore", direction: "-1", limit: "20", pipeline_tag: "text-to-image" },
      { sort: "trendingScore", direction: "-1", limit: "20", pipeline_tag: "text-to-image", search: "stable-diffusion" },
      { sort: "trendingScore", direction: "-1", limit: "20", pipeline_tag: "automatic-speech-recognition" },
      { sort: "likes", direction: "-1", limit: "30", filter: "gguf", pipeline_tag: "text-generation" },
      { sort: "likes", direction: "-1", limit: "20", pipeline_tag: "text-to-image" },
      { sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf", pipeline_tag: "text-generation", search: "uncensored" },
      { sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf", pipeline_tag: "text-generation", search: "roleplay" },
      { sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf,not-for-all-audiences", pipeline_tag: "text-generation" },
      { sort: "trendingScore", direction: "-1", limit: "20", pipeline_tag: "text-to-image", search: "nsfw" },
      { sort: "trendingScore", direction: "-1", limit: "20", pipeline_tag: "text-to-image", filter: "not-for-all-audiences" },
    ];
    const seen = new Map();
    for (const q of queries) {
      let items = [];
      try {
        items = await list(q);
      } catch (err) {
        // One listing failing should not empty the whole scan.
        if (seen.size === 0 && q === queries[queries.length - 1]) throw err;
        continue;
      }
      for (const m of items) if (!seen.has(m.id)) seen.set(m.id, m);
    }
    return [...seen.values()].map(summarize);
  }

  // A free-text search for the traits someone wants ("uncensored roleplay
  // 7b", "japanese", "medical"): the plain Hub search plus the same search
  // narrowed to GGUF, so runnable models are never crowded out.
  // `intent` is the search as read by intent.js, when it was: the pipelines
  // and terms to ask the Hub for, in place of guessing them from the words.
  async function search(q, intent = null) {
    const terms = String(q).trim().slice(0, 120);
    if (!terms) return [];
    const queries = [
      { search: terms, sort: "trendingScore", direction: "-1", limit: "30" },
      { search: terms, sort: "trendingScore", direction: "-1", limit: "30", filter: "gguf" },
      { search: terms, sort: "likes", direction: "-1", limit: "20" },
    ];
    // A search for a kind of output also asks the Hub for that kind by its
    // pipeline, since the makers of video models rarely put "video" in the name.
    const kind = intent ? intent.kind : wantedKind(terms);
    const byKind = { video: ["text-to-video", "image-to-video", "video-to-video"], images: ["text-to-image"], speech: ["automatic-speech-recognition"] }[kind] ?? [];
    // A reading names the pipelines itself (changing a picture is
    // image-to-image, not text-to-image); the kind's own follow it.
    const pipelines = intent ? [...new Set([...intent.pipelines, ...(intent.edit ? [] : byKind)])].slice(0, 4) : byKind;
    for (const pipeline_tag of pipelines) {
      queries.push({ pipeline_tag, sort: "trendingScore", direction: "-1", limit: "25" });
      queries.push({ pipeline_tag, sort: "likes", direction: "-1", limit: "15" });
    }
    const seen = new Map();
    // The Hub is asked everything in a round at once, and the answers are
    // taken in the order of the asking, so the results are those of asking
    // one after another without the wait for each. A listing that fails
    // is done without; all of them failing is the Hub's own word for it.
    const collect = async (round, required = false) => {
      const answers = await Promise.allSettled(round.map((query) => list(query)));
      for (const a of answers) for (const m of a.status === "fulfilled" ? a.value : []) if (!seen.has(m.id)) seen.set(m.id, m);
      if (required && seen.size === 0 && answers.at(-1)?.status === "rejected") throw answers.at(-1).reason;
    };
    await collect(queries, true);
    // What the reading says fitting models are called or tagged: each term
    // by itself, and within the pipelines that do the job.
    if (intent?.terms?.length) {
      const asked = [];
      for (const term of intent.terms) {
        asked.push({ search: term, sort: "trendingScore", direction: "-1", limit: "20" });
        if (kind === "text") asked.push({ search: term, sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf" });
        for (const pipeline_tag of intent.pipelines.slice(0, 2)) asked.push({ search: term, pipeline_tag, sort: "likes", direction: "-1", limit: "15" });
      }
      await collect(asked.slice(0, 12));
    }

    // The Hub matches every word against the repository name, so several
    // traits at once often find nothing. Then each word is searched on its
    // own and the models matching the most words come first.
    const words = terms.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    // A request that was read needs no such guessing: "first" and "ten" from
    // "a ten second clip of the first snow" name nothing worth finding.
    if (!intent && seen.size < 10 && words.length > 1) {
      await collect(words.flatMap((w) => [
        { search: w, sort: "trendingScore", direction: "-1", limit: "20", filter: "gguf" },
        { search: w, sort: "trendingScore", direction: "-1", limit: "15" },
      ]));
    }
    const named = intent?.terms?.length ? [...new Set([...words, ...intent.terms.flatMap((t) => t.split(" "))])] : words;
    const matches = (m) => named.filter((w) => m.id.toLowerCase().includes(w)).length;
    return [...seen.values()].sort((a, b) => matches(b) - matches(a)).map(summarize);
  }

  // Full details for one model, including file names and sizes.
  async function model(id, { token: own = "" } = {}) {
    // A gated repository answers only a token whose account accepted the
    // licence, so a person's own token takes precedence over the app's.
    const h = headers();
    if (own) h.Authorization = `Bearer ${own}`;
    const res = await fetchImpl(new URL(`/api/models/${id}?blobs=true`, base), { headers: h });
    if (res.status === 401 || res.status === 403) return { id, gatedBlocked: true };
    if (!res.ok) throw new Error(`Hugging Face replied HTTP ${res.status} for ${id}`);
    const m = await res.json();
    const files = (m.siblings ?? []).map((s) => ({ name: s.rfilename, gb: s.size ? s.size / 1024 ** 3 : null }));
    return { ...summarize(m), files: await withoutSpareShards(id, files, h), cardData: m.cardData ?? {} };
  }

  // A folder that carries the same weights twice, sharded two ways
  // (LTX-2.5's transformer comes in four parts and in eight, 38 GB each),
  // is loaded from the parts its index names; the other set is not
  // fetched. The index is small and read here, with the person's token
  // for a gated repository; when it cannot be read, every part stays.
  async function withoutSpareShards(id, files, h) {
    const groups = new Map();
    for (const f of files) {
      const m = /^((?:.*\/)?[^/]+)-\d{5}-of-(\d{5})\.safetensors$/.exec(f.name);
      if (m) (groups.get(m[1]) ?? groups.set(m[1], new Set()).get(m[1])).add(m[2]);
    }
    let out = files;
    for (const [stem, totals] of groups) {
      // Sharded two ways, or sharded beside a one-file copy of the same weights.
      if (totals.size < 2 && !files.some((f) => f.name === `${stem}.safetensors`)) continue;
      const index = `${stem}.safetensors.index.json`;
      if (!files.some((f) => f.name === index)) continue;
      const dir = stem.includes("/") ? stem.slice(0, stem.lastIndexOf("/") + 1) : "";
      let named;
      try {
        const res = await fetchImpl(new URL(`/${id}/resolve/main/${index}`, base), { headers: h });
        if (!res.ok) continue;
        named = new Set(Object.values((await res.json()).weight_map ?? {}).map((v) => `${dir}${v}`));
      } catch {
        continue;
      }
      if (!named.size) continue;
      // The spare parts, and a one-file copy of the same weights beside them.
      out = out.filter((f) => named.has(f.name) || !((f.name.startsWith(`${stem}-`) && /-\d{5}-of-\d{5}\.safetensors$/.test(f.name)) || f.name === `${stem}.safetensors`));
    }
    return out;
  }


  // The model card as the author wrote it (markdown), empty when there is none.
  async function card(id) {
    const res = await fetchImpl(new URL(`/${id}/raw/main/README.md`, base), { headers: headers() });
    if (!res.ok) return "";
    return res.text();
  }

  // The community discussions under a repository, newest first.
  async function discussions(id, limit = 30) {
    const res = await fetchImpl(new URL(`/api/models/${id}/discussions?limit=${limit}`, base), { headers: headers() });
    if (!res.ok) return [];
    const data = await res.json();
    return data.discussions ?? [];
  }

  // One discussion with its comments, as plain text snippets.
  async function discussion(id, num) {
    const res = await fetchImpl(new URL(`/api/models/${id}/discussions/${num}`, base), { headers: headers() });
    if (!res.ok) return null;
    const data = await res.json();
    const comments = (data.events ?? [])
      .filter((e) => e.type === "comment" && e.data?.latest?.raw)
      .map((e) => ({ author: e.author?.name ?? "", text: String(e.data.latest.raw).replace(/\s+/g, " ").trim().slice(0, 400) }));
    return { num: data.num, title: data.title, status: data.status, comments };
  }

  // Which of a repository's GGUF files hold a lookup table and nothing
  // else, by name: the first kilobyte of each file big enough to be one
  // says so. Asked biggest first, since a table dwarfs the parts beside it.
  async function tables(id, files, { token: own = "" } = {}) {
    const h = { ...headers(), ...(own ? { Authorization: `Bearer ${own}` } : {}), Range: "bytes=0-1023" };
    const big = files.filter((f) => /\.gguf$/i.test(f.name) && (f.gb ?? 0) >= TABLE_MIN_GB).sort((a, b) => b.gb - a.gb).slice(0, 24);
    const found = await Promise.all(big.map(async (f) => {
      try {
        const res = await fetchImpl(new URL(`/${id}/resolve/main/${f.name}`, base), { headers: h });
        // Only a piece is wanted: a server sending the whole file is hung up on.
        if (res.status !== 206) return void res.body?.cancel().catch(() => {});
        return tableOnly(Buffer.from(await res.arrayBuffer())) ? f.name : null;
      } catch {
        return null;
      }
    }));
    return found.filter(Boolean);
  }

  return { scan, search, model, list, card, discussions, discussion, tables };
}

// The slice of a Hub model record the app shows and reasons about.
export function summarize(m) {
  const { categories, runner, gguf, adult } = categorize(m);
  return {
    adult,
    fast: categories.includes("images") && /turbo|lightning|lcm|hyper/i.test(m.id),
    id: m.id,
    name: m.id.split("/").pop(),
    author: m.id.split("/")[0],
    pipeline: m.pipeline_tag ?? null,
    library: m.library_name ?? null,
    downloads: m.downloads ?? 0,
    likes: m.likes ?? 0,
    createdAt: m.createdAt ?? null,
    gated: Boolean(m.gated),
    tags: (m.tags ?? []).filter((t) => !t.includes(":")).slice(0, 12),
    // An add-on's card names the model it was made for and the words that call it up.
    baseModel: m.cardData?.base_model ? [].concat(m.cardData.base_model).map(String) : null,
    triggerPrompt: typeof m.cardData?.instance_prompt === "string" ? m.cardData.instance_prompt.trim().slice(0, 2000) : null,
    categories,
    runner,
    gguf,
    summary: describe(m, categories),
    url: `https://huggingface.co/${m.id}`,
  };
}

// A GGUF published in numbered parts (name-00001-of-00005.gguf), as
// llama.cpp splits a model too big for one file. The parts load as one
// model from the first; Ollama cannot fetch them from Hugging Face.
export const SPLIT_RE = /-(\d{5})-of-(\d{5})\.gguf$/i;

// A lookup table published as a GGUF of its own: llama.cpp's per-layer
// token embedding, which DeepSeek V4.1 calls its Engram table. It is over
// a hundred gigabytes, and llama.cpp reads it from the disk a few rows a
// token, so it takes room on the disk and none on the card.
const TABLE_TENSOR = "per_layer_token_embd.weight";
const TABLE_MIN_GB = 40;

// Whether the start of a GGUF file is that of one holding the table and
// nothing else: one tensor, of that name.
export function tableOnly(head) {
  if (head.length < 24 || head.toString("latin1", 0, 4) !== "GGUF") return false;
  return head.readBigUInt64LE(8) === 1n && head.includes(TABLE_TENSOR);
}

// Marks the lookup tables among a chat model's files. Asked of the hub
// once and kept with the model: a repository with no numbered parts has
// none, and is not asked.
export async function markTables(hub, model, token = "") {
  if (model.tables !== undefined) return;
  const files = model.files ?? [];
  model.tables = files.some((f) => SPLIT_RE.test(f.name)) ? await hub.tables(model.id, files, { token }).catch(() => []) : [];
  for (const f of files) if (model.tables.includes(f.name)) f.table = true;
}

// The whole sets among a repository's files, each as one choice named by
// its first part: every part's path in order, and their size together. A
// set with a part missing is left out, but for one: the last part of a
// set may be a lookup table the repository keeps under a name of its own,
// shared by every build (`table`, a file marked as one), which the
// machine puts in that part's place. `tableGb` is how much of the set is
// table, wherever it lies.
export function splitSets(files) {
  const sets = new Map();
  for (const f of files) {
    const m = SPLIT_RE.exec(f.name);
    if (!m) continue;
    const key = `${f.name.slice(0, m.index)}|${m[2]}`;
    if (!sets.has(key)) sets.set(key, { total: Number(m[2]), parts: [] });
    sets.get(key).parts.push({ n: Number(m[1]), name: f.name, gb: f.gb ?? 0, table: Boolean(f.table) });
  }
  const apart = files.filter((f) => f.table && !SPLIT_RE.test(f.name));
  const dir = (name) => name.slice(0, name.lastIndexOf("/") + 1);
  const out = [];
  for (const set of sets.values()) {
    const parts = set.parts.sort((a, b) => a.n - b.n);
    if (parts.some((p, i) => p.n !== i + 1)) continue;
    const table = parts.length === set.total - 1 ? apart.find((f) => dir(f.name) === dir(parts[0].name)) ?? apart[0] : null;
    if (parts.length !== set.total && !table) continue;
    const tableGb = (table?.gb ?? 0) + parts.reduce((t, p) => t + (p.table ? p.gb : 0), 0);
    out.push({ name: parts[0].name, split: true, parts: parts.map((p) => p.name), ...(table ? { table: table.name } : {}), ...(tableGb ? { tableGb } : {}), gb: parts.reduce((t, p) => t + p.gb, 0) + (table?.gb ?? 0) || null });
  }
  return out;
}

// Picks the file to download for a model on a given runner. Text models on
// Ollama want one GGUF around 4-bit; the smallest file that is still a
// sensible quantization wins. Images and speech have their own rules.
export function chooseFile(files, runnerId) {
  if (runnerId === "ollama" || runnerId === "sd") {
    // A draft module for speculative decoding (DeepSeek's DSpark) is a
    // GGUF beside the model, not a model: it answers nothing by itself.
    const draft = (f) => runnerId === "ollama" && /^dspark[-_.]/i.test(f.name.split("/").pop());
    // Nor is a LoRA adapter published as a GGUF beside the model it edits.
    const adapter = (f) => runnerId === "ollama" && /(^|[\/._-])lora([\/._-]|$)/i.test(f.name);
    const all = files.filter((f) => /\.gguf$/i.test(f.name) && !/mmproj/i.test(f.name) && !draft(f) && !adapter(f) && (runnerId !== "sd" || (f.gb ?? 1) >= 0.8));
    // A chat model too big for one file comes as numbered parts that load
    // together: each whole set stands as one choice, after the single files.
    // A lookup table in a file of its own is the last part of such a set, never a model.
    const ggufs = runnerId === "ollama" ? [...all.filter((f) => !SPLIT_RE.test(f.name) && !f.table), ...splitSets(all)] : all;
    // Chat models are fine around 4 bits. Image models lose detail below 8.
    const preferred = runnerId === "sd" ? ["Q8_0", "F16", "f16", "Q5_0", "Q4_0"] : ["Q4_K_M", "Q4_K_S", "Q4_0", "Q4_K_XL", "Q5_K_M", "IQ4_XS", "Q8_0", "F16", "f16"];
    for (const q of preferred) {
      const hit = ggufs.find((f) => f.name.includes(q));
      if (hit) return hit;
    }
    if (ggufs.length) return ggufs.sort((a, b) => (a.gb ?? 0) - (b.gb ?? 0))[0];
    if (runnerId === "sd") {
      // A checkpoint with the encoders and decoder inside is never small:
      // 2 GB for SD 1.5 in half precision, 6.5 GB for SDXL. Anything under
      // that at the top level is an add-on (a LoRA, an embedding, a hands
      // fix) and would only fail to load.
      const single = files.filter((f) => /\.safetensors$/i.test(f.name) && !f.name.includes("/") && !/lora|vae|refiner|embedding|fix|lycoris/i.test(f.name) && (f.gb ?? 0) >= 1.5);
      const named = single.filter((f) => /^(model|checkpoint|sd|v\d)/i.test(f.name));
      const pool = named.length ? named : single;
      return pool.sort((a, b) => (a.gb ?? 0) - (b.gb ?? 0))[0] ?? diffusersFolder(files);
    }
    return null;
  }

  if (runnerId === "whisper") {
    const bins = files.filter((f) => /^ggml-.*\.bin$/.test(f.name));
    return bins.find((f) => f.name === "ggml-base.en.bin") ?? bins.find((f) => f.name === "ggml-base.bin") ?? bins[0] ?? null;
  }
  return null;
}

// A repository in the diffusers folder layout (unet/, vae/, text_encoder/,
// text_encoder_2/) loads in stable-diffusion.cpp as a folder, as long as the
// four weight files sit under their plain names. The half-precision variant
// is taken when the repository has one; it is the same model at half the size.
export function diffusersFolder(files) {
  const want = [
    ["unet/diffusion_pytorch_model", true],
    ["vae/diffusion_pytorch_model", false],
    ["text_encoder/model", false],
    ["text_encoder_2/model", false],
  ];
  const parts = [];
  for (const [base, required] of want) {
    const fp16 = files.find((f) => f.name === `${base}.fp16.safetensors`);
    const full = files.find((f) => f.name === `${base}.safetensors`);
    const pick = fp16 ?? full;
    if (!pick) {
      if (required) return null;
      continue;
    }
    parts.push({ from: pick.name, to: `${base}.safetensors`, gb: pick.gb ?? 0 });
  }
  if (!parts.some((p) => p.to.startsWith("text_encoder/"))) return null;
  return { name: "diffusers folder", folder: true, xl: parts.some((p) => p.to.startsWith("text_encoder_2/")), parts, gb: parts.reduce((t, p) => t + p.gb, 0) || null };
}

// The files to fetch for a model the diffusers library loads from its
// folder: the index, every component's config and weights, tokenizers and
// the scheduler. Pictures, cards and duplicate formats stay behind: where
// a component has a half-precision variant next to the full one, only the
// variant is taken (saved under the plain name, which is what loads); where
// safetensors exist, .bin and .ckpt copies are left.
export function repoFiles(files) {
  const names = new Set(files.map((f) => f.name));
  if (!names.has("model_index.json")) return null;
  const keep = [];
  // MiniMax-H3's reference-to-video partition: fetched apart, by choice,
  // for clips made from reference pictures.
  const reference = [];
  let gb = 0;
  const skipName = /\.(md|png|jpg|jpeg|gif|webp|mp4|py|ipynb|gitattributes|msgpack|h5|onnx|pt|pth|ckpt)$/i;
  for (const f of files) {
    const name = f.name;
    if (name.startsWith(".") || skipName.test(name)) continue;
    const dir = name.includes("/") ? name.split("/")[0] : "";
    // A tokenizer's merges.txt is part of the model; a .txt at the top is notes.
    if (/\.txt$/i.test(name) && !dir) continue;
    if (/^(images?|assets?|examples?|samples?|demo|docs?|scripts?|notebooks?|tests?)$/i.test(dir)) continue;
    // The index names components one folder deep. Anything deeper is a
    // second copy of the model for another use (a variant, a source
    // checkpoint) and is not what loads.
    if (name.split("/").length > 2) continue;
    // MiniMax-H3 carries a second transformer partition for its
    // reference-to-video workflow, as big as the first; the try box makes
    // clips from words or a picture, so that one stays behind. LTX-2.5
    // ships its full transformer beside the distilled one the pipeline
    // loads, a prompt-enhancing Gemma the app has Claude for, and the
    // upsamplers and diffusion decoder of its two-stage workflows, none of
    // which the pipeline in model_index.json names.
    if (dir === "transformer_ref") {
      reference.push({ from: name, to: name, gb: f.gb ?? 0 });
      continue;
    }
    if (/^(transformer_full|prompt_enhancer|latent_upsampler|temporal_latent_upsampler|diffusion_decoder)$/.test(dir)) continue;
    // Single-file checkpoints at the top level are the same model again.
    if (!dir && /\.(safetensors|bin|gguf)$/i.test(name)) continue;
    if (/\.bin$/i.test(name) && [...names].some((n) => n.startsWith(`${dir}/`) && /\.safetensors$/i.test(n))) continue;
    if (/\.safetensors$/i.test(name) && /\.(fp16|bf16)\.safetensors$/i.test(name) === false) {
      // The full-precision copy of a component that also has a half one.
      const half = [".fp16.safetensors", ".bf16.safetensors"].map((x) => name.replace(/\.safetensors$/i, x)).find((x) => names.has(x));
      if (half) continue;
    }
    keep.push({ from: name, to: name.replace(/\.(fp16|bf16)\.safetensors$/i, ".safetensors"), gb: f.gb ?? 0 });
    gb += f.gb ?? 0;
  }
  // The variant is saved under the plain name; two files cannot land on one path.
  const seen = new Set();
  const list = keep.filter((f) => (seen.has(f.to) ? false : seen.add(f.to)));
  // A modular pipeline (MiniMax-H3) is loaded whole in full precision, its
  // models taking turns on the card when they do not all fit at once.
  return { name: "diffusers folder", repo: true, files: list, gb: gb || null, modular: names.has("modular_model_index.json"), ...(reference.length ? { reference: { files: reference, gb: reference.reduce((a, f) => a + (f.gb || 0), 0) } } : {}) };
}

// The quantization suffix Ollama wants after `hf.co/user/repo:`.
export function quantTag(fileName) {
  const m = /[-.]((?:I?Q\d[_A-Z0-9]*)|F16|BF16|f16|bf16)\.gguf$/i.exec(String(fileName).replace(SPLIT_RE, ".gguf"));
  return m ? m[1] : null;
}

// A repository's name on the Hub: owner/name.
export const MODEL_ID_RE = /^[\w.-]+\/[\w.-]+$/;

// The scan as last written to disk, or only when it was made and how much is in it.
export function readScan(file, { meta = false } = {}) {
  if (!fs.existsSync(file)) return null;
  try {
    const scan = JSON.parse(fs.readFileSync(file, "utf8"));
    return meta ? { at: scan.at, count: scan.models.length, newCount: scan.models.filter((m) => m.isNew).length } : scan;
  } catch {
    return null;
  }
}
