// HuggingFound's page: accounts on the hosted site.

// ---- accounts on the hosted site -----------------------------------------------
// Signing in keeps the person's keys and their rented machine with an
// account; nothing they say to a model is kept. On a computer there is no
// account: the app is its owner's.

function renderAccount() {
  const user = state.user;
  renderModelsButton();
  if (!state.hosted) {
    $("#open-settings").hidden = false;
    return;
  }
  // The Sign in button shows whenever Google is set up and nobody is signed
  // in for good; a guest sees it too, to keep their keys.
  $("#sign-in").hidden = (user && !user.guest) || !state.auth?.ready;
  $("#create-account").hidden = $("#sign-in").hidden;
  // Settings belong to an account. A visitor or a guest has none: a key of
  // theirs is asked for in a model's window, where it is needed.
  $("#open-settings").hidden = !hasSettings();
  $("#account-settings").hidden = !hasSettings();
  // The paste-in checker shows once something has been made with a model in this browser.
  $("#open-checker").hidden = !madeSomething();
  const box = $("#account");
  box.hidden = !user;
  const until = user?.expiresAt ? new Date(user.expiresAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
  $("#account-line").textContent = user ? (user.guest ? `You are a guest. Your keys and the rented machine are kept until ${until}, ${state.auth?.guestHours ?? 12} hours after your last use; then the machine is stopped and the keys forgotten. Create an account to keep them.` : `Signed in as ${user.email}.`) : "";
  $("#delete-account").textContent = user?.guest ? "Forget my keys now" : "Delete my account";
  $("#sign-out").textContent = user?.guest ? "Forget keys" : "Sign out";
  if (!user) {
    box.innerHTML = "";
    $("#account-view").hidden = true;
    return;
  }
  // The bar shows the first name, as a button that opens the account window.
  const first = user.guest ? "Guest" : String(user.name || user.email.split("@")[0]).trim().split(/\s+/)[0];
  const initial = first.slice(0, 1).toUpperCase();
  box.innerHTML = `${user.picture ? `<img class="avatar" src="${esc(user.picture)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar initial">${esc(initial)}</span>`}<span>${esc(first)}</span>`;
  box.title = user.guest ? `Guest, keys kept until ${until}` : user.email;
  renderAccountView();
}

// The account window: who is signed in, the keys on file, the machine; the
// settings are a step away, not repeated here.
function renderAccountView() {
  const user = state.user;
  const body = $("#account-body");
  if (!user) return (body.innerHTML = "");
  const keys = state.keys ?? {};
  const row = (name, value) => `<li><span>${esc(name)}</span><span class="${value ? "" : "muted"}">${value ? `<code>${esc(value)}</code>` : "none"}</span></li>`;
  const saved = Object.values(keys).filter(Boolean).length;
  body.innerHTML = `<dl class="account-facts">
      ${user.guest ? "" : `<div><dt>Email</dt><dd>${esc(user.email)}</dd></div>`}
      ${user.guest ? "" : `<div><dt>Name</dt><dd>${esc(user.name || "")}</dd></div>`}
      ${user.guest ? `<div><dt>Guest</dt><dd>Keys kept ${state.auth?.guestHours ?? 12} hours after your last use.</dd></div>` : ""}
      ${user.admin ? `<div><dt>Role</dt><dd>Site owner</dd></div>` : ""}
    </dl>
    ${user.setAside ? `<form class="edit-account" id="set-aside">
        <p class="small">This address had an earlier account, made with a password before the address was verified with Google. The keys and the machine it had saved were set aside, and a machine it rented was stopped. If that account was yours, its password brings them back.</p>
        <label class="field"><span>That account's password</span><input type="password" id="aside-password" autocomplete="current-password"></label>
        <div class="actions"><button class="primary" type="submit">Bring them back</button><button type="button" id="aside-discard">Discard them</button><span class="muted small" id="aside-error"></span></div>
      </form>` : ""}
    ${user.guest ? "" : `<details class="edit-account" id="edit-account">
      <summary>Change your name${user.password ? " or email" : ""}</summary>
      <form id="account-edit">
        <label class="field"><span>Name</span><input type="text" id="edit-name" maxlength="80" value="${esc(user.name || "")}"></label>
        ${user.password ? `<label class="field"><span>Email</span><input type="email" id="edit-email" autocomplete="username" value="${esc(user.email)}"></label>
        <label class="field"><span>Current password</span><input type="password" id="edit-password" autocomplete="current-password"><small class="muted">Needed to change the email. The new address starts unverified.</small></label>` : `<p class="muted small">Your email address comes from Google and cannot be changed here.</p>`}
        <div class="actions"><button class="primary" type="submit">Save</button><span class="muted small" id="edit-error"></span></div>
      </form>
    </details>`}
    <details class="keys-fold" id="keys-fold">
      <summary><span>Keys on file</span><span class="muted">${saved ? `${saved} saved` : "none yet"}</span></summary>
      <ul class="account-keys">
        ${row("RunPod", keys.runpod)}${row("Vast.ai", keys.vast)}${row("Anthropic", keys.claude)}${row("Hugging Face", keys.hf)}${row("Civitai", keys.civitai)}
      </ul>
    </details>
    <p class="small">${state.rental?.rented ? "A GPU is rented; the bar above shows it, and Settings has its sizes and bill." : "No GPU rented."}</p>`;
  body.querySelector("#set-aside")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = body.querySelector("#aside-error");
    err.textContent = "";
    try {
      await api.post("/api/account/set-aside", { password: body.querySelector("#aside-password").value });
    } catch (e2) {
      err.textContent = e2.message;
      return;
    }
    await load();
    renderAccountView();
    notice("The earlier account's keys and machine are back with your account.", "ok");
  });
  body.querySelector("#aside-discard")?.addEventListener("click", async () => {
    if (!confirm("Discard what the earlier account saved? Its keys are forgotten here. A machine it rented stays, stopped, in the RunPod account it was rented with.")) return;
    await api.post("/api/account/set-aside", { discard: true });
    await load();
    renderAccountView();
  });
  body.querySelector("#account-edit")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = body.querySelector("#edit-error");
    err.textContent = "";
    const payload = { name: body.querySelector("#edit-name").value };
    const emailEl = body.querySelector("#edit-email");
    if (emailEl && emailEl.value.trim().toLowerCase() !== user.email) {
      payload.email = emailEl.value;
      payload.password = body.querySelector("#edit-password").value;
    }
    try {
      await api.post("/api/account/update", payload);
    } catch (e2) {
      err.textContent = e2.message;
      return;
    }
    await load();
    renderAccountView();
    notice("Saved.", "ok");
  });
}
$("#account").addEventListener("click", () => {
  renderAccountView();
  $("#account-view").hidden = false;
});
$("#close-account").addEventListener("click", () => ($("#account-view").hidden = true));
$("#account-settings").addEventListener("click", () => {
  $("#account-view").hidden = true;
  $("#open-settings").click();
});
$("#sign-out").addEventListener("click", async () => {
  const user = state.user;
  if (!user) return;
  if (user.guest) {
    if (!confirm("Forget your keys now? A rented machine is stopped first and then forgotten by this site; it stays in your RunPod account.")) return;
    await api.post("/api/account/delete", {});
  } else {
    await api.post("/api/auth/logout", {});
  }
  $("#account-view").hidden = true;
  $("#settings").hidden = true;
  await load();
});

// Whether a model has answered, drawn or filmed anything in this browser;
// remembered here, so the answer checker is offered from then on.
function madeSomething() {
  try {
    return localStorage.getItem("hf:made") === "1";
  } catch {
    return false;
  }
}
function markMade() {
  try {
    localStorage.setItem("hf:made", "1");
  } catch {}
  if (state.hosted) $("#open-checker").hidden = false;
}

// Whether this person has Settings: always on their own computer, on the
// hosted site once signed in.
function hasSettings() {
  return !state.hosted || Boolean(state.user && !state.user.guest);
}

function openSignIn() {
  $("#signup").hidden = true;
  $("#signin").hidden = false;
  $("#signin-error").textContent = "";
  mountGoogle($("#google-button"));
}

// Creating an account is the same Google step; this window says first what
// the account keeps and what it never sees.
function openSignUp() {
  $("#signin").hidden = true;
  $("#signup").hidden = false;
  $("#signup-error").textContent = "";
  mountGoogle($("#google-button-signup"));
}

// Google's own button, drawn by its script, which is loaded only when the
// sign-in window opens. Picking an account hands over an ID token; the
// server checks it and starts the session. It comes first in both windows
// and reads "Continue with Google" in both, since the one press signs in
// or makes the account, whichever applies.
function mountGoogle(host) {
  // Without a Google client id, the email form is the way in and the Google line stays out.
  host.hidden = !state.auth?.google;
  if (host.nextElementSibling?.classList.contains("or")) host.nextElementSibling.hidden = !state.auth?.google;
  if (!state.auth?.google) return;
  const ready = () => {
    if (!window.google?.accounts?.id) return;
    window.google.accounts.id.initialize({ client_id: state.auth.google, callback: onGoogleCredential });
    host.innerHTML = "";
    // As wide as the fields below it; Google draws between 200 and 400 across.
    const width = Math.max(200, Math.min(400, Math.floor(host.clientWidth || 300)));
    window.google.accounts.id.renderButton(host, { theme: "outline", size: "large", width, text: "continue_with", logo_alignment: "center" });
  };
  if (window.google?.accounts?.id) return ready();
  if (!state.gsi) {
    state.gsi = document.createElement("script");
    state.gsi.src = "https://accounts.google.com/gsi/client";
    state.gsi.async = true;
    state.gsi.defer = true;
    document.head.appendChild(state.gsi);
  }
  state.gsi.addEventListener("load", ready, { once: true });
}

async function onGoogleCredential(response) {
  await signInWith("/api/auth/google", { credential: response.credential }, $("#signin-error"));
}
// Signing in or up, by whichever door: the windows close and the page is the account's.
async function signInWith(path, body, errEl) {
  try {
    await api.post(path, body);
  } catch (err) {
    errEl.textContent = err.message;
    return false;
  }
  $("#signin").hidden = true;
  $("#signup").hidden = true;
  await load();
  notice(state.user?.setAside ? "Signed in. An earlier account on this address, made with a password, had saved keys: they were set aside. Open your account to bring them back or discard them." : "Signed in. Your keys and your rented GPU are kept with your account; what you say to models is not.", "ok");
  if (state.open) openModel(state.open);
  return true;
}
$("#signin-form").addEventListener("submit", (e) => {
  e.preventDefault();
  signInWith("/api/auth/login", { email: $("#signin-email").value, password: $("#signin-password").value }, $("#signin-error"));
});
$("#signup-form").addEventListener("submit", (e) => {
  e.preventDefault();
  signInWith("/api/auth/register", { email: $("#signup-email").value, name: $("#signup-name").value, password: $("#signup-password").value }, $("#signup-error"));
});

$("#sign-in").addEventListener("click", openSignIn);
$("#create-account").addEventListener("click", openSignUp);
$("#to-signup").addEventListener("click", (e) => {
  e.preventDefault();
  openSignUp();
});
$("#to-signin").addEventListener("click", (e) => {
  e.preventDefault();
  openSignIn();
});
$("#close-signin").addEventListener("click", () => ($("#signin").hidden = true));
$("#close-signup").addEventListener("click", () => ($("#signup").hidden = true));
for (const id of ["#signin", "#signup"]) {
  $(id).addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.hidden = true;
  });
}
$("#delete-account").addEventListener("click", async () => {
  if (!confirm(state.user?.guest ? "Forget your keys now? The rented GPU and every model on it are deleted too." : `Delete your account? The keys, the rented GPU and every model on it are deleted; nothing else was kept.${state.credit?.eligible && creditBalance() > 0 ? `\n\nYou have ${money(creditBalance())} of credit. It is not refunded by deleting the account: ask for a refund first${state.credit.contact ? ` (${state.credit.contact})` : ""}.` : ""}`)) return;
  try {
    await api.post("/api/account/delete", {});
  } catch (err) {
    alert(err.message);
    return;
  }
  $("#settings").hidden = true;
  await load();
  notice("Your account was deleted.", "ok");
});
