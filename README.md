# HuggingFound

[![Tests](https://github.com/hungateJoseph/huggingfound/actions/workflows/test.yml/badge.svg)](https://github.com/hungateJoseph/huggingfound/actions/workflows/test.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

Find open-source models on Hugging Face, see which ones your computer can run, and get them running in a few clicks: on your own machine, or on a GPU rented by the hour when the model is too big for it. Made for people who have heard about local models and would like to try one without learning the tooling first.

**Live at [huggingfound.com](https://huggingfound.com).** Three small models also run entirely in the browser on the [demo page](https://huggingfound.com/demo.html).

[![HuggingFound: find a free model, run it anywhere](public/og.png)](https://huggingfound.com)

## What it does

- **Search in plain words.** "Coding help", "brighten these photos" or "transcribe meetings" returns models ranked by how well they match, how capable they are, and what people who used them say.
- **Says what fits.** Every model shows whether it fits this computer's memory and roughly how fast it will run, before anything is downloaded.
- **Sets it up for you.** Pick a model and the app installs the runner, starts it and downloads the file, one confirmed step at a time, then opens a chat box, an image prompt or a transcription box on the same page.
- **Rents a GPU for the big ones.** With your own RunPod key it rents a machine by the hour, puts the model on it, and runs chat, pictures and video there from the page, with the price on show and the machine stopped when the work is done.
- **Checks the work.** Any answer or picture can be handed to Claude, with your own Anthropic key, to be checked or improved.

The full list is under [Everything it does](#everything-it-does).

Chat, coding, math and vision models run through [Ollama](https://ollama.com). Image models run through [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp). Speech models run through [whisper.cpp](https://github.com/ggerganov/whisper.cpp). All three are open source and run entirely on your machine.

## How it is built

Plain Node and plain browser JavaScript: no framework, no bundler and no build step. There are two runtime dependencies (Anthropic's SDK for the optional Claude features, and `web-push` for notifications), and Playwright for the browser test.

```
 browser (public/)                 server (src/)                     outside
 ┌──────────────────┐   HTTP    ┌──────────────────────┐
 │ index.html       │──────────▶│ server.js   the API  │──▶ Hugging Face Hub, Civitai, GitHub, Reddit ...
 │ js/*.js          │◀──────────│ hf.js       the scan │──▶ Anthropic (search reading, checks)
 │                  │  streams  │ find.js     ranking  │──▶ RunPod / Vast.ai (renting a machine)
 │                  │           │ runners.js  installs │──▶ Ollama, whisper.cpp, stable-diffusion.cpp
 └────────┬─────────┘           └──────────────────────┘     on this computer
          │ pictures, clips and chat go straight to the machine
          ▼
 rented GPU (gpu/): agent.js next to Ollama, with worker.py for diffusers models
```

- **The server** (`src/server.js`) is one `node:http` server. It serves the page and a JSON API, and streams the output of long steps line by line. The API's routes are in `src/routes/`, a file for each area (accounts, search, a model's window, renting, credit and so on); each takes from the server the pieces it uses and answers the requests that are its own. Each concern is a module beside them: the Hub client and scan (`hf.js`), ranking (`find.js`, `quality.js`, `intent.js`), what people say (`voices.js`, `sources.js`, `summarize.js`), the step plans and the commands that carry them out (`plans.js`, `runners.js`), renting (`rent.js`, `vast.js`), accounts (`accounts.js`) and the Claude check (`review.js`).
- **Renting on credit.** The hosted site can also rent from its own RunPod or Vast.ai account for a signed-in person who has paid in through Stripe Checkout, so they need no account or key of their own. `managed.js` keeps one person's machines apart from another's and meters them by the minute, `ledger.js` is an append-only file of every payment and charge per account, and `stripe.js` is two `fetch` calls and a signature check. It is off until the site's keys are set.
- **Only fixed commands run.** The page names a step; it never sends a command. The server builds each command from checked model and file names ([What it installs, and how](#what-it-installs-and-how)).
- **The page** (`public/`) is one HTML file and a set of plain scripts in `public/js/`, loaded in order and sharing one scope, split by what they are for (search, the model window, chat, pictures and clips, renting, accounts and so on).
- **The rented machine** (`gpu/`) is a Docker image built by GitHub Actions: Ollama for chat models, stable-diffusion.cpp for single-file image models, and a Python worker on diffusers for the families that need it (FLUX, Qwen-Image, Wan and others). A small agent (`gpu/agent.js`, no dependencies) downloads models onto the machine and takes requests from the browser directly, so what a person asks a model never passes through the site.
- **Two modes, one codebase.** On a computer the app installs and runs things. Served on the web (`HUGGINGFOUND_HOSTED=1`) it runs nothing itself: it is the catalogue, the accounts and the renting. `Dockerfile` and `render.yaml` describe the hosted copy; [DEPLOY.md](DEPLOY.md) walks through hosting it.
- **Tests** are `node:test` suites that run against stand-ins for the Hub, RunPod, Vast.ai, Ollama and the machine's agent, so they need no network or keys, and a Playwright run that drives the real page. `test/security.test.js` plays people who should not get in: other accounts' machines, keys and credit, forged sessions and payment events, malformed requests. The unit tests run on every push.

## A hosted copy

The same code can be served on the web as a catalogue: search, browse and what people say work as on a computer, the server rescans Hugging Face on a timer, and a model's window shows the steps to run it instead of running them. Nothing installs, downloads or chats on the server; the page points at running HuggingFound on your own computer for that. The hosted copy also has a "Check an answer" panel, offered once a model has answered, drawn or filmed something in that browser: paste what a model gave you, or pick a picture it made, and Claude reviews it with your own Anthropic key, which is passed along for that one request and never stored. A visitor the hosted site does not know is shown none of the video models and no LoRAs, in search, Browse or a model window; signing in opens them, and so does entering an Anthropic API key as a guest. Accounts are made with an email address and a password, or with Google when `GOOGLE_CLIENT_ID` is set. Adult models are shut away from everyone on the site but its owner: the Google-verified account whose address is in `ADMIN_EMAILS` (one address by default). A copy on your own computer shows them only with `HUGGINGFOUND_ADULT=1`. The page loads nothing from third parties: the heading face (Bricolage Grotesque, OFL) is served from `public/fonts`, and the photographs in the front page's demo are public domain, kept small in `public/demo` with their makers named in `CREDITS.txt` there. Set `HUGGINGFOUND_HOSTED=1` to serve that copy; `Dockerfile`, `render.yaml` and [DEPLOY.md](DEPLOY.md) have the rest.

## Run it

Needs Node 20 or newer.

```sh
git clone https://github.com/hungateJoseph/huggingfound.git
cd huggingfound
npm install
npm start
```

`npm install` fetches the one library the app uses, Anthropic's, for the optional Claude check; everything else runs without it.

HuggingFound opens in a window of its own when Chrome, Edge, Brave or Chromium is installed, and in the default browser otherwise. `npm start -- --browser` always uses the browser; `--no-open` just prints the address; `--port 5000` changes the port.

Everything it saves lives in `~/HuggingFound`:

| Path | What |
| --- | --- |
| `models/` | Files downloaded directly (image, speech, and gated chat models) |
| `bin/` | Ollama, stable-diffusion.cpp, whisper.cpp and, if needed, CMake |
| `output/` | Generated images and transcripts |
| `uploads/` | Recordings you picked for transcription |
| `scan.json` | The last scan, so the next one can say what is new |
| `timings.json` | How long real runs took, shown in place of the guesses |
| `voices.json` | Model cards and discussion lists gathered for the search by what people say |
| `.env` | Your Hugging Face token, the image server address, and the GitHub token, YouTube key and Reddit app id, if you set them |

Chat models pulled through Ollama live in Ollama's own store. Set `HUGGINGFOUND_HOME` to keep all of it somewhere else.

## Hugging Face token

Optional. Most models on the easy list are openly licensed and need nothing. Some, such as Llama and Gemma, are gated: you accept the licence on the model page, then downloads need a read token from [your settings](https://huggingface.co/settings/tokens). Paste it in Settings inside HuggingFound and gated models unlock. Without a token those models show what is needed and everything else keeps working.

## What it installs, and how

HuggingFound only ever runs the fixed set of commands below, built from checked model and file names. The page names a step; it never sends a command.

| Step | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Install Ollama | release build (`ollama-darwin.tgz`) unpacked into `~/HuggingFound/bin/ollama` | release build (`ollama-windows-amd64.zip`) | official install script |
| Start Ollama | `ollama serve` | same | same |
| Get a chat model | `ollama pull hf.co/<repo>:<quant>` | same | same |
| Install whisper.cpp | built from source with CMake | release zip | built from source with CMake |
| Install stable-diffusion.cpp | release zip, or built from source when the zip needs a newer macOS | release zip (CUDA or CPU) | release zip, or built from source |
| Download a file | HTTPS from Hugging Face into `~/HuggingFound/models` | same | same |
| Download a diffusers repository | the unet, VAE and text encoder files of a Stable Diffusion 1.x or XL repository, merged into one checkpoint file (tensor names mapped as in the diffusers conversion scripts, weights copied byte for byte), parts removed afterwards | same | same |

Gated chat models are downloaded with your token and registered with `ollama create` from a Modelfile.

No package manager is involved. Ollama comes from its GitHub releases; on a macOS version Homebrew no longer builds bottles for, `brew install ollama` compiles from source inside a sandbox and fails, while the release build works everywhere. stable-diffusion.cpp publishes macOS builds compiled on the newest macOS only, so a release that fails to load is replaced by a build from source; whisper.cpp publishes no macOS or Linux builds and is always built. Building needs git and a C compiler (on a Mac, `xcode-select --install`); CMake is fetched as a self-contained release into `~/HuggingFound/bin/cmake` when it is not installed. Anything already on the PATH is used as is. Every step runs from `~/HuggingFound`, never from the folder the app was started in.

## The daily tester

`tools/tester` has Claude play a person with an errand, use the site in a real browser, and write a report of what was broken, confusing or missing, with screenshots. It may rent a small GPU, held to a dollar a day. See `tools/tester/README.md`.

## The daily checks

`tools/daily` looks at the live site once a day: every page in Chrome, Firefox and Safari and on two phones (loading times, layout, tap sizes, contrast, console errors, the buttons people use), every link, the spelling and grammar of the site's words, and a light set of security probes from outside. Those spend nothing. Last, it rents a GPU at each provider to see that it comes up, times it, and deletes it, at no more than a dollar a day each. See `tools/daily/README.md`.

## Tests

```sh
npm test               # unit and API tests, no network
npm install            # once, for the browser test
npm run test:browser   # drives the page in real Chrome against a stand-in hub
npm run test:daily     # the daily checks, against the live site (--local for a copy here)
```

## Everything it does

- **Start with a search.** The app opens on one box: say what you want in plain words ("coding help", "summarize documents", "product photos", "transcribe meetings") and get models ranked by name, by the category the words point at, and above all by what people say about them, runnable ones first, each card saying why it is there. Curated picks answer before any scan.
- **Attach what the job is about.** A photo to brighten, a clip to change, a recording to transcribe or code to fix goes on the search bar by the paperclip, by dropping it, or by pasting. Only the kind of file goes with the search, to steer it towards models that work on such a file; the file stays in the browser and is already in the window of the model you open, with your words in its prompt box.
- **A search that is read, not matched.** With an Anthropic key, a small Claude model (Haiku 5.5; `HF_SEARCH_MODEL` names another) reads each search and says what kind of model would do it, so "a ten second clip of the first snow" is answered with video models and "brighten these photos" with ones that edit a picture. The results say what was understood. On a hosted copy the owner's key pays, held to $10 a day (`HF_SEARCH_BUDGET_USD`) and sixty searches an hour per address; past that, or without a key, or with `HF_SMART_SEARCH=0`, the words are read by rules as before.
- **Browse** the rest: scan Hugging Face for what is trending and what is new, then browse it by what you want to do: easy to set up, chat and writing, coding, math and reasoning, understanding images, making images and speech to text.
- **Know the wait.** Every model shows a rough speed line for this computer: words per second for chat, minutes per image, seconds per minute of audio. It is a guess from the file size and the hardware; after a real run the measured time takes its place.
- **Hear what people say, in a line or two.** "Gather what people say" reads each scanned model's card and its community discussions on Hugging Face and sums them up on every card: one or two short lines, users' strengths and complaints first, the author's claim last, with More to read the rest. A chat model installed in Ollama writes the lines on this computer; without one they are lifted from the most opinionated sentences. Nothing is quoted at length. The search box finds models by name on Hugging Face and by those gathered words ("coding help", "long documents", "blurry hands"). The same search also asks, all at once: Civitai (thumbs up, comments and downloads for image models, most of which are mirrored on the Hub), GitHub issues on llama.cpp, Ollama, stable-diffusion.cpp, whisper.cpp, SillyTavern, ComfyUI and related projects, Hacker News, Lemmy communities such as localllama and stable_diffusion, and, with free keys in Settings, YouTube (video reviews) and Reddit (r/LocalLLaMA, r/StableDiffusion, r/SillyTavernAI and related). Results that name a scanned model link to it. A model's window shows the same sources for that model, plus the prompts people post with their pictures on its Civitai page, kept for a week.
- **Find what you want.** Sort by trending, user likes, downloads or newest, narrow to this week or month, or type the traits you are after ("7b instruct", "japanese", "medical") to search Hugging Face directly.
- **See the fit.** Every model card shows whether the file fits in this computer's memory, before you download anything.
- **Set the model's instructions.** The chat box has an optional system message (persona and rules) that is sent before every conversation and remembered per model.
- **A long clip as Claude's shots, all shown first.** A scene, or a long clip at High quality, comes back from Claude as the shots it would make, every one on show before anything runs: each card has its words, length and its own avoid list (what that shot must keep out, on top of the request's), a folded line to add a LoRA at a strength for that shot alone, and a line to ask Claude to change that shot; one more line under the list changes all of them. What goes to the machine is what the cards say.
- **Give a coding model your files.** Attach files, or a whole folder, to a chat message: each goes under its name in a fenced block, pictures and build output are left out, and the model's window is widened to hold them. An executable is read, never run: its format, header and the strings inside it worth reading (paths, addresses, registry keys, file and API names, messages, anything about hardware, serials and licences) go to the model as a digest that fits a model's window. The files stay folded under the message and travel with the follow-up questions. Every chat card says what the model reads: "Reads code" for any chat model, "Trained on code" for one trained on it, "Reads code and binaries" for one trained on disassembly or decompilation.
- **Say what to avoid.** The image box has an Avoid field that becomes the negative prompt, since models cannot read "not" in a description, and each image model is labelled anime or realistic so the right one gets asked.
- **Rate what was made.** Each picture or clip takes a number from 1 to 10 and a note. The rating counts for the model and for any LoRA or fine-tune that was on, and a model or LoRA that later comes up in a search carries a small "!" that opens them: the number, the note, the effort, and the exact prompt folded away. Ratings and prompts are kept in the browser, as typed, and never reach the site.
- **See what you have used, and star what you like.** "Models" beside your account lists every model you have used: when, how many times, for how long, and whether on your own computer or a rented GPU, where the time has a price. Each one unfolds to its days and costs, your rating and a note of your own, and a star keeps a favorite in a tab of its own. On the hosted site it starts when you sign in and is kept, encrypted, with the account; it can be switched off or cleared. Only names and sums are kept, never what you asked ([docs/your-models.md](docs/your-models.md)).
- **Compare models on one prompt.** "Compare models" above the search results turns the cards into a choice: pick up to five that make pictures, or five that make video, and give them one prompt, an avoid list and a starting picture. Each model in turn is downloaded onto the rented GPU, asked at every effort ticked with the same seed, and removed again to make room for the next; with no GPU rented, one is rented for the run, sized for the largest model picked, and can be stopped when the last result is in. The results are shown side by side with what made each (the file, its size, the settings, the seed, the time and what it cost), can be rated like any other, and are kept in the browser under "Your comparisons". The page does the work, so the tab stays open; a comparison cut short goes on from where it stopped.
- **Pick the speed.** Every image model offers Fast (12 steps, a sharper sampler), Default (the plain 20 steps) and Max (40 steps), each with a time estimate for this computer. Distilled models such as SDXL Turbo and SDXL Lightning are marked fast and make a picture in four steps. After the first picture the model stays loaded in memory for a quarter of an hour, so the next ones skip the loading time.
- **Relevance first, then capability.** A search ranks by how well a model matches, then by how capable it is likely to be: a bigger chat model, a newer image family (FLUX over SDXL over SD 1.5), a stronger video family (Wan over Hunyuan over CogVideoX), a larger Whisper. Browse has a "Most capable" sort for the same thing.
- **Run it here or on a rented GPU, your choice.** Every chat model's window asks where to run it: on this computer, or on a GPU rented by the hour. Picking the GPU without one asks whether you have a RunPod key and walks you to one if not.
- **Hand an answer or a picture on to be improved.** Under every answer and every picture, "Improve this" takes a request ("shorter", "fix the loop", "make the sky darker") and hands the work to Claude or to another model HuggingFound runs: another chat model revises text, an image model paints over a picture (img2img) from Claude's edit or from your words. The chain of hands is kept with the result, so a model that cannot do something passes its work to one that can.
- **Download what a model made.** Conversations save as Markdown, transcripts as text, pictures as files, wherever the model ran.
- **Rent from the hosted site** at huggingfound.com: enter a RunPod key in a model's window as a guest, kept for 12 hours after your last use, or sign in to keep your RunPod and Anthropic keys with an account. Your browser talks to the rented machine directly; what you say to a model never passes through the site, and nothing you ask or get back is stored. [How privacy works](public/privacy.html).
- **Image models on the rented GPU too.** The machine HuggingFound rents runs stable-diffusion.cpp next to Ollama, with a small agent of its own (`gpu/`): an image model is downloaded onto the machine with one click (a model published in the diffusers folder layout is fetched in parts and merged there into one checkpoint, as on your own computer), pictures are made there in seconds, and the families only Python's diffusers library loads (FLUX, Qwen-Image, Wan and other video models) run there too, through a Python worker on the machine that makes pictures and short clips, and add-ons (an IP-Adapter that keeps a face or a subject from a reference picture, a LoRA) are applied there to a Stable Diffusion base, shown in the page and saved with Download, and the same model there can paint over a picture from your words or Claude's edit.
- **Run the big ones on a rented GPU.** Some models are far too big for a laptop. With a RunPod key in Settings, HuggingFound rents a GPU by the hour for you: pick a size, see the price, and it starts a machine with Ollama on it, points the chat server at it, shows the running cost in a bar, stops it when it sits idle or when you quit, and deletes it when you say. Or point Settings at a chat server of your own, Ollama on any GPU box reached through an SSH tunnel. Either way every card shows whether a model fits that GPU, a model's window has one step, and the chat box works as before; nothing large comes to this computer. [docs/rented-gpu.md](docs/rented-gpu.md) covers both.
- **The biggest chat models, published in several files.** A model such as DeepSeek V4 Flash comes as a GGUF in numbered parts that Ollama cannot fetch from Hugging Face. On a rented GPU the machine downloads every part and llama.cpp's server loads them as one model, across two cards when it needs them; the chat box works as for any other model. [docs/rented-gpu.md](docs/rented-gpu.md) has the details, and what has not yet run on real hardware.
- **Use a GPU elsewhere.** Point Settings at a stable-diffusion.cpp server (`sd-server`) on another computer or a rented GPU box, and pictures are made there in seconds with the model it has loaded; nothing is downloaded here.
- **Keep your disk.** Models are gigabytes each. "Scan this computer" on the front page lists everything downloaded with its size, how much space is free on the drive, a Use button that opens the model ready to try, and a Remove button for each; the free-space figure updates as things go. The same list is in Settings, and a set-up model has a Remove button in its own window.
- **Test a model for a feature.** Under the chat box, "Test for feature" has Claude test the model you have set up, on your computer or a rented GPU. The first test is cyber: the model is asked to find, fix and defend against known kinds of security flaw (an SQL query built from a form, a missing ownership check, a design with a hole in it) in five levels that get harder, at Quick, Standard and Thorough effort as they climb. A level has to be passed to reach the next, the whole run ends inside fifteen minutes, and a model that stalls is prompted again by the test itself, so it needs no watching. Claude marks each answer against a key with your own Anthropic key, and the report gives the level reached, a score, and where the model broke down. Nothing asks a model to attack anything. [How it works](docs/feature-tests.md).
- **Get a second opinion.** Small open models make mistakes: code that does not run, a wrong fact, a picture that misses the description. Under every chat answer and every generated picture is "Ask Claude to check this". With your own Anthropic API key in Settings, that one answer and its question (or that picture and its description) go to Claude Opus, and the review streams in underneath: a verdict, the problems, corrected code, or a better description and avoid list you can try with one click. Nothing is sent until you click, and reviews are kept with the conversation.
- **Try it locally.** Pick a model and HuggingFound lays out the steps: install the runner, start it, download the file. Each step shows the exact command, runs when you confirm, and streams its output. When the steps are done, a chat box, an image prompt or a transcription box appears right there.

## Layout

```
bin/huggingfound.js   start the server and open the window
src/server.js         the server: what the routes share, who may call what, the timers
src/routes/           the API's routes, a file for each area
src/http.js           reading a request and writing an answer
src/hf.js             Hugging Face Hub client, the scan, file choice
src/categorize.js     categories and runner detection from Hub metadata
src/machine.js        memory, GPU, and whether a file fits
src/picks.js          curated known-good models per category
src/speed.js          rough speed guesses per runner, size and hardware
src/find.js           ranks a plain-language search by name, category and what people say
src/intent.js         reads a search with a small Claude model, within a daily budget
src/quality.js        how capable a model is likely to be, from its family and size
src/voices.js         gathers model cards and Hub discussions; searches them
src/sources.js        Civitai, GitHub, Hacker News, Lemmy, YouTube and Reddit
src/summarize.js      sums up what people say, by a local chat model or by extraction
src/refusals.js       spots models that users report as refusing
src/settings.js       the settings people recommend for a model
src/loras.js          LoRAs and fine-tunes for a video model, from Hugging Face and Civitai
src/convert.js        merges a diffusers folder into one checkpoint file
src/plans.js          the step plan for a model on this computer
src/runners.js        commands, downloads, releases, live step output
src/rent.js           renting a GPU at RunPod and looking after the machine
src/machine-disk.js   what a rented machine holds, and whether a download has room on its disk
src/vast.js           the same at Vast.ai
src/managed.js        renting on credit, from the site's own account
src/ledger.js         each account's credit, a line per payment and charge
src/stripe.js         Stripe Checkout and its signed events
src/stock.js          which GPU sizes have been free, and when
src/review.js         the Claude check and the hand-offs to Claude
src/feature-test.js   a feature test from start to finish: the levels, the clock, the report
src/cyber/            the cyber test's questions and their keys, a file for each level
src/model-ask.js      asks a model one question, and pokes it when it stalls
src/model-chat.js     opens a chat with the model, on this computer or a rented machine
src/grader.js         Claude marking an answer against its key
src/accounts.js       accounts and the keys kept with them on the hosted site
src/used.js           the models a person has used and their favorites, by day and by cost
src/push.js           browser notifications for a GPU watch
src/client-address.js the address a request came from, behind the host's proxies
src/envfile.js        reads and writes the .env file
public/               the page: index.html, style.css and the scripts in js/
gpu/                  the rented machine: its image, agent and Python worker
docs/                 the rented GPU in detail: renting, clips and LoRAs, chat, hardware runs
tools/video/          the demo film, rendered frame by frame
tools/tester/         the daily tester
tools/daily/          the daily checks: browsers, links, words, security, renting a GPU
test/                 node:test suites and the Playwright browser test
```

MIT licence.
