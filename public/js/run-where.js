// HuggingFound's page: where a chat model runs: this computer, a chat server or a rented GPU.

// ---- where a chat model runs -------------------------------------------------

function whereHtml(choice) {
  if (choice.gpuOnly) return "";
  const here = state.hosted ? "your computer" : "this computer";
  // While the questions that lead to a machine are showing, the GPU button is the chosen one.
  const rented = choice.where === "rented" || state.rentAsk === state.open;
  return `<div class="where" role="group" aria-label="Where to run it">
    <button class="where-opt ${rented ? "" : "on"}" data-where="local">On ${here}</button>
    <button class="where-opt ${rented ? "on" : ""}" data-where="rented">On a rented GPU${choice.rented ? "" : ", by the hour"}</button>
  </div>`;
}

// Picking a place re-plans the model for it. Asking for a GPU when none is
// rented opens the questions that lead to one.
function chooseWhere(id, where) {
  const choice = state.choice;
  if (where === "rented" && !choice?.rented) {
    state.rentAsk = id;
    whereFor.set(id, "local");
  } else {
    state.rentAsk = null;
    whereFor.set(id, where);
  }
  openModel(id);
}

// The model's own page saying Ollama and llama.cpp cannot load its files
// (`caution`, read from the page by the site): said before anything is
// rented or downloaded for it, in the page's own words.
function cautionHtml(plan) {
  const says = plan?.caution?.says;
  if (!says) return "";
  const paid = plan.needsGpu || plan.remote ? " A machine rented for it and the download are paid for all the same." : "";
  // The same publisher's build whose page says no such thing, a click away.
  const other = plan.caution.instead;
  const instead = other ? ` The same publisher's ${esc(other.name)} carries no such warning. <button class="primary open-instead" data-id="${esc(other.id)}">Open that one instead</button>` : "";
  return `<div class="notice warn caution"><b>This model will most likely not load here.</b> Its own page says: “${esc(says)}” ${state.hosted ? "HuggingFound's machines load" : "HuggingFound loads"} these files with Ollama or llama.cpp, and nothing else.${paid}${instead}</div>`;
}
function wireInstead(body) {
  for (const btn of body.querySelectorAll(".open-instead")) btn.addEventListener("click", () => openModel(btn.dataset.id));
}
// The rent button's words: "anyway" when the model's page says it will not load.
function rentLabel(offer, doubted) {
  return `Rent it${doubted ? " anyway" : ""}, ${money(offer.pricePerHour)} an hour`;
}

function rentAskHtml(choice, plan) {
  const back = choice.gpuOnly ? "" : `<button class="ghost" data-where="local">Run it on my computer instead</button>`;
  const wanted = (state.rentTiers ?? []).find((t) => t.gb === choice.tier);
  // A lookup table among the files stays on the disk: the card is sized for the rest.
  const onCard = plan.file?.tableGb && plan.tierGb ? `The ${plan.tierGb.toFixed(1)} GB of this model that loads onto the GPU` : `This ${plan.file?.gb ? `${plan.file.gb.toFixed(1)} GB ` : ""}${plan.file?.repo ? "model" : "file"}`;
  const size = choice.tier ? `${onCard} wants ${wanted?.count > 1 ? `${wanted.count} cards of ${wanted.gb / wanted.count} GB in one machine` : `a ${choice.tier} GB card`}.` : "This file is bigger than any size on offer.";
  // A machine that exists but is stopped (it stops itself when idle) is
  // started again, not replaced.
  const r = state.rental;
  if (r?.rented) {
    const [word] = rentalPhase(r);
    const fits = !choice.tier || !r.gb || r.gb >= choice.tier;
    // A machine from before a feature is known by the version its agent
    // last reported; replacing it deletes it first, then rents afresh.
    const older = r.agentVersion != null && r.agentCurrent != null && r.agentVersion < r.agentCurrent;
    const olderNote = older ? ` It runs an older HuggingFound image (version ${r.agentVersion} of ${r.agentCurrent}); replacing it gets the current one, and its models are fetched again.` : "";
    const replace = `<button class="${older ? "primary" : "ghost"}" id="ask-replace">Replace the machine</button>`;
    if (r.status === "EXITED" || r.status === "ERROR") {
      return `<div class="rent-ask"><p><b>Your rented GPU (${esc(r.gpu || "GPU")}${r.gb ? `, ${r.gb} GB` : ""}) is stopped.</b> It stopped itself after sitting idle; its models are still on its disk. Starting it takes a minute or two.${fits ? "" : ` ${esc(size)} It may be tight on this card.`}${olderNote}</p><div class="actions">${older ? `${replace}<button class="ghost" id="ask-start">Start it anyway</button>` : `<button class="primary" id="ask-start">Start it</button>${replace}`}${back}</div></div>`;
    }
    return `<div class="rent-ask"><p><b>Your rented GPU is ${esc(word)}.</b> This window switches to it as soon as it answers.${olderNote}</p><div data-boot-slot>${bootHtml(r)}</div><div class="actions">${replace}${back}</div></div>`;
  }
  if (state.hosted && !state.user) {
    const hours = state.auth?.guestHours ?? 12;
    // The site rents on credit: signing in and paying here is the short way; a key of one's own still works.
    const pay = state.credit?.enabled && state.auth?.google;
    return `<div class="rent-ask">
      ${pay ? `<p><b>Rent a GPU for this, and pay here.</b> ${esc(size)} Sign in with Google, add credit with a card (from ${money(10)}), and this site rents the machine for you, runs the model on it and stops it when you are done. No RunPod or Vast.ai account is needed; prices are theirs with a ${state.credit.feePercent}% fee.</p>
      <div class="actions"><button class="primary" id="ask-signin">Sign in to pay here</button><button class="ghost" id="ask-yes">Use a key of my own</button>${back}</div>
      <p class="muted small">With a RunPod or Vast.ai key of your own there is no fee and they bill you: as a guest, it and the machine are kept for ${hours} hours after your last use, then the machine is stopped and the key forgotten.</p>` : `<p><b>Renting a GPU takes a RunPod or Vast.ai API key.</b> ${esc(size)} RunPod and Vast.ai rent GPUs by the hour; with your key this site starts a machine for you, runs the model on it and stops it when you are done. You can enter a key as a guest: it and the machine are kept for ${hours} hours after your last use, then the machine is stopped and the key forgotten.${state.auth?.google ? " Sign in with Google to keep them for good." : ""}</p>
      <div class="actions"><button class="primary" id="ask-yes">Enter a key as a guest</button>${state.auth?.google ? `<button class="ghost" id="ask-signin">Sign in with Google</button>` : ""}<button class="ghost" id="ask-no">I have no key yet</button>${back}</div>`}
      <div id="ask-yes-box" hidden>
        <label class="field"><span>RunPod API key</span><input type="password" id="ask-key" autocomplete="off" placeholder="rpa_..."><small class="muted">Sent only to RunPod.</small></label>
        <label class="field"><span>Vast.ai API key</span><input type="password" id="ask-vast-key" autocomplete="off" placeholder="Vast.ai key"><small class="muted">Sent only to Vast.ai. One key is enough; with both, every free card from both is listed.</small></label>
        <small class="muted">Kept encrypted on this site for ${hours} hours after your last use. Nothing you say to the model passes through this site.</small>
        <div class="actions"><button class="primary" id="ask-save">Save the key</button></div>
      </div>
      <div id="ask-no-box" hidden>
        <p class="muted small">It takes about two minutes. RunPod: make an account at <a href="https://www.runpod.io" target="_blank" rel="noopener">runpod.io</a>, add some credit (ten dollars goes a long way), then on the Credentials page (Account, Credentials, API Keys) create a key that can manage pods. Vast.ai: make an account at <a href="https://cloud.vast.ai" target="_blank" rel="noopener">cloud.vast.ai</a>, add credit, then under Account, API Keys, create a key. Come back and click "Enter a key as a guest". A 24 GB card costs about half a dollar an hour and a 48 GB one under a dollar.</p>
      </div>
    </div>`;
  }
  if (choice.hasRunpodKey) {
    // With a key saved, renting is one choice and one button here; the
    // key never comes up again while it is saved.
    // Every free card, RunPod's and Vast.ai's, in one list.
    const options = state.rentOptions ?? [];
    const free = rentRows(options).filter((t) => t.available && t.pricePerHour != null);
    // With credit to spend, a size it pays for goes before the same size billed to the person's own account.
    const credited = creditBalance() > 0 ? free.find((t) => t.gb === choice.tier && t.managed) : null;
    const pick = free.find((t) => t.key === state.rentWantKey && t.gb === choice.tier) ?? credited ?? free.find((t) => t.gb === choice.tier) ?? free.find((t) => t.gb > (choice.tier ?? 0)) ?? free[0] ?? null;
    const sizes = free.length
      ? `<label class="field"><span>Size</span><select id="ask-size">${free.map((t) => `<option value="${t.key}" ${pick && t.key === pick.key ? "selected" : ""}>${t.count > 1 ? `${t.count} × ${t.gb / t.count} GB` : `${t.gb} GB`}, ${esc(t.gpu.name)}, ${money(t.pricePerHour)} an hour${placeTag(t)}${payTag(t, free)}${t.gb === choice.tier ? " (recommended)" : ""}</option>`).join("")}</select></label>`
      : state.rentOptionsError
        ? `<p class="muted small">${placesText()} ${state.runpodKey && state.vastKey ? "are" : "is"} not answering about sizes: ${esc(state.rentOptionsError)}</p>`
        : options.length ? `<p class="muted small">No card is free at ${placesText()} right now; it changes by the minute. Try again shortly.</p>` : `<p class="muted small">Asking ${placesText()} for sizes and prices</p>`;
    // The size the model wants is sold out everywhere: how long, and a watch for it.
    const wantedOut = options.find((t) => t.gb === choice.tier && !(state.runpodKey && t.available) && (t.gpu || t.vast) && !t.vast?.available);
    const outHtml = wantedOut ? `<div class="notice warn sold-out"><p>The ${wantedOut.count > 1 ? `${wantedOut.count} × ${wantedOut.gb / wantedOut.count} GB` : `${wantedOut.gb} GB`} size this model wants is sold out at ${placesText()} right now. ${state.runpodKey ? esc(stockText(wantedOut)) : ""}</p><p class="tools-row">${rentWhenFreeHtml(wantedOut)}${state.rental?.watch?.gb === wantedOut.gb ? "" : watchHtml(wantedOut)}<button class="ghost" id="ask-check">Check again</button></p></div>` : "";
    // A bigger card than the model needs can be worth it for speed: the
    // ones meaningfully faster than the pick, with what a clip costs there.
    const faster = pick ? fasterRows(pick, free) : [];
    const fasterHtml = faster.length ? `<p class="muted small rent-faster"><b>Faster cards.</b> ${faster.map((f) => `${esc(f.gpu.name)} (${f.count > 1 ? `${f.count} × ${f.gb / f.count} GB` : `${f.gb} GB`}${f.provider === "vast" ? ", Vast.ai" : ""}) makes clips about ${f.times} times faster for ${money(f.pricePerHour)} an hour${f.costRatio <= 1.05 ? ", about the same per clip" : f.costRatio < 1.3 ? ", a little more per clip" : `, about ${f.costRatio} times the cost per clip`}`).join("; ")}. Pick that size above if time matters more than price.</p>` : "";
    return `<div class="rent-ask rent-offer">
      ${gaveUpLine()}
      <p><b>Rent a GPU for this.</b> ${esc(size)} <span id="ask-who">${esc(whoPaysText(pick))}</span>; it stops itself after sitting idle, and the bar at the top can stop or delete it any time.</p>
      ${outHtml}
      ${sizes}
      ${fasterHtml}
      <div id="ask-credit-box">${creditAskHtml(pick)}</div>
      <p class="small warn-text" id="ask-over" hidden></p>
      ${payChoiceHtml()}
      <div class="actions"><button class="primary" id="ask-rent" ${plan?.caution ? "data-anyway" : ""} ${pick ? "" : "disabled"}>${pick ? rentLabel(pick, plan?.caution) : "Rent it"}</button><button class="ghost" id="ask-sizes">Disk size and other settings</button>${back}</div>
      <p class="muted small" id="ask-rent-note"></p>
      ${state.rentFail?.id === state.open ? `<p class="small warn-text" id="ask-rent-fail">${esc(state.rentFail.text)}</p>` : ""}
    </div>`;
  }
  return `<div class="rent-ask">
    <p><b>Do you have a RunPod API key?</b> RunPod rents GPUs by the hour; with a key HuggingFound starts a machine for you, runs the model on it and stops it when you are done. ${esc(size)}</p>
    <div class="actions"><button class="primary" id="ask-yes">Yes, I have one</button><button class="ghost" id="ask-no">No, not yet</button>${back}</div>
    <div id="ask-yes-box" hidden>
      <label class="field"><span>RunPod API key</span><input type="password" id="ask-key" autocomplete="off" placeholder="rpa_..."><small class="muted">Kept ${state.hosted ? "with your account, encrypted" : "in the settings file on this computer"} and sent only to RunPod.</small></label>
      <div class="actions"><button class="primary" id="ask-save">Save the key</button></div>
    </div>
    <div id="ask-no-box" hidden>
      <p class="muted small">It takes about two minutes: make an account at <a href="https://www.runpod.io" target="_blank" rel="noopener">runpod.io</a>, add some credit (ten dollars goes a long way), then on the Credentials page (Account, Credentials, API Keys) create a key that can manage pods. Come back and click "Yes, I have one". A 24 GB card costs about half a dollar an hour and a 48 GB one under a dollar.</p>
    </div>
  </div>`;
}

function wireRentAsk(body, model, choice) {
  wireWatch(body);
  paintBoot();
  body.querySelector("#ask-check")?.addEventListener("click", (e) => {
    e.currentTarget.disabled = true;
    e.currentTarget.textContent = "Checking";
    loadRentOptions({ fresh: true, quiet: true });
  });
  body.querySelector("#ask-signin")?.addEventListener("click", openSignIn);
  wireCreditAdd(body, "ask-credit");
  wirePayChoice(body);
  body.querySelector("#ask-start")?.addEventListener("click", () => rentAction("start", null));
  body.querySelector("#ask-replace")?.addEventListener("click", () => {
    state.rentFrom = model.id;
    replaceMachine();
  });
  if (body.querySelector(".rent-offer") && state.rentOptions == null && !state.rentOptionsLoading) loadRentOptions();
  // Under the offer: what one picture or clip would cost at the chosen size.
  const sayPerQuery = () => {
    const note = body.querySelector("#ask-rent-note");
    const offer = rentRow(body.querySelector("#ask-size")?.value);
    if (note && offer) note.textContent = perQueryText(offer.pricePerHour).trim();
    // The button's price is the chosen size's, not the first one's.
    const btn = body.querySelector("#ask-rent");
    if (btn && offer && !btn.disabled) btn.textContent = rentLabel(offer, "anyway" in btn.dataset);
    const over = body.querySelector("#ask-over");
    if (over) {
      over.textContent = creditOverText(offer);
      over.hidden = !over.textContent;
    }
  };
  sayPerQuery();
  body.querySelector("#ask-size")?.addEventListener("change", () => {
    sayPerQuery();
    // Who is billed goes with the size: credit for one, the person's own account for another.
    const offer = rentRow(body.querySelector("#ask-size").value);
    if (body.querySelector("#ask-who")) body.querySelector("#ask-who").textContent = whoPaysText(offer);
    const box = body.querySelector("#ask-credit-box");
    if (box) {
      box.innerHTML = creditAskHtml(offer);
      wireCreditAdd(box, "ask-credit");
    }
  });
  body.querySelector("#ask-sizes")?.addEventListener("click", () => {
    const row = rentRow(body.querySelector("#ask-size")?.value);
    state.rentWant = row?.gb || choice.tier;
    state.rentWantKey = row?.key ?? null;
    state.rentFrom = model.id;
    if (state.rentDiskWant) state.rentDisk = Math.max(Number(state.rentDisk ?? 50), state.rentDiskWant);
    $("#settings").hidden = false;
    $("#sec-rent").open = true;
    renderRental();
    $("#rent").scrollIntoView({ block: "start" });
  });
  body.querySelector("#ask-rent")?.addEventListener("click", async () => {
    const offer = rentRow(body.querySelector("#ask-size")?.value);
    if (!offer?.gpu) return;
    const gb = offer.gb;
    state.rentWantKey = offer.key;
    // The disk is at least what this model wants, with room to spare.
    const diskGb = Math.max(Number(state.rentDisk ?? 50), Number(state.rentDiskWant ?? 0));
    const doubt = "anyway" in (body.querySelector("#ask-rent")?.dataset ?? {}) ? "This model's own page says Ollama and llama.cpp cannot load its files, so it will most likely not load on the machine, and the machine and the download are paid for all the same.\n\n" : "";
    if (!confirm(`${doubt}Rent a ${offer.gpu.name}${offer.count > 1 ? ` × ${offer.count}` : ""} (${gb} GB) at ${placeOf(offer)} for ${money(offer.pricePerHour)} an hour, with a ${diskGb} GB disk?\n\nThe model's download starts by itself as soon as the machine can take it.\n\n${perQueryText(offer.pricePerHour)}${safeguardText(offer.pricePerHour)}`)) return;
    if (!(await guardOthers())) return;
    const btn = body.querySelector("#ask-rent");
    const note = body.querySelector("#ask-rent-note");
    btn.disabled = true;
    btn.textContent = "Renting";
    state.rentFail = null;
    body.querySelector("#ask-rent-fail")?.remove();
    try {
      state.rental = await api.post("/api/rent", { gb, diskGb, provider: offer.provider });
    } catch (err) {
      note.textContent = `Could not rent it: ${err.message}`;
      // Kept for the window as it is drawn again with the sizes fetched afresh.
      state.rentFail = { id: model.id, text: note.textContent };
      btn.disabled = false;
      btn.textContent = rentLabel(offer, "anyway" in btn.dataset);
      // Stock moved under the offer: the sizes are fetched again and the window redrawn.
      state.rentOptions = null;
      loadRentOptions({ fresh: true });
      return;
    }
    state.rentFrom = null;
    // Rented for this model: its download is not left waiting for a press.
    state.autoStep = model.id;
    notice(`A ${gb} GB GPU is being rented; ${model.id.split("/").pop()} now runs on it. It usually answers within a few minutes.`, "ok");
    await load();
    whereFor.set(model.id, "rented");
    state.rentAsk = null;
    openModel(model.id);
  });
  body.querySelector("#ask-yes")?.addEventListener("click", () => {
    body.querySelector("#ask-yes-box").hidden = false;
    body.querySelector("#ask-no-box").hidden = true;
    body.querySelector("#ask-key").focus();
  });
  body.querySelector("#ask-no")?.addEventListener("click", () => {
    body.querySelector("#ask-no-box").hidden = false;
    body.querySelector("#ask-yes-box").hidden = true;
  });
  body.querySelector("#ask-save")?.addEventListener("click", async () => {
    const value = body.querySelector("#ask-key").value.trim();
    const vast = body.querySelector("#ask-vast-key")?.value.trim() ?? "";
    if (!value && !vast) {
      body.querySelector("#ask-key").focus();
      return;
    }
    const asGuest = state.hosted && !state.user;
    try {
      await api.post(asGuest ? "/api/guest" : "/api/settings", { ...(value ? { RUNPOD_API_KEY: value } : {}), ...(vast ? { VAST_API_KEY: vast } : {}) });
    } catch (err) {
      alert(err.message);
      return;
    }
    // The key entry gives way to the one-time rental, right here.
    state.rentOptions = null;
    state.rentWant = choice.tier;
    state.rentWantKey = null;
    state.rentFrom = model.id;
    await load();
    if (state.open) openModel(state.open);
    loadRentOptions();
    notice(asGuest ? `The key is saved for ${state.auth?.guestHours ?? 12} hours after your last use.` : `The ${value && vast ? "RunPod and Vast.ai keys are" : vast ? "Vast.ai key is" : "RunPod key is"} saved.`, "ok");
  });
}

async function loadVoices(model) {
  const v = await api.get(`/api/voices?id=${encodeURIComponent(model.id)}`);
  const box = $("#voices");
  if (!box || state.open !== model.id) return;
  const card = v.card ? `<details ${v.card.length < 400 ? "open" : ""}><summary>What the author's model card says</summary><p class="card-text">${esc(v.card)}</p></details>` : `<p class="muted small">This repository has no model card text.</p>`;
  const threads = v.discussions.length
    ? `<ul>${v.discussions.slice(0, 12).map((d) => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)}</a> <span class="who">${d.comments} comment${d.comments === 1 ? "" : "s"}${d.status === "closed" ? ", closed" : ""}</span>${(d.comments_text ?? []).map((c) => `<p>${esc(c.author ? c.author + ": " : "")}${esc(c.text)}</p>`).join("")}</li>`).join("")}</ul>`
    : `<p class="muted small">No community discussions on this repository yet.</p>`;
  // What users say, as one list under one label; the author's words stay in
  // the sources, and settings advice goes to the try box, where it is used.
  const lines = v.summary?.long ?? [];
  const reviews = lines.filter((l) => !/^(Author|In HuggingFound|Not here yet):/.test(l)).map((l) => l.replace(/^Users:\s*/, ""));
  state.advice.set(model.id, lines.filter((l) => /^(In HuggingFound|Not here yet):/.test(l)));
  renderAdvice($("#try"), model.id);
  const first = reviews.slice(0, 3);
  const rest = reviews.slice(3);
  const item = (l) => `<li>${esc(l)}</li>`;
  const summary = reviews.length ? `<div class="reviews"><b class="reviews-label">User reviews</b><ul>${first.map(item).join("")}</ul>${rest.length ? `<details class="more-said"><summary>${rest.length} more</summary><ul>${rest.map(item).join("")}</ul></details>` : ""}</div>` : `<p class="muted small">No user reviews yet.</p>`;
  box.innerHTML = `<h3>What people say</h3>${summary}<details><summary>Sources on Hugging Face</summary>${card}${threads}<p class="muted small">From the community tab on Hugging Face; these are other users' words, not a review.</p></details><details open><summary>Elsewhere</summary><div class="web" id="voices-web"><p class="muted small">Looking on Civitai, GitHub, Hacker News, Lemmy, YouTube and Reddit</p></div></details>`;
  const isImage = state.plan?.runner === "sd" || (model.categories ?? []).includes("images");
  const web = await api.get(`/api/voices/web?id=${encodeURIComponent(model.id)}${isImage ? "&images=1" : ""}`);
  const webBox = $("#voices-web");
  if (!webBox || state.open !== model.id) return;
  const civ = web.civitai.length
    ? `<h4>On Civitai</h4><p class="muted small">Pages whose name matches this model; merges and re-uploads share names, so check the link.</p>` + web.civitai.map((c) => `<div class="civ"><div class="name"><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a>${c.nsfw ? ' <span class="pill adult">18+</span>' : ""}</div><div class="stats">${fmt(c.thumbsUp)} thumbs up, ${fmt(c.thumbsDown)} down, ${fmt(c.comments)} comments, ${fmt(c.downloads)} downloads${c.creator ? `, by ${esc(c.creator)}` : ""}</div>${c.description ? `<div class="desc">${esc(c.description)}</div>` : ""}</div>`).join("")
    : "";
  const prompts = web.civitaiPrompts?.length
    ? `<h4>What people make with it on Civitai</h4><p class="muted small">The most liked pictures posted under the matching page, with the prompts their makers used.</p><ul class="posts">${web.civitaiPrompts.slice(0, 6).map((i) => `<li><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.prompt)}</a><div class="who">${fmt(i.reactions)} reactions, ${fmt(i.comments)} comments${i.user ? `, by ${esc(i.user)}` : ""}${i.nsfw ? ", 18+" : ""}</div></li>`).join("")}</ul>`
    : "";
  const section = (title, items, err, configured, who) => (configured === false || err || !items.length
    ? ""
    : `<h4>On ${esc(title)}</h4><ul class="posts">${items.slice(0, 8).map((p) => `<li><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a><div class="who">${esc(who(p))}</div>${p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ""}</li>`).join("")}</ul>`);
  const gh = section("GitHub", web.github ?? [], web.githubError, true, (p) => `${p.repo}, ${p.kind}, ${p.state}, ${fmt(p.comments)} comments`);
  const hn = section("Hacker News", web.hn ?? [], web.hnError, true, (p) => `${p.kind}, ${fmt(p.points)} points, ${fmt(p.comments)} comments`);
  const lem = section("Lemmy", web.lemmy ?? [], web.lemmyError, true, (p) => `${p.community}, ${fmt(p.score)} points, ${fmt(p.comments)} comments`);
  const yt = section("YouTube", web.youtube ?? [], web.youtubeError, web.youtubeConfigured, (v) => `${v.channel}${v.views != null ? `, ${fmt(v.views)} views` : ""}`);
  const red = section("Reddit", web.reddit ?? [], web.redditError, web.redditConfigured, (p) => `r/${p.subreddit}, ${fmt(p.score)} points, ${fmt(p.comments)} comments`);
  const found = civ + prompts + gh + hn + lem + yt + red;
  // Nothing found elsewhere: the fold goes, rather than a list of places that had nothing.
  webBox.innerHTML = found;
  webBox.closest("details").hidden = !found;
}

// Settings people suggest for a model, shown in its try box once there is
// one: "In HuggingFound" lines say where the setting goes here, "Not here
// yet" lines name the ones HuggingFound cannot set.
state.advice = new Map();
function renderAdvice(box, id) {
  if (!box || !id || state.open !== id) return;
  box.querySelector(".advice")?.remove();
  const lines = state.advice.get(id) ?? [];
  if (!lines.length) return;
  const el = document.createElement("div");
  el.className = "advice";
  el.innerHTML = lines.map((l) => {
    const m = /^(In HuggingFound|Not here yet):\s*(.*)$/.exec(l);
    return `<p class="small ${m[1] === "Not here yet" ? "muted" : ""}"><b>${m[1] === "Not here yet" ? "Not here yet" : "Tip"}</b> ${esc(m[2])}</p>`;
  }).join("");
  const after = box.querySelector(".instructions") ?? box.querySelector("h3") ?? box.querySelector(".try-head");
  if (after) after.after(el);
  else box.prepend(el);
}

function stepHtml(s, i, hidden = false) {
  return `<li class="step ${s.done ? "done" : ""}${s.optional ? " optional" : ""}" data-index="${i}" ${hidden ? "hidden" : ""}>
    <span class="num">${s.done ? "✓" : i + 1}</span>
    <div>
      <div class="title">${esc(s.title)}</div>
      <div class="text">${esc(s.text)}</div>
      ${s.command ? `<code>${esc(s.command)}</code>` : ""}
    </div>
    ${state.hosted && !state.plan?.remote ? "" : `<span class="step-buttons"><button class="go ${s.done ? "ghost" : "primary"}" data-index="${i}" ${s.done || s.running ? "disabled" : ""}>${s.done ? "Done" : s.running ? "Running" : "Run this step"}</button>${s.running ? `<button class="ghost refresh-step" title="Reopen this window and pick the running step up again">Refresh</button>` : ""}</span>`}
  </li>`;
}

// Shows a running step's log in its box and follows it to the end,
// whether the run was just started or found already going.
async function followStep(model, plan, index, id) {
  const step = plan.steps[index];
  const li = $(`#steps .step[data-index="${index}"]`);
  if (!li) return;
  const btn = li.querySelector(".go");
  btn.disabled = true;
  btn.textContent = "Running";
  li.classList.add("running");
  li.classList.remove("failed");
  // Refresh: the window reopens and reattaches to whatever is running.
  if (!li.querySelector(".refresh-step")) {
    const refresh = document.createElement("button");
    refresh.className = "ghost refresh-step";
    refresh.title = "Reopen this window and pick the running step up again";
    refresh.textContent = "Refresh";
    if (btn.parentElement.classList.contains("step-buttons")) btn.parentElement.appendChild(refresh);
    else btn.after(refresh);
  }
  li.querySelector(".refresh-step").onclick = () => openModel(model.id);
  // On the rented machine: end the bill the moment the download is over.
  // Ticked unless it was unticked before, since a download left to itself
  // is easily forgotten; a queue waiting for the model, or anything else
  // at work on the machine a minute after, keeps it up all the same.
  if (plan.remote && state.rental?.rented && !li.querySelector(".stop-after")) {
    const tick = document.createElement("label");
    tick.className = "check stop-after";
    tick.title = "The machine stops a minute after this download finishes, unless another of yours is still going, a queue is waiting for the model, or a request is under way by then; its models stay on its disk. Your choice here is remembered.";
    tick.innerHTML = `<input type="checkbox" ${stopAfterDownloadWanted() ? "checked" : ""}> Stop the GPU when this finishes${state.rental.costPerHour ? ` (${money(state.rental.costPerHour)} an hour)` : ""}`;
    (li.querySelector(".step-buttons") ?? btn.parentElement).appendChild(tick);
    if (stopAfterDownloadWanted()) api.post(`/api/runs/${id}/stop-after`, { on: true }).catch(() => {});
    tick.querySelector("input").addEventListener("change", (e) => {
      try {
        localStorage.setItem("stopAfterDownload", e.target.checked ? "1" : "0");
      } catch {
        // no storage
      }
      api.post(`/api/runs/${id}/stop-after`, { on: e.target.checked }).catch((err) => notice(`Could not set that: ${err.message}`, "bad"));
    });
  }
  let log = li.querySelector(".log");
  if (!log) {
    log = document.createElement("pre");
    log.className = "log";
    li.appendChild(log);
  }
  log.textContent = "";
  const bar = stepProgress(li, log);
  try {
    const result = await follow(id, (line) => {
      log.textContent += line + "\n";
      log.scrollTop = log.scrollHeight;
      bar.line(line);
    });
    bar.finish(result.status);
    li.classList.remove("running");
    const stopWanted = Boolean(li.querySelector(".stop-after input")?.checked);
    li.querySelector(".stop-after")?.remove();
    if (result.status === "done") {
      step.done = true;
      // Requests wait under this model: they start now that it is here,
      // so the stop asked for is taken back; the queue's own box ends the bill.
      const waiting = plan.remote && stopWanted ? queueItems(model.id).length : 0;
      if (waiting) {
        api.post(`/api/runs/${id}/stop-after`, { on: false }).catch(() => {});
        log.textContent += `The machine stays up: ${waiting} request${waiting === 1 ? " waits" : "s wait"} in this model's queue and start${waiting === 1 ? "s" : ""} now. Tick "Stop the rented GPU when everything asked for here is made" under the queue to end the bill after them.\n`;
      }
      li.classList.add("done");
      li.querySelector(".num").textContent = "✓";
      btn.textContent = "Done";
      btn.className = "go ghost";
      // A download that ran on the rented machine means the machine
      // answers: the page's picture of it is brought up to date here, so
      // the bar says so now, and the window is not drawn again for it
      // later, over whatever is on show by then.
      if (plan.remote && state.rental?.rented && !machineUp(state.rental)) {
        state.rental = await api.get("/api/rent").catch(() => state.rental);
        renderRental();
      }
      // Re-check the machine so later steps and the try box see the new state.
      const fresh = await api.get(modelUrl(model.id));
      if (state.open === model.id) {
        for (const [i, s] of fresh.plan.steps.entries()) if (s.done) plan.steps[i].done = true;
        for (const [i, s] of plan.steps.entries()) {
          const el = $(`#steps .step[data-index="${i}"]`);
          if (s.done && el && !el.classList.contains("done")) {
            el.classList.add("done");
            el.querySelector(".num").textContent = "✓";
            const b = el.querySelector(".go");
            b.textContent = "Done";
            b.className = "go ghost";
            b.disabled = true;
          }
        }
        // The next step comes on show now that this one is done.
        const next = plan.steps.findIndex((s) => !s.done && !s.optional);
        if (next >= 0) $(`#steps .step[data-index="${next}"]`)?.removeAttribute("hidden");
        const still = plan.steps.filter((s, i) => !s.done && !s.optional && i > next).length;
        const later = $("#steps .steps-later");
        if (later) {
          if (next < 0 || !still) later.remove();
          else later.textContent = `Then ${still} more step${still === 1 ? "" : "s"}, shown when this one is done.`;
        }
        renderTry(model, plan);
      }
    } else {
      li.classList.add("failed");
      btn.disabled = false;
      btn.textContent = "Try again";
    }
  } catch (err) {
    bar.finish("failed");
    li.classList.remove("running");
    li.classList.add("failed");
    log.textContent += `Lost the step: ${err.message}\n`;
    btn.disabled = false;
    btn.textContent = "Try again";
  }
}

// A progress bar over a step's log. Real when the log reports a percentage;
// while a new machine starts there is nothing to measure, so it advances
// on a guess (a fresh machine pulls a large image and takes a few minutes)
// and never claims to be done until the log says the machine is up.
const MACHINE_START_GUESS_S = 240;
function stepProgress(li, log) {
  let el = li.querySelector(".progress-wrap");
  if (!el) {
    el = document.createElement("div");
    el.className = "progress-wrap";
    el.innerHTML = `<div class="progress"><div class="fill"></div></div><div class="progress-text muted small"></div>`;
    li.insertBefore(el, log);
  }
  el.hidden = false;
  const fill = el.querySelector(".fill");
  const text = el.querySelector(".progress-text");
  const bar = el.querySelector(".progress");
  let timer = null;
  const set = (pct, words, mode = "") => {
    bar.className = `progress ${mode}`;
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    text.textContent = words;
  };
  const stopGuess = () => {
    clearInterval(timer);
    timer = null;
  };
  const startGuess = () => {
    if (timer) return;
    // A machine already running for a while is nearly there.
    const began = Date.now() - (state.rental?.uptimeSeconds ? state.rental.uptimeSeconds * 1000 : 0);
    const tick = () => {
      const elapsed = (Date.now() - began) / 1000;
      const pct = Math.min(92, (elapsed / MACHINE_START_GUESS_S) * 92);
      const left = Math.max(0, MACHINE_START_GUESS_S - elapsed);
      set(pct, left > 0 ? `Machine starting, about ${Math.ceil(left / 60)} min left (a guess; a new machine pulls a large image)` : "Machine starting, taking longer than usual", "guess");
    };
    tick();
    timer = setInterval(tick, 1000);
  };
  set(0, "Starting");
  // A download of many files: which one is on, out of how many, stays in
  // front of the percentage, and the bar runs over the whole set.
  let files = null;
  const lead = () => (files ? `File ${files.n} of ${files.of}` : "");
  return {
    line(line) {
      const file = /\bfile (\d+) of (\d+)(?::\s*(.*))?/i.exec(line);
      const pct = /(\d{1,3})% of ([\d.]+ GB)(?: \(([^)]+)\))?/.exec(line);
      if (file) {
        stopGuess();
        files = { n: Number(file[1]), of: Number(file[2]) };
        set(((files.n - 1) / files.of) * 100, `${lead()}${file[3] ? `: ${file[3]}` : ""}`, "busy");
        text.innerHTML = `<b class="progress-files">${esc(lead())}</b>${file[3] ? ` ${esc(file[3])}` : ""}`;
      } else if (pct) {
        stopGuess();
        const within = Number(pct[1]);
        set(files ? ((files.n - 1 + within / 100) / files.of) * 100 : within, `${pct[1]}% of ${pct[2]}${pct[3] ? `, ${pct[3]}` : ""}`);
        if (files) text.innerHTML = `<b class="progress-files">${esc(lead())}</b> ${esc(`${pct[1]}% of ${pct[2]}${pct[3] ? `, ${pct[3]}` : ""}`)}`;
      } else if (/Waiting for (the machine|Ollama on the machine) to start/.test(line)) startGuess();
      else if (/The machine is up\./.test(line)) {
        stopGuess();
        set(100, "Machine up; the download starts");
      } else if (/merging|Merging|Copying|Registering|already here/i.test(line)) {
        stopGuess();
        set(100, line, "busy");
      }
    },
    finish(status) {
      stopGuess();
      if (status === "done") set(100, "Done");
      else set(100, "Failed", "failed");
    },
  };
}

// A GPU rented for a model starts that model's first step by itself, so
// the download is under way the moment the machine answers and nobody has
// to come back to press it. It waits for the machine to have an address
// to send the step to (a Vast.ai machine has none until its tunnels
// open); the window is drawn again when it does.
function startAfterRent(model, plan, choice) {
  if (state.autoStep !== model.id || choice?.where !== "rented") return;
  const r = state.rental;
  if (!r?.rented) return void (state.autoStep = null);
  if (!plan.runnable || !r.url) return;
  state.autoStep = null;
  const first = plan.steps.findIndex((s) => !s.done);
  if (first < 0 || plan.steps[first].running || !$(`#steps .step[data-index="${first}"] .go`)) return;
  queueMicrotask(() => runStep(model, plan, first, { asked: true }));
}

// `asked`: the person has said yes already (renting for this model), so
// the step is not confirmed again.
async function runStep(model, plan, index, { asked = false } = {}) {
  const step = plan.steps[index];
  const li = $(`#steps .step[data-index="${index}"]`);
  const btn = li.querySelector(".go");
  const before = plan.steps.slice(0, index).filter((s) => !s.done);
  if (before.length && !confirm(`Step ${index + 1} needs the earlier steps first. Run "${before[0].title}" now?`)) return;
  if (before.length) return runStep(model, plan, plan.steps.indexOf(before[0]));

  const doubt = plan.caution ? "This model's own page says Ollama and llama.cpp cannot load its files, so it will most likely not load once it is here.\n\n" : "";
  const what = `${doubt}${step.command ? `HuggingFound will run:\n\n${step.command}\n\nContinue?` : `Run "${step.title}" now?`}`;
  if (!asked && !confirm(what)) return;
  // A step offered elsewhere (the reference part, from the clip window)
  // shows here while it runs, with its log.
  li.hidden = false;
  li.scrollIntoView?.({ behavior: "smooth", block: "center" });

  btn.disabled = true;
  btn.textContent = "Running";
  li.classList.add("running");
  let id;
  try {
    ({ id } = await api.post("/api/run", { kind: step.kind, args: step.args ?? {}, where: state.choice?.where ?? (plan.remote ? "rented" : "local"), model: model.id, title: step.title }));
  } catch (err) {
    // The disk filled up since this window was drawn: drawn again, it says
    // so and offers the bigger disk.
    if (err.body?.needsDisk) return openModel(model.id);
    li.classList.remove("running");
    li.classList.add("failed");
    let log = li.querySelector(".log");
    if (!log) {
      log = document.createElement("pre");
      log.className = "log";
      li.appendChild(log);
    }
    log.textContent += `Could not start: ${err.message}\n`;
    btn.disabled = false;
    btn.textContent = "Try again";
    return;
  }
  backgroundNote(li.parentElement?.parentElement ?? li, model, "The download runs");
  await followStep(model, plan, index, id);
}

function follow(id, onLine) {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/runs/${id}`);
    es.onmessage = (ev) => {
      const data = JSON.parse(ev.data);
      if (data.done) {
        es.close();
        resolve(data);
      } else {
        onLine(data.line);
      }
    };
    es.onerror = () => {
      es.close();
      reject(new Error("Lost the connection to the running step"));
    };
  });
}
