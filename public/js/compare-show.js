// HuggingFound's page: a comparison on show, while it runs and afterwards, and the list of those kept.

// ---- a comparison on show -----------------------------------------------------
// What was asked, then each model with what it made at each effort, side
// by side, and under each result what made it: the settings, the time,
// the seed. The results themselves are the ones kept under each model;
// one removed there shows here as gone.
function openCompare(run) {
  compare.shown = run.id;
  $("#compare-title").textContent = `Comparison of ${compareModels(run.models.length)}`;
  $("#compare").hidden = false;
  paintCompare(run);
}

const compareWhen = (at) => new Date(at).toLocaleString([], { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
const compareMachineText = (m) => (m ? `${m.gpu || "a rented GPU"}${m.gb ? `, ${m.gb} GB` : ""} at ${m.place}${m.costPerHour ? `, ${money(m.costPerHour)} an hour` : ""}` : "");

// Drawn whole when a result lands or the run ends; the status line and
// the log are painted alone in between, so a clip being watched is not
// started over by every line.
async function paintCompare(run) {
  $("#compare-chip").hidden = !compare.run;
  if (compare.run) $("#compare-chip").textContent = `Comparing: ${compareCount(compare.run)}`;
  if (compare.shown !== run.id || $("#compare").hidden) return;
  const body = $("#compare-body");
  const live = compare.run?.id === run.id;
  const failed = run.rows.filter((r) => r.status === "failed").length;
  body.innerHTML = `<div class="compare-asked"><p class="compare-words"></p>
      ${run.negative ? `<p class="muted small">Avoiding: <span class="compare-avoid"></span></p>` : ""}
      <p class="muted small">Asked on ${esc(compareWhen(run.at))} at ${listText(run.efforts.map((e) => COMPARE_EFFORTS[e].label))} effort, seed ${run.seed}${run.machine ? `, on ${esc(compareMachineText(run.machine))}` : ""}.</p></div>
    ${live ? `<div class="notice info compare-live"><b>${esc(compareCount(run))}.</b> <span id="compare-status"></span><p class="muted small">Keep this tab open; in the background is fine.</p><div class="actions"><button class="ghost" id="compare-halt" ${compare.stopAsked ? "disabled" : ""}>${compare.stopAsked ? "Stopping after this one" : "Stop after this one"}</button></div></div>` : ""}
    ${!live && run.status === "stopped" ? `<div class="notice warn compare-live"><b>Stopped: ${esc(run.why ?? "")}.</b> ${esc(compareCount(run))}.<div class="actions"><button class="primary" id="compare-resume">Go on with it</button></div></div>` : ""}
    ${!live && run.status === "done" && failed ? `<div class="notice warn compare-live">${failed} ${failed === 1 ? "result was" : "results were"} not made.<div class="actions"><button class="ghost" id="compare-resume">Try ${failed === 1 ? "it" : "them"} again</button></div></div>` : ""}
    <div class="compare-grid"></div>
    <details class="compare-log"><summary>The log</summary><pre class="log"></pre></details>
    <p class="tools-row"><button class="ghost" id="compare-save-log">Download the log</button>${live ? "" : `<button class="ghost" id="compare-forget">Remove this comparison</button>`}<button class="ghost" id="compare-all">All comparisons</button></p>`;
  // The words go in as text, exactly as they were typed.
  body.querySelector(".compare-words").textContent = run.prompt;
  if (run.negative) body.querySelector(".compare-avoid").textContent = run.negative;
  if (run.picture) {
    const img = document.createElement("img");
    img.className = "compare-start";
    img.alt = "The picture every model started from";
    img.src = URL.createObjectURL(run.picture);
    body.querySelector(".compare-asked").prepend(img);
  }
  const grid = body.querySelector(".compare-grid");
  for (const m of run.models) grid.appendChild(await compareSection(run, m));
  paintCompareStatus();
  paintCompareLog(run);
  body.querySelector("#compare-halt")?.addEventListener("click", () => {
    compare.stopAsked = true;
    paintCompare(run);
  });
  body.querySelector("#compare-resume")?.addEventListener("click", () => resumeCompare(run));
  body.querySelector("#compare-all").addEventListener("click", openCompareList);
  body.querySelector("#compare-save-log").addEventListener("click", () => saveBlob(new Blob([JSON.stringify(compareRecord(run), null, 2)], { type: "application/json" }), `comparison-${run.id}.json`));
  body.querySelector("#compare-forget")?.addEventListener("click", async () => {
    if (!confirm("Remove this comparison? The pictures and clips it made stay kept under their models until removed there.")) return;
    await forgetCompare(run.id);
    markCompare();
    openCompareList();
  });
}
function paintCompareStatus() {
  const el = $("#compare-status");
  if (el) el.textContent = compare.status;
}
function paintCompareLog(run) {
  const log = compare.shown === run.id ? $("#compare-body .compare-log .log") : null;
  if (!log) return;
  log.textContent = run.log.map((l) => `${new Date(l.at).toLocaleTimeString()}  ${l.text}`).join("\n");
  log.scrollTop = log.scrollHeight;
}

// One model: its name, how it got onto the machine, and its results.
async function compareSection(run, m) {
  const info = run.fetched[m.id];
  const sec = document.createElement("section");
  sec.className = "compare-model";
  // A model that is a folder of files has no one file worth naming.
  const fetched = !info ? "" : [info.file === "model_index.json" ? "" : info.file, info.gb ? `${info.gb.toFixed(1)} GB` : "", info.already ? "already on the machine" : info.seconds ? `fetched in ${shortDuration(info.seconds)}` : "", info.removed ? "removed after its turn" : ""].filter(Boolean).join(" · ");
  sec.innerHTML = `<h3><button class="link compare-open">${esc(m.name)}</button></h3><p class="muted small compare-fetched">${esc(fetched)}</p><div class="compare-row"></div>`;
  sec.querySelector(".compare-open").addEventListener("click", () => {
    $("#compare").hidden = true;
    openModel(m.id);
  });
  const into = sec.querySelector(".compare-row");
  for (const row of run.rows.filter((r) => r.model === m.id)) into.appendChild(await compareCard(row));
  return sec;
}

// One result, or why there is none.
async function compareCard(row) {
  const card = document.createElement("div");
  card.className = `image-card compare-card ${row.status}`;
  card.dataset.effort = row.effort;
  const label = COMPARE_EFFORTS[row.effort].label;
  const entry = row.status === "made" ? await keptResult(row.entry) : null;
  if (!entry) {
    const why = { waiting: "Waiting its turn.", making: "Being made now.", skipped: `Left out: ${row.why}.`, failed: `Not made: ${row.why}.`, made: "Made, and since removed from this browser." }[row.status];
    card.innerHTML = `<p class="compare-effort"><b>${label}</b></p><p class="muted small compare-why"></p>`;
    card.querySelector(".compare-why").textContent = why;
    return card;
  }
  const url = URL.createObjectURL(entry.blob);
  const name = `${entry.kind === "video" ? "clip" : "image"}-${entry.id}.${entry.kind === "video" ? "mp4" : "png"}`;
  card.innerHTML = `<p class="compare-effort"><b>${label}</b> <span class="muted small">${row.took ? `${esc(shortDuration(row.took))} of machine time` : ""}${row.cost ? `, ${money(row.cost)}` : ""}</span></p>
    ${entry.kind === "video" ? `<video class="result-image" src="${url}" controls loop muted playsinline></video>` : `<img class="result-image" src="${url}" alt="">`}
    <details class="compare-made small"><summary>How it was made</summary><p class="muted">${esc([row.settings, row.wordsOnly ? "from the words alone, as it takes no picture" : "", row.loadSeconds > 5 ? `${shortDuration(row.loadSeconds)} to load the model first` : "", `seed ${row.seed}`, mbText(row.bytes || 0), compareWhen(row.madeAt)].filter(Boolean).join(" · "))}</p></details>
    <p class="tools-row"><a class="button" href="${url}" download="${name}">Download</a></p>`;
  card.querySelector(".result-image").setAttribute(entry.kind === "video" ? "title" : "alt", entry.prompt);
  addRating(card, entry);
  return card;
}

// The comparison as a record to keep or pass on: everything but the
// pictures and clips themselves.
function compareRecord(run) {
  return {
    asked: { at: new Date(run.at).toISOString(), prompt: run.prompt, avoid: run.negative || null, picture: run.picture?.name ?? null, efforts: run.efforts, seed: run.seed },
    machine: run.machine,
    status: run.status,
    models: run.models.map((m) => ({ id: m.id, ...(run.fetched[m.id] ?? {}) })),
    results: run.rows.map((r) => ({ model: r.model, effort: r.effort, status: r.status, why: r.why ?? null, settings: r.settings ?? null, seconds: r.took ?? null, loadSeconds: r.loadSeconds ?? null, cost: r.cost ?? null, seed: r.seed ?? null, bytes: r.bytes ?? null, madeAt: r.madeAt ? new Date(r.madeAt).toISOString() : null })),
    log: run.log.map((l) => `${new Date(l.at).toISOString()} ${l.text}`),
  };
}

// ---- the comparisons kept -----------------------------------------------------
function openCompareList() {
  compare.shown = "list";
  $("#compare-title").textContent = "Your comparisons";
  $("#compare").hidden = false;
  const runs = [...compares.values()].sort((a, b) => b.at - a.at);
  const body = $("#compare-body");
  body.innerHTML = runs.length
    ? `<p class="muted small">Kept in this browser, with the words you asked with. None of it is on the site.</p><ul class="compare-list">${runs.map((run) => `<li><button class="link" data-run="${esc(run.id)}"></button><span class="muted small">${esc(compareWhen(run.at))} · ${compareModels(run.models.length)} · ${esc(compareCount(run))}${compare.run?.id === run.id ? " · under way" : run.status === "stopped" ? " · stopped" : ""}</span></li>`).join("")}</ul>`
    : `<p class="muted">No comparison yet. Search for what you want to make, then "Compare models" above the results.</p>`;
  for (const btn of body.querySelectorAll("[data-run]")) {
    const run = compares.get(btn.dataset.run);
    btn.textContent = run.prompt.length > 90 ? `${run.prompt.slice(0, 90)}…` : run.prompt;
    btn.addEventListener("click", () => openCompare(run));
  }
}

$("#compare-list").addEventListener("click", () => (compare.run ? openCompare(compare.run) : openCompareList()));
$("#home-compares").addEventListener("click", (e) => {
  e.preventDefault();
  openCompareList();
});
$("#compare-chip").addEventListener("click", () => compare.run && openCompare(compare.run));
$("#compare-close").addEventListener("click", () => ($("#compare").hidden = true));
// A click beside the window closes it, as Close and Escape do; the run goes on.
$("#compare").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.hidden = true;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("#compare").hidden = true;
});
loadCompares();
