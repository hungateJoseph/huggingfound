# The daily checks

Once a day the live site is looked at the way a visitor meets it. For
those checks nothing is paid for, no model is asked, and no GPU is rented:
they take a few minutes and send about as many requests as a dozen
visitors would. One check does cost money, and is kept apart: last of
all a GPU is rented at each provider to see that it comes up, at no more
than a dollar a day each (see Renting a GPU below). (The
[tester](../tester/README.md) is the other daily job: Claude using the site
as a person, with a budget.)

    npm run test:daily                        the live site, everything
    node tools/daily/run.mjs --local          a copy started here, with a stand-in Hub
    node tools/daily/run.mjs --only pages --profiles chrome,iphone
    node tools/daily/run.mjs --signed-out     leave the tester's account out of it
    node tools/daily/run.mjs --only spinup    only rent the GPUs
    node tools/daily/run.mjs --no-spinup      everything but renting

The report is `~/HuggingFound-tests/<date>-daily/report.md`: what failed,
what is worth a look, what is new since the last run, and how long each
page took. Pictures of anything that failed lie beside it. The run ends
with a notification on the Mac when something failed or something new
turned up.

## What is checked

**Pages and buttons**, in Chrome, Firefox and Safari on a desktop, and in
Safari on an iPhone 15 and Chrome on a Pixel 7 (their screens, touch and
all):

- every page loads, and in good time: first byte, load, largest paint,
  layout shift and weight against the budgets in `budgets.mjs`, and against
  what the same page took over the last week;
- nothing is out of place: no sideways scroll, nothing past the edge, no
  words cut off in their box, no control lying under another, no tick box
  parted from its words, no picture that failed to load;
- on a phone, nothing too small to tap or to read, and no field an iPhone
  zooms into;
- the page can be read by everyone: a language, one main heading, names on
  controls, descriptions on pictures, words not too faint;
- no error in the console and no request that fails;
- a search shows models, a model's window opens and closes, Browse lists
  models by kind, Settings and the sign-in windows open, swap and close,
  and the links at the foot lead somewhere;
- Compare models, as far as it goes for nothing: two models are picked
  from the results, the comparison is set up with its prompt, picture,
  efforts and machine, and it is put away again without being started;
- Test for feature is offered under a chat box and says what it sends to
  Anthropic; signed in, the site says what the test will ask. No test is
  started, since one needs a model on a machine and Claude to mark it;
- nothing was spent: see below;
- with the tester's account (in Chrome and on the iPhone): signing in,
  changing the name and seeing it changed in the bar and after a reload
  (then changed back), and signing out, which must end the session on the
  server too;
- the pages that only change when someone changes them (How to use, About,
  Privacy) look as they did the day before.

**Links**: every link on the pages is followed once. The site's own must
answer; someone else's is called broken only when it says the page is gone.

**Words**: the text of the pages, and the sentences the scripts hold for
them, are checked for spelling against a dictionary and `words.txt`, and
for the slips a dictionary cannot see ("a hour", "the the", "its a", a
space before a comma, a bracket left open). A word the check does not know
is either a slip to fix or a new word for `words.txt`. `npm test` runs the
same proofreader over the files in `public/`, so a slip is caught before
it is deployed.

**Security**, looked at from outside:

- plain http goes to https, the certificate is not about to run out, and
  old TLS versions are refused;
- the headers that guard a page are there, and the server does not name
  what it runs on;
- private files are not handed out, by their names or by `..` in a path;
- what belongs to an account or to the owner turns a stranger away
  (renting, downloading and a test for a feature among them), and a
  made-up session cookie opens nothing;
- another site cannot use the API through a visitor's browser;
- odd input (a path as a model's name, a search far too long, JSON that is
  not JSON, a payment notice Stripe did not sign) is refused without the
  site failing or showing its insides;
- a wrong sign-in does not say whether the account exists;
- what is typed into the search box is shown, never run;
- no key is in a file the site serves, scripts come only from known
  places, and `npm audit` knows of no hole in the packages.

## Renting a GPU

Starting a machine is where the site has let people down most, and no
stand-in shows it: a host that never starts the container, a Vast.ai
machine that Cloudflare gives no address. So once a day a real one is
rented at each provider the tester's account can rent from (a key of its
own for RunPod or Vast.ai, or credit), as the last thing in the run:

- the cheapest free card is rented with the smallest disk;
- the wait is timed, from the rent to the provider running it, the
  container starting, its address (Vast.ai) and Ollama and the agent
  answering, against a time to aim for and a limit (`SPINUP` in
  `budgets.mjs`: 8 minutes at RunPod, 15 at Vast.ai);
- a small chat model is downloaded through the site and asked one
  question straight from here, as a browser would, so "ready to use" is
  measured and not only "running";
- the machine is deleted, whatever became of it, and the account is
  asked again to see that it is gone. A machine that would not delete is
  the loudest failure there is, with its id.

A machine not answering by the limit is a failure that says what the
start was waiting on. When the site ends the machine itself first (it
gives up on one that will not come up), that is a failure of the start
too, with the site's reason.

Each provider's test may cost a dollar a day and no more, whatever the
card costs an hour. Before anything is rented the worst case (the card
for the whole time limit, and a quarter over) is written to
`~/HuggingFound-tests/spinup-spend.json`; a card that the rest of today's
dollar does not cover is not rented, and the report says so. When the
test ends the worst case is replaced by what it cost. A run that dies in
the middle leaves the worst case counted, the next run deletes its
machine before doing anything else, and a run stopped from the keyboard
deletes its machine on the way out. A machine already on the tester's
account is never touched: nothing is rented that day. A typical run costs
a few cents.

The test is left out with `--signed-out`, `--local` or `--no-spinup`, and
when the tester's account is not set.

## What it will not do

The security probes are the light kind that is safe on a live site. Each
is one ordinary request to the site itself, half a second apart, about a
hundred in all. There is no flood, no scanning of ports, no guessing of
passwords (two wrong sign-ins a day, far under the limit that locks an
address out), and nothing is written or deleted. Nothing is sent to
Stripe, Google, RunPod, Hugging Face or the host: the unsigned payment
notice goes to the site's own address, which refuses it before anything
looks inside. If the site starts answering 429 or failing, the probes stop.

The page checks cost nothing, and not by care alone. In every browser a request
that would rent or start a machine, download onto one, start a test that
Claude marks, or take a payment is answered by the check itself and never
reaches the site (the list is `SPENDS` in `budgets.mjs`). A check that
sends one fails as "nothing was spent". When a feature that costs money is
added to the site, its path goes on that list before its check is written.

The page checks make two searches per browser, for the same words every
day. No account is made on the live site; the account checks use the
tester's own, from `tools/tester/.env`, and are left out when it is not set.

This is not a penetration test by a person, and passing it does not mean
the site is safe: it means the doors that are easy to try are still shut.

## Running it every day

cron, on Linux or a Mac (07:15 every day):

```cron
15 7 * * * cd /path/to/huggingfound && /usr/local/bin/node tools/daily/run.mjs >> "$HOME/HuggingFound-tests/daily.log" 2>&1
```

On a Mac a launchd job does the same and also runs a day that was missed
because the computer was asleep: a plist in `~/Library/LaunchAgents` with
`node` and the path to `tools/daily/run.mjs` as its `ProgramArguments`,
and the hour and minute as its `StartCalendarInterval`.

A laptop asleep with its lid shut wakes for a few seconds every quarter
of an hour, and launchd takes one of those for the computer being on.
Checks begun then met a site that stopped answering mid-click, failed in
every browser and took most of a day to say so. So a run (`awake.mjs`
beside the tester):

- asks the Mac to stay awake for as long as it works;
- started by launchd, waits until the computer has been awake for half a
  minute before it begins, and files its report under that day. On its
  battery with the lid shut that is not enough: the screen has to be on,
  or the charger in. A run from a keyboard begins at once;
- waits for the tester when the tester is at work, and the tester for it
  (`running.lock` beside the reports): launchd starts both at once after
  a night asleep, they sign in with one account, and each slowed the
  other's searches and changed the name the other was reading;
- drops what a check found when the computer slept during it, and does
  that check again once the computer is awake: three times at most, and
  then the report says what was left out.

On mains power the run carries on with the lid shut. On its battery
macOS sleeps a shut laptop whatever is asked, so the run waits for it
to be opened or plugged in. A computer that is switched off, or whose
battery ran out, runs nothing that day: launchd makes up for sleep, not
for that. Renting a GPU is never done twice: a sleep in the
middle of it is a warning in the report.

## Browsers

    npx playwright install chromium firefox webkit

On macOS 14 and older, Playwright can no longer drive the build of Safari's
engine that the system is able to run, and a page never opens. Playwright
1.59 still can. Kept beside the reports, it is what the checks use for
Safari when it is there:

    mkdir -p ~/HuggingFound-tests/safari-engine && cd ~/HuggingFound-tests/safari-engine
    npm init -y && npm install playwright-core@~1.59.0

Without it the two Safari profiles are reported as not run, and the rest goes on.
