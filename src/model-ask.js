// Asks a model one test question and waits for the answer, without anyone
// having to watch it. A small model can stall in several ways: it says
// nothing at all, it thinks in circles and never answers, it comes back
// empty, or it repeats one line until the cap. Each is noticed here, the
// reply is stopped, and the model is poked: asked again with a line
// saying what went wrong, and not the same way twice. One that thought
// and never answered is handed its own notes and more room; one that came
// back empty is asked the other way about thinking. Two pokes at most;
// after that the question is recorded as unanswered and the test moves on.

export class ModelError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

// How the chat box's three efforts reach the model: whether it thinks
// first, and for Thorough the same instructions the chat box sends.
export const EFFORTS = {
  quick: { think: false },
  standard: {},
  thorough: { think: true, system: "Take your time. Think the problem through step by step, consider what could go wrong, and check your work before you answer. Be thorough and precise." },
};

const NUDGES = {
  quiet: "You have not answered yet. Give your answer now, briefly and directly.",
  stopped: "You stopped partway. Finish your answer from where you left off, briefly.",
  thinking: "You have been thinking for a while without answering. Stop there and give your best answer now, in a few sentences.",
  thought: "You thought it through and then gave no answer. Stop thinking and give your answer now, from your notes, in a few sentences.",
  empty: "Your reply came back empty. Answer the question directly, in a few sentences.",
  loop: "Your reply began repeating itself. Start again and answer once, briefly.",
};
const BLUNT = "Answer now, in one short paragraph. ";
// A poke after thinking with no answer gets room for both: some models
// think with thinking switched off, and the cap counts their thoughts.
const ROOM = [1000, 4000];
// How much of its own thinking a model is handed back, in words.
const NOTES = 1200;

// The next turn after a stall. Not the turn that stalled over again: the
// same question under the same settings stalls the same way.
function pokeTurn({ why, nudge, system, prompt, last, think, tokens }) {
  const ask = { role: "user", content: prompt };
  const notes = last.thinking.trim().split(/\s+/).slice(-NOTES).join(" ");
  if ((why === "thought" || why === "thinking") && notes) {
    const room = why === "thought" ? Math.min(ROOM[1], Math.max(ROOM[0], tokens * 2)) : Math.max(300, Math.round(tokens / 2));
    return { messages: [...system, ask, { role: "assistant", content: `My notes so far, before answering:\n${notes}` }, { role: "user", content: nudge }], think: false, tokens: room };
  }
  // A reply that stopped partway is the model's turn to finish.
  if (why === "stopped") return { messages: [...system, ask, { role: "assistant", content: last.text }, { role: "user", content: nudge }], think: false, tokens: Math.max(300, Math.round(tokens / 2)) };
  // With nothing written there is no turn of the model's to answer, so
  // the nudge goes with the question; two user turns in a row confuse
  // some chat templates. A model empty with thinking off is left to
  // think if it will, with room for it.
  const messages = [...system, { role: "user", content: `${prompt}\n\n${nudge}` }];
  if (why === "empty" && think === false) return { messages, think: undefined, tokens: Math.min(ROOM[1], Math.max(ROOM[0], tokens * 2)) };
  return { messages, think: false, tokens: Math.max(300, Math.round(tokens / 2)) };
}

// The same stretch of text three times over at the end of a reply is a
// model stuck on a line, not one writing an answer.
export function repeating(text) {
  if (text.length < 600) return false;
  const tail = text.slice(-100);
  const first = text.indexOf(tail);
  const second = text.indexOf(tail, first + 1);
  return second !== -1 && text.indexOf(tail, second + 1) !== -1 && second - first < 400;
}

// `send(body, signal)` opens the chat and resolves with the response.
// `quietMs` is how long a reply may say nothing before it is poked, and
// `loadMs` how long the model may take to load before the first question.
// A poke needs `minLeftMs` of the question's time left to be worth making.
export function createAsker({ send, now = Date.now, quietMs = 30e3, loadMs = 10 * 60e3, tickMs = 500, maxPokes = 2, minLeftMs = 5000 } = {}) {
  // One reply, watched. Resolves with what was written and why it ended:
  // `stopped` is "quiet", "thinking", "loop" or "time" when the watch
  // ended it, null when the model did.
  async function reply({ model, messages, think, tokens, numCtx, deadline, quiet, signal }) {
    const stop = new AbortController();
    const began = now();
    let heard = began;
    let stopped = null;
    let text = "";
    let thinking = "";
    let stats = null;
    let doneReason = "";
    let finished = false;
    const end = (why) => {
      if (stopped) return;
      stopped = why;
      stop.abort();
    };
    const onAbort = () => end("user");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) end("user");
    const watch = setInterval(() => {
      const t = now();
      if (t >= deadline) end("time");
      else if (t - heard >= quiet) end("quiet");
      else if (think !== false && thinking && !text && t - began >= (deadline - began) * 0.6) end("thinking");
      else if (repeating(text)) end("loop");
    }, tickMs);
    const options = { num_predict: tokens, temperature: 0.2, ...(numCtx ? { num_ctx: numCtx } : {}) };
    try {
      const res = await send(JSON.stringify({ model, messages, stream: true, ...(typeof think === "boolean" ? { think } : {}), options }), stop.signal);
      if (!res.ok) {
        const why = (await res.text().catch(() => "")).trim().slice(0, 300);
        throw new ModelError(res.status === 404 ? `The model did not answer (HTTP 404). Is ${model} downloaded?` : `The model's server replied HTTP ${res.status}${why ? `: ${why}` : ""}.`, [403, 404].includes(res.status) ? res.status : 502);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        heard = now();
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          let j;
          try {
            j = JSON.parse(line);
          } catch {
            continue;
          }
          if (j.error) throw new ModelError(`The model's server said: ${String(j.error).slice(0, 300)}`);
          text += j.message?.content ?? "";
          thinking += j.message?.thinking ?? "";
          if (j.done) {
            finished = true;
            doneReason = j.done_reason ?? "";
            if (j.eval_count && j.eval_duration) stats = { tokens: j.eval_count, seconds: j.eval_duration / 1e9 };
          }
        }
      }
    } catch (err) {
      // Stopped by the watch: what was written so far stands.
      if (!stopped) throw err instanceof ModelError ? err : new ModelError(`The model could not be reached: ${err.message}`);
    } finally {
      clearInterval(watch);
      signal?.removeEventListener("abort", onAbort);
    }
    return { text, thinking, stopped, doneReason, finished, stats, seconds: (now() - began) / 1000 };
  }

  return {
    // Waits for the model to be loaded and answering, before any question
    // is timed: a model of a hundred gigabytes is read off the disk for
    // minutes, and a question asked meanwhile would only run out its
    // clock. One word is asked for, in the context the run will use, so
    // the questions do not load it again. Resolves with how long it took;
    // a model not up within `loadMs` is an error, as one that fails to
    // load is.
    async warm({ model, numCtx = 0, signal = null, ms = loadMs }) {
      const began = now();
      const last = await reply({ model, messages: [{ role: "user", content: "Reply with the one word: ready" }], think: false, tokens: 8, numCtx, deadline: began + ms, quiet: ms, signal });
      const seconds = (now() - began) / 1000;
      if (last.stopped === "user") return { outcome: "stopped", seconds };
      if (!last.finished) throw new ModelError(last.stopped ? `The model had not loaded after ${Math.round(ms / 60e3) || 1} minute${Math.round(ms / 60e3) > 1 ? "s" : ""}. Chat with it once to see it load, then run the test again.` : "The model's reply ended before its last line while it was loading.");
      return { outcome: "ready", seconds };
    },

    // Resolves with { text, outcome, pokes, seconds, speed, unasked, stall }.
    // `outcome` is "answered", "cut" (the token or time cap ended it
    // mid-answer), "silent" (nothing came, pokes and all) or "stopped"
    // (the run was). `unasked` says the model thought with thinking off;
    // `stall` is how a silent one ended: "time" when its time ran out,
    // else the reason for the last poke.
    async ask({ model, prompt, effort = "standard", tokens = 1000, ms = 60e3, numCtx = 0, signal = null, onPoke = () => {} }) {
      const set = EFFORTS[effort] ?? EFFORTS.standard;
      const began = now();
      const deadline = began + ms;
      const system = set.system ? [{ role: "system", content: set.system }] : [];
      const pokes = [];
      let kept = "";
      let speed = null;
      let last = null;
      let unasked = false;
      let why = null;
      let turn = { messages: [...system, { role: "user", content: prompt }], think: set.think, tokens, quiet: quietMs };
      for (;;) {
        last = await reply({ model, numCtx, deadline, signal, ...turn });
        if (last.stats?.seconds > 0) speed = last.stats.tokens / last.stats.seconds;
        if (last.stopped === "user") return { text: kept + last.text, outcome: "stopped", pokes, seconds: (now() - began) / 1000, speed, unasked };
        const wrote = last.text.trim();
        const thought = Boolean(last.thinking.trim());
        if (thought && turn.think === false) unasked = true;
        // A reply the model ended itself, or the token cap did, with
        // thoughts and no answer is not an empty one.
        why = last.stopped === "loop" ? "loop" : last.stopped === "thinking" ? "thinking" : last.stopped === "quiet" ? (wrote ? "stopped" : "quiet") : !wrote && last.stopped !== "time" ? (thought ? "thought" : "empty") : null;
        // A reply stuck on one line is thrown away; one that stopped
        // partway is kept, and the model asked to finish it.
        if (why !== "loop") kept += last.text;
        if (!why || pokes.length >= maxPokes || deadline - now() < minLeftMs) break;
        pokes.push(why);
        onPoke({ why, n: pokes.length });
        const nudge = (pokes.length > 1 ? BLUNT : "") + NUDGES[why];
        turn = { ...pokeTurn({ why, nudge, system, prompt, last, think: turn.think, tokens }), quiet: quietMs };
      }
      const text = kept.trim();
      // A stream that closed without its last line was cut off, not finished.
      const cut = last.stopped === "time" || last.stopped === "loop" || last.doneReason === "length" || (!last.stopped && !last.finished);
      const stall = text ? null : last.stopped === "time" ? "time" : why ?? "empty";
      return { text, outcome: !text ? "silent" : cut ? "cut" : "answered", pokes, seconds: (now() - began) / 1000, speed, unasked, ...(stall ? { stall } : {}) };
    },
  };
}
