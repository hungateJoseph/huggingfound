# What people say, in one sentence

A card says in one sentence what users make of a model, the way a map
sums up a hotel's reviews, where it used to show two lines lifted from
the comments.

- Who writes it. Not the site: the hosted server runs no model and this
  costs it nothing. `npm run said` (tools/said/run.mjs), on the owner's
  computer, asks the site which models wait, has Claude Code write the
  sentences (`claude -p`, with no tools, under the login that command
  already has; an Anthropic key in the environment is kept from it so
  nothing is metered), and hands them back. Eight models to a question.
  `--dry-run` writes and prints without handing in; `--limit` and
  `--site` as the daily tools have them.
- What it reads (`saidMaterial` in src/summarize.js): the titles of a
  model's discussions and the comments and posts gathered for it, up to
  forty, each cut at 300 characters. The author's card is left out: the
  sentence is about what users report. A model waits once it has three
  such texts (`SAID_MIN`) and again whenever it has more or fewer than
  its sentence was written from. Adult models never wait: their
  comments are sent nowhere.
- The comments are strangers' words. The question says so and gives the
  command no tools, and what comes back is held to one line of 20 to
  260 characters with the markup taken out (`saidLine`). "Nothing said
  yet." or a line that fails the check is kept as empty, so the same
  comments are not asked about twice.
- The routes (src/routes/voices.js): `GET /api/voices/unsaid?limit=`
  and `POST /api/voices/said` with `{ said: { id: sentence } }`. On a
  copy on one's own computer they are open. On the hosted site they
  answer 404 to everyone but the owner signed in, or a request showing
  `X-Writer-Key` equal to the site's `HF_WRITER_KEY`; with no key set
  the header opens nothing. Requests are not counted: a whole run is
  some hundred of them, and the key is too long to guess.
- Where it is kept and shown. `{ line, sources, at }` by model in a
  file of its own beside the voices file (`said-voices.json`), which
  only the hand-in route writes. It was first kept on the model's entry
  in the voices file, and the first run lost sentences as it went:
  gathering holds that file in memory for minutes and writes it back
  whole (2026-12-29). `withVoice` puts the line on every listing
  (`m.said`), and a card shows it under "Users" in place of the lifted
  lines (`saidHtml`); a model's window shows it over the list of
  reviews. A model with no sentence shows the lifted lines as before.
- Setting it up on the live site: put one long random value in
  `HF_WRITER_KEY` on Render and in tools/tester/.env on the Mac, then
  `npm run said`. It can follow the daily checks.
