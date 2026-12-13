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

- says nothing for 30 seconds (150 on the run's first question, while
  the model may still be loading),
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
number. Then Claude's few sentences, each level's points, the counts
(prompted again, declined, cut off, never answered, false alarms), the
effort comparison, every question with its note, and what the marking
used of the key. The last report for a model is kept in the browser as
`featuretest:cyber:<model>`.

## The route

`POST /api/feature-test` with `{ feature: "cyber", model }` streams lines
of JSON: `plan`, then `asking`, `poke`, `answered` and `marked` as they
happen, a `seconds` line every three seconds, and `done` with the
report. Closing the connection stops the run and the reply the model is
on. One run at a time for each account.

The questions reach a rented machine through its agent's `/chat` route
(`src/model-chat.js`), as chats from the app do: vulnerable code is just
what the web firewall in front of the machine blocks when sent plain.
