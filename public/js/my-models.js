// HuggingFound's page: the models a person has used, and their favorites.

// ---- your models ---------------------------------------------------------------
// From the moment someone signs in, each model they use is counted: how
// often, for how long, and whether on their own computer or a rented GPU,
// where the time has a price. A star marks a favorite. The site keeps
// this with the account, the app keeps it in its folder; either way it is
// the model's name and the sums, never what was asked. The Models button
// beside the account opens it all in one window.

const myModels = { list: [], keeping: true, tab: "used", open: new Set(), owner: null };

// Whose book this is: an account on the hosted site, the owner on a
// computer. A guest has none, their keys being forgotten within hours.
function keepsModels() {
  return !state.hosted || Boolean(state.user && !state.user.guest);
}

// Called whenever the account is drawn: the button shows for whoever has a
// book, and the book is read once for each person who signs in.
function renderModelsButton() {
  const on = keepsModels();
  $("#open-my-models").hidden = !on;
  const owner = on ? (state.user?.id ?? "local") : null;
  if (owner === myModels.owner) return;
  myModels.owner = owner;
  myModels.list = [];
  myModels.open.clear();
  if (!on) {
    $("#my-models").hidden = true;
    renderFavButton(state.open);
    return;
  }
  loadMyModels();
}

async function loadMyModels() {
  try {
    showMyModels(await api.get("/api/my-models"));
  } catch {
    // The window says so when it is opened; nothing else depends on it.
  }
}

// The book as the server last gave it, drawn wherever it shows.
function showMyModels(book) {
  myModels.list = book.models ?? [];
  myModels.keeping = book.keeping !== false;
  renderFavButton(state.open);
  // Drawn again unless a note is being typed, which a redraw would wipe.
  if (!$("#my-models").hidden && !document.activeElement?.classList.contains("my-note")) renderMyModels();
}

function localDay() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// A model finished working for this person: a reply, a picture, a batch
// of clips. Told to the server with how long it took and where it ran;
// the price of rented time is worked out there, from the machine's own.
function reportUse(model, where, seconds) {
  if (!keepsModels() || !myModels.keeping || !model || !(seconds >= 0)) return;
  api.post("/api/my-models/use", { model, where, seconds: Math.round(seconds), day: localDay() })
    .then(showMyModels)
    .catch(() => {});
}

function isFavorite(id) {
  return myModels.list.some((m) => m.id === id && m.favorite);
}
async function toggleFavorite(id) {
  const on = !isFavorite(id);
  try {
    showMyModels(await api.post("/api/my-models/favorite", { model: id, on }));
  } catch (err) {
    notice(`The favorite was not saved: ${err.message}`, "bad");
  }
}

// The star in a model's window.
function renderFavButton(id) {
  const btn = $("#fav-model");
  btn.hidden = !id || !keepsModels();
  if (btn.hidden) return;
  const on = isFavorite(id);
  btn.setAttribute("aria-pressed", String(on));
  btn.innerHTML = `<span class="star" aria-hidden="true">${on ? "★" : "☆"}</span> ${on ? "Favorite" : "Add to favorites"}`;
}
$("#fav-model").addEventListener("click", () => state.open && toggleFavorite(state.open));

// ---- the window --------------------------------------------------------------

function spanText(seconds) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  return minutesText(seconds);
}
function dayText(day) {
  if (day === "earlier") return "Earlier";
  if (day === localDay()) return "Today";
  return new Date(`${day}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}
const timesText = (n) => `${n} ${n === 1 ? "time" : "times"}`;
// Rented time that came to less than a cent still cost something; time
// on a machine whose price the site never learned has no figure to show.
const costText = (usd, seconds) => (usd >= 0.01 ? money(usd) : usd > 0 ? "under $0.01" : seconds > 0 ? "price not on record" : money(0));

// One line under the name: when, how long, where, and what it cost.
function overviewLine(m) {
  if (!m.used) return "Not used yet.";
  const last = dayText(m.days[0].day);
  const parts = [`Last used ${last === "Today" || last === "Earlier" ? last.toLowerCase() : last}`, `${spanText(m.local.seconds + m.rented.seconds)} in all`];
  if (m.local.n) parts.push("this computer");
  if (m.rented.n) parts.push(`rented GPU, ${costText(m.rented.usd, m.rented.seconds)}`);
  return parts.join(" · ");
}

// What the browser holds of this model's ratings (ratings.js): they stay
// in the browser, so they are read here and not from the account.
function ratingLine(id) {
  const list = ratingsOf(id);
  if (!list.length) return `<p class="small"><b>Rating</b> None yet. A picture or a clip it makes can be rated under the result.</p>`;
  const mean = list.reduce((a, r) => a + r.rating, 0) / list.length;
  const said = list.filter((r) => r.comment).slice(0, 3);
  return `<p class="small"><b>Rating</b> You rated ${list.length} ${list.length === 1 ? "result" : "results"} made with it${list.length > 1 ? `, ${mean.toFixed(1)} out of ${RATING_MAX} on average` : `: ${list[0].rating} out of ${RATING_MAX}`}. <span class="muted">Kept in this browser.</span></p>${said.length ? `<ul class="my-said small">${said.map((r) => `<li><b>${r.rating}</b> ${esc(r.comment)}</li>`).join("")}</ul>` : ""}`;
}

function daysTable(m) {
  const rows = [];
  for (const d of m.days) {
    if (d.rented) rows.push(`<tr><td>${esc(dayText(d.day))}</td><td>Rented GPU</td><td>${timesText(d.rented.n)}</td><td>${spanText(d.rented.seconds)}</td><td>${costText(d.rented.usd, d.rented.seconds)}</td></tr>`);
    if (d.local) rows.push(`<tr><td>${esc(dayText(d.day))}</td><td>This computer</td><td>${timesText(d.local.n)}</td><td>${spanText(d.local.seconds)}</td><td class="muted">free</td></tr>`);
  }
  return `<table class="my-days small"><thead><tr><th>Date</th><th>Where</th><th>Asked</th><th>Working for</th><th>Cost</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function detailsHtml(m) {
  const rentedDays = m.days.filter((d) => d.rented && d.day !== "earlier").length;
  const facts = [];
  if (m.rented.n) facts.push(`<div><dt>Rented GPU</dt><dd>${m.rented.usd > 0 ? `<b>${costText(m.rented.usd, m.rented.seconds)}</b> spent` : "The machine's price is not on record"}: asked ${timesText(m.rented.n)}${rentedDays ? ` on ${rentedDays} ${rentedDays === 1 ? "day" : "days"}` : ""}, working for ${spanText(m.rented.seconds)}.</dd></div>`);
  if (m.local.n) facts.push(`<div><dt>This computer</dt><dd>Asked ${timesText(m.local.n)}, working for ${spanText(m.local.seconds)}. No charge.</dd></div>`);
  if (!m.used) facts.push(`<div><dt>Use</dt><dd class="muted">Not used yet${m.favorite ? "; a favorite from before its first run" : ""}.</dd></div>`);
  return `<div class="my-detail">
      <dl class="account-facts my-facts">${facts.join("")}</dl>
      ${ratingLine(m.id)}
      <label class="field"><span>Your notes</span><textarea class="my-note" rows="2" maxlength="2000" placeholder="What it is good for, what to ask it, what to avoid"></textarea></label>
      <div class="actions"><button class="ghost my-save-note">Save the note</button><span class="muted small my-note-said"></span></div>
      ${m.used ? daysTable(m) : ""}
      ${m.rented.n ? `<p class="muted small">The cost is the time the model was working, at the hourly price of the machine it ran on. Hours a machine sat rented and unused are not counted here; a machine's whole bill is in Settings.</p>` : ""}
      <div class="actions"><button class="ghost my-open">Open the model</button>${m.used ? `<button class="link my-forget">Remove from history</button>` : ""}</div>
    </div>`;
}

function renderMyModels() {
  const used = myModels.list.filter((m) => m.used);
  const liked = myModels.list.filter((m) => m.favorite).sort((a, b) => b.favoriteAt - a.favoriteAt);
  $("#my-models-sub").textContent = state.hosted ? "Kept with your account: the models' names and these sums, never what you asked." : "Kept in HuggingFound's folder on this computer.";
  for (const [tab, n] of [["used", used.length], ["liked", liked.length]]) {
    const b = $(`#my-tab-${tab}`);
    b.classList.toggle("on", myModels.tab === tab);
    b.setAttribute("aria-selected", String(myModels.tab === tab));
    b.querySelector(".count").textContent = n;
  }
  const body = $("#my-models-body");
  const list = myModels.tab === "used" ? used : liked;
  // Under the history: the switch that stops it being kept, and the way to empty it.
  const foot = myModels.tab === "used" ? `<div class="my-foot small"><label><input type="checkbox" id="my-keeping" ${myModels.keeping ? "checked" : ""}> Keep a history of the models I use</label>${used.length ? `<button class="link" id="my-clear">Clear the history</button>` : ""}</div>` : "";
  const nothing = myModels.tab === "liked" ? "No favorites yet. The star in a model's window, or beside one in your history, adds it here." : myModels.keeping ? "Nothing here yet. Chat with a model or make a picture, and it shows here with how long it worked and what it cost." : "The history is off: the models you use are not written down.";
  if (!list.length) {
    body.innerHTML = `<p class="muted my-empty">${nothing}</p>${foot}`;
    wireMyFoot(body);
    return;
  }
  body.innerHTML = list.map((m) => `<details class="my-model" data-id="${esc(m.id)}" ${myModels.open.has(m.id) ? "open" : ""}>
      <summary>
        <button type="button" class="my-star" aria-pressed="${m.favorite}" aria-label="${m.favorite ? "Remove from favorites" : "Add to favorites"}" title="${m.favorite ? "Remove from favorites" : "Add to favorites"}">${m.favorite ? "★" : "☆"}</button>
        <span class="my-name"><b>${esc(m.id.split("/").pop())}</b> <span class="muted small">${esc(m.id.split("/")[0])}</span><span class="small my-line">${esc(overviewLine(m))}</span></span>
        <span class="muted small my-more">Details</span>
      </summary>
      ${detailsHtml(m)}
    </details>`).join("") + foot;
  wireMyFoot(body);
  for (const m of list) wireMyModel(body.querySelector(`[data-id="${CSS.escape(m.id)}"]`), m);
}

function wireMyFoot(body) {
  body.querySelector("#my-keeping")?.addEventListener("change", async (e) => {
    showMyModels(await api.post("/api/my-models/keeping", { on: e.target.checked }));
  });
  body.querySelector("#my-clear")?.addEventListener("click", async () => {
    if (!confirm("Clear the history? Every model's days and costs are forgotten. Favorites and notes stay.")) return;
    showMyModels(await api.post("/api/my-models/clear", {}));
  });
}

function wireMyModel(row, m) {
  row.addEventListener("toggle", () => (row.open ? myModels.open.add(m.id) : myModels.open.delete(m.id)));
  row.querySelector(".my-star").addEventListener("click", (e) => {
    // The star is in the summary; pressing it marks the model and leaves the fold as it was.
    e.preventDefault();
    toggleFavorite(m.id);
  });
  const note = row.querySelector(".my-note");
  note.value = m.note;
  row.querySelector(".my-save-note").addEventListener("click", async () => {
    const said = row.querySelector(".my-note-said");
    try {
      const { models } = await api.post("/api/my-models/note", { model: m.id, note: note.value });
      myModels.list = models;
      said.textContent = "Saved.";
    } catch (err) {
      said.textContent = err.message;
    }
  });
  row.querySelector(".my-open").addEventListener("click", () => {
    $("#my-models").hidden = true;
    openModel(m.id);
  });
  row.querySelector(".my-forget")?.addEventListener("click", async () => {
    if (!confirm(`Remove ${m.id.split("/").pop()} from your history? Its days and costs are forgotten${m.favorite ? "; it stays a favorite" : ""}.`)) return;
    showMyModels(await api.post("/api/my-models/forget", { model: m.id }));
  });
}

$("#open-my-models").addEventListener("click", async () => {
  $("#my-models").hidden = false;
  renderMyModels();
  // Read again on opening: another tab or another device may have added to it.
  try {
    showMyModels(await api.get("/api/my-models"));
  } catch (err) {
    $("#my-models-body").innerHTML = `<div class="notice bad">${esc(err.message)}</div>`;
  }
});
$("#close-my-models").addEventListener("click", () => ($("#my-models").hidden = true));
for (const tab of ["used", "liked"]) {
  $(`#my-tab-${tab}`).addEventListener("click", () => {
    myModels.tab = tab;
    renderMyModels();
  });
}
