// HuggingFound's page: the queue of picture and clip requests, and work found from before.

// The queue, and the Generate button.
function wireQueue(win) {
  const { box, t, rec } = win;
  // The queue: several requests, run one after another by one click. It is
  // kept in this browser under the model, so leaving the window or the page
  // loses none of it; a starting picture picked from the disk cannot be
  // kept, and is picked again.
  const queue = t.agent ? (rec.queue ??= queueItems(t.repo)) : [];
  win.queue = queue;
  // Pictures picked for queued requests are kept in this browser, so a
  // window left or a page reloaded loses none of them; a request from
  // before pictures were kept asks for its picture again.
  if (queue.some((it) => it.id && ((it.startName && !it.startFile) || (it.refCount && !it.refFiles?.length) || (it.clipName && !it.clipFile)))) {
    Promise.all(queue.map(async (it) => {
      if (!it.id) return;
      const pics = await loadPictures(it.id).catch(() => null);
      if (!pics) return;
      if (pics.start && !it.startFile) it.startFile = pics.start;
      if (pics.refs?.length && !it.refFiles?.length) it.refFiles = pics.refs;
      if (pics.clip && !it.clipFile) it.clipFile = pics.clip;
    })).then(() => {
      renderQueue(win);
      if (!rec.active) drainQueue(win, ["The queue from before goes on, with its pictures."]);
    });
  }
  box.querySelector("#queue-add")?.addEventListener("click", async () => {
    const prompt = $("#image-prompt").value.trim();
    if (!prompt) return;
    const item = makeImageItem(win, prompt);
    const btn = box.querySelector("#queue-add");
    btn.disabled = true;
    try {
      item.notes = await withExpansion(win, item);
    } finally {
      btn.disabled = false;
    }
    queue.push(item);
    $("#image-prompt").value = "";
    $("#image-prompt").dispatchEvent(new Event("input"));
    renderQueue(win);
    drainQueue(win);
  });
  box.querySelector("#queue-clear")?.addEventListener("click", () => {
    queue.length = 0;
    renderQueue(win);
  });
  box.querySelector("#queue-go")?.addEventListener("click", () => {
    if (!queue.length) return;
    const items = queue.splice(0);
    renderQueue(win);
    runImages(win, items, { append: rec.lines.length > 0 });
  });
  box.querySelector("#queue-hold")?.addEventListener("change", (e) => {
    try {
      localStorage.setItem("queueHold", e.target.checked ? "1" : "0");
    } catch {
      // no storage
    }
    renderQueue(win);
    if (!e.target.checked) drainQueue(win);
  });
  renderQueue(win);
  $("#image-go").addEventListener("click", async () => {
    const prompt = $("#image-prompt").value.trim();
    if (!prompt) return;
    const item = makeImageItem(win, prompt);
    const go = $("#image-go");
    go.disabled = true;
    let intro;
    try {
      intro = await withExpansion(win, item);
    } finally {
      if (!rec.active) go.disabled = false;
    }
    runImages(win, [item], { intro });
  });
}

// What can start now: a request whose starting picture was lost with the
// page has to be picked again first.
function readyItems(win) {
  const { queue } = win;
  return queue.filter((it) => !(it.startName && !it.startFile) && !(it.refCount && !it.refFiles?.length) && !(it.clipName && !it.clipFile));
}

// The queue runs itself: what is in it starts as soon as the machine is
// free of this model's work, with no click, so a list left here keeps a
// rented GPU busy for as long as it lasts. Held, it waits for Start all.
function drainQueue(win, intro = []) {
  const { t, rec, queue } = win;
  if (!t.agent || rec.active || queueHeld()) return false;
  const items = readyItems(win);
  if (!items.length) return false;
  for (const it of items) queue.splice(queue.indexOf(it), 1);
  renderQueue(win);
  runImages(win, items, { intro, append: rec.lines.length > 0 });
  return true;
}

function renderQueue(win) {
  const { box, t, qualities, price, rec, queue } = win;
  // Drawn into the window as it stands now: a run that began in an
  // earlier one empties the queue on show, not a box since replaced.
  const wrap = (liveImageBox(win) ?? box).querySelector("#queue");
  if (!wrap) return;
  rememberQueue(t.repo, queue);
  const held = queueHeld();
  wrap.hidden = !queue.length;
  const list = wrap.querySelector("#queue-list");
  list.innerHTML = queue.map((item, i) => `<li>${esc(item.prompt)} <span class="muted small">${esc(item.settings)}${item.estimate ? `, about ${esc(shortDuration(item.estimate.seconds))}` : ""}${item.refFiles?.length || item.refCount ? ` · ${item.refFiles?.length || item.refCount} reference picture${(item.refFiles?.length || item.refCount) === 1 ? "" : "s"}` : ""}${item.startFile ? ` · from ${esc(item.startFile.name)}` : ""}${item.clipFile ? ` · editing ${esc(item.clipFile.name)}${item.region ? `, only ${esc(item.region)}` : ""}` : item.clipName ? ` · the clip ${esc(item.clipName)} has to be picked again` : ""}${item.replyTo ? ` · a reply to an earlier ${item.paintOver ? "picture" : "clip"}` : ""}${item.startName && !item.startFile ? ` · the starting picture ${esc(item.startName)} has to be picked again` : ""}</span><button class="ghost queue-remove" data-i="${i}">Remove</button></li>`).join("");
  for (const btn of list.querySelectorAll(".queue-remove")) btn.addEventListener("click", () => {
    const [gone] = queue.splice(Number(btn.dataset.i), 1);
    if (gone?.id) forgetPictures(gone.id);
    renderQueue(win);
  });
  const total = queue.reduce((a, item) => a + (item.estimate?.seconds ?? (item.quality ? tookSeconds(t.repo, item.quality) ?? qualities[item.quality]?.seconds ?? 0 : 0)), 0);
  const waiting = held ? "Held: they start with Start all." : rec.active ? "They start by themselves when the request under way finishes." : readyItems(win).length ? "" : "They start once their pictures are picked again.";
  wrap.querySelector("#queue-estimate").textContent = queue.length ? `${queue.length} request${queue.length === 1 ? "" : "s"}${total ? `, about ${shortDuration(total)}${price ? ` and ${money((price * total) / 3600)} of machine time` : ""} in all` : ""}. ${waiting}`.trim() : "";
  const go = wrap.querySelector("#queue-go");
  go.hidden = !held;
  go.textContent = `Start all ${queue.length}`;
}

// Work from before: lines already said, a run still going, and requests
// found still on the machine.
function resumeRuns(win) {
  const { box, t, rec } = win;
  // Work still going from before this window was drawn: its log is back
  // on show and the lines keep coming; the buttons wait for it.
  if (rec.lines.length) {
    const log = box.querySelector("#image-log");
    log.hidden = false;
    log.textContent = rec.lines.join("\n") + "\n";
    log.scrollTop = log.scrollHeight;
  }
  if (rec.active) {
    setImageBusy(win, box, true);
    if (rec.status) {
      const st = box.querySelector("#image-status");
      st.hidden = false;
      st.textContent = rec.status;
    }
  } else if (rec.failed.length) retryRow(win, rec.failed);
  // Requests from before that are still on the machine (the page was
  // reloaded while they ran): followed again, unless they are being followed.
  const pending = t.agent && !rec.active ? pendingJobs(t.repo) : [];
  if (pending.length) runImages(win, pending.map((pj) => ({ item: pj.item, id: pj.id, started: pj.at, args: null })), { resumed: true });
  else drainQueue(win, ["The queue from before goes on."]);
}

// The way to go again, right under the failure: the failed requests
// once more. A single one is read afresh from the box, so changed words
// or settings count; a queue's failures go again as they were.
function retryRow(win, items) {
  const b = liveImageBox(win);
  if (!items.length || !b || b.querySelector("#image-retry")) return;
  const row = document.createElement("p");
  row.className = "tools-row";
  const at = items.length === 1 && items[0].retryAt ? items[0].retryAt : null;
  row.innerHTML = `<button class="primary" id="image-retry">${at ? `Try again at ${at} s` : "Try again"}</button>`;
  b.querySelector("#image-log").after(row);
  row.querySelector("#image-retry").addEventListener("click", async () => {
    row.remove();
    const fresh = items.length === 1 && !items[0].replyTo;
    if (at) {
      const sec = liveImageBox(win)?.querySelector("#video-seconds");
      if (sec) sec.value = String(at);
      refreshEstimate(win);
    }
    if (!fresh) return runImages(win, items);
    // Asked afresh: at High the expansion shows first, as from the button.
    const item = makeImageItem(win, $("#image-prompt").value.trim() || items[0].prompt);
    const intro = await withExpansion(win, item);
    runImages(win, [item], { intro });
  });
}
