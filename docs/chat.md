# Chat on the rented machine

Chat models run under Ollama on the rented machine, or under llama.cpp's server when a model comes in several files. The browser talks to the machine through the provider's proxy, which is where most of what is written here comes from.

## Chat replies that never come

_Machine image 23 and later._

Measured on an A100 80 GB with Qwen3.8-27B-Uncensored Q4_K_M (Ollama
0.40.6, family qwen35, context 262144, 33.8 GB resident): about 20
tokens a second, and 40 s of thinking (800 tokens) before the first word
of a one-line bash answer. The page read only `message.content`, so the
thinking (`message.thinking`) showed as an empty "Thinking" bubble for
minutes; nothing capped a reply at Standard or Thorough; and a reply the
page gave up on went on generating on the machine (the RunPod proxy does
not pass a dropped connection to Ollama), with Ollama answering one
request at a time, so later messages, and tests, got no first byte for
minutes.

- The thinking streams into a fold above the answer and stays with it
  (not sent back to the model).
- A progress row under the messages: thinking or writing, tokens, rate,
  and a share of the expected length, learned per model and effort in this
  browser (`chatTokens:<model>:<effort>`, first guesses 350, 2500, 6000);
  Stop ends the reply.
- Caps: Standard 8192 tokens, Thorough 16384 (Quick 400 as before), tripled
  on 2026-10-21 to 24576, 49152 and 1200 after a model spent all of 8192
  thinking over a 16,000-token digest and never answered; a model that
  still thinks its whole budget away is asked again at once to answer
  from its notes with thinking off; a reply
  stopped at the cap says so.
- Later the same day the same question (a 9.2 MB .exe, the Q RTX 6000)
  ended with "Thought it through, about 6,575 words" and no answer and no
  note: the thinking closed under the new cap, so Ollama's end was not
  "length" and the second ask never ran. Now any reply that has thinking
  and no words gets the second ask, whether Ollama said stop, length, or
  the stream ended without a last line; an empty reply always carries a
  note saying which it was. The agent (29) ends a chat whose Ollama
  stream breaks off before a `"done":true` line with an error line of
  its own ("Ollama's reply ended early") instead of a silent close.
- No first word in 30 s: the row says the machine is likely busy with an
  earlier reply and offers Free the machine, the agent's new
  `POST /ollama/restart` (image 23; older machines are told to Stop and
  Start). `/diagnostics` carries Ollama's log tail.
- The local relay now aborts its Ollama request when the page leaves.

## HTTP 403 on a chat: the proxy's firewall, or Ollama's origins

_Machine image 28 and later._

Seen on hardware (2026-10-21, a Quadro RTX 6000 on image 27): "Ollama
replied HTTP 403" on the hosted site, in a conversation with a 9.2 MB
.exe attached, on a fresh machine too. The Machine report had come
straight from the agent, which checks the same origin list as Ollama, so
the page's address was allowed; what blocked the request was the proxy
in front of RunPod's addresses, Cloudflare, whose web firewall answers
403 to a request body that reads like an attack payload, and a binary's
strings do. The files travel with every later message, so the whole
conversation was blocked from then on.

The fix, image 28: the agent carries chats. `POST /chat` on the agent
takes `{ b64 }`, the Ollama request base64-wrapped (a firewall reads
nothing in it), decodes it, hands it to Ollama next door and streams the
answer back; the page uses it whenever the rental's agent is 28 or
newer, and the plain route to Ollama's address otherwise. The page also
reads a 403's body now: a Cloudflare page means the firewall, and the
message names the attached files and the way out (a machine on the
current image, or a new chat without the file); anything else means
Ollama refusing the page's address, which the message names with the
site's own address and "replace the machine".

Seen next on hardware (2026-10-21, 13:51): with the new page the error
read "Not on the hosted site", the hosted server refusing its own
`/api/chat`, which the page uses only when the site holds no chat address
for the machine (`state.chatServer` empty) even though the rental and
its agent were known. The old page had hidden that body behind "Ollama
replied HTTP 403", so every 403 that day was this, not the firewall. Why
the address was missing is not known: the site saves it at the rent and
at every start. Now the page needs no address on the hosted site: a chat
goes to the rental's agent whenever the machine has one; with no route
at all the message names the machine's state and the way out; the agent
starts Ollama again once when it is not answering; and the Machine
report prints a "Chat:" line (address saved or not, route in use,
whether Ollama answers the site's check, chat model count).

Then, with the chat reaching Ollama: "request (149233 tokens) exceeds
the available context size (131072 tokens)". The window is set as large
as the model allows, so that limit is the model's own; the 9.2 MB
executable's strings (up to 200,000 characters, mostly hashes and
compressed data, near a token a character) were the weight. The digest
now keeps only the strings worth reading (`stringScore` in public/js/chat-files.js:
paths, addresses, registry keys, file and API names, format strings,
messages with words, anything about hardware, serials, licences, keys
and identity; letter salad, symbol soup and mixed letter-digit runs
score nothing) within 40,000 characters, about 16,000 tokens at worst;
the token estimate counts symbol runs as tokens so the chip's warning
is honest; and Ollama's context error is said in plain words with both
counts.

Then "Failed to fetch" (2026-10-21, 14:51): the browser could not read
the machine's reply at all. Across origins an error page from the proxy
in front of the machine carries no CORS headers, so a 502, a block or
Cloudflare's 524 (nothing said for 100 seconds) all show as a bare fetch
failure, and the page's reading of a 403's body only works on the
server's own proxy. The likely one was the 100 seconds: the agent sent
nothing until Ollama's first word, and a big model loading and reading a
16,000-token digest takes longer. Image 29: the agent's `/chat` answers
at once with a blank line and a heartbeat (`{}`) every ten seconds until
Ollama's first word, and says Ollama's errors on a line of their own; the
page skips blank lines. A reply the browser still cannot read falls back
to the plain route when there is one, else is said for what it is, with
the Machine report as the next step.

Then, on a Vast.ai machine (2026-10-21, 15:42, image 28 although 29 was
published): the agent's journal read "chat: Ollama did not answer (fetch
failed); starting it again" while the site saw Ollama answering. Node's
fetch gives up when no headers come for five minutes, which a big model
loading and then reading a 16,000-token digest on a Quadro RTX 6000 can
take, and the agent took that for Ollama being down and killed it
mid-request. Image 29 asks Ollama over a plain request with no clock on
it and starts Ollama again only when nothing listens on its port. The
older image on a fresh machine was the host's cached "latest": every
build is also tagged with its commit, so a rent now asks for the image
of the site's own commit (`pinnedImage()`, from RENDER_GIT_COMMIT or
git) when the registry has it, and "latest" only until the build is
through.

The app on a computer has the same path: its server's `/api/chat` proxy
carries the chat to the rented machine's agent (image 28, falling back to
the plain route when the agent says 404) and, when a request is still
refused, answers with a plain error the page shows as it is: a firewall
block names the attached file from the message's fenced headings, a bare
403 means Ollama refusing the address, anything else carries Ollama's
own words. Before this the proxy passed the 403 through and the page
blamed the model download, whatever the page's version.

Origins. A machine used to be rented for one address, `SITE_ORIGIN` or
the host the rent request came through, so a visitor at the site's other
spelling (with or without "www") was refused. `pageOrigins()` in
src/routes/rent.js now rents with the site's address and the request's, each
with and without "www"; a machine rented before keeps its single address
until replaced.

## Chat models in several files: DeepSeek V4 Flash

_Machine image 35 and later._

The biggest chat models are published as a GGUF in numbered parts
(`name-00001-of-00005.gguf`), since one file of 150 GB is more than
Hugging Face takes. Ollama cannot fetch such a model: Hugging Face answers
its pull with HTTP 400, "Ollama does not yet support pulling sharded GGUF
via the registry". Until image 35 the file choice took one part for the
model, sized the GPU from it, and the pull then failed.

Now a split model is one choice, weighed as the whole set, and it runs on
a machine HuggingFound rents, nowhere else:

- **The choice.** `chooseFile` groups the parts of each quantization into
  one entry named by its first part (`splitSets` in `src/hf.js`), prefers
  a single file of the same quantization when there is one, takes
  `Q4_K_XL` (Unsloth's 4-bit) where no `Q4_K_M` exists, and leaves out the
  `dspark-*.gguf` draft modules, which are not models.
- **The plan.** One step, `pull-chat-split`: the agent fetches every part
  into the repository's folder, side by side under their own names
  (`/download-split`). The set is listed as one model with
  `engine: "llama"` once every part is there, and removed as one.
- **The engine.** llama.cpp's `llama-server`, built with CUDA into the
  image beside Ollama, loads the set from its first part with every layer
  on the cards (`-ngl all`), spread across them when there are several. It
  listens on the machine only (port 7862); the agent starts it at the
  first message and stops it when a picture, a clip or one of Ollama's
  models is asked for, and the other way round, so one of them holds the
  cards at a time.
- **The chat.** The page asks for the model under the name Ollama would
  have used (`hf.co/owner/repo:Q4_K_XL`) through the agent's `/chat`, as
  for any model. The agent sees that the name is a set on its disk,
  rewrites the request for llama-server's OpenAI-style route and its
  stream of events back into Ollama's lines, the thinking apart from the
  answer. Effort, the system message, files and Stop work as before.
- **The window.** The model is loaded with room for 32,768 tokens; a
  conversation that asks for more (attached files) reloads it once with
  what it asks, up to 262,144. `HF_LLAMA_CTX` and `HF_LLAMA_CTX_MAX` on
  the machine change both.

DeepSeek V4 Flash 0731 at 4 bits (`unsloth/DeepSeek-V4-Flash-0731-GGUF`,
`UD-Q4_K_XL`) is 155 GB in five parts: it asks for the 2 × 141 GB size
and a 170 GB disk. The first message waits while the model is read off
the disk into the cards, a few minutes at that size. A chat server of
your own (plain Ollama behind a tunnel) cannot run a split model, and the
plan says so; neither can a machine on an image before 35, which is
offered for replacement.

Not yet verified on hardware: none of this has run on a rented machine.
The image with llama-server has not been built, and DeepSeek V4 Flash
has not been loaded or answered there. See the list below.

### A lookup table among the files: DeepSeek V4.1 Flash

DeepSeek V4.1 Flash carries a lookup table (its Engram table, llama.cpp's
per-layer token embedding) of over a hundred gigabytes beside some 110 to
280 GB of weights. llama.cpp has read the model since release b11870 and
does not load the table: it stays on the disk and is read a few rows a
token. So the table wants room on the machine's disk and none on its
cards, and a set sized by its files alone was asked four 141 GB cards
where two hold it, or two where one does.

The table is told by what it is, not by its name: the first kilobyte of
each GGUF of 40 GB or more is asked of Hugging Face (`tables` in
`src/hf.js`, one request a file, kept with the model's details), and a
file with one tensor of that name is marked. `splitSets` then gives the
set `tableGb`, the plan sizes the card for the rest (`tierGb`) and the
disk for everything, and the window says how much of the download is
table.

Builds publish the table two ways:

- Inside the numbered set, as one of its parts (Unsloth's builds). Nothing
  else changes: the machine fetches the set and llama.cpp opens it.
- In a file of its own, shared by every build in the repository, where
  each set's last part would be (ISTA-DASLab's GSQ-RCO builds, which are
  parts 1 to 5 of 6 and `DeepSeek-V4.1-Flash-Engram-IQ4_NL.gguf`). Such a
  set counts as whole, the download step names the table (`table`), and
  the agent fetches it once under its own name and makes the last part's
  name a link to it, as the publisher's instructions do by hand. A second
  build in the same folder links the same file; the table is deleted with
  the last set that used it. This needs image 37; a machine on an older
  one is asked to be replaced, for these models only.

Not covered: the four-part builds from before 27 October 2026, written
for an earlier llama.cpp branch, with the table in another repository
altogether. Current llama.cpp does not read them, and their own pages
say so (below). Strata, the runtime they were made with, stopped running
the model after its version 0.2.13.

### Files made for another runtime

A GGUF is not always one llama.cpp can load. A 112 GB build of DeepSeek
V4.1 Flash, published for the Strata runtime with its lookup table in a
file of its own, was rented a 2 × 141 GB machine for, downloaded in
full, and then failed at the first message: "llama.cpp could not load
the model". Its page had said so in one sentence.

That sentence is now looked for before anything is rented (`otherRuntime`
in `src/card-says.js`, asked of the model's card by the model route and
kept with its details): a statement that the files are not yet in, or
not supported by, llama.cpp or Ollama, or that they need a patched build
of it. When there is one the plan carries it (`caution`), the window
quotes it above the offer with what would be paid for all the same, and
the buttons that rent or download read "anyway" and ask once more. It is
a warning and not a refusal, since it is a reading of someone's prose; a
sentence about how things used to be ("before b5000", "now supported")
is left alone. A page that says nothing is not caught: the model fails
at its first message as before.

A model already on the machine opens on Use, not Fit, so the notice
stands on both: the same build was tried a second time from Use, where
nothing said it would fail. Beside the warning comes the way out, when
there is one. The publisher has often put the same weights out again in
files llama.cpp reads, under a name a word or two apart, and
`otherBuild` (`src/other-build.js`) looks for it: the publisher's other
repositories of the same base model, nearest in name first, the first
that is a chat model with a whole set of files and no such sentence on
its page. The plan carries it as `caution.instead` and the notice has a
button that opens it. Looked up once per model, and only for a model
with the warning.

When a load does fail, the machine now passes on the reason llama.cpp
gave ("error loading model: missing tensor ...") ahead of its closing
lines, which only say that it failed (`llamaWhy` in `gpu/agent.js`,
image 38). Before, the last three lines were sent and the reason was
never among them.

## Coding with the rented model and Claude together

With an Anthropic key, three separate things on a chat model:

- Hand the hard parts to Claude (a switch under the effort, kept in this
  browser as `handoff:chat`). Before the message goes, Claude
  (`kind: "code", mode: "handoff-plan"`) names at most four parts a model
  of that size tends to get wrong, as `Part: name | what | why` lines. The
  model gets the request plus a fixed brief: write all it can, say first
  what it leaves to Claude, and leave a stub per part whose body is a
  comment starting `HANDOFF TO CLAUDE: <name>` with a method description,
  called as if it worked. The transcript keeps what was typed; the words
  sent are on the message as `sent`, shown in a fold under it.
- Claude: check and fix the code (`mode: "fix"`), on any answer with code:
  `Found:` lines, then `=== Corrected ===` and the whole answer corrected.
- Claude: write the parts handed to it (`mode: "finish"`), on an answer with
  a `HANDOFF TO CLAUDE` stub or from a handed-off request: `Wrote:` lines,
  then `=== Finished ===` and the whole program with the parts written to
  the model's names, signatures and style.
  Either result joins the conversation on a click, as Claude's version.
