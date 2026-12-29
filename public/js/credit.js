// HuggingFound's page: credit: paying the site for a rented GPU, in place of a RunPod or Vast.ai account.

// ---- renting on credit ------------------------------------------------------
// On the hosted site a signed-in person can pay HuggingFound and have it
// rent the machine from its own RunPod or Vast.ai account: no account at
// either, no key. The page treats a provider the site rents from as it
// treats one a key is saved for; what differs is said here: the credit a
// person has, adding to it on a page at Stripe, and the words about who
// is paid.

// Whether the site rents from this provider for this person, on credit:
// offered, and either no key of their own saved for it or credit chosen
// over the key (`pay`, the site's word on which of the two pays).
function onCredit(provider) {
  const c = state.credit;
  if (!c?.eligible || !c.providers?.[provider]) return false;
  return !state.keys?.[provider] || c.pay?.pay === "credit";
}
// Whether anything would be rented on credit: for the words about who bills.
function anyCredit() {
  return onCredit("runpod") || onCredit("vast");
}
// What is left: from the machine's own status while one is rented on
// credit (asked every few seconds), else from when the page last loaded.
function creditBalance() {
  return Number((state.rental?.managed ? state.rental.credit : null) ?? state.credit?.balance ?? 0);
}
// "about 9 hours" of a price an hour, from the credit left.
function creditLasts(pricePerHour) {
  const left = creditBalance();
  if (!(pricePerHour > 0) || !(left > 0)) return "";
  const hours = left / pricePerHour;
  return hours >= 2 ? `about ${Math.round(hours)} hours` : `about ${Math.max(1, Math.round(hours * 60))} minutes`;
}

// "about 20 hours of this card", for so many dollars at a price an hour.
function creditHoursText(usd, pricePerHour) {
  if (!(pricePerHour > 0)) return "a good start";
  const hours = usd / pricePerHour;
  return `about ${hours >= 2 ? `${Math.round(hours)} hours` : `${Math.round(hours * 60)} minutes`} of this card`;
}

// Where some sizes are paid from credit and others are billed to the
// person's own account, each size says which.
function payTag(row, rows) {
  if (!rows.some((r) => r.managed) || !rows.some((r) => !r.managed && r.gpu)) return "";
  return row.managed ? ", paid from credit" : ", billed to your own account";
}
// Who is billed for a size, for the offer to rent: the person's credit,
// or their own account where it was rented. With no size, whichever the
// account rents with.
function whoPaysText(row) {
  const c = state.credit;
  if (row ? row.managed : anyCredit()) return `It is paid from your HuggingFound credit by the minute while it runs, at ${row ? placeOf(row) : placesText().replace(" and ", " or ")}'s price with a ${c?.feePercent ?? 10}% fee`;
  const bills = `${row ? placeOf(row) : placesText().replace(" and ", " or ")} bills your account by the hour while it runs`;
  if (!row || !c?.eligible || !(creditBalance() > 0)) return bills;
  // Credit showing and not used for this one: said, with why.
  const here = ["runpod", "vast"].filter((p) => c.providers?.[p]).map((p) => (p === "vast" ? "Vast.ai" : "RunPod"));
  return `${bills}, and your credit is not used${c.providers?.[row.provider] ? "" : `: HuggingFound rents on credit at ${here.join(" and ") || "neither"} only`}`;
}
// On credit: what there is, and the way to add some when it is short of an hour of the card.
function creditAskHtml(row) {
  if (!(row ? row.managed : anyCredit())) return "";
  const c = state.credit;
  const short = row ? creditBalance() < Math.max(c?.minStart ?? 1, row.pricePerHour) : creditBalance() <= 0;
  const text = short
    ? `<b>Your credit is ${money(Math.max(0, creditBalance()))}.</b> Renting takes at least an hour of the card paid for${row ? ` (${money(Math.max(c?.minStart ?? 1, row.pricePerHour))})` : ""}; ${money(10)} is ${row ? creditHoursText(10, row.pricePerHour) : "a good start"}.`
    : `You have ${money(creditBalance())} of credit${row && creditLasts(row.pricePerHour) ? `, ${creditLasts(row.pricePerHour)} of this card` : ""}.`;
  return `<div class="credit-ask ${short ? "short" : ""}"><p class="small">${text}</p>${short ? creditAddHtml("ask-credit") : ""}</div>`;
}

// With a key of one's own saved and credit as well, which pays for the
// next machine, and the way to change it. Credit pays while there is any
// unless the person has said otherwise.
function payChoiceHtml() {
  const p = state.credit?.pay;
  if (!p) return "";
  const places = p.providers.map((x) => (x === "vast" ? "Vast.ai" : "RunPod"));
  const own = `your own ${places.join(" and ")} account${places.length > 1 ? "s" : ""}`;
  // A key saved for a place the site does not rent from: credit never pays there.
  const apart = ["runpod", "vast"].filter((x) => state.keys?.[x] && !state.credit.providers?.[x]).map((x) => (x === "vast" ? "Vast.ai" : "RunPod"));
  const apartText = apart.length ? ` Sizes at ${apart.join(" and ")} are billed to your own account there whichever is chosen: HuggingFound does not rent there on credit.` : "";
  if (p.pay === "credit") {
    return `<div class="pay-choice"><p class="small">Your credit pays for the next machine${apart.length ? ` at ${places.join(" and ")}` : ""}. A ${places.join(" and a ")} key of your own is saved as well: billed there, a machine has no fee${state.credit.maxHourly == null ? "" : " and no limit on its price"}.${apartText}</p>
      <p class="tools-row"><button class="ghost" data-pay="own">Bill ${own} instead</button></p></div>`;
  }
  const have = creditBalance() > 0 ? ` You have ${money(creditBalance())} of credit.` : "";
  return `<div class="pay-choice"><p class="small">The next machine is billed to ${own}, with no fee and no credit used.${have}</p>
    <p class="tools-row"><button class="ghost" data-pay="credit">Pay with credit instead</button></p></div>`;
}
function wirePayChoice(root) {
  for (const btn of root.querySelectorAll("[data-pay]")) {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await api.post("/api/settings", { RENT_PAY: btn.dataset.pay });
      } catch (err) {
        btn.disabled = false;
        return notice(err.message, "bad");
      }
      // The sizes, their prices and the other machines are the other account's now.
      state.rentOptions = null;
      state.others = null;
      await load();
      if (state.open) openModel(state.open);
    });
  }
}
// A card dearer than credit rents: said before the button is pressed.
function creditOverText(offer) {
  const c = state.credit;
  if (!offer?.managed || c?.maxHourly == null || !(offer.pricePerHour > c.maxHourly)) return "";
  const limit = c.trusted ? `machines rented with credit go up to ${money(c.maxHourly)} an hour` : `an account's first machines on credit go up to ${money(c.maxHourly)} an hour (${money(c.trustedAt.maxHourly)} once it has paid ${money(c.trustedAt.paid)} in all and is ${c.trustedAt.days} days from its first payment)`;
  return `This card is ${money(offer.pricePerHour)} an hour with the fee, and ${limit}. ${c.pay ? "Bill your own account for it, below, or pick a smaller size." : "A key of your own in Settings rents any size."}`;
}

// The buttons that add credit, with the terms to agree to once.
function creditAddHtml(prefix = "credit") {
  const c = state.credit;
  if (!c?.eligible) return "";
  if (c.frozen) return `<div class="notice bad">${esc(c.frozenWhy || "Renting with credit is paused on this account.")}</div>`;
  if (!c.payments) return `<p class="muted small">Payments are not switched on yet.</p>`;
  const agreed = localStorage.getItem("hf-credit-agreed") === "1";
  const all = c.allAmounts ?? [];
  if (!all.length) return "";
  // Ten dollars is the one put forward; five is there for trying a model out.
  const lead = all.includes(10) ? 10 : all[0];
  return `<div class="credit-add">
    <div class="actions">${all.map((a) => `<button class="${a === lead ? "primary" : "ghost"}" data-credit-add="${a}" ${c.amounts.includes(a) ? "" : `disabled title="Past what this account can add today, or hold at once"`}>Add ${money(a)}</button>`).join("")}</div>
    <label class="check"><input type="checkbox" id="${prefix}-agree" ${agreed ? "checked" : ""}> <span>I agree to the <a href="/credit" target="_blank" rel="noopener">credit terms</a>: credit is used as a machine runs and for its disk while stopped, and is for renting GPUs here only.</span></label>
    <p class="muted small" data-credit-note>${c.sandbox ? "Stripe is in test mode: paying in is open to you alone, with Stripe's test cards, and no money moves." : "Paid on a page at Stripe; this site never sees the card."}</p>
  </div>`;
}
function wireCreditAdd(root, prefix = "credit") {
  for (const btn of root.querySelectorAll("[data-credit-add]")) {
    btn.addEventListener("click", async () => {
      const note = root.querySelector("[data-credit-note]");
      const box = root.querySelector(`#${prefix}-agree`);
      if (!box?.checked) {
        if (note) note.textContent = "Tick the box to agree to the credit terms first.";
        box?.focus();
        return;
      }
      localStorage.setItem("hf-credit-agreed", "1");
      btn.disabled = true;
      btn.textContent = "Opening Stripe";
      try {
        // One click, one payment page: the same attempt asked twice is the same page.
        const { url } = await api.post("/api/credit/checkout", { amount: Number(btn.dataset.creditAdd), agree: true, attempt: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` });
        // Where to come back to: the model window that asked, if one did.
        if (state.open) sessionStorage.setItem("hf-credit-from", state.open);
        location.href = url;
      } catch (err) {
        btn.disabled = false;
        btn.textContent = `Add ${money(Number(btn.dataset.creditAdd))}`;
        // Said where it cannot be missed: a quiet line under the buttons reads as nothing happening.
        if (note) {
          note.textContent = `No payment page could be opened: ${err.message}`;
          note.className = "notice bad";
        }
      }
    });
  }
}

// The credit left, in the bar at the top beside the account, on every
// page: for anyone who can rent with credit. It opens the credit panel in
// Settings. While a machine runs on credit it counts down with the machine's status.
function renderCreditChip() {
  const chip = $("#credit-chip");
  if (!chip) return;
  const c = state.credit;
  if (!c?.eligible) {
    chip.hidden = true;
    return;
  }
  const left = creditBalance();
  const text = left < 0 ? `${money(-left)} owed` : money(left);
  chip.hidden = false;
  chip.className = `credit-chip${c.frozen ? " paused" : left <= 0 ? " empty" : ""}`;
  chip.innerHTML = `<span class="credit-chip-label">Credit</span><b>${esc(text)}</b>`;
  chip.title = c.frozen ? "Renting with credit is paused on this account" : left > 0 ? `${text} of HuggingFound credit for renting GPUs. Add more, or see where it went` : "No HuggingFound credit. Add some to rent a GPU without a RunPod account";
  chip.setAttribute("aria-label", `HuggingFound credit: ${text}`);
}
$("#credit-chip")?.addEventListener("click", () => {
  $("#settings").hidden = false;
  $("#credit-panel")?.scrollIntoView({ block: "start" });
});

// The panel in Settings, above the keys: what there is, adding more, and where it went.
function renderCredit() {
  renderCreditChip();
  const box = $("#credit-panel");
  if (!box) return;
  const c = state.credit;
  if (!c?.enabled) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  const places = [c.providers?.runpod ? "RunPod" : "", c.providers?.vast ? "Vast.ai" : ""].filter(Boolean).join(" or ");
  const how = `Pay here and the site rents the GPU for you from its own ${esc(places)} account: no account or key of your own. Prices are ${esc(places)}'s with a ${c.feePercent}% fee; credit is used by the minute while a machine runs, and a little for its disk while it is stopped.`;
  if (!c.eligible) {
    box.innerHTML = `<div class="credit-card">
      <div class="rent-head"><span>Rent a GPU with HuggingFound credit</span></div>
      <p class="muted small">${how}</p>
      <p class="small">${esc(c.why || "")}</p>
      ${state.user && !state.user.guest ? "" : `<div class="actions"><button class="primary" id="credit-signin">Sign in to pay here</button></div>`}
      <p class="muted small">Or rent with a key of your own, below: no fee, billed by ${esc(places)}.</p>
    </div>`;
    box.querySelector("#credit-signin")?.addEventListener("click", openSignIn);
    return;
  }
  const limits = c.owner ? "This is the site owner's account: a machine of any price and a disk of any size." : c.trusted ? `Machines up to ${money(c.maxHourly)} an hour, disks up to ${c.maxDiskGb} GB.` : `A new account rents machines up to ${money(c.maxHourly)} an hour with disks up to ${c.maxDiskGb} GB; that rises to ${money(c.trustedAt.maxHourly)} an hour once it has paid ${money(c.trustedAt.paid)} in all and is ${c.trustedAt.days} days from its first payment.`;
  box.innerHTML = `<div class="credit-card">
    <div class="rent-head"><span>HuggingFound credit</span><span class="credit-balance ${creditBalance() <= 0 ? "empty" : ""}">${creditBalance() < 0 ? `${money(-creditBalance())} owed` : money(creditBalance())}</span></div>
    <p class="muted small">${how}</p>
    ${payChoiceHtml()}
    ${creditAddHtml()}
    <p class="muted small">${limits} A machine stops when credit runs out (you are told at about ${c.lowMinutes} minutes left); its disk is kept until it has cost ${money(c.debtLimit)} unpaid or ${c.graceDays} days have passed, then deleted.${c.contact ? ` Unused credit is refunded to the card on request: ${esc(c.contact)}.` : ""}</p>
    <details class="spend" id="credit-history"><summary>Payments and use</summary><p class="muted small">Loading</p></details>
  </div>`;
  wireCreditAdd(box);
  wirePayChoice(box);
  box.querySelector("#credit-history").addEventListener("toggle", async (e) => {
    if (!e.currentTarget.open) return;
    const into = e.currentTarget;
    try {
      const d = await api.get("/api/credit");
      const words = { topup: "Paid in", refund: "Refunded to the card", dispute: "Taken back by the card's bank", dispute_won: "Dispute settled, credit returned", trueup: "Set against the provider's bill", adjust: "Adjusted by HuggingFound", promo: "Credit from HuggingFound", freeze: "Renting with credit paused", unfreeze: "Renting with credit resumed", note: "" };
      const lines = (d.lines ?? []).map((l) => `<li><span>${esc(new Date(l.at).toLocaleDateString())}</span><span>${l.usd ? `${l.usd > 0 ? "+" : "−"}${money(Math.abs(l.usd))}` : ""}</span><span class="muted">${esc(words[l.kind] || l.kind)}${l.note ? `${words[l.kind] ? ": " : ""}${esc(l.note)}` : ""}</span></li>`).join("");
      const days = (d.days ?? []).map((v) => `<li><span>${esc(v.day)}</span><span>−${money(v.total)}</span><span class="muted">GPU ${money(v.gpu)}, disks ${money(v.disk)}</span></li>`).join("");
      into.innerHTML = `<summary>Payments and use</summary>
        ${lines ? `<ul class="spend-days">${lines}</ul>` : `<p class="muted small">Nothing paid in yet.</p>`}
        ${days ? `<p class="muted small">Machine time by day (UTC):</p><ul class="spend-days">${days}</ul>` : ""}`;
    } catch (err) {
      into.querySelector("p").textContent = `Could not load it: ${err.message}`;
    }
  });
}

// Back from Stripe: the payment is confirmed with the site (which asks
// Stripe itself), the credit shows, and the model window that sent the
// person off opens again.
async function creditReturn() {
  const q = new URLSearchParams(location.search);
  const how = q.get("credit");
  if (!how) return;
  const session = q.get("session_id");
  history.replaceState(null, "", location.pathname);
  const from = sessionStorage.getItem("hf-credit-from");
  sessionStorage.removeItem("hf-credit-from");
  if (how === "paid" && session) {
    try {
      const r = await api.post("/api/credit/confirm", { session });
      await load();
      if (r.paid) notice(`${money(r.amount)} of credit added: you have ${money(r.balance)}.${from ? " Renting goes on where you left it." : ""}`, "ok");
      else notice("Stripe has not confirmed the payment yet. The credit appears here by itself once it does; nothing more is needed from you.", "info");
    } catch (err) {
      notice(`The payment could not be confirmed just now (${err.message}). If you paid, the credit appears by itself within a minute.`, "warn");
    }
  } else if (how === "cancelled") notice("No payment was made.", "info");
  if (from) {
    state.rentAsk = from;
    openModel(from);
  }
}
