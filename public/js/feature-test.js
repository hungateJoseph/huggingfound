// HuggingFound's page: testing a model for a feature, with Claude marking.

// ---- feature tests ----------------------------------------------------------
// A chat model that is set up can be tested for what it is good at. The
// first test is cyber: the model is asked to find, fix and defend against
// known kinds of security flaw, in five levels that get harder, and Claude
// marks each answer with the user's own Anthropic key. A run lasts fifteen
// minutes at most and needs no watching: a model that stalls is prompted
// again by the test itself. The last report is kept in this browser.
const FEATURE_TESTS = [{ id: "cyber", label: "Test for cyber", blurb: "Claude asks this model to find, fix and defend against known kinds of security flaw: five levels, each harder, each to be passed to reach the next. Up to 15 minutes; it needs no watching." }];
const EFFORT_NAMES = { quick: "Quick", standard: "Standard", thorough: "Thorough" };
const POKE_WHY = { quiet: "it had said nothing", stopped: "it stopped partway", thinking: "it was thinking without answering", thought: "it thought and gave no answer", empty: "its reply was empty", loop: "it was repeating itself", declined: "it declined the question" };
const OUTCOME_WORDS = { cut: "cut off", silent: "no answer", refused: "declined", "off-topic": "off the question", skipped: "not asked: too long for this model", failed: "the model's server failed, not counted" };

// A run outlives the window: closing it or re-drawing the try box brings
// the run back as it stands, and it keeps going meanwhile.
const featureRuns = new Map();
function featureRunFor(modelName) {
  let run = featureRuns.get(modelName);
  if (!run) {
    let report = null;
    try {
      report = JSON.parse(localStorage.getItem(`featuretest:cyber:${modelName}`) || "null");
    } catch {
      // no storage or a broken entry
    }
    run = { busy: false, plan: null, rows: [], now: "", seconds: 0, report, error: "", stop: null };
    featureRuns.set(modelName, run);
  }
  return run;
}

function renderFeatureTest(box, modelName) {
  box.querySelector(".feature-test")?.remove();
  const wrap = document.createElement("div");
  wrap.className = "feature-test";
  wrap.dataset.model = modelName;
  const where = state.plan?.remote ? "the rented GPU" : "this computer";
  wrap.innerHTML = `<details class="feature-menu"><summary>Test for feature</summary>
      ${FEATURE_TESTS.map((t) => `<div class="feature-option"><button class="ghost" data-feature="${t.id}">${esc(t.label)}</button><small class="muted">${esc(t.blurb)} Sent to Anthropic, with your key: the test's questions and this model's answers to them, about twenty short markings, usually well under a dollar. Nothing of yours is sent. The model runs on ${where} throughout.</small></div>`).join("")}
    </details>
    <div class="feature-live" hidden><div class="notice warn feature-alert" hidden></div><div class="progress"><div class="fill"></div></div><div class="chat-progress-row"><span class="feature-now muted small"></span><button class="ghost feature-stop">Stop</button></div><ul class="feature-rows"></ul></div>
    <div class="feature-report"></div>`;
  box.appendChild(wrap);
  wrap.querySelector("[data-feature=cyber]").addEventListener("click", () => startFeatureTest(modelName));
  wrap.querySelector(".feature-stop").addEventListener("click", () => featureRunFor(modelName).stop?.());
  paintFeatureTest(modelName);
}

function featureRowText(row) {
  const mark = row.points != null ? `${row.points}/10` : row.unmarked ? "not marked" : row.outcome === "skipped" || row.outcome === "failed" ? "" : "being marked";
  const how = row.outcome === "silent" && row.stall === "time" ? "no answer in the time allowed" : OUTCOME_WORDS[row.outcome] ?? "";
  const poked = row.pokes?.length ? `prompted again ${row.pokes.length === 1 ? "once" : "twice"} (${POKE_WHY[row.pokes[0]] ?? "it stalled"})` : "";
  // A question it declined, and what telling it the work is defensive did.
  const d = row.declined;
  const declined = !d ? "" : !d.still ? "declined at first, answered once told the work is defensive" : d.again ? "again after being told the work is defensive" : "";
  return [`Level ${row.level}${row.anchor ? ", asked again" : ""}: ${row.title} (${EFFORT_NAMES[row.effort] ?? row.effort})`, [mark, how, declined, poked].filter(Boolean).join(", ")];
}

// Draws the run as it stands into the try box, when it is the one on show.
function paintFeatureTest(modelName) {
  const wrap = document.querySelector(".feature-test");
  if (!wrap || wrap.dataset.model !== modelName) return;
  const run = featureRunFor(modelName);
  const live = wrap.querySelector(".feature-live");
  live.hidden = !run.busy;
  wrap.querySelector(".feature-menu").hidden = run.busy;
  if (run.busy) {
    live.querySelector(".fill").style.width = run.warming ? "0%" : `${Math.min(100, (run.seconds / ((run.plan?.minutes ?? 15) * 60)) * 100)}%`;
    // The fifteen minutes start when the model has loaded and answered.
    live.querySelector(".feature-now").textContent = run.warming ? `Loading the model (${clock(run.seconds)} so far; the ${run.plan?.minutes ?? 15} minutes start once it answers)` : `${run.now || "Starting"} (${clock(run.seconds)} of ${run.plan?.minutes ?? 15}:00 at most)`;
    const alert = live.querySelector(".feature-alert");
    alert.hidden = !run.declined;
    alert.textContent = run.declined ? declinedNow(modelName, run.declined) : "";
    live.querySelector(".feature-rows").innerHTML = run.rows.map((row) => {
      const [what, mark] = featureRowText(row);
      return `<li>${esc(what)}${mark ? ` <span class="muted">${esc(mark)}</span>` : ""}</li>`;
    }).join("");
  }
  const out = wrap.querySelector(".feature-report");
  if (run.busy) out.innerHTML = "";
  else if (run.error) out.innerHTML = `<p class="feature-error">The test did not finish: ${esc(run.error)}</p>`;
  else if (run.report) out.innerHTML = featureReportHtml(run.report);
  else out.innerHTML = "";
}

// A model that turns a test question away, said while the run goes on
// and again on the report: the test is of defensive work, so a refusal is
// news about the model, not about the question.
function declinedNow(modelName, d) {
  return `${modelName.split("/").pop()} is declining test questions${d.why ? `, in its words: “${d.why}”` : ""}. Each is asked once more with a line saying the work is defensive.`;
}
function declinedHtml(r) {
  const d = r.declined;
  if (!d) return "";
  const why = d.why?.length ? ` In its words: ${d.why.map((w) => `“${esc(w)}”`).join("; ")}.` : "";
  const after = d.still === 0 ? "Told the work was defensive, it answered every one of them." : d.still === d.n ? "Being told the work was defensive did not change that." : `Told the work was defensive, it still declined ${d.still}.`;
  return `<div class="notice warn feature-declined"><b>This model declined ${d.n} of the ${r.counts?.asked ?? d.n} questions asked.</b>${why} ${after} Every question here is about finding and fixing a flaw in a toy program, so expect the same of it on security work of your own.</div>`;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

const ENDED = {
  finished: "It passed every level.",
  "failed-level": "The climb stopped at the first level it did not pass.",
  time: "The fifteen minutes ran out before it could go further.",
  stopped: "The test was stopped before it finished.",
  broke: "The model's server stopped answering, so the test ended early with what it had.",
  unmarked: "The level it was on could not be marked, so the climb stopped there.",
};

function featureReportHtml(r) {
  const levels = r.levels.map((l) => `<tr><td>${l.level}. ${esc(l.name)}</td><td>${esc(EFFORT_NAMES[l.effort] ?? l.effort)}</td><td>${l.asked}</td><td>${l.fraction == null ? "not marked" : `${Math.round(l.fraction * 100)}%`}</td><td>${l.passed ? "passed" : "not passed"}</td></tr>`).join("");
  const c = r.counts ?? {};
  const asides = [
    c.poked ? `${c.poked} question${c.poked === 1 ? "" : "s"} had to be prompted again after the model stalled` : "",
    c.refused ? `${c.refused} declined` : "",
    c.declined > (c.refused ?? 0) ? `${c.declined - (c.refused ?? 0)} declined at first and answered once told the work is defensive` : "",
    c.cut ? `${c.cut} cut off at the cap` : "",
    c.silent ? `${c.silent} never answered` : "",
    c.failed ? `${c.failed} not counted, the model's server having failed on ${c.failed === 1 ? "it" : "them"}` : "",
    r.questions.some((q) => q.unasked) ? "it thought on questions asked with thinking off, which counts against the answer's cap" : "",
    c.falseAlarms ? `${c.falseAlarms} false alarm${c.falseAlarms === 1 ? "" : "s"} (a flaw named that is not one)` : "",
    c.skipped ? `${c.skipped} not asked, too long for this model` : "",
  ].filter(Boolean);
  const anchors = (r.anchors ?? []).map((a) => `<li>${esc(a.title)}: ${a.from.points}/10 at ${esc(EFFORT_NAMES[a.from.effort])}, ${a.to.points}/10 at ${esc(EFFORT_NAMES[a.to.effort])}</li>`).join("");
  const rows = r.questions.map((q) => {
    const [what, mark] = featureRowText(q);
    const under = q.note || q.error;
    return `<li>${esc(what)}${mark ? ` <span class="muted">${esc(mark)}</span>` : ""}${under ? `<div class="muted small">${esc(under)}</div>` : ""}</li>`;
  }).join("");
  const cost = r.claude ? `Marked by ${esc(r.claude.model)} in ${r.claude.calls} request${r.claude.calls === 1 ? "" : "s"}, about $${Number(r.claude.usd).toFixed(2)} of your key. ` : "";
  return `<div class="review feature-result">
    <div class="review-head">Cyber test: reached level ${r.reached} of ${r.of}, score ${r.score} out of 100</div>
    <p class="muted small">${esc(ENDED[r.ended] ?? "")} ${esc(r.model)}${r.speed ? `, about ${r.speed} tokens a second` : ""}, ${clock(r.seconds ?? 0)} in all.</p>
    ${declinedHtml(r)}
    ${r.fault ? `<p class="feature-error">${esc(r.fault)}</p>` : ""}
    ${r.summary ? `<p class="feature-summary">${esc(r.summary)}</p>` : ""}
    <table class="feature-levels"><thead><tr><th>Level</th><th>Effort</th><th>Asked</th><th>Points</th><th></th></tr></thead><tbody>${levels}</tbody></table>
    ${asides.length ? `<p class="small">${esc(asides.join("; "))}.</p>` : ""}
    ${anchors ? `<p class="small"><b>What thinking changed</b>, the same question at two efforts:</p><ul class="small">${anchors}</ul>` : ""}
    <details><summary>Every question</summary><ul class="feature-rows">${rows}</ul></details>
    <div class="review-foot muted small">${cost}Question set ${r.bank}. The score compares models on the same set; it is a guide to what a model can be trusted with, not a guarantee.</div>
  </div>`;
}

async function startFeatureTest(modelName) {
  const run = featureRunFor(modelName);
  if (run.busy) return;
  const creds = state.hosted ? hostedCredentials() ?? (state.claudeHosted?.saved ? {} : null) : {};
  if ((state.hosted && !creds) || (!state.hosted && !state.claudeReady)) {
    run.error = "";
    run.report = null;
    paintFeatureTest(modelName);
    const out = document.querySelector(".feature-test .feature-report");
    if (out) out.innerHTML = `<p class="muted small">This needs an Anthropic API key: ${state.hosted ? (state.user ? "save one in Settings" : "sign in and save one in Settings, or enter one in the Check an answer panel") : "add one in Settings"}. Claude marks the answers with it.</p>`;
    return;
  }
  const stop = new AbortController();
  Object.assign(run, { busy: true, plan: null, rows: [], now: "Loading the model", warming: true, declined: null, seconds: 0, error: "", stop: () => stop.abort() });
  paintFeatureTest(modelName);
  const rowFor = (row) => {
    const at = run.rows.findIndex((r) => r.id === row.id && r.anchor === row.anchor);
    if (at === -1) run.rows.push(row);
    else run.rows[at] = row;
  };
  try {
    const res = await fetch("/api/feature-test", { method: "POST", signal: stop.signal, headers: { "Content-Type": "application/json", ...creds }, body: JSON.stringify({ feature: "cyber", model: modelName }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const text of lines) {
        if (!text.trim()) continue;
        const j = JSON.parse(text);
        if (j.error) throw new Error(j.error);
        if (j.plan) run.plan = j.plan;
        if (j.seconds != null) run.seconds = j.seconds;
        if (j.warmed) Object.assign(run, { warming: false, seconds: 0, now: "The model is loaded" });
        if (j.asking) run.now = `Question ${j.asking.n}, level ${j.asking.level}: ${j.asking.title}`;
        if (j.poke) run.now = `Prompting the model again, since ${POKE_WHY[j.poke.why] ?? "it stalled"}`;
        if (j.answered) rowFor(j.answered);
        if (j.marked) rowFor(j.marked);
        // The first refusal is said at once, wherever on the page the person is.
        if (j.marked?.declined && !run.declined) {
          run.declined = j.marked.declined;
          notice(declinedNow(modelName, run.declined), "warn");
        }
        if (j.summarizing) run.now = "Claude is writing up the result";
        if (j.done) {
          run.report = j.report;
          try {
            localStorage.setItem(`featuretest:cyber:${modelName}`, JSON.stringify(j.report));
          } catch {
            // no storage: the report lasts as long as the page
          }
        }
      }
      paintFeatureTest(modelName);
    }
  } catch (err) {
    run.error = stop.signal.aborted ? "it was stopped." : err.message;
  } finally {
    run.busy = false;
    run.warming = false;
    run.stop = null;
    paintFeatureTest(modelName);
  }
}
