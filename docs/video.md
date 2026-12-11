# Clips and LoRAs

How the rented machine makes video: the clip window, scenes laid out as shots, what makes a clip faster, and LoRAs.

## Less on the screen, and words that fit the clip

- Steps: one on show at a time (the first not done); the rest wait,
  hidden, behind "Then N more steps"; done steps shrink to a line. An
  optional step (MiniMax-H3's reference part) is offered where it is used,
  the clip window's "Add it", and shows in the list only while it runs.
- Kept results: this browser tab's session (sessionStorage
  `hfSessionStart`, kept over a reload) is on show; earlier ones fold under
  "Earlier sessions", drawn only when opened.
- The clip window has two tabs, Short clip and Scene. Inside a scene:
  Claude lays out the shots, or the words go in pieces (the old long clip;
  the only way when there is no Anthropic key). The level texts, length
  help, avoid, queue and save lines are a few words each; the level
  explanation waits behind "What the levels change". Strength says what it
  is: the LoRA's scale, 1 as trained.
- Pacing: every clip request to Claude (scene, expansion at High, Suggest,
  continue, remake, fix) carries the clip's length and a budget of about
  one distinct action every three seconds (`actionBudget`), since the model
  stops when its frames run out and action written past that is never
  made. A scene that cannot fit the events names the rest in its Note. A
  shot shortened by hand in the preview says "Written for N s" and offers
  Fit, which asks Claude (mode `fit`) to keep the actions that fit and name
  the ones dropped.

## The shot preview as cards, with a line to Claude

Claude's shots for a scene were on show before anything ran, with a
LoRA row per shot, but a long clip at High went another way: the better
description came as one text, then cut into equal pieces unseen. Now a
long clip at High (`item.expand` with `pieces > 1`, Claude at hand, not
a reply or a continuation) is turned into a scene of the same length on
its way through `withExpansion`, so Claude's better description comes as
the shots it would make, all shown together.

The preview is cards: a head line (Shot N, the length, Remove), the
words, the LoRAs folded behind one line that says what is on ("Add a
LoRA" or "LoRAs: Motion 0.70"; the rows inside tick and set strength as
before, with Fit the words to the LoRAs), and a line to Claude ("Ask
Claude to change this shot"). Under the list, one line for all the shots.
Claude's modes in src/review.js: `revise` (one shot: Description and
Changed lines; the shot's ticked LoRAs go along with how their creators
prompt for them) and `revise-all` (every shot back as Shot lines, then a
Changed line; the rows are rebuilt and each row's LoRAs kept by place).
What Claude changed is said in one line under the shot or the list. The
rows go to the machine as they stand, unreviewed, as before.

Each shot has its own avoid list as well (2026-10-22, later). The scene
mode asks Claude for an "Avoid:" line under every Shot line: the few
things the model is likeliest to slip into that shot (the movement cut
before it, an extra person, a change of clothes or light between shots,
a camera move), or the word nothing; the request's own avoid list is
said to go with every shot and is not repeated. `parseShots` attaches
the line to the shot before it (`negative`, "nothing" as empty). Each
card shows it in an Avoid field under the words; `revise` takes the
shot's list in and gives it back revised (an Avoid line between
Description and Changed), `revise-all` the same per shot, and Fit the
words to the LoRAs sends the shot's own list rather than the request's.
A shot goes to the machine with `joinAvoid(item.negative, shot.negative)`:
the request's list (the typed one, or the family's standard list above
Low), then the shot's, each phrase once. The lists are kept with the
preview (`pending.got.shots`), with the queued item (`item.shots`) and
with the made clip (each piece's `negative` is the joined list), so a
fix re-makes a shot with the list it had. Page only: a reload.

## Everything in a window survives leaving it

A model's window is drawn afresh each time it opens, so anything kept only
in its DOM was lost. Kept now, and drawn back as it stood (a job still
running goes on drawing into whichever window is open):

- Chat: Claude's code check and hand-off finish on each answer (`m.code`,
  with the text so far and the phase), Improve or check (`m.improve`,
  with "Use this as the answer"), the hand-off split (`m.handoff`), a
  reply still streaming with its thinking, the progress row, the words
  being typed (`chat.draft`). Finished work is saved with the
  conversation; work cut off by a reload says so.
- Clips and pictures (per model, in `state.runs[repo]`): each card's reply
  box (open, words, mode, last line), the fix plan with its ticks, words
  and carry (`fixPlans`), the scene preview and its edits
  (`scenePending`, handed to the window on show if it was reopened while
  Claude worked), Claude's suggestion, and the prompt and avoid words.

## Skipped passes, faster cards, and LoRAs per shot

_Machine image 26 and later._

Skipped passes. MiniMax-H3 is guidance-distilled: one forward pass a
step, no unconditional pass, so `cfg` does nothing there and the only
levers are steps, canvas and frames. "Skip passes that barely change"
under the quality levels (per model, kept in this browser as
`fastPasses:<repo>`) sends `cache: 0.1` with the job; the agent passes it
to the worker, whose `pass_skipping(pipe, threshold)` turns on diffusers'
first-block cache (TeaCache's idea: run the first block, compare its
change with the pass before, and when within the threshold reuse the
rest of the last full pass) on the denoiser for that one generation and
takes it off afterwards. MiniMax-H3's blocks are not in the library's
block registry, so the worker registers them (one tensor in, the same
back), and its denoising loop opens no cache context, so the worker
wraps the denoiser's forward in one. The page guesses 0.65 of the time;
the real ratio is untested on hardware (expect 1.3 to 2 times on clips,
less on short ones). Checked on the tiny transformer in
test/minimax_cache_check.py: threshold 0 changes nothing, 0.1 skips some
passes and stays within cosine 0.98, the hooks are gone afterwards.
Machines before image 26 ignore `cache` (the page says so).

Faster cards. Every card in the rent options carries `speed` (src/speed.js
`gpuSpeed`, an L40S as 1: H100 2.8, H200 3.2, B200 4.2, RTX 5090 2.1,
A100 1.6, RTX 4090 1.5, A40 0.7). The model window's rent offer names
up to three cards at least as big as the pick and a third or more faster,
with the cost per clip next to the pick's (price up over time down).

LoRAs per shot. A scene's shot rows each list the LoRAs on the machine
with a tick and a strength, starting from the model's ticks; a shot's
choice goes with its piece (`shot.loras` → `item.shotLoras` →
`loraJobPart(t, own)`), is kept on the entry (`loras`) so a fix remakes
the shot with the same, and "Fit the words to the LoRAs" sends that
shot's words with its ticked LoRAs through the suggest mode, takes the
Description and the Strength lines, and notes why. Every shot still
starts from the last frame of the one before.

## fp8 weights, compiled blocks, and files for a chat model

_Machine image 27 and later._

Two more speed switches under the quality levels of a video model on a
rented machine, next to "Skip passes that barely change", each per model
and kept in this browser (`fp8Weights:<repo>`, `compiledBlocks:<repo>`),
each sent with the job as a plain `fp8: true` or `compile: true`. The
agent (27) passes both to the worker's load: fp8 is part of the load key,
so changing it loads the model again; the compiled blocks are set or
unset on the loaded model without a reload.

fp8 weights. `fp8_weights(pipe)` quantises the linear layers of the
denoiser's `transformer_blocks` with torchao's
`Float8DynamicActivationFloat8WeightConfig` (per row), weights and
activations both, so the passes' matrix products run on the card's fp8
units: about twice the bf16 rate on paper, and the blocks take half the
memory (MiniMax-H3's 62 GB transformer becomes about 31). It needs a card
of compute capability 8.9 or more (Ada: L4, L40, L40S, RTX 4090; Hopper:
H100, H200; Blackwell: RTX 5090, B200, B300; not the A100, A40, A6000 or
3090) and the torchao library, which the image installs from 27. The
worker's check reports `fp8` and `fp8Why`; the agent's `/health` carries
`fp8`, the site puts it on the rental as `fp8`, and the page disables the
switch with the card's name when it is false. When the quantisation
cannot be done the worker says why in the load note and goes on in bf16.
LoRAs load on the fp8 blocks through peft as before; the worker casts
peft's small matrices back to the working precision, since peft would
cast them to the base weight's fp8. Only the first part is checked
locally: torchao refuses fp8 on a machine without the units and the
worker says so plainly (test/minimax_fast_check.py). The speed, the
memory and the LoRA path on fp8 blocks are untested on hardware; the
page guesses 0.75 of the time.

First run on hardware (2026-10-22, H200 NVL 141 GB, MiniMax-H3 134 GB,
image 29): the model loaded in "turns" mode (its parts take turns on the
card through diffusers' ComponentsManager), fp8 quantised 350 layers
"(0.0 GB less in memory)" because the weights sat in the machine's
memory at the time, and every clip then failed at the first move of a
block onto the card: `RuntimeError: Attempted to set the storage of a
tensor on device "cuda:0" to a storage on different device "cpu"` out of
torchao's aliasing hook under `module.to(cuda)`. torchao's fp8 tensors
cannot be moved between devices, so fp8 is for a model that stays on the
card. Image 30: `fp8_allowed(mode)` in the worker refuses fp8 in the
turns, offload, staged and cpu modes with the reason in the load note
and the job's progress, and allows it in gpu, two-cards and multi-gpu;
the two-card path is still unverified. A machine on image 29 with the
fp8 switch on fails every clip of a model held in turns: turn the switch
off, or replace the machine. The same report showed "Python ?, torch ?"
and "peft none": the agent's startup check kept only `ok`, `gpu` and
`vramGb` of what the worker's `--check` printed, so the versions (and
`fp8`, which the page's switch goes by) never reached the report or
`/health`; image 30 keeps every field. AGENT_VERSION is 30, so machines
on 29 and before are told to be replaced.

Next clip on image 30, fp8 off, a long scene: every shot failed with
`TypeError: MiniMaxH3Transformer3DModel.forward() missing 5 required
positional arguments: 'token_tags', 'position_ids', 'video_indices',
'audio_indices', and 'text_indices'`, the call going through the
worker's `forward_in_context` (pass skipping), accelerate's offload hook
and diffusers' peft wrapper. diffusers 0.41's MiniMax-H3 denoise block
builds its layout kwargs from `inspect.signature(transformer.forward)`,
and the pass-skipping wrapper, a bare `(*args, **kwargs)`, hid every
parameter, so those five were never passed. Image 31 wraps it with
`functools.wraps(original_forward)`, which `inspect.signature` follows
to the real forward (test/minimax_fast_check.py asserts it). On image
30 and before, turn "Skip passes that barely change" off for MiniMax-H3
or replace the machine. AGENT_VERSION is 31.

Compiled blocks. `want_compiled(pipe, on)` gives each block of
`transformer_blocks` a `torch.compile`d forward of its own (and takes
them off again); as the blocks share one code, the compiler does the
work once, at the first pass, which is why the first clip after a start
waits a minute or two, and again after a LoRA change (peft swaps the
linear layers under the compiled forwards, so the compiler runs once
more; the dynamo cache limit is raised to 64 for it). Pass skipping
installs its hooks over the compiled forwards and hands them back when
it is removed. Checked locally on the tiny transformer: compiled blocks
match plain to 1e-4, skipping still skips 6 of 12 passes on top of them,
and setting them back restores the plain forwards. The gain is untested
on hardware; the page guesses 0.85 of the time. Both switches can be on
together with skipping; the page multiplies the guesses.

Files for a chat model. "Attach files" and "Attach a folder" under the
chat box take code and text files (a folder's node_modules, .git, build
output, dotfiles and binary files left out; at most 60 files, 400 KB
each, 600 KB together); they show as chips with a token estimate (a
warning past 24,000) until the message goes. The message to Ollama puts
each file under `### name` in a fenced block, the person's words after
them; the bubble shows the words with the files folded under, and the
files travel with the conversation so follow-up questions still have
them (`m.files` on the user message, `withFiles()` when the history is
sent). Ollama's usual window of 4096 tokens would silently cut the start
of a long request, so `contextFor()` sets `num_ctx` in steps of 4096 to
hold the conversation and the answer's room (up to 131072) whenever the
usual window would not; the hosted proxy on the machine and `/api/chat`
already pass `num_ctx` through. When the browser's store will not hold
the files' text the conversation is saved with their names alone.

## LoRAs and fine-tunes for video models

_Machine image 25 and later._

Every video model on the GPU has an optional "LoRAs and fine-tunes" fold
under its prompt. "Look for LoRAs" asks Hugging Face for repositories that
name the model as their base (`base_model:adapter:` and
`base_model:finetune:`) and Civitai for models filed under its base there
(`CIVITAI_BASES` in src/loras.js; "MiniMax H3" so far), safe-for-work
listings only. One is added to the machine with the existing pull-addon
step; a Civitai file comes from its download address
(`civitai.com/api/download/models/…`, the only form the agent fetches
from there) with the person's Civitai key (Settings, Hugging Face and
Civitai, `CIVITAI_TOKEN`), stored as `civitai/<model id>/v<version>_f<file>.
safetensors`. Civitai lets only signed-in accounts download, LoRAs too.

Ticked LoRAs (up to four, each with a strength) and a chosen fine-tune go
with each clip (`loras`, `finetune` on the agent's /jobs) and become the
worker's adapters; what is added and ticked is kept in this browser per
model (`loras:<repo>`), so the window reads the same when opened again. A
LoRA's trigger words lead the description. A machine before image 25 is
told to be replaced rather than make the clip without them.

- LoRAs for MiniMax-H3 come in three spellings: ComfyUI's
  (`diffusion_model.blocks.N.attn.qkv_proj.lora_A`), the same with an
  `.alpha` per module, and Kohya's (`lora_unet_blocks_N_attn_qkv_proj.
  lora_down`). The worker renames them, splits the fused projection, folds
  alpha / rank into B, and swaps the feed-forward's halves: ComfyUI keeps
  `fc1` as [gate | up] and the library as [up | gate] (checked against the
  published weights). Before image 25 that swap was missing, so a LoRA's
  feed-forward part went to the wrong half (the orbit LoRA included).
- A fine-tune (DaSiWa's MiniMax-H3 and the other Civitai checkpoints filed
  under MiniMax H3) is a whole transformer in ComfyUI's layout.
  gpu/comfy_minimax.py builds the library's transformer from the base's
  config and reads the file in: query, key and value split, the halves
  swapped, 8-bit weights turned back (integers times row scale, then the
  ConvRot rotation: a normalised Hadamard over groups of 256, its own
  inverse; checked on Comfy-Org's int8 file against its bf16 twin, cosine
  0.9999), fp8 with its scale, and the curve form (ComfyUI's pruned
  MiniMax-H3): the time embedder replaced by the 1025-row table read at t
  in [0, 1] and narrow AdaLN projections with no activation. The base's
  own 67 GB transformer is never read; DaSiWa's comes to about 39 GB at
  bf16. 4-bit packs, GGUF and several-head distilled files are refused
  with the reason.
- Checked on a tiny transformer with the real library
  (test/comfy_minimax_check.py, test/minimax_lora_check.py, run by
  test/comfy-minimax.test.js when `HF_TEST_PYTHON` names a Python with
  torch, diffusers, peft and safetensors).

Links and adult listings (2026-10-20): a link pasted under the finder is
read as one item (`/api/loras/link`, `parseLink`): a PromptHero model page
(`prompthero.com/ai-models/<name>-<number>-download`, a copy of the Civitai
model with that number), a Civitai page (civitai.com, .red or .green; the
version a `modelVersionId` names, else the newest) or a Hugging Face
repository. One made for another base model is refused with the reason.
"Include 18+ results" (off unless ticked, kept in this browser as
`lorasAdult`) asks Civitai with `nsfw=true`; adult items carry an 18+ mark
and are confirmed once before the download, as adult models are elsewhere
on the site.

The creator's settings (2026-10-20): every LoRA and fine-tune, added or
just found, has a "Creator's settings" button that reads how its creator
got the clips that show it off (`/api/loras/recipe`, `recipe()` in
src/loras.js). For a Civitai model it is the version on the machine
(`/api/v1/model-versions/<id>`: the notes, the trigger words, the showcase
clips with the prompt each was made from and, where the upload kept them,
its steps, guidance, sampler and ComfyUI workflow, walked for this LoRA's
own strength, the other LoRAs beside it, the checkpoint under it and the
canvas), ranked by the reactions on the creator's own posts
(`/api/v1/images?modelVersionId=&username=`; the public images listing
carries no prompts, the version does). For a Hugging Face repository it is
the model card: `instance_prompt`, the widget's examples with their clips,
a settings table read as "setting: value" lines, the prompt in a text
block, and the sentences with advice in them. The strength the creator
names ("I recommend using strength 0.7", "0.5 - 0.9 strength") is found
in the notes, else the showcase's own. Adult showcase clips are shown only
with "Include 18+ results" on.

From the panel: "Set 0.7" moves the strength slider; "Use this prompt"
puts a showcase prompt in the description box to reshape; "Make clips
with it at these" keeps the showcase's steps and guidance on the LoRA
(`settings` on its book entry, shown as a pill on its row), and while it
is ticked the clip's steps and guidance follow them in place of the
quality setting's (`loraSettings` in `chosen()`; the estimate says so and
such a clip does not teach the time guess). A turbo LoRA needs that: its
few steps at guidance 1. "Ask Claude how to prompt with it" sends the
notes, trigger words and up to four showcase prompts with their settings
through `/api/review` (`kind: "prompt", mode: "lora"`) for Strength,
Prompt, Settings, Pairs with and Avoid lines. Nothing in the panel needs
Claude; it is read off the page.

Fitting the person's own words to a LoRA (2026-10-20): with LoRAs ticked,
the suggest button under the description reads "Ask Claude to fit it to
<LoRA>". The suggestion request (`mode: "suggest"`) and the expansion at
send time (`mode: "expand"`) carry `loras`: each ticked LoRA with its
current strength, the creator's recommended strength, trigger words,
notes, settings and up to three showcase prompts (`loraContext` on the
page, `loraMaterial` in src/review.js). Claude writes the description in
the showcase prompts' shape with the person's subject, action and setting
kept (the showcase wins on style, the person on content), and the
suggestion adds "Strength: <name> = <number>" per LoRA and "Settings: N
steps, guidance X" or "as they are". The suggestion box shows the
description, the strength change and the settings; "Use it" puts the
words in the box, moves the LoRA's slider and keeps the settings on its
row, so the next clip goes out that way. A starting picture goes along as
before, so "show this man eating an apple" with a picture keeps the man
as he is.

Not yet verified on hardware: DaSiWa loading and its clips, Civitai
downloads with a real key, any Civitai LoRA, several LoRAs at once, a
turbo LoRA at its borrowed steps and guidance.

## 4K clips on LTX-2

_Machine image 36 and later. Not yet run on hardware._

LTX-2 has a fourth quality level, 4K, beside Low, Medium and High: a canvas
of 3840 by 2176 (the 32-pixel grain nearest 2160), the words expanded as at
High. Lightricks publishes the model as drawing up to 4K; no clip has been
made at this size on a machine HuggingFound rented, so whether it fits, how
long it takes and how it looks are all unknown.

- The agent took a side of 2048 at most and fell back to 1024 above it. From
  version 36 a diffusers model may ask for 3840. A machine on an older image
  has the level greyed out in the model's window.
- The level is offered on cards of 141 GB and more (`minGb` on the level in
  `src/plans.js`) and greyed out on smaller ones. That floor is a guess: the
  canvas is about nine times 720p's, and a first 720p clip from a picture
  once ran a 141 GB card out before the parts took turns on it.
- The time guess scales with the canvas, so expect about nine times a 720p
  clip of the same length. A clip that runs out of memory is remembered in
  the browser as for any other level, and a shorter one is suggested.

To check on hardware: a 2-second and a 5-second clip on a 141 GB card, the
peak memory in each, the time against the guess, and whether the picture
holds together or tiles show in the decode.
