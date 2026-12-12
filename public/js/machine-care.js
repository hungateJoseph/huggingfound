// HuggingFound's page: what a reply keeps, stopping after a job, the spend, replacing a machine.

function keepFromWords(s) {
  if (/\b(completely|entirely|totally|instead|different|redo|start over|from scratch|new scene|another|nothing like)\b/i.test(s)) return 35;
  if (/\b(slightly|a (bit|little|touch|tad)|tiny|subtle|lighting|colou?rs?|brighter|darker|warmer|cooler|tone|contrast|sharper)\b/i.test(s)) return 80;
  return 60;
}

// Under a result: a reply, said as to a person, that asks the same model
// for the change. The form folds out of a button, so a card stays small.
function addReply(card, entry, onReply) {
  if (!card || !onReply || !entry || card.querySelector(".reply-wrap")) return;
  const clip = entry.kind === "video";
  const canContinue = clip && Boolean(onReply.canContinue);
  const pieced = piecedClip(entry);
  const words = {
    change: pieced
      ? { hint: "Say what is wrong, as to a person: good, but the orange hat is missing from the second shot on", note: "Only the shots the change touches are made again, with the seeds they had; the rest are kept as they are, and all are joined again. The plan shows here first.", go: "Fix it" }
      : { hint: clip ? "Say what to change, as to a person: good, but the camera should move slower" : "Say what to change, as to a person: good, but I asked for two jump ropes and there is one", note: clip ? "The clip is made again from the revised words with the same seed, so the scene stays close." : "The same model paints over this picture with the change: a fraction of the time of a fresh one.", go: "Ask again" },
    continue: { hint: "Say what happens next, as to a person: now he stands up and leaves the cards on the table", note: "The next clip starts from this one's last frame, so the scene carries on; the two play one after another here.", go: "Continue it" },
  };
  const wrap = document.createElement("div");
  wrap.className = "reply-wrap";
  wrap.innerHTML = `<button class="ghost reply-go">${canContinue ? (pieced ? "Reply: fix a shot or continue it" : "Reply: change or continue it") : pieced ? "Reply: fix a shot" : "Reply with a change"}</button>
    <div class="reply" hidden>
      ${canContinue ? `<div class="row reply-mode"><label><input type="radio" name="reply-mode-${esc(entry.id)}" value="change" checked> ${pieced ? "Fix a shot" : "Change it"}</label><label><input type="radio" name="reply-mode-${esc(entry.id)}" value="continue"> Continue it</label></div>` : ""}
      <textarea class="reply-text" rows="2" placeholder="${words.change.hint}"></textarea>
      <div class="row"><button class="primary reply-run">${words.change.go}</button><span class="muted small reply-note">${words.change.note}</span></div>
      <div class="muted small reply-foot"></div>
    </div>`;
  card.appendChild(wrap);
  const form = wrap.querySelector(".reply");
  const text = wrap.querySelector(".reply-text");
  const foot = wrap.querySelector(".reply-foot");
  const mode = () => wrap.querySelector(".reply-mode input:checked")?.value ?? "change";
  // As it was left, when the window is opened again.
  const keep = onReply.keep?.(entry) ?? null;
  if (keep) {
    form.hidden = !keep.open;
    text.value = keep.text;
    foot.textContent = keep.foot;
    keep.footEl = foot;
    const r = wrap.querySelector(`.reply-mode input[value="${keep.mode}"]`);
    if (r) r.checked = true;
    if (keep.busy) wrap.querySelector(".reply-run").disabled = true;
    text.addEventListener("input", () => (keep.text = text.value));
  }
  for (const r of wrap.querySelectorAll(".reply-mode input")) r.addEventListener("change", () => {
    if (keep) keep.mode = mode();
    text.placeholder = words[mode()].hint;
    wrap.querySelector(".reply-note").textContent = words[mode()].note;
    wrap.querySelector(".reply-run").textContent = words[mode()].go;
  });
  // Shown for the mode the box was left in.
  if (keep) {
    text.placeholder = words[mode()].hint;
    wrap.querySelector(".reply-note").textContent = words[mode()].note;
    wrap.querySelector(".reply-run").textContent = words[mode()].go;
  }
  wrap.querySelector(".reply-go").addEventListener("click", () => {
    form.hidden = !form.hidden;
    if (keep) keep.open = !form.hidden;
    if (!form.hidden) text.focus();
  });
  wrap.querySelector(".reply-run").addEventListener("click", async () => {
    const ask = text.value.trim();
    if (!ask) {
      text.focus();
      return;
    }
    const run = wrap.querySelector(".reply-run");
    run.disabled = true;
    // What the reply says as it goes is kept, and shown in the card of a
    // window opened again meanwhile.
    const sync = () => {
      if (!keep) return;
      keep.foot = foot.textContent;
      if (keep.footEl && keep.footEl !== foot && keep.footEl.isConnected) keep.footEl.textContent = foot.textContent;
    };
    if (keep) keep.busy = true;
    const syncing = keep ? setInterval(sync, 300) : null;
    try {
      await onReply(entry, ask, keep?.footEl?.isConnected ? keep.footEl : foot, mode());
      text.value = "";
      if (keep) keep.text = "";
    } catch (err) {
      foot.textContent = `Could not ask: ${err.message}`;
    } finally {
      run.disabled = false;
      if (keep) {
        clearInterval(syncing);
        sync();
        keep.busy = false;
        const live = keep.footEl?.closest(".reply-wrap")?.querySelector(".reply-run");
        if (live) live.disabled = false;
      }
    }
  });
  onReply.restore?.(entry, foot);
}

function safeguardText(pricePerHour) {
  const idle = state.idleSet ? state.idleMinutes ?? 30 : pricePerHour >= 2 ? 10 : 30;
  const cap = state.maxSpend ?? 50;
  const guards = [`when nobody answers the still-there check this page shows after ${Math.round(state.presenceMinutes ?? 30)} minutes without a click`, idle ? `after ${idle} minutes without a chat, picture or download` : "", cap ? `once today's machines have cost ${money(cap)}` : ""].filter(Boolean);
  const day = pricePerHour >= 3 ? ` Left running, it would cost about ${money(pricePerHour * 24)} a day.` : "";
  return `RunPod bills your account while it runs.${day} It stops by itself ${guards.join(", or ") || "only when you stop it"}${guards.length ? ", whichever comes first" : ""}, and the machine itself stops when the site has not seen it used; you can stop or delete it from the bar at any time. Both limits are in Settings.`;
}

// RunPod's price for a stopped machine's disk, dollars a GB a month.
const DISK_STOPPED_PER_GB_MONTH = 0.2;

// Stops the rented machine after a picture or clip the person ticked the box
// for, and says so in the log; a download still going keeps it up instead.
async function stopAfterJob(say) {
  try {
    if (state.rental?.downloading) {
      say("The machine stays up: a download of yours is still going on it.");
      return;
    }
    state.rental = await api.post("/api/rent/stop", { reason: "done" });
    say("Stopped the rented GPU, as asked: the hourly charge has ended. Start brings it back from the bar.");
    renderRental();
  } catch (err) {
    say(`Could not stop the machine: ${err.message}. Stop it from the bar.`);
  }
}

// Why the machine last stopped by itself, in a sentence, or nothing.
function stopWhy(r) {
  const why = r?.stopReason ?? "";
  if (why.startsWith("idle:")) return `It stopped itself after ${why.slice(5)} idle minutes. `;
  if (why.startsWith("cap:")) return `It stopped itself at the ${money(Number(why.slice(4)))} spend cap for the day. `;
  if (why.startsWith("away:")) return `It was stopped when nobody answered the still-there check${why.slice(5) ? ` after ${why.slice(5)} minutes` : ""}. `;
  if (why === "done") return "It stopped when the download finished, as asked. ";
  if (why === "funds") return "It was stopped when your credit ran out. ";
  if (why === "frozen") return "It was stopped because renting with credit is paused on this account. ";
  if (why.startsWith("nostart:")) return `The site stopped it because it did not come up after it was started: ${GAVE_UP_WHY[why.slice(8)] ?? "it never answered"}. Replacing it puts it on another host. `;
  return "";
}

// The account's RunPod bill for the week, GPU time apart from disks, so it
// is plain where the money went; RunPod's figures run about an hour behind.
async function loadSpend(panel) {
  const box = panel.querySelector("#rent-spend");
  // The bill is RunPod's; Vast.ai's is on its own site.
  if (!box || !state.runpodKey) return;
  let bill;
  try {
    bill = await api.get("/api/rent/spend");
  } catch {
    return;
  }
  if (!panel.contains(box)) return;
  const line = (label, v) => `<li><span>${esc(label)}</span><span>${money(v.total)}</span><span class="muted">GPU ${money(v.gpu)}, disks ${money(v.disk)}</span></li>`;
  const days = bill.days.slice(0, 7);
  const others = bill.pods.filter((p) => !p.ours && p.total > 0);
  const othersSum = others.reduce((a, p) => a + p.total, 0);
  // On credit the bill is the account's own with the site, already to the minute.
  if (bill.managed) {
    box.innerHTML = days.length ? `<details class="spend"><summary>Paid from your credit for machines: ${money(bill.total.total)} in the last ${days.length} day${days.length === 1 ? "" : "s"}, ${money(bill.today.total)} today</summary>
    <ul class="spend-days">${days.map((d) => line(d.day, d)).join("")}</ul>
    <p class="muted small">GPU is the hourly rate while a machine runs; disks are charged all the time, stopped or running. Days are UTC. Payments are listed under HuggingFound credit, above.</p>
  </details>` : "";
    return;
  }
  box.innerHTML = `<details class="spend"><summary>RunPod's bill for this account: ${money(bill.total.total)} in the last ${days.length || 7} day${days.length === 1 ? "" : "s"}, ${money(bill.today.total)} today</summary>
    <ul class="spend-days">${days.map((d) => line(d.day, d)).join("")}</ul>
    <p class="muted small">${others.length ? `${money(othersSum)} of it went to ${others.length} machine${others.length === 1 ? "" : "s"} other than this one (replaced, or from earlier sessions). ` : ""}GPU is the hourly rate while a machine runs, from its creation, image pull included; disks are charged every day, stopped or running. RunPod's figures run about an hour behind; the site's own count for today is ${money(bill.metered)}.</p>
  </details>`;
}

// Machines on the RunPod account that this site no longer manages, each
// still charging for its disk, with one button to be rid of them all.
async function loadOthers(panel) {
  const box = panel.querySelector("#rent-others");
  if (!box) return;
  let others;
  try {
    ({ others } = await api.get("/api/rent/others"));
  } catch {
    return;
  }
  if (!panel.contains(box)) return;
  state.others = others;
  renderRentBar(state.rental);
  if (!others.length) {
    box.innerHTML = "";
    return;
  }
  const perDay = others.reduce((a, o) => a + (o.diskPerDay || 0), 0);
  const running = others.filter((o) => o.running);
  const hourly = running.reduce((a, o) => a + (o.costPerHour || 0), 0);
  const list = others.map((o) => `${o.gpu || "GPU"}${o.gpuCount > 1 ? ` × ${o.gpuCount}` : ""}${o.provider === "vast" ? " at Vast.ai" : ""}, ${o.diskGb} GB disk, ${o.running ? `running at ${money(o.costPerHour || 0)} an hour` : "stopped"} (${o.id})`);
  const atVast = others.some((o) => o.provider === "vast");
  const atRunpod = others.some((o) => o.provider !== "vast");
  const where = atVast && atRunpod ? "RunPod and Vast.ai" : atVast ? "Vast.ai" : "RunPod";
  box.innerHTML = `<div class="notice ${running.length ? "bad" : "warn"}">
    <b>${others.length} other HuggingFound machine${others.length === 1 ? "" : "s"} on ${atVast && atRunpod ? "your RunPod and Vast.ai accounts" : `this ${where} account`}</b>, which this site no longer manages (rented in an earlier session, under a key since removed, or by a guest whose time ran out). ${running.length ? `${running.length} ${running.length === 1 ? "is" : "are"} running, ${money(hourly)} an hour. ` : ""}Their disks cost about ${money(perDay)} a day (${money(perDay * 30)} a month) while they sit stopped. ${others.length === 1 ? "It keeps" : "They keep"} billing until deleted.
    <ul class="small">${list.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
    <button class="primary" id="rent-others-delete">Delete ${others.length === 1 ? "it" : `all ${others.length}`}, disks and models included</button>
  </div>`;
  box.querySelector("#rent-others-delete").addEventListener("click", async () => {
    if (!confirm(`Delete ${others.length === 1 ? "this machine" : `these ${others.length} machines`} at ${where}, with ${others.length === 1 ? "its disk and models" : "their disks and models"}?\n\n${list.join("\n")}\n\nNothing is charged for them after this.`)) return;
    const btn = box.querySelector("#rent-others-delete");
    btn.disabled = true;
    btn.textContent = "Deleting";
    try {
      const { deleted } = await api.post("/api/rent/others/delete", { ids: others.map((o) => o.id) });
      notice(`Deleted ${deleted.length} machine${deleted.length === 1 ? "" : "s"} at ${where}; about ${money(perDay)} a day no longer charged.`, "ok");
      box.innerHTML = "";
      state.others = [];
      renderRentBar(state.rental);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "Try again";
      notice(`Could not delete: ${err.message}`, "bad");
    }
  });
}

// Deletes the machine, then opens renting with the same size chosen, so
// the old one is gone before the new one is ordered.
async function replaceMachine({ diskGb: biggerDisk = null } = {}) {
  stopRetryingStart();
  const gb = state.rental?.gb;
  const diskGb = Math.max(Number(state.rental?.diskGb) || 0, Number(biggerDisk) || 0) || null;
  const provider = state.rental?.provider;
  if (!confirm(`Delete this machine${state.rental?.status === "RUNNING" ? ", which is running," : ""} and rent a fresh ${gb ? `${gb} GB ` : ""}one${biggerDisk ? ` with a ${diskGb} GB disk` : ""}? Its models download again on the new machine.`)) return;
  try {
    state.rental = await api.post("/api/rent/delete", {});
  } catch (err) {
    state.rentError = { action: "delete", message: err.message };
    renderRental();
    return;
  }
  state.rentError = null;
  await openRenting({ gb, provider, diskGb });
}

// Opens renting in Settings with a size, place and disk already chosen.
async function openRenting({ gb, provider, diskGb }) {
  state.rentWant = (state.rentTiers ?? []).find((t) => t.gb === gb)?.gb ?? state.rentWant;
  // The same place too: a Vast.ai machine is replaced at Vast.ai when it has one.
  state.rentWantKey = provider === "vast" && gb ? `${gb}:vast` : null;
  // The same disk as the old one, or the bigger one asked for: a smaller default would not hold its models.
  if (diskGb) {
    state.rentDisk = diskGb;
    state.rentDiskWant = Math.max(Number(state.rentDiskWant) || 0, diskGb);
  }
  await load();
  $("#settings").hidden = false;
  renderRental();
  $("#rent").scrollIntoView({ block: "start" });
}

// The bar under the header: a machine is being paid for, and here is how to stop it.
function renderRentBar(r) {
  const bar = $("#rent-bar");
  // The credit beside the account counts down with the machine it pays for.
  renderCreditChip();
  // A watch that rented a card, or ended, while this page was closed: told
  // once on coming back (the push notification told already, if allowed).
  if (r?.watchResult && r.watchResult.at > watchSeen() && !state.watchTold) {
    state.watchTold = true;
    queueMicrotask(() => announceRented(r.watchResult));
  }
  // A machine the site gave up on: said once, and kept here with the way
  // to rent another until it is dismissed.
  const gone = gaveUpNew(r);
  if (gone) tellGaveUp(gone);
  if (gone && !r?.rented) {
    bar.hidden = false;
    bar.innerHTML = gaveUpBarHtml(gone);
    wireGaveUp(bar, gone);
    return;
  }
  // One that was only stopped keeps its place in the bar, with the reason
  // on its card and Replace beside it: told the once.
  if (gone) rememberGaveUp(gone.at);
  const others = state.others ?? [];
  if (!r?.rented) {
    // A watch for a sold-out size: what is watched for, and the way to stop it.
    if (r?.watch) {
      const w = r.watch;
      bar.hidden = false;
      bar.innerHTML = `<div class="wrap"><span>Watching ${placesText()} for a ${esc(sizeName(w.gb))}: the site checks every minute, with this page closed too, and rents one at up to ${money(w.maxPricePerHour)} an hour. ${w.lastNote ? esc(w.lastNote[0].toUpperCase() + w.lastNote.slice(1)) + "." : w.checkedAt ? `Last checked ${new Date(w.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : ""}</span><span class="buttons"><button class="ghost" id="bar-unwatch">Stop watching</button></span></div>`;
      bar.querySelector("#bar-unwatch").addEventListener("click", stopRentWatch);
      watchPoll();
      return;
    }
    // This browser's own watch (Tell me when free): shown here on every page
    // too, so it is never out of sight while it runs.
    const pw = rentWatch();
    if (pw) {
      bar.hidden = false;
      bar.innerHTML = `<div class="wrap"><span>Waiting for a ${esc(sizeName(pw.gb))} to be free: checked every minute while this site is open in a tab, and you are told when one is${pw.rent ? ", and it is rented" : ""}.${pw.since ? ` Since ${new Date(pw.since).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : ""}</span><span class="buttons"><button class="ghost" id="bar-page-unwatch">Stop waiting</button></span></div>`;
      bar.querySelector("#bar-page-unwatch").addEventListener("click", () => {
        setRentWatch(null);
        renderRental();
        if (state.open) openModel(state.open);
      });
      return;
    }
    // Nothing rented, but machines from before may sit on the account billing for their disks.
    if (!others.length) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    const perDay = others.reduce((a, o) => a + (o.diskPerDay || 0), 0);
    const running = others.filter((o) => o.running);
    bar.hidden = false;
    bar.innerHTML = `<div class="wrap"><span>No GPU rented, but ${others.length} other HuggingFound machine${others.length === 1 ? "" : "s"} ${others.length === 1 ? "sits" : "sit"} ${others.some((o) => o.managed) ? "on your credit" : "on your RunPod account"}${running.length ? `, ${running.length} running at ${money(running.reduce((a, o) => a + (o.costPerHour || 0), 0))} an hour` : ""}, costing about ${money(perDay)} a day for ${others.length === 1 ? "its disk" : "their disks"}.</span><span class="buttons"><button id="bar-others">See and delete them</button></span></div>`;
    bar.querySelector("#bar-others").addEventListener("click", () => {
      $("#settings").hidden = false;
      $("#sec-rent").open = true;
      $("#rent").scrollIntoView({ block: "start" });
    });
    return;
  }
  const [word] = rentalPhase(r);
  const running = ["RUNNING", "STARTING", "PROVISIONING", "UNKNOWN"].includes(r.status);
  const cost = running && r.costPerHour != null ? `, ${money(r.costPerHour)} an hour` : "";
  const time = running && r.uptimeSeconds ? `, running ${minutesText(r.uptimeSeconds)}${r.spent != null ? ` (about ${money(r.spent)})` : ""}` : "";
  bar.hidden = false;
  const held = (r.chatModels ?? 0) + (r.imageModels ?? 0);
  const busy = r.downloading ? `<span class="pill live">${r.downloading} downloading</span>` : "";
  const disk = !running && r.diskPerDay ? `, disk ${money(r.diskPerDay)} a day` : "";
  // On credit: what is left, said in the bar once it is getting short.
  const lasts = r.managed && running ? creditLasts(r.costPerHour) : "";
  const credit = r.managed ? (creditBalance() <= 0 ? ", out of credit" : `, ${money(creditBalance())} credit left${lasts && creditBalance() / (r.costPerHour || 1) < 2 ? ` (${lasts})` : ""}`) : "";
  const extra = others.length ? `<button class="ghost others-note" id="bar-others" title="Machines from before that this site no longer manages, each billing for its disk">${others.length} other machine${others.length === 1 ? "" : "s"} on the account</button>` : "";
  bar.innerHTML = `<div class="wrap"><span>Rented GPU: ${esc(r.gpu || "")}${r.gb ? ` ${r.gb} GB` : ""}${r.cloud === "COMMUNITY" ? " (Community Cloud)" : r.provider === "vast" ? " (Vast.ai)" : ""}, ${esc(word)}${cost}${time}${disk}${credit}.${extra}</span><span class="buttons"><button class="ghost" id="bar-models">${held ? `${held} model${held === 1 ? "" : "s"} on it` : "Models on it"}${busy ? ` ${busy}` : ""}</button>${running ? `<button id="bar-stop">Stop</button>` : `<button id="bar-start">Start</button>`}<button class="ghost" id="bar-delete" title="Delete the machine, its disk and its models; nothing is charged after">Delete</button><button class="ghost" id="bar-settings">Manage</button></span></div>`;
  bar.querySelector("#bar-models").addEventListener("click", openGpuModels);
  bar.querySelector("#bar-stop")?.addEventListener("click", () => rentAction("stop", "Stop the rented GPU? The hourly charge ends; its disk and models stay, and Start brings it back."));
  bar.querySelector("#bar-start")?.addEventListener("click", () => rentAction("start", null));
  bar.querySelector("#bar-delete").addEventListener("click", () => rentAction("delete", `Delete the rented machine${running ? ", which is running," : ""} with its ${r.diskGb ? `${r.diskGb} GB ` : ""}disk and every model on it?\n\nNothing is charged after this${r.diskPerDay ? `, not even the ${money(r.diskPerDay)} a day for the disk` : ""}. The models can be downloaded again on a new machine.`));
  bar.querySelector("#bar-others")?.addEventListener("click", () => {
    $("#settings").hidden = false;
    $("#sec-rent").open = true;
    $("#rent").scrollIntoView({ block: "start" });
  });
  bar.querySelector("#bar-settings").addEventListener("click", () => {
    $("#settings").hidden = false;
    $("#sec-rent").open = true;
    $("#rent").scrollIntoView({ block: "start" });
  });
}

// The other HuggingFound machines on the RunPod account, asked for once in
// a while (the server remembers the answer for a few minutes), so the bar
// and the rent panel can say they are there and what they cost.
async function loadOthersState() {
  if (!state.runpodKey) {
    state.others = [];
    return;
  }
  try {
    ({ others: state.others } = await api.get("/api/rent/others"));
  } catch {
    // RunPod not answering: nothing to say
  }
  renderRentBar(state.rental);
}

// One machine at a time on the account. Before renting, any other
// HuggingFound machine there is shown: a running one blocks (the server
// refuses too), stopped ones are offered for deletion first, since each
// bills for its disk and the person is about to pay for a new one.
async function guardOthers() {
  let others;
  try {
    ({ others } = await api.get("/api/rent/others"));
  } catch {
    return true;
  }
  state.others = others;
  if (!others.length) return true;
  const list = others.map((o) => `${o.gpu || "GPU"}${o.gpuCount > 1 ? ` × ${o.gpuCount}` : ""}${o.provider === "vast" ? " at Vast.ai" : ""}, ${o.diskGb} GB disk, ${o.running ? `running at ${money(o.costPerHour || 0)} an hour` : "stopped"} (${o.id})`).join("\n");
  const running = others.filter((o) => o.running);
  const where = others.some((o) => o.provider === "vast") ? (others.some((o) => o.provider !== "vast") ? "RunPod and Vast.ai" : "Vast.ai") : "RunPod";
  if (running.length) {
    alert(`Another HuggingFound machine is already running on your ${where} account:\n\n${list}\n\nOne machine at a time. Stop or delete it under Settings, Rent a GPU, before renting another.`);
    return false;
  }
  const perDay = others.reduce((a, o) => a + (o.diskPerDay || 0), 0);
  if (!confirm(`${others.length} other HuggingFound machine${others.length === 1 ? "" : "s"} from before ${others.length === 1 ? "sits" : "sit"} stopped on your ${where} account, costing about ${money(perDay)} a day for ${others.length === 1 ? "its disk" : "their disks"}:\n\n${list}\n\nDelete ${others.length === 1 ? "it" : "them"} now and rent the new machine? Cancel keeps everything as it is.`)) return false;
  try {
    const { deleted } = await api.post("/api/rent/others/delete", { ids: others.map((o) => o.id) });
    state.others = [];
    notice(`Deleted ${deleted.length} machine${deleted.length === 1 ? "" : "s"} at ${where}.`, "ok");
  } catch (err) {
    alert(`Could not delete them: ${err.message}`);
    return false;
  }
  return true;
}
