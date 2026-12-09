// HuggingFound's page, part 22 of 22: credit: paying the site for a rented GPU, in place of a RunPod or Vast.ai account.

// ---- renting on credit ------------------------------------------------------
// On the hosted site a signed-in person can pay HuggingFound and have it
// rent the machine from its own RunPod or Vast.ai account: no account at
// either, no key. The page treats a provider the site rents from as it
// treats one a key is saved for; what differs is said here: the credit a
// person has, adding to it on a page at Stripe, and the words about who
// is paid.

// Whether the site rents from this provider for this person, on credit:
// offered, and no key of their own saved for it.
function onCredit(provider) {
  const c = state.credit;
  return Boolean(c?.eligible && c.providers?.[provider] && !state.keys?.[provider]);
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

// The buttons that add credit, with the terms to agree to once.
function creditAddHtml(prefix = "credit") {
  const c = state.credit;
  if (!c?.eligible) return "";
  if (c.frozen) return `<div class="notice bad">${esc(c.frozenWhy || "Renting with credit is paused on this account.")}</div>`;
  if (!c.payments) return `<p class="muted small">Payments are not switched on yet.</p>`;
  const agreed = localStorage.getItem("hf-credit-agreed") === "1";
  const all = c.allAmounts ?? [];
  if (!all.length) return "";
  return `<div class="credit-add">
    <div class="actions">${all.map((a) => `<button class="${a === all[0] ? "primary" : "ghost"}" data-credit-add="${a}" ${c.amounts.includes(a) ? "" : `disabled title="Past what this account can add today, or hold at once"`}>Add ${money(a)}</button>`).join("")}</div>
    <label class="check"><input type="checkbox" id="${prefix}-agree" ${agreed ? "checked" : ""}> <span>I agree to the <a href="/credit.html" target="_blank" rel="noopener">credit terms</a>: credit is used as a machine runs and for its disk while stopped, and is for renting GPUs here only.</span></label>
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
  const own = [state.keys?.runpod && c.providers?.runpod ? "RunPod" : "", state.keys?.vast && c.providers?.vast ? "Vast.ai" : ""].filter(Boolean);
  const limits = c.trusted ? `Machines up to ${money(c.maxHourly)} an hour, disks up to ${c.maxDiskGb} GB.` : `A new account rents machines up to ${money(c.maxHourly)} an hour with disks up to ${c.maxDiskGb} GB; that rises to ${money(c.trustedAt.maxHourly)} an hour once it has paid ${money(c.trustedAt.paid)} in all and is ${c.trustedAt.days} days from its first payment.`;
  box.innerHTML = `<div class="credit-card">
    <div class="rent-head"><span>HuggingFound credit</span><span class="credit-balance ${creditBalance() <= 0 ? "empty" : ""}">${creditBalance() < 0 ? `${money(-creditBalance())} owed` : money(creditBalance())}</span></div>
    <p class="muted small">${how}</p>
    ${own.length ? `<p class="notice info small">A ${own.join(" and a ")} key of your own is saved below, so ${own.length > 1 ? "those are" : "that is"} rented from your own account, with no fee and no credit used. Remove the key to rent ${own.length > 1 ? "there" : "at " + own[0]} with credit.</p>` : ""}
    ${creditAddHtml()}
    <p class="muted small">${limits} A machine stops when credit runs out (you are told at about ${c.lowMinutes} minutes left); its disk is kept until it has cost ${money(c.debtLimit)} unpaid or ${c.graceDays} days have passed, then deleted.${c.contact ? ` Unused credit is refunded to the card on request: ${esc(c.contact)}.` : ""}</p>
    <details class="spend" id="credit-history"><summary>Payments and use</summary><p class="muted small">Loading</p></details>
  </div>`;
  wireCreditAdd(box);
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
