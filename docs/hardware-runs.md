# What has run on hardware

What has actually run on a rented machine, so the same thing is not
tested twice, and what has not, so a first run is known to be one.

Verified (2026-10-15 to 17): MiniMax-H3 keyframe clips (fl2va) from
words and from a picture on 2×H200, including two-card placement; long
clips as pieces, joined; scenes from Claude's shots; fixes of one shot;
download stop-after; the still-there check refusing a busy machine;
LTX-2.5 download (36 files after the spare-shard trim), load with the
prompt enhancer absent, image-to-video reaching the transformer (ran out
of memory at 121 frames on one card with everything resident, image 15);
the disk quota error (-122) at 90 GB; the EUR-IS-4 host never starting a
container, twice; peft missing from the image (fixed, image 19).
The reference-part download refused with HTTP 400 on hardware (2026-10-18):
the agent takes a folder download only with `model_index.json` in its
list, and the step sent only `transformer_ref/*`. Fixed site-side: the
step now sends the index too (the agent skips it, already there), and the
stub agent enforces the same rule so the tests catch it.

Not yet verified: LTX-2.5 generating a clip (image 16's staging and
decode batching are the fix; a text-only 5 s at Low and then one from a
picture are the two tests); the MiniMax-H3 360 orbit LoRA end to end
(image 19 has peft); clips from reference pictures (ref2va, image 20);
the grown-disk size hint (image 21); the Machine report on a real
machine (image 21). When one of these runs, move it up and note the
date and the machine.
- Split chat models through llama.cpp (image 35): the image building
  with `llama-server` in it (the CUDA compile, its libraries resolving);
  DeepSeek V4 Flash 0731 `UD-Q4_K_XL` downloading as five parts, loading
  across two 141 GB cards and answering; how long the load takes and
  what window fits beside the weights; thinking arriving apart from the
  answer; the cards changing hands between llama-server, Ollama and the
  image engines.
- The speed switches of images 26 and 27: the real ratio from skipped
  passes; fp8 weights (the speed, the memory saved, and a LoRA loading on
  the fp8 blocks); the compiled blocks' gain and how long the first clip
  waits; and a long chat with files on a rented Ollama (the window set
  with `num_ctx` reloads the model once).
- A disk grown after the rent (image 21): the agent took its size from
  `HF_DISK_GB` once, so after a grow to 250 GB it still counted against
  160, reported 0 GB free, and the plan asked for ten more every time.
  Now every health call carries `?diskGb=` (the pod's mount size from the
  rent status, or the saved disk size from the site's probe), the agent
  keeps the last said size (`diskGbHint`) over the environment, and the
  plan's `diskRoom` always takes the rented size as the disk's size, with
  what is used from the machine's `diskUsedGb` (or its own total less free
  when those are plausible). Until a machine is on image 21, its own
  per-file room check still goes by the old size: a fresh machine rented
  with the disk it needs is the way round on image 20.
- Reference pictures and queued pictures (image 20). MiniMax-H3's ref2va
  workflow takes up to nine `MiniMaxH3ImageReference`s (people and things
  the clip is to show) and no keyframes; it runs on `transformer_ref`,
  the 62 GB partition the model's download leaves out. hf.js `repoFiles`
  lists that partition apart as `reference {files, gb}`; the folder plan
  adds an optional second step ("Download its reference-to-video part")
  and `tryWith.references` (true when the folder holds it, false when
  not) with `referenceGb`. The video box shows a "Reference pictures"
  multi-file input when the part is there, else a line with "Download it"
  (runs the optional step). Items carry `refFiles` and an `id`;
  `requestArgs` sends `references` (data URLs) and logs "From N reference
  pictures"; `submitJob` → agent `/jobs` (`references`, nine at most,
  validated like `init`) → worker: `load` takes `workflow` (the agent asks
  for "ref2va" when references come; the load key includes it, so the
  model is loaded again when switching), `load_modular(…, wanted_workflow)`
  refuses an unknown one, and `generate` builds the references, dropping a
  starting picture with a note. Results carry `refs`; captions say "from N
  reference pictures". Queue: pictures picked for queued requests are kept
  in the browser's database ("pictures" store, database version 2, by the
  item's id: start picture and references as blobs); `rememberQueue` saves
  them, the window restores them on open and drains, `ready()` waits for
  them, Remove and a finished result forget them. The queue line names the
  start picture and the count of references.
- Image 19: the image never had `peft`, which diffusers sets every LoRA
  through, so the orbit LoRA (and any SD LoRA) failed with
  ModuleNotFoundError on the machine. peft is in the Dockerfile and its
  import checked at build; `apply_transformer_lora` says plainly when it
  is missing; `AGENT_NEEDS["pull-lora"] = 19`, so a LoRA add-on's plan on
  an older machine asks for a replacement (IP-Adapters keep needing 4).
- Disk room (image 18): a MiniMax-H3 download died at file 30 with
  "Unknown system error -122" (EDQUOT: the pod's 90 GB volume is a quota
  on a larger pool). The agent's statfs of the models folder reports the
  pool (1.2 PB, 374 TB free), so the plan's room check passed. The rent
  now sends `HF_DISK_GB`; the agent's `diskSpace()` returns the quota
  (size from the env, used from a walk of its folders) when the pool it
  reads is more than twice that, `/health` adds `diskUsedGb`, and
  `outOfRoom(err)` maps EDQUOT/-122 beside ENOSPC to the "grow the disk"
  message. On the site, `withGpu` sums the models' sizes into
  `gpu.diskUsedGb`, and `diskRoom` sets aside a total more than twice the
  rented disk (an older agent) for the rented size less what is on it, so
  the plan offers "Grow the disk to 160 GB" before the download.
- LoRAs for MiniMax-H3 (image 17), for pablodawson/MiniMax-H3-360-Orbit-LoRA
  and its kind: categorize.js `videoLoraBase(model)` (a LoRA by name or
  tag whose tags or card name MiniMax-H3) lets such a repository through
  the "pieces of a model" rule as an image-family add-on for the diffusers
  runner; hf.js summaries carry `baseModel` and `triggerPrompt`
  (cardData.base_model / instance_prompt). plans.js `addonVariants(files,
  videoBase)` gives kind "video-lora" with the .safetensors weights (sample
  media left out); `addonPlan` takes as base only `<base>/model_index.json`
  on the rented GPU, returns a `video` spec (MiniMax's, from three seconds:
  the orbit LoRA was trained on 73 frames) and `tryWith {kind: "video",
  engine: "addon", addonKind: "video-lora", base, startPicture: "required"
  for first-last/orbit tags, lastPicture: "same", triggerPrompt, strength
  1}`. Page: the add-on box names the base ("Applied to MiniMax-H3"), the
  LoRA's words are filled into the prompt, a "Last picture" select (the
  same picture / none / another) sits under the starting picture, and the
  request goes to the base with `addon {kind: "lora", repo, file, scale}`
  and `lastInit`. Agent: `/jobs` takes `lastInit` like `init`. Worker:
  `apply_transformer_lora` renames ai-toolkit/ComfyUI keys
  (`diffusion_model.blocks.N.attn.qkv_proj|out_proj`, `mlp.fc1|fc2`,
  `token_refiner.blocks.N`) to the library's (`transformer_blocks.N.attn.
  to_q/to_k/to_v` with the fused projection split in three, `to_out.0`,
  `ff.net.0.proj`, `ff.net.2`, `token_refiner.refiner_blocks.N`), refuses
  a file naming modules the transformer lacks, and sets the adapter on the
  transformer (`load_lora_adapter` + `set_adapters`); `swap_loras` changes
  LoRAs on a loaded modular model without a reload; `last_image` goes to
  the fl2va workflow; with a LoRA on, the model's five-second floor is not
  enforced. Untested on hardware: the orbit LoRA end to end.
- LTX-2.5, fourth try (image 16): image 15 ran out of memory "while pass
  1" on a request from a starting picture: the worker's log showed the
  image-to-video pipeline failing in the transformer's feed-forward with
  138.6 GB allocated against 65 GB of weights, the rest unaccounted for.
  The worker now says on load what each component weighs and at which
  precision ("the model in memory: text_encoder 24.1 GB bfloat16, …"),
  puts the parts' weight, the memory in use and the peak into an
  out-of-memory message, and stages LTX-2 pipelines through the card with
  `enable_model_cpu_offload()` (mode "staged"; the image-to-video twin is
  staged too), so only the transformer stays resident during the passes.
  The image sets PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True.
- LTX-2.5, third try (image 15): the model loaded and the GPU ran out of
  memory generating a 121-frame clip at 768 by 512 on a 141 GB card with
  65 GB of weights. The traceback was lost with the machine; the numbers
  point at the video VAE decoding all 121 frames at once (its decoder's
  full-resolution activations run to tens of gigabytes), and diffusers
  leaves `use_framewise_decoding` off unless asked. The worker now sets
  `use_framewise_decoding` and `use_framewise_encoding` on any VAE that
  has them, beside `enable_tiling()`, and an out-of-memory failure names
  the stage it happened in ("while pass 3 of 8" / "while decoding the
  frames"), kept in `state["phase"]` from the step callback.
- LTX-2.5 on the machine, first try (2026-10-16): the load failed with
  "no file named model.safetensors … found in directory <the repo root>":
  a component the index names had no folder on the disk (the prompt
  enhancer, left on the Hub), and diffusers looks for such a component in
  the folder's root. Passing it as `None` to `from_pretrained` should
  skip it (`load_module` drops components passed as None); belt and
  braces, the worker now also marks absent components `[null, null]` in
  the on-disk model_index.json (a `model_index.json.hub` copy kept), says
  in the load note which components the index names, which are left on
  the Hub and which folders hold no weights, and refuses a folder without
  weights with "run the download again" (model components only: a
  scheduler, tokenizer, processor or feature extractor is configuration
  alone, which the first cut of the check got wrong; image 14). Image version 13. The repository
  also carries the transformer sharded two ways (four parts and eight, 38
  GB each) and the connectors as one file and as two parts: hf.js
  `withoutSpareShards` (in `hub.model`) reads each such folder's
  `*.safetensors.index.json` with the person's token and keeps the parts
  it names, dropping the spare sharding and the one-file copy (about 45
  GB less to fetch). runners.js `pollAgentTask`: the "machine restarted"
  detection used to throw inside its own try/catch and be swallowed, so a
  restarted agent (404 on the task) looked like a dropped line for five
  minutes and then was blamed on the connection; it is now told after
  three 404s as "the machine's agent restarted and no longer has this
  download's record; running the step again fetches whatever is missing
  from its disk".
- A pod RunPod lists as running whose container never comes up (a fresh
  host fetching the image, or a host not delivering) used to look like a
  machine that was merely slow: the proxy answers 404 on both ports, the
  bar says running, and a download waited ten minutes and said only "did
  not answer". The status now carries `containerUp` (the pod has a
  runtime) and `podNote` (RunPod's `lastStatusChange`, when given); the
  plan's step text and the download's log say "RunPod lists the machine as
  running, but no container has started on it" with RunPod's note and the
  data centre, every two minutes, and the ten-minute give-up names the way
  out (Replace the machine). `machineWait` in runners.js holds the ceiling,
  the note cadence, the status cadence and the poll, which tests shorten.
  The bar shows a warning with a Replace button once a running machine has
  gone ten minutes with nothing on it answering. Stub: `state.noContainer`
  leaves a running pod without a runtime and notes "Pulling image: 23%".
- LTX-2 and LTX-2.5 (Lightricks, gated: the LTX-2.x Community License
  accepted on the model page and a read token in Settings) are a video
  family of their own: `/ltx-2/i` in plans.js gives 24 fps, 2 to 10 s,
  8n + 1 frames, sound, cfg 3, levels 768×512 / 1280×704 at eight passes
  (the distilled schedule is fixed, so the levels differ by canvas and the
  High expansion), presets of 121 and 241 frames. The repository carries a
  modular index too, but model_index.json names the plain LTX2Pipeline,
  so the plan treats it as whole-on-card (`modular` false for LTX,
  recommended size gb × 1.15). hf.js `repoFiles` leaves `transformer_full`
  (110 GB), `prompt_enhancer` (Gemma, 10 GB), `latent_upsampler`,
  `temporal_latent_upsampler` and `diffusion_decoder` on the Hub, as it
  did MiniMax's `transformer_ref`, so the download is about 71 GB
  (distilled transformer 38, Gemma 4 text encoder 24, connectors 6, VAEs,
  vocoder, duration head). worker.py `load_folder` passes `None` for any
  component the index names whose folder was not fetched (the enhancer);
  `generate` detects an `LTX2*` pipeline: `fit_ltx_request` snaps the
  canvas to multiples of 32 (a starting picture's shape at the preset's
  area), frames to 8n + 1, passes `frame_rate`, and for a distilled
  transformer (LTX-2.5, or "distill" in the path) replaces the step count
  with `DISTILLED_SIGMA_VALUES` unguided and without a negative prompt;
  the soundtrack comes back as `result.audio` with the vocoder's
  `output_sampling_rate`; a starting picture goes through
  `LTX2ImageToVideoPipeline.from_pipe` (`ltx_twin`, made once; it needs
  PyAV, now in the image). categorize.js `describe` says "generates video
  clips from text or a picture, with sound" for video models. Image
  version 12 (diffusers ≥ 0.41, transformers ≥ 5.5, av).
- A clip made as pieces or shots (or any one of its pieces) is fixed shot
  by shot rather than made again whole: its reply box reads "Fix a shot"
  (the "change" mode routed to `fixClip`). Only the shots the complaint
  touches are made again, each from revised words with the seed it had and
  from the last frame of the shot before; the others are kept as they were
  (the newest kept piece for each index of the group), and all are joined
  again, with a reply caption ("piece 2 made again for it, the rest kept").
  Claude says which shots and writes their words (review mode "fix": the
  request, the shot list with lengths and words, and what is wrong go to
  it; it answers "Shot N: ..." lines for the shots to make again, "Carry:
  yes|no" for whether the shots after follow so the change carries
  through, and a "Why:" line); without a key, or when Claude names none,
  the shot is read from the reply ("in shot 2", "the second shot", "the
  last one", "at 0:12", "12 seconds in") and its words revised from it as
  a single clip's would be. The plan shows first under the clip: a tick
  per shot (ticking one with its old words still there puts the revised
  ones in; editing a row ticks it), the words, a carry tick, a total line
  with the time, then "Make the fix" (or add to the queue while busy) or
  Discard. The first shot made again starts from the photo the clip began
  from, kept with that shot (`startPicture`, the data URL the machine was
  sent); a clip from before that is made again from its words. The join
  (POST /jobs/join, image 11) takes `pieces`: each a job on the machine
  (`{id}`) or the clip itself sent up from the browser (`{video}`,
  base64, up to 400 MB a request), for pieces the machine swept (jobs
  live half an hour) or lost to a restart; the page probes each kept
  piece's job and sends up the ones not there. An older machine joins by
  job only; with a piece to send up, the page says so and the shots are
  kept one by one.
- A reply to a clip can continue it instead of changing it: the next clip
  starts from this one's last frame (the kept frame, or one read from the
  clip in the browser for older results) with the words for what happens
  next, written by Claude with a key and read from the reply otherwise, at
  the clip's own settings; it lands under the clip it continues.
- A reply's result lands right under the result it answers, with a caption
  saying so; every live card carries a caption (what was asked, the
  expansion, the settings). A result kept before its settings were kept
  with it has them read back from its caption for a reply.
- A result can be replied to, as to a person ("good, but I asked for two
  jump ropes and there is one"). The description is revised with the change
  in it, by Claude when a key is saved and from the words of the reply
  otherwise, and the same model is asked again with the same seed. A
  picture is painted over at a strength that fits the size of the change,
  so it costs that fraction of a fresh one and keeps the rest; a clip
  cannot be changed in place by the video models here, so it is made again
  whole, and the seed keeps the scene close. Every request carries a seed,
  which the machine reports with the result; a machine on an older image
  ignores it, and a reply there says the remake may differ more.
- A finished clip is fetched from the machine as bytes, apart from the
  status the page polls for; a machine on an older image sends it with the
  status, tens of megabytes at once, and the page waits for that patiently
  rather than taking a slow answer for a lost machine.
- At the day's spend cap with someone at the site (a touch within ten
  minutes), the stop is announced first: the bar says the machine stops in
  about ten minutes once nothing is being made, with a button that raises
  the cap by $25; nobody there, it stops at once, and never mid-request. A
  stopped machine may not start again if its host's card has been taken
  (RunPod pins a stopped disk to its host), so an announced stop is worth
  heading off when more work is coming.
- Nothing gives up on a request by the clock. The page follows a job for as
  long as the machine says it is at it (past twice the guess the log says
  so every ten minutes); "Give up on this" beside the log asks the machine
  to drop the job (POST /unload stops a worker in flight, the job fails with
  the reason, the next job starts a fresh worker). The agent's own limit is
  a silence, an hour with no answer and no step of progress, not a length.
  The site's idle check takes a machine it cannot reach for unknown, not
  idle, for half an hour. Before this, the page gave up at 30 minutes while
  the clip went on, and every retry queued behind it until a stop.
- A size that ran out of memory on the machine is remembered in the browser
  by model (the smallest load of frames by canvas that failed, and the
  largest that was made): the estimate line warns above it before asking,
  the failure says the longest clip at that quality that should fit, and Try
  again asks for that length. The worker runs with PyTorch's growing
  allocator segments, which avoids some of the fragmentation that fails a
  clip near the card's limit.
- A clip or picture that runs out of memory on the card fails with a plain
  message (fewer frames, a smaller picture, or a bigger card), and the
  machine's worker drops the model. The next job loads it again. A machine
  on an older image forgot to do so and answered "no model is loaded"; the
  page now resets such a machine, or restarts it in place through RunPod
  (same host, card and disk, about a minute), and asks again by itself.
- If the full machine image cannot be pulled (it is published as a GitHub
  package that has to be public), HuggingFound rents a plain Ollama machine
  instead: chat models work, image models stay on your computer, and the
  Settings card says so.
- The key and the machine's id are kept in HuggingFound's settings file on
  this computer, next to the other keys.
- MiniMax-H3 makes clips with sound, 5 to 15 seconds at 24 fps, on a
  canvas of multiples of 32; a request outside that is moved to the
  nearest size the model makes and the log says so. The machine loads only
  the half it uses (words or a first picture; 134 GB of the model's 196)
  and leaves the reference-to-video partition unloaded and undownloaded.
  On a card smaller than that the weights stay in the machine's memory and
  each model moves onto the card as its turn comes, the way the library
  runs it; a 141 GB card does this with little swapping.
