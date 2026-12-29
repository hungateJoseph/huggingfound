// HuggingFound's page: hiding models, and the Settings window.

// ---- hiding models ------------------------------------------------------------
// A model that turned out no good can be hidden from search and Browse.
// The list is kept with the settings (the file on a computer, the account
// on the site) and in this browser, so a visitor who never signs in keeps it too.

function localHidden() {
  try {
    const list = JSON.parse(localStorage.getItem("hidden:models") || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function saveHidden() {
  const list = [...state.hidden];
  try {
    localStorage.setItem("hidden:models", JSON.stringify(list));
  } catch {
    // no storage
  }
  if (!state.hosted || state.user) await api.post("/api/settings", { HIDDEN_MODELS: list }).catch(() => {});
  renderHiddenList();
  render();
}

// Hiding a model also clears it off the rented machine, so a model judged
// no good stops taking up its disk; the answer says what went.
async function hideModel(id) {
  state.hidden.add(id);
  await saveHidden();
  if (!state.rental?.rented) return [];
  try {
    const { removed } = await api.post("/api/rent/forget", { id });
    if (removed.length) await load();
    return removed;
  } catch {
    return [];
  }
}

async function unhideModel(id) {
  state.hidden.delete(id);
  await saveHidden();
}

function renderHideButton(id) {
  const btn = $("#hide-model");
  btn.hidden = !id;
  btn.textContent = state.hidden.has(id) ? "Show this model again" : "Hide this model";
}

$("#hide-model").addEventListener("click", async () => {
  const id = state.open;
  if (!id) return;
  if (state.hidden.has(id)) {
    await unhideModel(id);
    renderHideButton(id);
    notice(`${id.split("/").pop()} is back in search and Browse.`, "ok");
    return;
  }
  const removed = await hideModel(id);
  $("#modal").hidden = true;
  state.open = null;
  notice(`${id.split("/").pop()} is hidden from search and Browse${removed.length ? ` and removed from the rented GPU` : ""}. Settings lists hidden models, with a way to bring one back.`, "ok");
});

function renderHiddenList() {
  const list = $("#hidden-list");
  const ids = [...state.hidden].sort();
  $("#hidden-note").textContent = ids.length ? `${ids.length} model${ids.length === 1 ? "" : "s"} you hid from search and Browse${state.hosted && !state.user ? ", kept in this browser" : ""}.` : "Nothing hidden. A model's window has a Hide button for the ones that are no good.";
  list.innerHTML = ids.map((id) => `<li><span>${esc(id)}</span><button class="ghost" data-unhide="${esc(id)}">Show again</button></li>`).join("");
  for (const btn of list.querySelectorAll("[data-unhide]")) btn.addEventListener("click", () => unhideModel(btn.dataset.unhide));
}

// ---- settings --------------------------------------------------------------

function renderRunners() {
  const r = state.runners;
  const rows = [
    [r.ollama.remote ? "Chat server" : "Ollama", r.ollama.remote ? (r.ollama.running ? `connected, ${r.ollama.models.length} model${r.ollama.models.length === 1 ? "" : "s"}` : "not answering") : r.ollama.installed ? (r.ollama.running ? `running, ${r.ollama.models.length} model${r.ollama.models.length === 1 ? "" : "s"}` : "installed, not running") : "not installed"],
    ["whisper.cpp", r.whisper.installed ? "installed" : "not installed"],
    ["stable-diffusion.cpp", r.sd.installed ? (r.sd.server ? (r.sd.loaded.ready ? `installed, ${r.sd.loaded.file.split("/").pop()} loaded in memory` : "installed, keeps models loaded between pictures") : "installed (one picture at a time; the server build is missing)") : "not installed"],
    ["ffmpeg", r.ffmpeg ? "installed" : "not installed (only needed for non-WAV recordings)"],
  ];
  $("#runner-list").innerHTML = rows.map(([k, v]) => `<li><span>${k}</span><span class="muted">${esc(v)}</span></li>`).join("");
}

// Each key's description sits behind a small i until it is asked for.
for (const small of document.querySelectorAll("#settings .key .field small")) {
  const label = small.closest(".field").querySelector("span");
  if (!label) continue;
  small.hidden = true;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "info";
  btn.setAttribute("aria-label", "About this");
  btn.setAttribute("aria-expanded", "false");
  btn.textContent = "i";
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    small.hidden = !small.hidden;
    btn.setAttribute("aria-expanded", String(!small.hidden));
  });
  label.append(btn);
}
$("#open-settings").addEventListener("click", () => {
  // Asked for by someone with no account, from a button elsewhere: signing in comes first.
  if (!hasSettings()) return openSignIn();
  $("#settings").hidden = false;
  // Not before the page knows where it is: the hosted site keeps no models folder.
  if (state.hosted === false) renderStorage($("#local-body").hidden ? ["settings"] : ["local", "settings"]).catch(() => ($("#storage-total").textContent = "Could not read the models folder."));
});
$("#close-settings").addEventListener("click", () => ($("#settings").hidden = true));
$("#close-modal").addEventListener("click", () => {
  $("#modal").hidden = true;
  state.open = null;
});
// A click beside a window closes it, as Close and Escape do. A conversation
// is kept in this browser, so closing the model window loses nothing; a
// drag that ends outside (selecting text) does not count, only a click
// that began there.
let pressedBackdrop = null;
for (const id of ["#settings", "#modal", "#gpu-models", "#account-view", "#my-models"]) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener("pointerdown", (e) => {
    pressedBackdrop = e.target === e.currentTarget ? e.currentTarget : null;
  });
  el.addEventListener("click", (e) => {
    if (e.target !== e.currentTarget || pressedBackdrop !== e.currentTarget) return;
    e.currentTarget.hidden = true;
    if (id === "#modal") state.open = null;
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    $("#modal").hidden = true;
    $("#settings").hidden = true;
    $("#checker").hidden = true;
    $("#signin").hidden = true;
    $("#signup").hidden = true;
    $("#account-view").hidden = true;
    $("#my-models").hidden = true;
    $("#gpu-models").hidden = true;
    state.open = null;
  }
});

$("#save-token").addEventListener("click", async () => {
  const token = $("#token").value.trim();
  if (!token) return;
  await api.post(state.hosted && !state.user ? "/api/guest" : "/api/settings", { HF_TOKEN: token });
  $("#token").value = "";
  await load();
  $("#settings").hidden = true;
  notice("Token saved. Gated models you have accepted on Hugging Face can be downloaded now.", "ok");
});
// Chat models can live on another machine; this says whether it answers.
async function renderChatServerStatus() {
  const el = $("#chat-server-status");
  if (!state.chatServer) {
    el.textContent = "Chat models run on this computer.";
    return;
  }
  el.textContent = `Checking ${state.chatServer.url}`;
  try {
    const r = await api.get("/api/chat-server");
    const rented = state.chatServer.rented ? "The rented GPU. " : "";
    el.textContent = r.ok
      ? `${rented}Connected to Ollama ${r.version}. It holds ${r.models} model${r.models === 1 ? "" : "s"}; chat models are downloaded and run there.`
      : state.chatServer.rented
        ? "The rented GPU; Ollama on it is not answering yet. A new machine takes a few minutes to start."
        : `Saved, but the server did not answer (${r.error}). Check the address, and that the tunnel is open if you use one.`;
  } catch (err) {
    el.textContent = `Could not check the server: ${err.message}`;
  }
}

$("#save-chat-server").addEventListener("click", async () => {
  try {
    await api.post("/api/settings", { OLLAMA_SERVER: $("#chat-server").value.trim(), OLLAMA_SERVER_GB: $("#chat-server-gb").value.trim() });
  } catch (err) {
    alert(err.message);
    return;
  }
  await load();
  if (state.open) openModel(state.open);
});
$("#clear-chat-server").addEventListener("click", async () => {
  await api.post("/api/settings", { OLLAMA_SERVER: "" });
  await load();
  if (state.open) openModel(state.open);
});
