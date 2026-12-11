// HuggingFound's page: pictures and clips made on the rented machine, and what it reports back.

// Whether a download on the rented machine stops it when done: yes unless
// unticked once, which is remembered.
function stopAfterDownloadWanted() {
  try {
    return localStorage.getItem("stopAfterDownload") !== "0";
  } catch {
    return true;
  }
}

// Whether the queue waits for a click instead of starting by itself.
function queueHeld() {
  try {
    return localStorage.getItem("queueHold") === "1";
  } catch {
    return false;
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("could not read the picture"));
    r.readAsDataURL(file);
  });
}

function mbText(bytes) {
  return `${(bytes / 1048576).toFixed(bytes < 10 * 1048576 ? 1 : 0)} MB`;
}

// Everything made with a model on the rented GPU, kept in this browser:
// closing the window, leaving the page or the machine stopping loses
// nothing. Listed under the try box with Download and Remove.
async function renderKept(box, repo, shownIds = new Set(), onReply = null) {
  const el = box.querySelector("#kept");
  if (!el) return;
  let list = [];
  try {
    list = await keptResults(repo);
  } catch {
    list = [];
  }
  if (!box.isConnected) return;
  list = list.filter((e) => !shownIds.has(e.id)).sort((a, b) => b.madeAt - a.madeAt);
  if (!list.length) {
    el.innerHTML = "";
    return;
  }
  const total = list.reduce((a, e) => a + (e.bytes || 0), 0);
  // This session's results are on show; earlier ones wait under a bar,
  // drawn only when it is opened.
  const since = sessionStart();
  const recent = list.filter((e) => e.madeAt >= since);
  const older = list.filter((e) => !(e.madeAt >= since));
  el.innerHTML = `<div class="kept-head"><b>Kept here</b> <span class="muted small">${list.length} ${list.length === 1 ? "result" : "results"} made with this model, ${mbText(total)} in this browser, until removed.</span></div>`;
  const card = (e) => {
    const url = URL.createObjectURL(e.blob);
    const name = `${e.kind === "video" ? "clip" : "image"}-${e.id}.${e.kind === "video" ? "mp4" : "png"}`;
    const card = document.createElement("div");
    card.className = "image-card kept";
    card.innerHTML = `${e.kind === "video" ? `<video class="result-image" src="${url}" controls loop muted playsinline title="${esc(e.prompt)}"></video>` : `<img class="result-image" src="${url}" alt="${esc(e.prompt)}">`}
      <p class="muted small caption">${esc(captionText(e))} · ${new Date(e.madeAt).toLocaleString()}${e.took ? ` · ${shortDuration(e.took)} of machine time` : ""} · ${mbText(e.bytes || 0)}</p>
      <p class="tools-row"><a class="button" href="${url}" download="${name}">Download</a><button class="ghost kept-remove">Remove</button></p>`;
    card.querySelector(".kept-remove").addEventListener("click", async () => {
      await forgetResult(e.id);
      card.remove();
      renderKept(box, repo, shownIds, onReply);
    });
    addReply(card, e, onReply);
    addRating(card, e);
    return card;
  };
  for (const e of recent) el.appendChild(card(e));
  if (!older.length) return;
  const fold = document.createElement("details");
  fold.className = "kept-older";
  const olderMb = older.reduce((a, e) => a + (e.bytes || 0), 0);
  fold.innerHTML = `<summary>Earlier sessions · ${older.length} ${older.length === 1 ? "result" : "results"}, ${mbText(olderMb)}</summary><div class="kept-older-list"></div>`;
  fold.addEventListener("toggle", () => {
    const into = fold.querySelector(".kept-older-list");
    if (fold.open && !into.childElementCount) for (const e of older) into.appendChild(card(e));
  });
  el.appendChild(fold);
}

// When this browser tab's session began: results made since are on show,
// earlier ones are folded away. A reload keeps the session; a new tab or
// window starts one.
function sessionStart() {
  try {
    let v = Number(sessionStorage.getItem("hfSessionStart"));
    if (!v) {
      v = Date.now();
      sessionStorage.setItem("hfSessionStart", String(v));
    }
    return v;
  } catch {
    return (sessionStart.fallback ??= Date.now());
  }
}
sessionStart();

// A picture with its tools: download, Claude's check, and Improve, which
// hands it to Claude or to an image model that paints over it. An edited
// picture appears underneath with the chain of hands that made it.
// A picture is either a file the app made (on this computer) or bytes the
// rented GPU sent to the browser, kept here and saved only when downloaded.
function showPicture(into, { file = null, data = null, prompt, negative, model, madeBy, chain, agent = null, repo = null, modelFile = null }) {
  const card = document.createElement("div");
  card.className = "image-card";
  const src = file ? `/output/${file}` : `data:image/png;base64,${data}`;
  const name = file ?? `image-${Date.now()}.png`;
  markMade();
  card.innerHTML = `<img class="result-image" src="${esc(src)}" alt="${esc(prompt)}">
    ${chain.length ? `<div class="chain">${esc(chainText(madeBy, chain))}</div>` : ""}
    <p class="muted small tools-row"><span>${file ? `Saved to ~/HuggingFound/output/${esc(file)}.` : "Made on the rented GPU; it lives in this page until you download it."}</span><a class="button" href="${esc(src)}" download="${esc(name)}">Download</a></p>`;
  into.appendChild(card);
  addImprove(card.lastElementChild, {
    kind: "image",
    check: {
      sent: "this picture and your description",
      payload: () => (file ? { kind: "image", model, file, prompt, negative } : { kind: "image", model, image: { media_type: "image/png", data }, prompt, negative }),
      // Claude ends with a better description and avoid list; one click tries them.
      after: (text, foot) => {
        const better = /^Description:\s*(.+)$/m.exec(text)?.[1]?.trim();
        const avoid = /^Avoid:\s*(.+)$/m.exec(text)?.[1]?.trim();
        if (!better) return;
        foot.prepend(useButton("Use Claude's suggestion", () => {
          $("#image-prompt").value = better;
          if (avoid) $("#image-negative").value = avoid;
          $("#image-prompt").focus();
        }));
      },
    },
    context: () => ({ file, data, prompt, negative, model, agent, repo, modelFile }),
    onImage: (edited, by, request, details) => {
      const next = [...chain, { by, request, verb: "edited" }];
      if (details.planned) next.splice(-1, 0, { by: "Claude", request, verb: "planned" });
      showPicture(into, { ...(details.data ? { data: details.data } : { file: edited }), prompt: details.prompt, negative: details.negative, model, madeBy, chain: next, agent, repo, modelFile });
    },
  });
}

// Asks the rented GPU's agent for a picture and waits for it: a job is
// submitted, then polled, so RunPod's proxy never holds a long request.
// `quality` is a preset from the plan, with the exact settings to use.
async function agentPicture(agent, args, onLine = () => {}) {
  return (await agentJob(agent, args, onLine)).image;
}

// A job on the rented GPU: a picture, or a clip from a video family. The
// browser asks the machine directly and keeps the result in the page.
async function agentJob(agent, args, onLine = () => {}) {
  const [req] = await agentBatch(agent, [{ args }], onLine);
  if (req.err) throw req.err;
  return req.job;
}

// Several jobs on the rented GPU, handed over all at once so the machine
// goes on with them even if this page is left, then followed one after
// another. While they run, the machine's status changes (a restart below,
// say) do not redraw the window and lose its log, the still-there check
// waits, and the site is told every so often that the machine is in use,
// so its idle clock never stops a machine mid-clip. A worker that lost its
// model is reset and that job asked once more.
async function agentBatch(agent, requests, onLine = () => {}, { repo = null, onDone = null, onStatus = () => {} } = {}) {
  state.agentBusy = (state.agentBusy ?? 0) + 1;
  api.post("/api/rent/touch", {}).catch(() => {});
  const keep = setInterval(() => api.post("/api/rent/touch", {}).catch(() => {}), 45e3);
  try {
    for (const req of requests) {
      if (req.id) continue;
      req.started = Date.now();
      req.id = await submitJob(agent, req.args, onLine);
      if (repo) rememberPending(repo, req.id, req.item, req.started);
    }
    let stopped = null;
    for (const [i, req] of requests.entries()) {
      if (stopped) {
        req.err = stopped;
      } else {
        if (requests.length > 1) onLine(`${i + 1} of ${requests.length}: ${req.item?.prompt ?? req.args?.prompt ?? ""}`);
        try {
          req.job = await followJob(agent, req.id, onLine, req.started ?? Date.now(), { patienceMs: patienceFor(req.item), onStatus });
        } catch (err) {
          if (/no model is loaded/i.test(err.message) && req.args) {
            try {
              await resetAgent(agent, req.id, onLine);
              if (repo) forgetPending(repo, req.id);
              req.started = Date.now();
              req.id = await submitJob(agent, req.args, onLine);
              if (repo) rememberPending(repo, req.id, req.item, req.started);
              req.job = await followJob(agent, req.id, onLine, req.started, { patienceMs: patienceFor(req.item), onStatus });
            } catch (again) {
              req.err = again;
            }
          } else req.err = err;
        }
        // The machine is gone or stopped: the rest cannot be made either.
        if (req.err && /machine (stopped|is gone)/.test(req.err.message)) stopped = req.err;
      }
      if (repo) forgetPending(repo, req.id);
      if (onDone) await onDone(req, req.job ?? null, req.err ?? null, i);
    }
    return requests;
  } finally {
    clearInterval(keep);
    state.agentBusy--;
  }
}

// How long a request may take before the log remarks on it: twice the
// guess, and twenty minutes at the least.
function patienceFor(item) {
  const guess = Number(item?.estimate?.seconds) || 0;
  return Math.max(20 * 60e3, 2 * guess * 1000);
}

// Resets the machine's agent. A newer agent drops its model on request; an
// older one is restarted in place by RunPod, which keeps its host, card and
// disk, and is back when the failed job's record is gone from it.
// The secret the machine was started with, sent with every call to it.

// The machine's own account of a failure, in the log under the page's line:
// which stage it was in and the last lines of the worker's traceback, read
// from the machine's report; nothing to fetch by hand.
async function machineSays(agent, say) {
  if (!agent) return;
  try {
    const d = await fetch(`${agent}/diagnostics`, { headers: agentHeaders(), cache: "no-store", signal: AbortSignal.timeout(15e3) }).then((r) => (r.ok ? r.json() : null));
    const f = d?.failures?.[0];
    if (!f || Date.now() - f.at > 10 * 60e3) return;
    const lines = String(f.trace || "").trim().split("\n").filter(Boolean);
    say(`The machine's account: ${f.error}${f.phase ? ` (while ${f.phase})` : ""}.${lines.length ? " The end of its traceback:" : ""}`);
    for (const l of lines.slice(-14)) say(`  │ ${l}`);
    say("The whole report is under Machine report in the GPU panel (the bar's Manage), ready to copy.");
    rememberMachineFailure(d, f);
  } catch {
    // the machine's account is a help, not a need
  }
}
// Failures remembered across machines, in this browser: a replaced
// machine takes its journal with it, this stays.
function rememberMachineFailure(d, f) {
  try {
    const list = JSON.parse(localStorage.getItem("machineFailures") || "[]");
    if (list.some((x) => x.at === f.at && x.error === f.error)) return;
    list.unshift({ at: f.at, machine: state.rental?.id ?? null, dataCenter: state.rental?.dataCenter ?? null, image: d.version ?? null, what: f.what, error: f.error, phase: f.phase ?? null, trace: String(f.trace || "").split("\n").slice(-30).join("\n") });
    localStorage.setItem("machineFailures", JSON.stringify(list.slice(0, 20)));
  } catch {
    // no storage
  }
}
// The report as text: what the machine runs, holds, has loaded, how its
// disk stands, its last failures with their tracebacks, its journal's
// tail, and failures remembered from machines before it.
async function machineReport(r) {
  const when = (t) => (t ? new Date(t).toLocaleString() : "?");
  let earlier = [];
  try {
    earlier = JSON.parse(localStorage.getItem("machineFailures") || "[]");
  } catch {
    earlier = [];
  }
  const head = [`HuggingFound machine report, ${new Date().toLocaleString()}`, `Machine ${r.id ?? "?"}: ${r.gpu ?? "?"}${r.gpuCount > 1 ? ` x${r.gpuCount}` : ""}, ${r.gb ?? "?"} GB of card memory, disk ${r.diskGb ?? "?"} GB, data centre ${r.dataCenter ?? "?"}, status ${r.status ?? "?"}${r.containerUp === false ? " (no container yet)" : ""}, image ${r.agentVersion ?? "?"} of ${r.agentCurrent ?? "?"}`, `Chat: ${state.chatServer?.url ? `Ollama's address ${state.chatServer.url} saved on the site` : "no chat address saved on the site"}${chatViaAgent() ? ", chats carried by the agent" : state.chatServer?.direct ? ", chats straight to Ollama" : ""}; Ollama ${r.ready === true ? "answering" : r.ready === false ? "not answering the site's check" : "unprobed"}, ${r.chatModels ?? "?"} chat model(s).`];
  let d = null;
  try {
    d = r.agent ? await fetch(`${r.agent}/diagnostics`, { headers: agentHeaders(), cache: "no-store", signal: AbortSignal.timeout(15e3) }).then((x) => (x.ok ? x.json() : null)) : null;
  } catch {
    d = null;
  }
  const parts = [...head];
  if (!d) parts.push("", "The machine's agent did not answer, so this is the site's view alone.");
  else {
    const p = d.python ?? {};
    parts.push("", `Agent ${d.version}, up ${Math.round((d.agentUptimeSeconds ?? 0) / 60)} min. Python ${p.python ?? "?"}, torch ${p.torch ?? "?"} (CUDA ${p.cudaVersion ?? "?"}), diffusers ${p.diffusers ?? "?"}, transformers ${p.transformers ?? "?"}, peft ${p.peft ?? "none"}, av ${p.av ?? "none"}.`);
    parts.push(`Cards: ${(p.gpus ?? []).map((g) => `${g.name} ${g.gb} GB`).join(", ") || p.gpu || "none seen"}${p.bf16 === false ? " (no bf16)" : ""}${p.problem ? `; problem: ${p.problem}` : ""}.`);
    parts.push(`Disk: ${d.disk ? `${d.disk.freeGb} GB free of ${d.disk.totalGb}${d.disk.usedGb != null ? `, ${d.disk.usedGb} GB in the machine's folders` : ""}${d.disk.quota ? " (a quota; the size as the site said it)" : ""}` : "unknown"}. Env: disk ${d.env?.HF_DISK_GB ?? "?"} GB at rent${d.env?.diskGbHint ? `, ${d.env.diskGbHint} GB since` : ""}, idle ${d.env?.HF_IDLE_MINUTES ?? "?"} min, allocator ${d.env?.PYTORCH_CUDA_ALLOC_CONF ?? "default"}.`);
    parts.push(`Models on it: ${(d.models ?? []).map((m) => `${m.repo}${m.file !== "model_index.json" ? `/${m.file}` : ""} ${m.gb} GB${m.files != null ? ` (${m.files} files)` : ""}`).join("; ") || "none"}. Add-ons: ${(d.addons ?? []).map((a) => `${a.repo}/${a.file}`).join("; ") || "none"}.`);
    parts.push(`Loaded: ${d.loaded ? `${d.loaded.dir} (${d.loaded.kind}, mode ${d.loaded.mode || "?"}${d.loaded.note ? `: ${d.loaded.note}` : ""})` : "nothing"}. Worker ${d.worker?.running ? (d.worker.busy ? "busy" : "idle") : "not running"}.`);
    if (d.downloads?.length) parts.push(`Downloads: ${d.downloads.map((t) => `${t.key} ${t.status}${t.error ? ` (${t.error})` : ""} ${when(t.startedAt)}`).join("; ")}.`);
    if (d.jobs?.length) parts.push(`Jobs: ${d.jobs.map((j) => `${j.id.slice(0, 6)} ${j.status}${j.phase ? ` (${j.phase})` : ""}${j.error ? `: ${j.error.slice(0, 120)}` : ""}`).join("; ")}.`);
    parts.push("", d.failures?.length ? "Last failures on this machine:" : "No failures on this machine.");
    for (const f of (d.failures ?? []).slice(0, 5)) {
      parts.push(`- ${when(f.at)}, ${f.kind}: ${f.what}`, `  ${f.error}${f.phase ? ` (while ${f.phase})` : ""}`);
      const lines = String(f.trace || "").trim().split("\n").filter(Boolean).slice(-20);
      for (const l of lines) parts.push(`    ${l}`);
    }
    if (d.worker?.tail) parts.push("", "Worker's last lines:", ...String(d.worker.tail).trim().split("\n").slice(-25).map((l) => `  ${l}`));
    if (d.journal) parts.push("", "Journal (tail):", ...String(d.journal).trim().split("\n").slice(-40).map((l) => `  ${l}`));
  }
  if (earlier.length) {
    parts.push("", "Failures remembered from earlier machines (this browser):");
    for (const f of earlier.slice(0, 8)) parts.push(`- ${when(f.at)}, machine ${f.machine ?? "?"} (${f.dataCenter ?? "?"}, image ${f.image ?? "?"}): ${f.what ?? ""}`, `  ${f.error}${f.phase ? ` (while ${f.phase})` : ""}`);
  }
  return parts.join("\n");
}
function agentHeaders() {
  // Only the standard header: a browser asks the machine first whether a
  // header may be sent, and a machine on an earlier image allows this one.
  const token = state.rental?.agentToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function resetAgent(agent, jobId, onLine) {
  const reset = await fetch(`${agent}/unload`, { method: "POST", headers: agentHeaders() }).catch(() => null);
  if (reset?.ok) {
    onLine("The machine had lost track of its model after the last failure; loading it again.");
    return;
  }
  onLine("The machine lost track of its model after the last failure. Restarting it in place, about a minute; its disk and models stay. Then asking again.");
  try {
    await api.post("/api/rent/restart", {});
  } catch (err) {
    throw new Error(`the machine could not be restarted (${err.message}); stop it from the GPU panel, run this again, and it starts afresh`);
  }
  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    if (Date.now() - started > 6 * 60e3) throw new Error("the machine has not come back within six minutes of restarting; try again in a moment");
    const probe = await fetch(`${agent}/jobs/${jobId}`, { headers: agentHeaders(), signal: AbortSignal.timeout(5000) }).catch(() => null);
    // A fresh agent has no record of the failed job; the old one still does.
    if (probe?.status === 404) break;
  }
  onLine("The machine is back.");
}
