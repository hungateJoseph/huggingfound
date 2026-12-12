// A machine the site gave up on. One that does not come up in the time a
// start takes is ended by the site (rent.js, checkStart): deleted when it
// never answered, stopped when it has run before. The page says so once,
// keeps it in the bar until it is dismissed or another machine is rented,
// and offers the way to rent again.

const GAVE_UP_WHY = {
  container: "its host never started it",
  "address:cloudflare": "Cloudflare never gave it the secure address your browser needs",
  "address:port": "Vast.ai never gave it a public address",
  "address:unreachable": "its host's port never answered, which some Vast.ai hosts do not pass through",
  "address:refused": "it turned this site's secret away",
  refused: "it turned this site's secret away",
  silent: "nothing on it ever answered",
};

function gaveUpSeen() {
  try {
    return Number(localStorage.getItem("gaveUpSeen")) || 0;
  } catch {
    return 0;
  }
}
function rememberGaveUp(at) {
  try {
    localStorage.setItem("gaveUpSeen", String(at));
  } catch {
    // no storage: it is said again on the next visit
  }
}

// The outcome not yet dismissed in this browser, or null.
function gaveUpNew(r) {
  const g = r?.gaveUp;
  return g && g.at > gaveUpSeen() ? g : null;
}

function gaveUpText(g) {
  const what = `${g.gpu || "GPU"}${g.gb ? `, ${g.gb} GB` : ""}${g.provider === "vast" ? " at Vast.ai" : ""}`;
  const why = GAVE_UP_WHY[g.why] ?? "it never answered";
  const cost = g.spent > 0 ? ` About ${money(g.spent)} was charged for the ${g.minutes} minutes.` : "";
  const done = g.action === "deleted" ? "The site deleted it, so nothing more is charged for it." : "The site stopped it, so the hour no longer bills; its disk and models are kept.";
  return `Your rented GPU (${what}) did not come up in ${g.minutes} minutes: ${why}. ${done}${cost}`;
}

// What a waiting person is told while the start is still within its time.
function giveUpNote(r) {
  if (!r?.giveUpAt) return "";
  const left = Math.ceil((r.giveUpAt - Date.now()) / 60e3);
  const when = left > 1 ? `in ${left} more minutes` : "within the next minute or two";
  return `If it has not answered ${when}, the site ends it for you, so it stops billing, and offers you another.`;
}

// Said once when the page first learns of it, in the tab's title too.
function tellGaveUp(g) {
  if (state.gaveUpTold === g.at) return;
  state.gaveUpTold = g.at;
  notice(gaveUpText(g), "bad");
  if (!document.hidden) return;
  const was = document.title;
  document.title = "● GPU did not start · HuggingFound";
  const back = () => {
    if (document.hidden) return;
    document.title = was;
    document.removeEventListener("visibilitychange", back);
  };
  document.addEventListener("visibilitychange", back);
}

function gaveUpBarHtml(g) {
  const again = g.action === "deleted" ? "Rent another" : "Replace it";
  return `<div class="wrap"><span>${esc(gaveUpText(g))}</span><span class="buttons"><button class="primary" id="bar-rent-again">${again}</button><button class="ghost" id="bar-gave-up-ok">Dismiss</button></span></div>`;
}

// The same line where the next machine is chosen, in a model's window.
function gaveUpLine() {
  const g = gaveUpNew(state.rental);
  return g ? `<div class="notice warn"><span>${esc(gaveUpText(g))} Another host is picked for the next one.</span></div>` : "";
}

function wireGaveUp(bar, g) {
  bar.querySelector("#bar-rent-again").addEventListener("click", () => rentAnother(g));
  bar.querySelector("#bar-gave-up-ok").addEventListener("click", () => {
    rememberGaveUp(g.at);
    renderRental();
    if (state.open) openModel(state.open);
  });
}

// Renting opens with the same size, place and disk chosen; a machine that
// was only stopped is deleted first, on a yes.
function rentAnother(g) {
  if (state.rental?.rented) return replaceMachine();
  return openRenting({ gb: g.gb, provider: g.provider, diskGb: g.diskGb });
}
