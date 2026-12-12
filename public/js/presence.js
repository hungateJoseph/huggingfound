// HuggingFound's page: the still-there check, and the poll of the rented machine.

// ---- the still-there check ---------------------------------------------------------
// A machine costs money whether or not anyone is at the page. After some
// minutes without a click or key while one runs, the page asks; with no
// answer in a short countdown it stops the machine. The disk and its
// models stay, and Start brings it back. The minutes are a setting; the
// default is short. Never in the middle of a picture, clip or answer the
// page itself is waiting on: watching the log is being there.
const presence = { shown: false, deadline: 0, timer: null };
const PRESENCE_CHECK_MS = 5000;
function presenceMs() {
  return (state.presenceMinutes ?? 30) * 60e3;
}
function machineBilling() {
  const r = state.rental;
  return Boolean(r?.rented) && ["RUNNING", "STARTING", "PROVISIONING", "UNKNOWN"].includes(r.status);
}
function presenceTick() {
  if (presence.shown) {
    presenceCountdown();
    return;
  }
  if (!machineBilling()) return;
  // A machine rented by a watch while the person was away is held for them
  // to come back to: nobody is asked whether they are there until then.
  if ((state.rental?.holdUntil ?? 0) > Date.now()) return;
  if (state.agentBusy || state.chatBusy) {
    state.lastTouch = Date.now();
    return;
  }
  if (Date.now() - state.lastTouch < presenceMs()) return;
  const r = state.rental;
  // A short countdown, shorter still when the setting itself is short.
  const grace = Math.min(120e3, Math.max(3e3, presenceMs() / 2));
  presence.shown = true;
  presence.deadline = Date.now() + grace;
  $("#presence-text").textContent = `Nothing has been clicked or typed here for ${Math.round(presenceMs() / 60e3) || "a few"} minute${Math.round(presenceMs() / 60e3) === 1 ? "" : "s"} while the rented GPU${r.costPerHour != null ? ` (${money(r.costPerHour)} an hour)` : ""} runs. Unless you answer, it stops when the count reaches zero; its models stay on its disk and Start brings it back. Change the minutes in Settings.`;
  $("#presence").hidden = false;
  presenceCountdown();
}
function presenceCountdown() {
  const left = Math.max(0, presence.deadline - Date.now());
  $("#presence-left").textContent = `${Math.floor(left / 60e3)}:${String(Math.ceil((left % 60e3) / 1000) % 60).padStart(2, "0")}`;
  if (left > 0) return;
  presenceDismiss();
  stopForAbsence();
}
function presenceDismiss() {
  presence.shown = false;
  $("#presence").hidden = true;
}
async function stopForAbsence() {
  if (!machineBilling()) return;
  const minutes = Math.round(presenceMs() / 60e3);
  try {
    state.rental = await api.post("/api/rent/stop", { reason: "away", minutes });
  } catch (err) {
    // At work on a request, from this window or another: it stays up, and
    // the check starts over from now.
    if (err.body?.busy) {
      state.lastTouch = Date.now();
      notice("The rented GPU is working on a request, so it stays up; the still-there check comes again once it is idle.", "ok");
      return;
    }
    notice(`Could not stop the rented GPU: ${err.message}. The machine's own idle watch and the spend cap still apply.`, "bad");
    return;
  }
  await load();
  notice(`The rented GPU was stopped after ${minutes} minute${minutes === 1 ? "" : "s"} without anyone here. Its models are kept; Start brings it back from the bar.`, "ok");
  if (state.open) openModel(state.open);
}
$("#presence-yes").addEventListener("click", () => {
  state.lastTouch = Date.now();
  presenceDismiss();
});
$("#presence-stop").addEventListener("click", () => {
  presenceDismiss();
  stopForAbsence();
});
// The countdown runs on the clock, not on ticks, so a background tab's
// slowed timers still end it; the check itself is cheap.
setInterval(presenceTick, PRESENCE_CHECK_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && presence.shown) presenceCountdown();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.rentPollPaused) rentalTick();
});

async function rentalTick() {
  state.rentPoll = null;
  if (!state.rental?.rented) return;
  const wasReady = state.rental.ready;
  const wasUp = machineUp(state.rental);
  const hadUrl = Boolean(state.rental.url);
  try {
    state.rental = await api.get("/api/rent");
  } catch {
    // the next tick tries again
  }
  // Redrawing schedules the next poll; nothing else does.
  renderRental();
  if (!wasReady && state.rental?.ready) notice("The rented GPU is ready. Chat models are downloaded to it and run there.", "ok");
  // The window follows once Ollama answers, and again once the agent does
  // (a picture or video model waits for the agent, which can come a little
  // later): a window on "starting" never outlives the machine's start.
  // It follows as well when the machine gets its address (a download
  // waiting on it can start), and when the machine is gone: the site ends
  // one that never comes up, and the window turns to renting another.
  const now = state.rental;
  if (((!wasReady && now?.ready) || (!wasUp && machineUp(now)) || (!hadUrl && now?.url && state.autoStep) || !now?.rented) && state.open && !state.agentBusy) openModel(state.open);
}
