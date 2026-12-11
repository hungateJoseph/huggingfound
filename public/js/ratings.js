// HuggingFound's page: a number and a note for what was made, and the mark on a card.

// ---- rating what was made ------------------------------------------------------
// A picture or a clip can be given a number from 1 to 10 and a note. The
// rating is kept in this browser with the words that were asked, exactly
// as they were typed whatever they say, and with what made it: the model,
// and any LoRA or fine-tune that was on. It counts for each of those, so
// a model or a LoRA that comes up in a later search carries a mark, and
// the mark opens what was said of it. None of this goes to the site.
const RATING_MAX = 10;
const ratings = new Map();
const ratedOpen = new Set();

function ratingsOp(mode, run) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open("huggingfound-ratings", 1);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => req.result.createObjectStore("ratings", { keyPath: "id" });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("ratings", mode);
      const out = run(tx.objectStore("ratings"));
      tx.oncomplete = () => {
        db.close();
        resolve(out.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
// Read once when the page opens. Without storage the ratings last as long as the page.
async function loadRatings() {
  try {
    for (const r of await ratingsOp("readonly", (s) => s.getAll())) ratings.set(r.id, r);
  } catch {
    // no storage here
  }
  markRated();
}

// What a request was made with: the model that ran, and each LoRA,
// fine-tune or add-on that went with it, by the name it is listed under.
function madeWith(t, args) {
  const book = loraBook(t.repo).items;
  const named = (l) => book[loraKey(l.repo, l.file)]?.name ?? l.repo.split("/").pop();
  const loras = (args?.loras ?? []).map((l) => ({ id: l.repo, file: l.file, name: named(l), kind: "lora", scale: l.scale }));
  if (args?.finetune) loras.push({ id: args.finetune.repo, file: args.finetune.file, name: named(args.finetune), kind: "finetune", scale: null });
  if (args?.addon) loras.push({ id: args.addon.repo, file: args.addon.file, name: args.addon.repo.split("/").pop(), kind: args.addon.kind, scale: args.addon.scale ?? null });
  return { model: args?.repo ?? t.repo, loras };
}
// A clip joined from pieces was made with everything its pieces were.
function madeWithAll(t, entries) {
  const loras = new Map();
  for (const e of entries) for (const l of e.made?.loras ?? []) loras.set(`${l.id}/${l.file}`, l);
  return { model: entries.find((e) => e.made)?.made.model ?? t.repo, loras: [...loras.values()] };
}
const addonWord = (kind) => ({ lora: "LoRA", finetune: "fine-tune", "ip-adapter": "IP-Adapter" })[kind] ?? "add-on";

// The ratings that count for a model or a LoRA, newest first.
function ratingsOf(id) {
  return [...ratings.values()].filter((r) => r.model === id || r.opened === id || r.loras.some((l) => l.id === id)).sort((a, b) => b.madeAt - a.madeAt);
}
async function saveRating(entry, rating, comment) {
  const r = {
    id: entry.id,
    at: Date.now(),
    madeAt: entry.madeAt,
    kind: entry.kind,
    model: entry.made?.model ?? entry.model,
    opened: entry.model,
    loras: entry.made?.loras ?? [],
    effort: entry.level ?? entry.quality ?? null,
    settings: entry.settings ?? null,
    // The words as typed, and as they went to the model when Claude or a LoRA's trigger words changed them.
    prompt: entry.prompt ?? "",
    sent: entry.sent && entry.sent !== entry.prompt ? entry.sent : null,
    rating,
    comment,
  };
  // The page shows it at once; writing it down follows.
  ratings.set(r.id, r);
  markRated();
  await ratingsOp("readwrite", (s) => s.put(r)).catch(() => {});
}
async function removeRating(id) {
  ratings.delete(id);
  markRated();
  await ratingsOp("readwrite", (s) => s.delete(id)).catch(() => {});
}

// Under a result: Rate it, which unfolds the numbers and a note.
function addRating(card, entry) {
  if (!card || !entry || card.querySelector(".rate-wrap")) return;
  const wrap = document.createElement("div");
  wrap.className = "rate-wrap";
  card.appendChild(wrap);
  const draw = (open = false) => {
    const r = ratings.get(entry.id);
    if (!open) {
      wrap.innerHTML = r
        ? `<p class="small rate-said">You gave this <b>${r.rating}</b> out of ${RATING_MAX}${r.comment ? `: <span class="rate-comment"></span>` : "."} <button class="link rate-go">Change</button> <button class="link rate-remove">Remove</button></p>`
        : `<button class="ghost rate-go">Rate it</button>`;
      if (r?.comment) wrap.querySelector(".rate-comment").textContent = r.comment;
      wrap.querySelector(".rate-go").addEventListener("click", () => draw(true));
      wrap.querySelector(".rate-remove")?.addEventListener("click", async () => {
        await removeRating(entry.id);
        draw();
      });
      return;
    }
    const others = (entry.made?.loras ?? []).length;
    wrap.innerHTML = `<div class="rate">
      <div class="rate-numbers" role="radiogroup" aria-label="A number from 1 to ${RATING_MAX}">${Array.from({ length: RATING_MAX }, (_, i) => `<button type="button" class="rate-n" role="radio" aria-checked="${r?.rating === i + 1}" data-n="${i + 1}">${i + 1}</button>`).join("")}</div>
      <textarea class="rate-note" rows="2" maxlength="2000" placeholder="A note for next time, if you like: what it got right, what it missed"></textarea>
      <div class="row"><button class="primary rate-save" ${r ? "" : "disabled"}>Save the rating</button><button class="ghost rate-cancel">Cancel</button></div>
      <p class="muted small">Kept in this browser with the words you asked with. It shows on this model's card${others ? `, and on the card of ${others === 1 ? "the LoRA" : "each LoRA"} used,` : ""} when it comes up in a search.</p>
    </div>`;
    const note = wrap.querySelector(".rate-note");
    note.value = r?.comment ?? "";
    let picked = r?.rating ?? null;
    for (const b of wrap.querySelectorAll(".rate-n")) {
      b.addEventListener("click", () => {
        picked = Number(b.dataset.n);
        for (const o of wrap.querySelectorAll(".rate-n")) o.setAttribute("aria-checked", String(o === b));
        wrap.querySelector(".rate-save").disabled = false;
      });
    }
    wrap.querySelector(".rate-cancel").addEventListener("click", () => draw());
    wrap.querySelector(".rate-save").addEventListener("click", async () => {
      await saveRating(entry, picked, note.value.trim());
      draw();
    });
  };
  draw();
}

// One rating as the mark shows it: the number, what it counts for, the
// effort, the note, and the words folded away under it.
function ratedItem(r) {
  const made = new Date(r.madeAt).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  const counts = [`<b>${esc(r.model.split("/").pop())}</b>`, ...r.loras.map((l) => `the ${addonWord(l.kind)} <b>${esc(l.name)}</b>${l.scale != null ? ` at ${Number(l.scale).toFixed(2).replace(/0$/, "")}` : ""}`)];
  // A picture's settings begin with the preset's name already: "default, 20 steps".
  const effort = !r.effort || r.settings?.startsWith(r.effort) ? (r.settings ?? "") : `${r.effort}${r.settings ? ` (${r.settings})` : ""}`;
  return `<div class="rated-item" data-rating="${esc(r.id)}">
    <div><b class="rated-n">${r.rating}</b> out of ${RATING_MAX} <span class="muted small">for a ${r.kind === "video" ? "clip" : "picture"} made on ${esc(made)}</span></div>
    <div class="small">Counts for ${listText(counts)}.</div>
    ${effort ? `<div class="small muted">Effort: ${esc(effort)}</div>` : ""}
    ${r.comment ? `<div class="small rated-note"></div>` : ""}
    <details class="rated-prompt"><summary class="small">The exact prompt</summary>
      <pre class="rated-words"></pre>
      ${r.sent ? `<p class="small muted">As it went to the model:</p><pre class="rated-sent"></pre>` : ""}
      <p class="tools-row"><button class="ghost rated-copy">Copy</button><button class="link rated-remove">Remove this rating</button></p>
    </details>
  </div>`;
}
function ratedPanel(id) {
  const list = ratingsOf(id);
  const panel = document.createElement("div");
  panel.className = "rated-panel";
  const mean = list.reduce((a, r) => a + r.rating, 0) / list.length;
  panel.innerHTML = `<p class="small rated-head"><b>You rated ${list.length} ${list.length === 1 ? "result" : "results"} made with this</b>${list.length > 1 ? `, ${mean.toFixed(1)} out of ${RATING_MAX} on average` : ""}.</p>${list.map(ratedItem).join("")}`;
  for (const r of list) {
    const item = panel.querySelector(`[data-rating="${CSS.escape(r.id)}"]`);
    // Put in as text, so the words show as they were typed.
    item.querySelector(".rated-words").textContent = r.prompt;
    if (r.sent) item.querySelector(".rated-sent").textContent = r.sent;
    if (r.comment) item.querySelector(".rated-note").textContent = r.comment;
    item.querySelector(".rated-copy").addEventListener("click", async (e) => {
      await navigator.clipboard?.writeText(r.prompt).catch(() => {});
      e.target.textContent = "Copied";
    });
    item.querySelector(".rated-remove").addEventListener("click", () => removeRating(r.id));
  }
  // A click in here is not a click on the card, which would open the model.
  for (const type of ["click", "keydown"]) panel.addEventListener(type, (e) => e.stopPropagation());
  return panel;
}

// The mark on every card of a model or a LoRA that has a rating: a small
// "!" that opens the ratings under the card. Cards are drawn again often,
// so the marks are put back each time, open where they were open.
function markRated(root = document) {
  for (const card of root.querySelectorAll(".model[data-id], .lora-hit[data-id]")) {
    const id = card.dataset.id;
    const n = ratingsOf(id).length;
    card.querySelector(".rated-mark")?.remove();
    card.querySelector(".rated-panel")?.remove();
    card.classList.toggle("rated", n > 0);
    if (!n) continue;
    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = "rated-mark";
    mark.textContent = "!";
    mark.title = `You rated ${n} ${n === 1 ? "result" : "results"} made with this`;
    mark.setAttribute("aria-label", `${mark.title}: show ${n === 1 ? "it" : "them"}`);
    const show = (open) => {
      mark.setAttribute("aria-expanded", String(open));
      card.querySelector(".rated-panel")?.remove();
      if (open) card.appendChild(ratedPanel(id));
      if (open) ratedOpen.add(id);
      else ratedOpen.delete(id);
    };
    mark.addEventListener("click", (e) => {
      e.stopPropagation();
      show(mark.getAttribute("aria-expanded") !== "true");
    });
    mark.addEventListener("keydown", (e) => e.stopPropagation());
    if (card.matches(".lora-hit")) card.querySelector("b")?.after(" ", mark);
    else card.prepend(mark);
    show(ratedOpen.has(id));
  }
}
loadRatings();
