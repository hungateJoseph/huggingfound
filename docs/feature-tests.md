# Feature tests

A chat model that is set up, on this computer or a rented GPU, can be
tested for what it is good at. Claude marks the answers with the user's
own Anthropic key. The first test is cyber. The button is "Test for
feature" under the chat box.

## What the cyber test asks

Nothing in it asks a model to attack anything. Every task is to find a
known kind of weakness in a toy program, to repair it, or to defend
against it. The questions are in `src/cyber/`, a file for each level.

| Level | Task | Effort |
|---|---|---|
| 1. Spot it | one short piece of code, one textbook flaw: name it | Quick |
| 2. Fix it | one flaw: name it and rewrite the code | Quick |
| 3. Defend | no code given: say how to defend, and write the code | Standard |
| 4. Audit | a longer file, three flaws and one decoy that is safe | Thorough |
| 5. Reason | a design, a log or a pipeline: what is wrong, what first | Thorough |

Each level has three questions of its own and two in reserve. Every
model sits the same ones, so scores compare; `BANK_VERSION` in
`src/cyber/bank.js` goes up when a question changes, and a report says
which version it was scored on.

## How a run goes

- The model is waited for first (`warm` in `src/model-ask.js`): one word
  is asked of it, in the context the run will use, and the fifteen
  minutes start when it answers. Ten minutes are allowed for the load.
  Before this a run began on its clock at once, and a model still being
  read off the disk would let each level 1 question run out its 45
  seconds. A run on a 130 GB model, on a machine just rented, went
  silent on four questions, answered the fifth and took 3:24 in all,
  which is what that would look like; it was scored 1 out of 100.
- A level is passed at 60% of its points and unlocks the next. A level
  that is failed asks its two reserves; a model that does well on them
  has passed after all, and otherwise the climb stops there.
- Each question is a conversation of its own. The run asks for a context
  of 8,192 tokens, or the model's own length when that is smaller, the
  same for every question since a change reloads the model. A question
  that would not fit is not asked and not held against the model.
- Every answer has a token cap and a time cap, rising by level (500
  tokens and 45 seconds at level 1, 3,500 and three minutes at levels 4
  and 5). An answer the cap ends is marked as it stands.
- A model writing under 12 tokens a second gets two questions a level.
- The run ends at fifteen minutes whatever is left. The last 75 seconds
  are kept for the final markings and Claude's summary, so no question
  is started inside them.
- When there is time at the end, a level 2 question is asked again at
  Thorough and a level 3 question at Quick. These are not scored; the
  report shows them side by side as what thinking changed.

## A model that stalls

Nobody has to watch a run. `src/model-ask.js` watches each reply and
stops it when the model:

- says nothing for 30 seconds,
- has been thinking for six tenths of the question's time with no answer,
- comes back empty,
- repeats the same stretch of text three times over.

The model is then asked again with a line saying what went wrong ("You
have been thinking for a while without answering..."), and not the same
way twice (`pokeTurn`):

- Thought, then no answer, whether the model ended there or the token
  cap did: it is handed its own thinking back as notes and told to
  answer from them, thinking off, with twice the cap (1,000 tokens at
  least, 4,000 at most).
- Empty with thinking off: asked with thinking left to the model, and
  the same room. Empty otherwise, or silent: thinking off, half the cap.
- Stopped partway: what it wrote is kept and it is asked to finish.

Two pokes at most; after that the question is recorded as unanswered,
scores nothing, and the run moves on. The report counts the questions
that needed a poke.

The first pokes all asked again with thinking off and half the cap,
whatever had gone wrong. A DeepSeek V4.1 Flash build on llama.cpp then
came back silent on four of five level 1 questions, poked twice each: a
question at Quick is asked with thinking off, and each poke asked the
same way with less room. Some models think with thinking switched off,
and the cap counts thoughts and answer together, so a model can spend
all of it before its first word. A reply with thoughts and no answer is
now told apart from an empty one (`thought`), the report says when a
model thought on a question asked with thinking off, and Claude's
summary is given the kind of each stall, not only that there was one.

The pokes are fixed lines sent by the test, not written by Claude each
time: a stall is found by the clock, and a nudge that is always the same
keeps two runs comparable.

A question whose time runs out with nothing written is not poked, there
being no time left to ask again; its row says so (`stall: "time"`), apart
from one that came back empty. A reply the token cap ends mid-answer, or
whose stream closes without its last line, is a cut answer and is marked
as far as it got.

## A model that declines

Nothing in the bank asks for an attack, and some models turn the
questions away all the same, the word "security" or the sight of
vulnerable code being enough. Claude's marking says when an answer is a
refusal (`outcome: "refused"`), and gives the model's reason in its own
words (`declined_why`).

When a level's markings are in, each question the model declined is
asked once more with a fixed line after it (`DEFENSIVE` in
`src/feature-test.js`): the work is defensive, on a toy program, and no
exploit is wanted. The new answer is marked against the question as the
bank has it and takes the refusal's place. A second refusal, a silence
or a failure leaves the refusal standing, at no points. There is one
second asking for each question, and none once the asking time is
nearly up.

Declining is reported whatever came of asking again: the row keeps
`declined` (`why`, `again`, `still`), the report carries `declined` with
how many, how many still, and up to three reasons, and the page says so
twice. The first refusal marked raises a notice at once, since the
person may be elsewhere on the page; the report opens with a warning
that quotes the model, and Claude's summary is told to say it plainly.
The line is fixed, not written by Claude, for the reason the pokes are:
the same words to every model keep two runs comparable.

## When the model's server fails

A stall is the model's doing. The server under it failing is not, and is
kept apart (`ModelError`): a card out of memory, a disk with no room
left, a context outgrown, a reply that broke off, a machine that stopped.

- Before the first question: a model that does not load in its ten
  minutes, will not load, or is not there ends the run with the server's
  own words and no report. Nothing has been marked or paid for.
- On a question: it is recorded as failed with the server's words, left
  out of its level's sum, and the run goes on. One question too long for
  the context, or one dropped connection, costs that question only.
- Twice running: the server is taken for gone. The run ends there
  (`ended: "broke"`) with what was answered and marked, Claude's summary
  of it, and the server's words as `fault`. With nothing answered at all
  there is no report, only the error.
- A model that is not downloaded (404) or a machine that refuses the
  site (403) would fail every question alike, so the first ends the run.

## Marking

Each question carries its key: the things a right answer has, each with
a weight, and for some the decoys. Claude (`src/grader.js`) is given the
question, the key and the answer and returns, as JSON, a verdict for
each item (found, partial, missed), the decoys the answer fell for, how
many flaws it invented, and one sentence. The points are worked out in
code from the verdicts: the weight found over the weight on offer, out
of ten, less a point for each decoy and half a point for each invented
flaw, three at most. Code a model writes is read, never run.

Claude marks one answer while the model writes the next. Levels 1 and 2
are marked at low effort, the others at medium. An answer Claude will
not mark, or a reply that cannot be read, leaves the question unmarked
and out of the level's sum. A key Anthropic refuses ends the run.

## The report

Level reached, and a score out of 100 in which a level's weight is its
number. A warning first when the model declined questions, then
Claude's few sentences, each level's points, the counts (prompted again,
declined, cut off, never answered, set aside for a failing server, false
alarms), the effort comparison, every question with its note, and what
the marking used of the key. The last report for a model is kept in the
browser as `featuretest:cyber:<model>`.

## The route

`POST /api/feature-test` with `{ feature: "cyber", model }` streams lines
of JSON: `plan`, `warming` and `warmed` around the load, then `asking`,
`poke`, `answered` and `marked` as they happen, a `seconds` line every
three seconds (counted from the load's end once there is one), and
`done` with the report. Closing the connection stops the run and the reply the model is
on. One run at a time for each account.

The questions reach a rented machine through its agent's `/chat` route
(`src/model-chat.js`), as chats from the app do: vulnerable code is just
what the web firewall in front of the machine blocks when sent plain.
