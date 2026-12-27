# The daily tester

Once a day Claude plays a person with an errand ("a student whose Python
function fails its test"), uses the site in a real browser to get it done,
and writes a report of what was broken, confusing or missing, with a
screenshot of each finding.

```sh
node tools/tester/run.mjs --dry-run   # the harness with a scripted stand-in for Claude; spends nothing
node tools/tester/run.mjs             # a real run
```

Reports land in `~/HuggingFound-tests/<date>/report.md`, beside their
screenshots and a `run.json` with everything the run recorded.

The dry run is a fixed script: a search with a photo attached, two models
picked with Compare models and the comparison set up but not started, and
a question to the site about what a test for a feature would ask. It
calls no model, and its requests to rent, download or pay are answered by
the tester and never reach the site, so it costs nothing whatever the
script comes to click.

## Set it up once

1. **A computer that stays on**, with Node 20 or newer, this repository and
   `npm install` done, then `npx playwright install chromium`.
2. **An account on the site for the tester alone.** Create it on
   huggingfound.com with an email and a password. Do not use your own
   account: at the end of every run the tester deletes the machine it
   rented, and a machine already on the account stops it renting at all.
3. **A RunPod key for that account**, saved in its Settings on the site.
   A separate RunPod account with a small prepaid balance is the safest:
   the balance is then a limit nothing in software can pass. Without a key
   the tester still runs, signed in or out, and tests everything short of
   renting.
4. **`tools/tester/.env`**, copied from `.env.example`: the tester account's
   email and password, and an Anthropic API key for Claude itself.

## What it can spend

| | Limit | Held by |
|---|---|---|
| GPU rental | $1 a day (`TESTER_GPU_BUDGET_USD`) | the tester, and the site |
| Price of a card | $0.60 an hour (`TESTER_MAX_PRICE_PER_HOUR`) | the tester |
| One rented session | what is left of the day's dollar buys, 30 minutes at most | the tester |
| Claude's own tokens | $2 a run (`TESTER_CLAUDE_BUDGET_USD`) | the tester |

The GPU limit does not depend on the model behaving:

- Every request to rent passes through the tester first. It is refused
  unless the card is under the price ceiling and the day's remaining money
  buys at least ten minutes on it.
- The session is stopped and its machine **deleted** when its minutes are
  up, when the day's spend reaches the budget, and always when the run
  ends, however it ends. A stopped machine still pays for its disk; a
  deleted one costs nothing.
- At the start of each run the tester sets the account's own spending cap
  on the site to the same dollar and its idle stop to five minutes, so the
  site ends the machine even if the tester's computer dies mid-run. If the
  site refuses the cap, the run rents nothing.
- The page cannot change settings, save keys, watch for stock, grow a
  disk, or delete the account or other machines; those requests are
  answered by the tester and never reach the site.
- A comparison of models rents like anything else, so it passes the same
  gate and ends with the same session.
- A test for a feature is never started. Claude marks it with the
  account's own Anthropic key, which is a cost none of these limits
  counts, so the request is answered by the tester in a real run and a
  dry one alike.

Claude's tokens are a separate cost from the GPU dollar. A run stops when
they reach `TESTER_CLAUDE_BUDGET_USD`, at 60 steps, or after 45 minutes,
whichever comes first.

## Run it every day

cron, on Linux or a Mac (06:30 every day):

```cron
30 6 * * * cd /path/to/huggingfound && /usr/local/bin/node tools/tester/run.mjs >> "$HOME/HuggingFound-tests/cron.log" 2>&1
```

The command exits with status 2 if a machine could not be deleted, which
is the one outcome worth an alert.

On a laptop the run asks the Mac to stay awake while it works, and one
started by launchd waits until the computer has been awake for half a
minute: with the lid shut a Mac wakes for a few seconds at a time, and a
run begun then finds a site that does not answer and uses up its 45
minutes asleep. On its battery with the lid shut it waits for the
screen to come on or the charger to go in, and it waits its turn while
the daily checks are at work. A run the computer slept through all the
same says so under what held it back (`awake.mjs`; the
[daily checks](../daily/README.md) do the same).

## What is in a report

The scenario Claude chose, whether it got the errand done, the findings
(bugs and page errors first), what the tester's limits held back, each
step it took, the day's GPU spend, and whether a machine was left at the
end. Script errors and 5xx answers from the site are recorded by the
harness whether or not Claude notices them.
