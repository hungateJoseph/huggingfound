// HuggingFound's page: picking models in the search results to compare, and setting the comparison up.

// ---- picking ------------------------------------------------------------------
// "Compare models" above the results turns the cards into a choice: a
// click picks a model, up to five of one kind (pictures, or video). The
// picks stay through further searches, so models from several can be
// put side by side.
function compareKind(m) {
  const kind = makesOf(m).kind;
  if (!["images", "video"].includes(kind)) return null;
  // Only what the site sets up itself, on this computer or a rented GPU.
  return m.runner?.easy || m.runner?.gpu ? kind : null;
}
const compareKindWord = (kind) => (kind === "video" ? "video" : "pictures");

// Drawn again whenever the results are: the button, the bar, and in the
// middle of picking a line on every card saying whether it can be picked.
function markCompare() {
  const models = state.found?.models ?? [];
  const kind = compare.picks[0]?.kind ?? null;
  // Two of one kind in the results at least, or there is nothing to compare.
  const kinds = models.map(compareKind);
  $("#compare-pick").hidden = compare.picking || !["images", "video"].some((k) => kinds.filter((x) => x === k).length >= 2);
  $("#compare-list").hidden = !compares.size;
  $("#compare-list").textContent = compare.run ? "The comparison under way" : "Your comparisons";
  $("#home-compares").hidden = !compares.size;
  $("#compare-bar").hidden = !compare.picking;
  $("#found").classList.toggle("picking", compare.picking);
  for (const old of document.querySelectorAll("#found .compare-tick")) old.remove();
  for (const card of document.querySelectorAll("#found .model[data-id]")) {
    card.classList.remove("picked", "unpickable");
    if (!compare.picking) continue;
    const m = models.find((x) => x.id === card.dataset.id);
    const own = m ? compareKind(m) : null;
    const on = compare.picks.some((p) => p.id === card.dataset.id);
    const why = !own ? "Not one that makes pictures or video here" : kind && own !== kind ? `Makes ${compareKindWord(own)}; this comparison is of ${compareKindWord(kind)}` : !on && compare.picks.length >= COMPARE_MAX ? "Five at most" : "";
    card.classList.toggle("picked", on);
    card.classList.toggle("unpickable", Boolean(why));
    const tick = document.createElement("div");
    tick.className = "compare-tick small";
    tick.textContent = on ? "Picked" : why || "Pick this one";
    card.prepend(tick);
  }
  if (!compare.picking) return;
  const n = compare.picks.length;
  $("#compare-count").textContent = n ? `${n} picked${kind ? `, all for ${compareKindWord(kind)}` : ""}: ${compare.picks.map((p) => p.name).join(", ")}.${n < 2 ? " Pick one more at least." : n < COMPARE_MAX ? ` Up to ${COMPARE_MAX}; search again for more.` : ""}` : `Click up to ${COMPARE_MAX} models to give them the same prompt, one after another on a rented GPU.`;
  $("#compare-setup").disabled = n < 2;
}

function togglePick(id) {
  const m = (state.found?.models ?? []).find((x) => x.id === id);
  const at = compare.picks.findIndex((p) => p.id === id);
  if (at >= 0) compare.picks.splice(at, 1);
  else if (m && compareKind(m) && compare.picks.length < COMPARE_MAX && (!compare.picks.length || compare.picks[0].kind === compareKind(m))) compare.picks.push({ id, name: m.name ?? id.split("/").pop(), kind: compareKind(m) });
  markCompare();
}
function stopPicking() {
  compare.picking = false;
  compare.picks = [];
  markCompare();
}

// While picking, a card is a choice and does not open its model. The
// mark that opens a model's ratings still works.
for (const type of ["click", "keydown"]) {
  $("#found").addEventListener(type, (e) => {
    const card = compare.picking ? e.target.closest(".model[data-id]") : null;
    if (!card || e.target.closest(".rated-mark, .rated-panel")) return;
    if (type === "keydown" && !["Enter", " "].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    togglePick(card.dataset.id);
  }, true);
}
$("#compare-pick").addEventListener("click", () => {
  compare.picking = true;
  markCompare();
  $("#compare-bar").scrollIntoView?.({ block: "nearest" });
});
$("#compare-cancel").addEventListener("click", stopPicking);
$("#compare-setup").addEventListener("click", openCompareSetup);

// ---- setting it up ------------------------------------------------------------
// One prompt and one picture for all of them, the efforts to try, and the
// machine: the one rented, or one rented for the run, sized for the
// largest model picked.
async function openCompareSetup() {
  compare.shown = null;
  compare.plans = new Map();
  $("#compare-title").textContent = `Compare ${compareModels(compare.picks.length)}`;
  $("#compare").hidden = false;
  const carried = (state.carry?.files ?? []).find((f) => fileKind(f) === "image") ?? null;
  $("#compare-body").innerHTML = `<ul class="compare-models">${compare.picks.map((p) => `<li data-id="${esc(p.id)}"><b>${esc(p.name)}</b> <span class="muted small compare-needs">Looking at what it needs</span></li>`).join("")}</ul>
    <label class="field"><span>What to make</span><textarea id="compare-prompt" rows="3" placeholder="${compare.picks[0].kind === "video" ? "a kite rising over a field at dusk" : "a hummingbird at a red flower, morning light"}"></textarea><small class="muted">Goes to every model exactly as written, with the same seed. Nothing rewrites it and nothing here reads it.</small></label>
    <label class="field avoid"><span>Avoid</span><input id="compare-negative" placeholder="optional: what to keep out"></label>
    <label class="field"><span>A picture to start from</span><input type="file" id="compare-picture" accept="image/*"><small class="muted" id="compare-picture-note">Optional. A model made for editing changes it as the words say; another paints over it or starts its clip from it; one that takes no picture goes by the words alone.</small></label>
    <div class="effort-title">Effort</div>
    <div class="quality" id="compare-efforts">${Object.entries(COMPARE_EFFORTS).map(([k, e]) => `<label><input type="checkbox" value="${k}" ${k === "medium" ? "checked" : ""}> <b>${e.label}</b></label>`).join("")}</div>
    <div id="compare-machine"></div>
    <label class="check"><input type="checkbox" id="compare-remove" checked><span>Remove each model from the machine after its turn <span class="muted">one already there is left alone</span></span></label>
    <label class="check"><input type="checkbox" id="compare-stop" checked><span>Stop the machine when the last is done</span></label>
    <p class="muted small" id="compare-estimate"></p>
    <div class="actions"><button class="primary" id="compare-go">Start the comparison</button><button class="ghost" id="compare-back">Back to picking</button></div>
    <p class="muted small" id="compare-note">Keep this tab open while it runs; in the background is fine. Results are kept in this browser as they come.</p>`;
  const body = $("#compare-body");
  if (carried) {
    try {
      const dt = new DataTransfer();
      dt.items.add(carried);
      body.querySelector("#compare-picture").files = dt.files;
      body.querySelector("#compare-picture-note").textContent = `From your search: ${carried.name}. Pick another to change it.`;
    } catch {
      // a browser that cannot fill a file box: the picture is picked by hand
    }
  }
  body.querySelector("#compare-efforts").addEventListener("change", paintCompareSetup);
  body.querySelector("#compare-back").addEventListener("click", () => ($("#compare").hidden = true));
  body.querySelector("#compare-go").addEventListener("click", startCompare);
  await Promise.all(compare.picks.map(async (p) => compare.plans.set(p.id, await comparePlan(p.id).catch((err) => ({ error: err.message })))));
  if (!state.rental?.rented && compareCanRent() && state.rentOptions == null) await loadRentOptions({ quiet: true }).catch(() => {});
  if (body.isConnected && compare.shown == null) paintCompareSetup();
}

// Why a pick cannot take part, or nothing.
function compareTrouble(got) {
  if (!got) return "";
  if (got.error) return got.error;
  if (got.plan.gated) return "gated on Hugging Face: accept its licence there and add a token in Settings";
  if (!got.choice) return "not one a rented GPU runs here";
  if (got.plan.addon || got.plan.tryWith?.engine === "addon") return "an add-on for another model, not one that makes pictures or clips by itself";
  // A plan made for the machine that is up, or for a model that runs
  // nowhere but a rented GPU, says outright when it cannot run.
  if (!got.plan.runnable && !got.plan.needsGpu && (machineUp(state.rental) || got.choice.gpuOnly)) return compareWhy(got.plan.reason ?? "it does not run on a rented GPU here");
  return "";
}
const compareUsable = () => compare.picks.filter((p) => compare.plans.has(p.id) && !compareTrouble(compare.plans.get(p.id)));
const compareCanRent = () => [...compare.plans.values()].some((g) => g.choice?.hasRunpodKey);
// The card the largest pick wants, and a disk with room for the largest
// one at a time.
function compareWants() {
  const got = compareUsable().map((p) => compare.plans.get(p.id));
  const gbs = got.map((g) => g.plan.file?.gb ?? 0);
  return { tier: Math.max(0, ...got.map((g) => g.choice.tier ?? 0)), diskGb: Math.max(50, ...got.map((g) => g.plan.diskGb ?? 0), Math.ceil((Math.max(0, ...gbs) * 1.1 + 10) / 10) * 10), gb: gbs.reduce((a, b) => a + b, 0) };
}
const compareEfforts = () => [...document.querySelectorAll("#compare-efforts input:checked")].map((i) => i.value);

function paintCompareSetup() {
  const body = $("#compare-body");
  for (const li of body.querySelectorAll(".compare-models li")) {
    const got = compare.plans.get(li.dataset.id);
    const trouble = compareTrouble(got);
    li.classList.toggle("out", Boolean(trouble));
    const gb = got?.plan?.file?.gb;
    li.querySelector(".compare-needs").textContent = trouble ? `Left out: ${trouble}.` : [gb ? `${gb.toFixed(1)} GB` : "", got?.choice?.tier ? `wants a card of ${got.choice.tier} GB` : "", got?.plan?.steps?.length && got.plan.steps.every((s) => s.done || s.optional) ? "already on the machine" : ""].filter(Boolean).join(", ");
  }
  body.querySelector("#compare-machine").innerHTML = compareMachineHtml();
  body.querySelector("#compare-signin")?.addEventListener("click", openSignIn);
  body.querySelector("#compare-settings")?.addEventListener("click", () => {
    $("#compare").hidden = true;
    $("#settings").hidden = false;
    $("#sec-rent").open = true;
    renderRental();
  });
  body.querySelector("#compare-size")?.addEventListener("change", paintCompareEstimate);
  body.querySelector("#compare-go").disabled = !compareUsable().length || (!state.rental?.rented && !body.querySelector("#compare-size"));
  paintCompareEstimate();
}

// The machine the comparison runs on, said before it starts.
function compareMachineHtml() {
  const r = state.rental;
  const want = compareWants();
  if (r?.rented) {
    const small = compareUsable().filter((p) => r.gb && (compare.plans.get(p.id).choice.tier ?? 0) > r.gb).map((p) => p.name);
    const stopped = ["EXITED", "ERROR"].includes(r.status);
    return `<p class="compare-on"><b>${stopped ? "Your rented GPU is stopped; the comparison starts it." : "Runs on your rented GPU."}</b> ${esc(r.gpu || "GPU")}${r.gb ? `, ${r.gb} GB` : ""}${r.costPerHour ? `, ${money(r.costPerHour)} an hour` : ""}.${small.length ? ` ${esc(small.join(" and "))} ${small.length === 1 ? "wants" : "want"} a bigger card and may not fit this one.` : ""}</p>`;
  }
  if (!compareCanRent()) {
    const guest = state.hosted && !state.user;
    return `<div class="notice info compare-on"><b>A comparison runs on a rented GPU, and none is rented.</b> ${guest ? "Sign in to rent one here, or open one of the models and enter a RunPod or Vast.ai key of your own there." : "Renting one takes a RunPod or Vast.ai key, entered under Settings, Rent a GPU."} Your picks wait here.
      <div class="actions">${guest && state.auth?.google ? `<button class="primary" id="compare-signin">Sign in</button>` : ""}${guest ? "" : `<button class="ghost" id="compare-settings">Open Settings</button>`}</div></div>`;
  }
  const free = rentRows().filter((t) => t.available && t.pricePerHour != null);
  if (!free.length) return `<p class="compare-on muted">${state.rentOptions ? "No card is free to rent right now; it changes by the minute. Close this and set it up again shortly." : "The sizes on offer could not be fetched; close this and set it up again shortly."}</p>`;
  const pick = free.find((t) => t.gb === want.tier) ?? free.find((t) => t.gb > want.tier) ?? free.at(-1);
  return `<div class="compare-on"><p><b>A GPU is rented for the run.</b> None is rented now. The largest model picked wants a card of ${want.tier || 24} GB; the disk is ${want.diskGb} GB, room for the largest one at a time.</p>
    <label class="field"><span>Size</span><select id="compare-size">${free.map((t) => `<option value="${t.key}" ${t.key === pick.key ? "selected" : ""}>${t.count > 1 ? `${t.count} × ${t.gb / t.count} GB` : `${t.gb} GB`}, ${esc(t.gpu.name)}, ${money(t.pricePerHour)} an hour${placeTag(t)}${t.gb === want.tier ? " (fits them all)" : t.gb < want.tier ? " (too small for the largest)" : ""}</option>`).join("")}</select></label></div>`;
}

// What it comes to, as far as it can be guessed before anything is on
// the machine: the making, at each model's own guess, and how much is
// fetched. How long the fetching takes is the machine's connection.
function paintCompareEstimate() {
  const el = $("#compare-estimate");
  if (!el) return;
  const efforts = compareEfforts();
  const usable = compareUsable();
  const want = compareWants();
  let seconds = 0;
  let known = usable.length > 0;
  for (const p of usable) {
    const { plan } = compare.plans.get(p.id);
    for (const effort of efforts) {
      const s = plan.video ? (plan.video.levels[effort] ? clipEstimate(plan.video, effort, plan.video.defaultSeconds, p.id).seconds : 0) : plan.qualities?.[COMPARE_EFFORTS[effort].preset]?.seconds;
      if (s == null) known = false;
      else seconds += s;
    }
    seconds += Math.max(60, (plan.file?.gb ?? 0) * 3);
  }
  const price = state.rental?.rented ? state.rental.costPerHour : rentRow($("#compare-size")?.value)?.pricePerHour;
  const n = usable.length * efforts.length;
  el.textContent = !n ? "Pick an effort." : `${n} ${n === 1 ? "result" : "results"} in all, from ${compareModels(usable.length)}${want.gb ? `, ${Math.round(want.gb)} GB of models fetched one at a time` : ""}.${known ? ` The making is about ${shortDuration(seconds)}, a guess${price ? `, ${money((price * seconds) / 3600)} of machine time` : ""}; the fetching comes on top and depends on the machine's connection.` : " How long it takes is known once the machine is up."}`;
}

// Start: rent the machine if there is none, then hand over to the run.
async function startCompare() {
  const body = $("#compare-body");
  const note = body.querySelector("#compare-note");
  const prompt = body.querySelector("#compare-prompt").value.trim();
  const efforts = compareEfforts();
  const out = Object.fromEntries(compare.picks.map((p) => [p.id, compareTrouble(compare.plans.get(p.id))]).filter(([, why]) => why));
  if (!prompt) {
    note.textContent = "Say what to make first.";
    body.querySelector("#compare-prompt").focus();
    return;
  }
  if (!efforts.length) {
    note.textContent = "Tick an effort at least.";
    return;
  }
  if (compare.run) {
    note.textContent = "A comparison is under way already; this one can start when it is done.";
    return;
  }
  const r = state.rental;
  const btn = body.querySelector("#compare-go");
  if (!r?.rented) {
    const offer = rentRow(body.querySelector("#compare-size")?.value);
    if (!offer?.gpu) return;
    const { diskGb } = compareWants();
    if (!confirm(`Rent a ${offer.gpu.name}${offer.count > 1 ? ` × ${offer.count}` : ""} (${offer.gb} GB) at ${placeOf(offer)} for ${money(offer.pricePerHour)} an hour, with a ${diskGb} GB disk, and run the comparison on it?\n\n${safeguardText(offer.pricePerHour)}`)) return;
    if (!(await guardOthers())) return;
    btn.disabled = true;
    btn.textContent = "Renting";
    try {
      state.rental = await api.post("/api/rent", { gb: offer.gb, diskGb, provider: offer.provider });
    } catch (err) {
      note.textContent = `Could not rent it: ${err.message}`;
      btn.disabled = false;
      btn.textContent = "Start the comparison";
      // Stock moved under the offer: the sizes are fetched again.
      state.rentOptions = null;
      loadRentOptions({ fresh: true, quiet: true }).then(() => body.isConnected && compare.shown == null && paintCompareSetup());
      return;
    }
    await load();
  } else if (["EXITED", "ERROR"].includes(r.status) && !confirm(`Start your rented GPU and run the comparison on it?${r.costPerHour ? ` It bills ${money(r.costPerHour)} an hour while it runs.` : ""}`)) return;
  const run = newCompare({ models: compare.picks.map((p) => ({ ...p })), out, prompt, negative: body.querySelector("#compare-negative").value.trim(), picture: body.querySelector("#compare-picture").files[0] ?? null, efforts, remove: body.querySelector("#compare-remove").checked, stopAfter: body.querySelector("#compare-stop").checked });
  await saveCompare(run);
  stopPicking();
  openCompare(run);
  runCompare(run);
}
