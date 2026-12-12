// How long things may take, in milliseconds: past the first a warning, past the second a failure.
export const BUDGETS = {
  firstByte: [800, 1800],
  load: [4000, 8000],
  largestPaint: [2500, 4000],
  shift: [0.1, 0.25],
  search: [3000, 8000],
  window: [1500, 4000],
  pageWeightKb: [3000, 8000],
};
export const grade = (value, [warn, fail]) => (value > fail ? "fail" : value > warn ? "warn" : "ok");

// The other budget is nothing at all. What costs money when it is asked
// of the site, and so is stopped before it leaves the browser: renting or
// starting a machine, growing its disk, watching for one to rent, a
// download onto one, a test that Claude marks, and anything to do with
// paying.
export const SPENDS = /^\/api\/(rent|rent\/(start|grow|watch)|run|feature-test|credit(\/.*)?)$/;

// The one thing that is paid for: renting a GPU at each provider to see
// that it comes up (spinup.mjs). Each provider's test may cost a dollar a
// day and no more, whatever the card costs an hour, so it is held to a
// few minutes: a machine not answering by then is a failure, and is
// deleted. `up` and `model` are how long the wait may be, in the same
// warn-then-fail pairs as above: from pressing Rent to the machine
// answering, and from there to a small model downloaded and replying.
export const SPINUP = {
  perDay: 1,
  minutes: { runpod: 8, vast: 15 },
  diskGb: 50,
  // Billing rounds up and a delete takes a moment: the worst case is counted a quarter over.
  margin: 1.25,
  up: { runpod: [240e3, 420e3], vast: [480e3, 840e3] },
  model: [90e3, 180e3],
};

// What a test could cost at most: the card for the whole of its time limit.
export const worstCase = (pricePerHour, minutes) => Math.ceil(pricePerHour * (minutes / 60) * SPINUP.margin * 100) / 100;

// The cheapest free card at a provider that the money left for today
// covers for the whole time limit, or null. `tiers` is what the site
// lists (GET /api/rent/options).
export function pickCard(tiers, provider, left) {
  const rows = (tiers ?? [])
    .map((t) => (provider === "vast" ? (t.vast ? { gb: t.gb, ...t.vast } : null) : t))
    .filter((t) => t && t.available && t.pricePerHour > 0)
    .map((t) => ({ gb: t.gb, name: t.gpu?.name ?? "GPU", pricePerHour: t.pricePerHour, worst: worstCase(t.pricePerHour, SPINUP.minutes[provider]) }))
    .sort((a, b) => a.pricePerHour - b.pricePerHour);
  return rows.find((t) => t.worst <= left + 1e-9) ?? null;
}
