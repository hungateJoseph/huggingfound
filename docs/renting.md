# Renting

Where a machine comes from and who pays for it: RunPod and Vast.ai with a key of your own, credit bought on the hosted site, and what the site lets a visitor do. The guide to renting one is [Running big models on a rented GPU](rented-gpu.md).

## Renting on credit: no RunPod or Vast.ai account

Until now renting meant making an account at RunPod or Vast.ai, paying
them, making an API key and pasting it in. On huggingfound.com a signed-in
person can now pay the site instead: credit is bought on a Stripe page,
and the site rents the machine from one account of its own at each
provider. A key of one's own still works as before, with no fee.

A person with both, a key of their own and credit, has the next machine
paid from the credit while there is any: it was bought to be used, and
an offer that billed their RunPod account with $25 of credit showing
looked broken. The offer and Settings say which pays, with one button to
change it (`RENT_PAY`, "own" or "credit", in the account's settings;
`payWith` in rent.js). Said once, it holds whatever credit is left. A
machine stays with the account that rented it. A card dearer than credit
rents is said under the size before the button is pressed, with the way
to bill one's own account for it.

The site may rent on credit at one provider only (it does where a key
of its own is set: `HF_CREDIT_RUNPOD_KEY`, `HF_CREDIT_VAST_KEY`), and a
person may have a key of their own for the other. Then the list is
mixed, and each size says who is billed ("paid from credit", "billed to
your own account"). With credit to spend, the size it pays for is the
one chosen; the sentence about who bills follows the size picked; and a
rent that Vast.ai refuses because the person's own account there is
empty says that, and stays on show when the sizes are fetched again.

How it is put together:

- **`src/ledger.js`**: one append-only file per account
  (`credit/<account>.jsonl` on the disk), a line per payment, refund,
  dispute and stretch of machine time, in millionths of a dollar. The
  balance is the sum. A line from Stripe carries a key and counts once.
- **`src/stripe.js`**: makes a Checkout page (card only, 3-D Secure asked
  for on every payment) and checks the signature on Stripe's webhooks. No
  dependency.
- **`src/managed.js`**: the rules and the meter. Who may rent on credit and
  how much, what each machine has cost, and what happens when credit runs
  out.
- **`src/rent.js`** rents as before; where credit pays it uses the
  site's key, names the machine `hf-<account id>` so one account's
  machines are never listed or deleted for another, shows prices with the
  fee in them, and asks `managed` before every rent and start.

What a person pays: the provider's price plus a fee (10% unless
`HF_CREDIT_FEE` says otherwise), by the minute on the site's own clock
from the moment the machine exists, and for the disk all the time. Every
hour, and once more two hours after a machine is gone, the site's count is
set against the provider's own bill for that machine and the difference
is charged or given back as a "trueup" line. A difference of more than $2
and more than half the count is not settled by itself: it stays on the
owner's page until the owner charges it as billed or lets the meter's
count stand.

What keeps the site from losing money:

- Credit is for signed-in accounts with a Google-verified address, not
  guests. A new account adds $10 or $25, up to $50 a day, holds at most
  $75, and rents cards up to $2 an hour with disks up to 200 GB. A
  payment page closes after about half an hour, and pages opened but not
  yet paid count against those limits, so they hold however many pages
  are opened. After $50
  paid, seven days since the first payment and no dispute: $100 at a
  time, $300 a day, $500 held, cards up to $10 an hour, disks to 1000 GB.
  The owner's own account (`ADMIN_EMAILS`) pays in as a trusted one from
  the first day and rents a card of any price with a disk of any size:
  the limits are against a stolen card, and that money is the owner's.
  It still needs an hour of the card in credit, and the two limits below
  on the site's own account hold for it too.
- A machine starts only with an hour of its card paid for (at least $1).
  The person is told at ten minutes of credit left. At zero the machine
  is stopped in the same minute. Its disk is kept until it has cost $2
  unpaid or 72 hours have passed, then the machine is deleted.
- A disputed payment or the bank's early fraud warning freezes the
  account and stops its machine at once; the disputed amount comes off
  the balance, never more than the payment still held. A refund made in
  Stripe comes off too. Only the owner lifts a freeze. An account deleted
  while frozen or in debt leaves a mark by its address (a keyed
  fingerprint, not the address), and a new account with that address
  cannot rent on credit until the owner clears it.
- A machine is never just forgotten. One on record that its account no
  longer holds is deleted at the provider with the site's key and
  counted until that succeeds. Once an hour the provider accounts are
  listed for machines with a credit name that are on no record: one an
  account still holds goes back on record, and one nobody holds is
  deleted the second time it is seen.
- All machines on credit together may cost the site at most $60 an hour
  (`HF_CREDIT_MAX_BURN`; RunPod's own cap on a new account is $80), and no
  new machine is started when the site's RunPod balance is under $10 or
  two hours of the card asked for.
- The site's key never reaches a browser or a rented machine's
  environment, private-registry logins are not offered on the site's
  account, and all accounts share one budget of API calls so one busy page
  cannot use up RunPod's rate limit for everyone. One account gets twelve
  starts, stops and rents a minute, and the meter's own stops and
  deletions go ahead of the budget.

The owner's view is `GET /api/credit/admin` (signed in with an address in
`ADMIN_EMAILS`): every account with credit, every machine and what it has
cost, the site's balance at each provider, machines on the provider
account that no ledger owns, addresses marked at deletion, and bills held
for review. `POST` to it with `{ email, action: "freeze" | "unfreeze" |
"adjust", usd, note }` sets an account right by hand (`unfreeze` with an
address also clears its mark), and `{ action: "settle", machine:
"runpod:<id>", apply: true | false }` settles a held bill as billed or as
metered. Setting it up is in DEPLOY.md.

Tested against stand-ins for RunPod and Stripe (`test/credit.test.js`).
Not yet run against the real thing: a real Stripe payment and webhook;
Vast.ai's charges endpoint, which the hourly settling reads (if its shape
is not what the code expects, nothing is settled and the meter's own
count stands); and renting on the site's Vast.ai key at all.

## Vast.ai as a second place to rent

_Machine image 24 and later._

A Vast.ai key (Settings, under RunPod's; `VAST_API_KEY`, kept like the
RunPod key) adds Vast.ai's cards to the same list: each size keeps its
RunPod row, and gets a row of Vast.ai's cheapest offer for it, marked
"Vast.ai" with the host's place and its download price. The model window's
size list holds both too. Either key alone works.

- `src/vast.js` speaks Vast.ai's API (console.vast.ai/api/v0): offers from
  `POST /bundles/` (verified, rentable, not rented, the card count, CUDA
  12.4 or newer, two direct ports, reliability 0.95, 200 Mb/s down, amd64,
  on-demand, the price with 50 GB of disk), rent with `PUT /asks/{id}/`
  (the image, the disk, label "huggingfound", runtype "args" so the
  image's own entrypoint runs, `-p 11434:11434` and `-p 7860:7860`),
  `GET /instances/{id}/` (`{"instances": null}` once gone), `PUT` with a
  state to stop or start, `PUT /instances/reboot/{id}/`, `DELETE`.
- `rent.js` keeps one rental: the machine in force says where it is
  (`RUNPOD_POD_PROVIDER` "vast"), and stop, start, restart, delete, the
  status, the idle stop, the spend cap, "Rent when available" (RunPod's
  card first, then Vast.ai's, within the price) and the other machines on
  the account all branch on it. A Vast.ai disk cannot be grown (the grow
  step says to replace the machine); its price a GB a month is the host's
  (`RUNPOD_POD_DISK_RATE`), the same running or stopped.
- HTTPS: Vast.ai gives only the host's IP and mapped ports. With
  `HF_TUNNEL=1` the image's start.sh opens a Cloudflare quick tunnel for
  Ollama and one for the agent (cloudflared is in the image, image 24);
  the agent reads their addresses from the logs and says them on /health
  (`tunnels`). The site asks that at the mapped agent port over plain HTTP
  with the machine's secret, keeps them (`RUNPOD_POD_URL`,
  `RUNPOD_POD_AGENT_URL`, only `https://*.trycloudflare.com`), and points
  chat and pictures at them. They change at every start, so a stop or
  start forgets them and they are learned again.
- A machine that runs while its addresses are still unknown says what
  the wait is on (`tunnelWait` in the status): `port` (Vast.ai has given
  no public address), `unreachable` (the host's port does not answer the
  site), `refused` (the agent turns the secret away) or `cloudflare` (the
  agent answers and has no address yet). The step takes seconds as a
  rule, so after three minutes the model's window and the Settings card
  say which it is and that the hour is billing. Only `cloudflare` mends
  itself. One once sat at this step for 22 minutes with a bar that looked
  fine.
- A machine that will not come up is ended by the site, not left for the
  person to notice (`checkStart` in rent.js, once a minute from the
  server's watch, so with the page closed too). A start is watched from
  the rent or the Start (`RUNPOD_POD_UP` "0") until Ollama or the agent
  answers ("1"), and each thing it can be waiting on has a limit
  (`START_LIMITS`, minutes): the host starting the container, 15 at
  RunPod and 25 at Vast.ai from when the machine was asked for, since
  that is the image download; then, from when the container began to
  run, 5 for an address Cloudflare has not given, 3 for a host port that
  does not answer or gives no address, 2 for an agent that turns the
  secret away, 6 for a machine where nothing answers. The status carries
  the deadline (`giveUpAt`, `giveUpWhy`) and the page says it while the
  person waits.
- Past the deadline a machine that has never answered is deleted, since
  nothing is on it and a stopped machine still bills for its disk; one
  that has run before (`RUNPOD_POD_EVER_UP`) is stopped, so its models
  are kept (`RUNPOD_LAST_STOP` "nostart:<why>"). What happened is kept
  for a day (`RUNPOD_GAVE_UP`, `gaveUp` in the status), pushed to the
  browser, said once as a notice and kept in the bar with Rent another,
  which opens renting with the same size, place and disk chosen. The
  next rent leaves that host out: a Vast.ai host by its machine id
  (`RUNPOD_BAD_HOSTS`, a day), a RunPod data centre as a slow one.
- A GPU rented from a model's window starts that model's first download
  by itself as soon as the machine has an address to send it to, so the
  download is under way the moment the machine answers
  (`startAfterRent` in run-where.js).
- The agent's idle stop asks Vast.ai to stop the machine
  (`CONTAINER_ID`, `CONTAINER_API_KEY`, which Vast.ai sets in every
  container) before exiting, since an exited container there would leave
  the card billing; and the site stops a machine whose container ended
  while it was meant to run.
- A stopped Vast.ai machine starts again only on its own host; while that
  card is taken it waits, and the panel says so (`waitingForGpu`) with
  Replace the machine.

Not yet verified on Vast.ai itself: the search filters as Vast.ai takes
them, a rent, the image pull time, the tunnels coming up and carrying
chat streams and picture jobs, the self-stop with the container key.

## Rent when available

A sold-out size offers "Rent when available" (Settings and the model
window). The person sets the most it may cost an hour (the listed price
plus 15% to begin with), the disk, how long to watch (1 to 72 hours) and
how long to hold the machine once rented (0 to 240 minutes). The watch is
kept with the account (`RUNPOD_WATCH`, plain "gb|disk|price|since|until|
hold|origins") and checked by the server every minute (`checkWatches`,
also at once when it starts), so it runs with the page closed and through a
restart of the site (`accounts.withWatch()`). On a free card within the
price it rents, sets `RUNPOD_HOLD_UNTIL` (the idle stop and the page's
still-there check stand aside until then), and keeps the outcome in
`RUNPOD_WATCH_RESULT` ("rented|at|text", also "expired" and "cancelled").

How the person is told: a Web Push notification (VAPID keys made once in
DATA_DIR/push-keys.json; the browser's subscription kept with the account
as `RUNPOD_PUSH`; `public/sw.js` shows it and opens the site on a click),
which appears as a system notification with the tab closed while the
browser runs. With the tab open, the page polls every 30 s and adds a
chime, a "● GPU rented" tab title and a notice; on coming back later it
tells once (`watchSeen` in this browser). Not yet seen on a real phone or
desktop push service.

## Blackwell cards and the Community Cloud

RunPod's Secure Cloud had no A100, H100 or H200 free for hours while its
console listed Blackwell cards (RTX PRO 6000 96 GB, RTX 5090, B300 MIG)
and Community Cloud stock. The image is now built against CUDA 12.8 with
compute 10.0 and 12.0 for stable-diffusion.cpp, and torch from the cu128
index, so Blackwell cards are offered (a Blackwell pod asks for a host
with CUDA 12.8; others still 12.4, the libraries running on any 12.x
driver by minor-version compatibility). GB200/GB300 stay out: ARM hosts.
Not yet run on a Blackwell card.

`RUNPOD_COMMUNITY=1` (Settings, "Also rent from RunPod's Community
Cloud", off by default) asks the catalogue with `cloud=COMMUNITY` as well;
Secure cards stay first, Community ones fill a size Secure has none of,
priced from `price.community`, rented with `cloud: "COMMUNITY"` and no
data-centre placement, and labelled in the list and the bar
(`RUNPOD_POD_CLOUD`).

## Settings for visitors, and a Vast.ai key at the rent prompt

On the hosted site the Settings button shows for everyone, signed in or
not. A visitor who saves a key there (RunPod, Vast.ai, Anthropic, Hugging
Face or Civitai) becomes a guest through `/api/guest`, which now takes all
five; the page routes a visitor's saves there and skips their clears,
and `/api/settings` answers 401 to a visitor so nothing is dropped on the
floor. The guest's keys and machine last twelve hours after the last use,
as before. The model window's "Renting a GPU takes a RunPod or Vast.ai
API key" prompt takes either key or both; one is enough to rent.

## Visitors see no adult or video models, and no LoRAs

On the hosted site a visitor the server does not know (no session, or a
guest whose keys hold no Anthropic key) gets a filtered catalogue:
`fullAccess(ctx)` in src/server.js is true on your own copy, for anyone
signed in, and for a guest with `ANTHROPIC_API_KEY` in their settings;
otherwise `forVisitors(m)` (not `adult`, `kindOf(m) !== "video"`) is
applied to `/api/find` (hub, scan and picks; Civitai hits marked nsfw
dropped), `/api/search`, `/api/models` and `/api/voices/search`, and
`/api/model` answers 403 for an adult or video model, as do the four
`/api/loras` routes. `/api/state` carries `access.full`; the page hides
the "video generation" example and the LoRA fold, and a line at the top
of a model's window (`.visitor-note`), where a model is about to be used,
says what opens them (2026-10-28: moved there from the front page's
hint). Nothing about adult content is advertised to a visitor.
Page and server: a Render deploy, then a reload; no GPU change.
