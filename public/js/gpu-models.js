// HuggingFound's page, part 19 of 21: the models on the rented machine.

// ---- the models on the rented machine --------------------------------------------
// One place, reachable from the bar on every view, that lists everything the
// machine holds: chat models and which one is loaded, image models and which
// one is in the GPU, each with Open (its window, planned for the machine)
// and Remove.

function openGpuModels() {
  $("#gpu-models").hidden = false;
  renderGpuModels();
}

async function renderGpuModels() {
  const body = $("#gpu-models-body");
  const sub = $("#gpu-models-sub");
  const r = state.rental;
  if (!r?.rented) {
    sub.textContent = "No GPU is rented.";
    body.innerHTML = "";
    return;
  }
  const [word] = rentalPhase(r);
  sub.textContent = `${r.gpu || "GPU"}${r.gb ? `, ${r.gb} GB` : ""}, ${word}${r.costPerHour != null ? `, ${money(r.costPerHour)} an hour` : ""}.`;
  // The placeholder shows only the first time; a refresh keeps the list in
  // place until the new one is ready, so nothing flickers.
  if (!body.querySelector(".gpu-list, h3")) body.innerHTML = `<p class="muted small">Looking at the machine</p>`;
  let models;
  try {
    models = await api.get("/api/rent/models");
  } catch (err) {
    body.innerHTML = `<p class="muted small">Could not ask the machine: ${esc(err.message)}</p>`;
    return;
  }
  // The machine's own account of itself, to read or to paste when asking
  // for help: what it runs, holds, has loaded, and how its last failures went.
  const reportRow = `<p class="tools-row report-row"><button class="ghost" id="gpu-report">Machine report</button><button class="ghost" id="gpu-report-copy" hidden>Copy the report</button></p><pre class="log small" id="gpu-report-out" hidden></pre>`;
  // One entry per model. The newest download of a model stands for the
  // older tries; while it runs, it stands for the model's own row too,
  // since a folder half-fetched is nothing to open or remove yet, and
  // says what is on the disk so far. A newest try that failed shows on
  // the model's row, with the way on. A download that is done shows as
  // its model alone.
  const newest = new Map();
  for (const run of models.runs ?? []) if (run.model && !newest.has(run.model)) newest.set(run.model, run);
  const runs = (models.runs ?? []).filter((run) => (run.model ? newest.get(run.model) === run && run.status === "running" : run.status !== "done"));
  const coming = new Set(runs.map((run) => run.model).filter(Boolean));
  const failedFor = (m) => {
    const run = newest.get(m.repo ?? m.id ?? "");
    return run && run.status === "failed" ? run : null;
  };
  const onDisk = new Map();
  for (const m of [...(models.images ?? []), ...(models.chat ?? [])]) if (coming.has(m.repo ?? m.id) && m.gb) onDisk.set(m.repo ?? m.id, (onDisk.get(m.repo ?? m.id) ?? 0) + m.gb);
  const listed = (list) => (list ?? []).filter((m) => !coming.has(m.repo ?? m.id));
  const row = (m, kind) => {
    // A folder model is named by its model; its index file is a detail.
    const title = kind === "chat" ? m.name : m.file === "model_index.json" ? `${(m.repo ?? m.id ?? "").split("/").pop() || m.file} (folder model)` : `${m.file}`;
    const live = kind === "chat" ? m.running : m.loaded;
    const failed = failedFor(m);
    return `<li data-kind="${kind}" data-id="${esc(m.id ?? "")}" data-name="${esc(m.name ?? "")}" data-repo="${esc(m.repo ?? "")}" data-file="${esc(m.file ?? "")}">
      <div><div class="name">${esc(title)}</div><div class="sub">${m.id ? `<span>${esc(m.id)}</span>` : ""}<span>${m.gb ? `${m.gb} GB` : ""}</span>${live ? `<span class="pill live">${kind === "chat" ? "loaded, answering" : "loaded in the GPU"}</span>` : ""}${failed ? `<span class="pill bad">last download failed</span><span>${esc(failed.last)}</span>` : ""}</div></div>
      <div class="buttons">${m.id ? `<button class="primary" data-open>Open</button>` : ""}<button class="ghost" data-remove>Remove</button></div>
    </li>`;
  };
  const chatList = listed(models.chat);
  const imageList = listed(models.images);
  const chat = models.chatOk ? (chatList.length ? `<ul class="gpu-list">${chatList.map((m) => row(m, "chat")).join("")}</ul>` : `<p class="muted small">No chat models on it yet. Open a chat model and download it there.</p>`) : `<p class="muted small">Ollama on the machine is not answering${r.status === "EXITED" ? "; the machine is stopped" : " yet"}.</p>`;
  const images = !r.images ? `<p class="muted small">This machine runs chat models only; a machine rented now runs image models too.</p>` : r.imageProblem ? `<p class="muted small">The image server on this machine cannot start (${esc(r.imageProblem)}). This is a fault in the machine image, not in your setup; a machine rented after it is fixed will work.</p>` : models.imagesOk ? (imageList.length ? `<ul class="gpu-list">${imageList.map((m) => row(m, "image")).join("")}</ul>` : `<p class="muted small">No image models on it yet${coming.size ? " besides the one coming" : ""}. Open an image model and download it there.</p>`) : `<p class="muted small">The image agent on the machine is not answering${r.status === "EXITED" ? "; the machine is stopped" : " yet"}.</p>`;
  const runRow = (run) => {
    const name = run.model ? run.model.split("/").pop() : run.title || run.first;
    const pill = run.status === "running" ? `<span class="pill live">downloading</span>` : run.status === "done" ? `<span class="pill good">done</span>` : `<span class="pill bad">failed</span>`;
    const pct = /(\d{1,3})% of/.exec(run.last ?? "");
    const mini = run.status === "running" ? `<div class="progress small ${pct ? "" : "guess"}"><div class="fill" style="width:${pct ? pct[1] : 10}%"></div></div>` : "";
    const sofar = onDisk.has(run.model) ? `<span>${onDisk.get(run.model).toFixed(1)} GB of it on the disk so far</span>` : "";
    return `<li data-model="${esc(run.model ?? "")}">
      <div><div class="name">${esc(name)}</div><div class="sub"><span>${esc(run.title || run.first)}</span>${run.last && run.last !== run.first ? `<span>${esc(run.last)}</span>` : ""}${sofar}${pill}</div>${mini}</div>
      <div class="buttons">${run.model ? `<button class="primary" data-open-run>Open</button>` : ""}</div>
    </li>`;
  };
  const downloads = runs.length ? `<h3>Downloads</h3><ul class="gpu-list" id="gpu-runs">${runs.map(runRow).join("")}</ul>` : "";
  body.innerHTML = `${downloads}<h3>Chat models</h3>${chat}<h3>Image models</h3>${images}<p class="muted small">Models stay on the machine's disk while it is stopped and go when it is deleted. Each download onto it, and each conversation or picture, counts as use for the idle timer.</p><div class="actions"><button class="ghost" id="gpu-models-refresh">Refresh</button></div>` + reportRow;
  body.querySelector("#gpu-report")?.addEventListener("click", async () => {
    const out = body.querySelector("#gpu-report-out");
    const copy = body.querySelector("#gpu-report-copy");
    out.hidden = false;
    out.textContent = "Asking the machine for its report";
    const text = await machineReport(r);
    out.textContent = text;
    copy.hidden = false;
    copy.onclick = () => navigator.clipboard?.writeText(text).then(() => (copy.textContent = "Copied"), () => (copy.textContent = "Select the text and copy it"));
  });
  body.querySelector("#gpu-models-refresh").addEventListener("click", renderGpuModels);
  for (const li of body.querySelectorAll("#gpu-runs li")) {
    li.querySelector("[data-open-run]")?.addEventListener("click", () => {
      whereFor.set(li.dataset.model, "rented");
      state.rentAsk = null;
      $("#gpu-models").hidden = true;
      openModel(li.dataset.model);
    });
  }
  // While something downloads, the list refreshes itself.
  clearTimeout(state.gpuRunsTimer);
  if (runs.some((run) => run.status === "running") && !$("#gpu-models").hidden) state.gpuRunsTimer = setTimeout(() => (!$("#gpu-models").hidden ? renderGpuModels() : null), 3000);
  for (const li of body.querySelectorAll("li[data-kind]")) {
    li.querySelector("[data-open]")?.addEventListener("click", () => {
      whereFor.set(li.dataset.id, "rented");
      state.rentAsk = null;
      $("#gpu-models").hidden = true;
      openModel(li.dataset.id);
    });
    li.querySelector("[data-remove]").addEventListener("click", async () => {
      const what = li.dataset.kind === "chat" ? li.dataset.name : li.dataset.file;
      if (!confirm(`Remove ${what} from the rented GPU? It frees the machine's disk; the model can be downloaded again any time.`)) return;
      try {
        await api.post("/api/remove", li.dataset.kind === "chat" && !li.dataset.file ? { kind: "ollama", name: li.dataset.name } : { kind: "gpu-file", repo: li.dataset.repo, file: li.dataset.file });
      } catch (err) {
        alert(err.message);
        return;
      }
      renderGpuModels();
      if (state.open) openModel(state.open);
    });
  }
}

$("#close-gpu-models").addEventListener("click", () => ($("#gpu-models").hidden = true));
$("#gpu-models").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.hidden = true;
});

// While a machine exists its status is refreshed: often while it starts,
// once a minute after that for the running time and the cost.
// One timer, ever: each call replaces the pending one, so however often the
// panel is redrawn there is one poll in flight. (Two timers once doubled
// each tick until RunPod throttled the key.)
// How often the page asks about the machine: often while it starts, every
// minute while it runs, every five while it is stopped, and not at all in a
// hidden tab or after an hour without a touch (unless a download is going):
// every ask spends the RunPod account's daily allowance.
function pollRental() {
  clearTimeout(state.rentPoll);
  state.rentPoll = null;
  state.rentPollPaused = false;
  if (!state.rental?.rented) return;
  const untouched = Date.now() - (state.lastTouch ?? Date.now());
  if (document.hidden || (untouched > 3600e3 && !state.rental.downloading)) {
    state.rentPollPaused = true;
    return;
  }
  const stopped = ["EXITED", "TERMINATED", "ERROR"].includes(state.rental.status);
  state.rentPoll = setTimeout(rentalTick, stopped ? 300000 : machineUp(state.rental) ? 60000 : 12000);
}

state.lastTouch = Date.now();
for (const ev of ["pointerdown", "keydown"]) {
  document.addEventListener(ev, () => {
    state.lastTouch = Date.now();
    if (state.rentPollPaused) rentalTick();
  }, { passive: true });
}
