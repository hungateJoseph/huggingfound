// HuggingFound's page, part 21 of 21: the remaining keys in Settings, then the page starts.

async function renderImageServerStatus() {
  const el = $("#image-server-status");
  if (!state.imageServer) {
    el.textContent = "Pictures are made on this computer.";
    return;
  }
  el.textContent = `Checking ${state.imageServer}`;
  try {
    const r = await api.get("/api/image-server");
    el.textContent = r.ok ? `Connected. The server has ${r.model} loaded; pictures will be made there.` : `Saved, but the server did not answer (${r.error}). Pictures will fail until it is reachable.`;
  } catch (err) {
    el.textContent = `Could not check the server: ${err.message}`;
  }
}

for (const [field, key, save, clear] of [["#github-token", "GITHUB_TOKEN", "#save-github", "#clear-github"], ["#youtube-key", "YOUTUBE_API_KEY", "#save-youtube", "#clear-youtube"], ["#claude-key", "ANTHROPIC_API_KEY", "#save-claude", "#clear-claude"], ["#runpod-key", "RUNPOD_API_KEY", "#save-runpod", "#clear-runpod"], ["#vast-key", "VAST_API_KEY", "#save-vast", "#clear-vast"], ["#civitai-key", "CIVITAI_TOKEN", "#save-civitai", "#clear-civitai"]]) {
  $(save).addEventListener("click", async () => {
    const value = $(field).value.trim();
    // A visitor's key makes them a guest on the hosted site.
    const asGuest = state.hosted && !state.user;
    if (asGuest && !value) return;
    try {
      await api.post(asGuest ? "/api/guest" : "/api/settings", { [key]: value });
    } catch (err) {
      alert(err.message);
      return;
    }
    $(field).value = "";
    if (key === "RUNPOD_API_KEY" || key === "VAST_API_KEY") state.rentOptions = null;
    await load();
  });
  $(clear).addEventListener("click", async () => {
    // Without the key a running machine cannot be stopped from here.
    // The key of the place the machine is rented at.
    const rentedHere = state.rental?.rented && (key === (state.rental.provider === "vast" ? "VAST_API_KEY" : "RUNPOD_API_KEY"));
    if (rentedHere && ["RUNNING", "STARTING", "PROVISIONING", "UNKNOWN"].includes(state.rental.status)) {
      if (!confirm("A machine is rented with this key. Without the key this site cannot stop or delete it. Stop the machine first, then remove the key?")) return;
      try {
        state.rental = await api.post("/api/rent/stop", {});
      } catch (err) {
        alert(`Could not stop the machine: ${err.message}. The key was kept.`);
        return;
      }
    }
    if (!(state.hosted && !state.user)) await api.post("/api/settings", { [key]: "" });
    if (key === "RUNPOD_API_KEY" || key === "VAST_API_KEY") state.rentOptions = null;
    await load();
  });
}

$("#save-reddit").addEventListener("click", async () => {
  const value = $("#reddit-app").value.trim();
  try {
    await api.post("/api/settings", { REDDIT_CLIENT_ID: value });
  } catch (err) {
    alert(err.message);
    return;
  }
  $("#reddit-app").value = "";
  await load();
});
$("#clear-reddit").addEventListener("click", async () => {
  await api.post("/api/settings", { REDDIT_CLIENT_ID: "" });
  await load();
});

$("#save-image-server").addEventListener("click", async () => {
  const value = $("#image-server").value.trim();
  try {
    await api.post("/api/settings", { IMAGE_SERVER: value });
  } catch (err) {
    alert(err.message);
    return;
  }
  await load();
  if (state.open) openModel(state.open);
});
$("#clear-image-server").addEventListener("click", async () => {
  await api.post("/api/settings", { IMAGE_SERVER: "" });
  await load();
  if (state.open) openModel(state.open);
});

$("#clear-token").addEventListener("click", async () => {
  await api.post("/api/settings", { HF_TOKEN: "" });
  await load();
});

setMode("home");
load().then(() => {
  // /?q=words runs that search at once: the demo page sends people here for a model to set up on their own computer.
  const asked = new URLSearchParams(location.search).get("q");
  if (asked) {
    $("#trait").value = asked;
    history.replaceState(null, "", location.pathname);
    $("#trait-form").requestSubmit();
  }
  // Back from paying for credit at Stripe.
  return creditReturn();
}).catch((err) => notice(`HuggingFound could not start: ${err.message}`, "bad"));
