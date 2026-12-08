import fs from "node:fs";
import path from "node:path";

// The credit a person has bought on the hosted site, to rent a GPU without
// a RunPod or Vast.ai account of their own. One file per account, a line
// per event, only ever added to: money paid in, machine time used, refunds,
// disputes and corrections. The balance is the sum of the lines, so what a
// person has can always be shown line by line and nothing is ever edited
// after the fact.
//
// Amounts are whole millionths of a dollar ("micros"): a minute of a cheap
// card is half a cent, and sums of fractions of cents drift as floats.
// Every line that comes from outside (a Stripe payment, a refund) carries a
// key, and a key is taken once: Stripe sends the same event again whenever
// it is unsure the first one arrived.
//
// The files outlive the account they belong to: they are the record of
// money taken, and hold nothing but amounts, times and payment ids.

export const toMicros = (usd) => Math.round(Number(usd) * 1e6);
// Dollars to the cent, for showing.
export const toUsd = (micros) => Math.round(Number(micros) / 1e4) / 100;

// What a line may be, and which way its amount may go.
const KINDS = {
  topup: 1, // paid in through Stripe
  promo: 1, // given by the site
  usage: -1, // machine time and disk
  refund: -1, // paid back to the card
  dispute: -1, // taken back by the card's bank
  dispute_won: 1, // a dispute the bank settled for the site
  trueup: 0, // the provider's own bill, once it is in, against what was metered
  adjust: 0, // set right by hand, with a note
  freeze: 0, // no amount: renting on credit is shut for the account
  unfreeze: 0,
  note: 0,
};
const NO_AMOUNT = new Set(["freeze", "unfreeze", "note"]);

export function createLedger({ dir, now = Date.now }) {
  fs.mkdirSync(dir, { recursive: true });
  const books = new Map();
  // Which account a payment belongs to, by Stripe's ids: a refund or a
  // dispute names the payment, not the account.
  let refs = null;
  const validId = (id) => /^[a-f0-9]{24}$/.test(String(id));
  const fileOf = (id) => path.join(dir, `${id}.jsonl`);

  // Accounts whose file ends in a line cut short (a crash or a full disk
  // mid-write): the next line starts on a line of its own, or it would be
  // joined to the broken one and lost with it.
  const torn = new Set();
  function readLines(id) {
    let text = "";
    try {
      text = fs.readFileSync(fileOf(id), "utf8");
    } catch {
      return [];
    }
    if (text && !text.endsWith("\n")) torn.add(id);
    else torn.delete(id);
    const out = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // A line cut short by a crash mid-write: it was never acknowledged, so it does not count.
      }
    }
    return out;
  }
  function apply(book, e) {
    book.balance += e.micros || 0;
    if (e.key) book.keys.add(e.key);
    if (e.kind === "topup") {
      book.paid += e.micros;
      book.firstPaidAt ||= e.at;
      book.topups.push({ at: e.at, micros: e.micros });
    } else if (e.kind === "refund") book.refunded -= e.micros;
    else if (e.kind === "dispute") book.disputes += 1;
    else if (e.kind === "freeze") {
      book.frozen = true;
      book.frozenWhy = e.note || "";
    } else if (e.kind === "unfreeze") {
      book.frozen = false;
      book.frozenWhy = "";
    }
    book.count += 1;
  }
  function book(id) {
    if (!validId(id)) throw new Error("No such account.");
    if (!books.has(id)) {
      const b = { balance: 0, keys: new Set(), paid: 0, refunded: 0, disputes: 0, firstPaidAt: 0, topups: [], frozen: false, frozenWhy: "", count: 0 };
      for (const e of readLines(id)) apply(b, e);
      books.set(id, b);
    }
    return books.get(id);
  }
  const ids = () => fs.readdirSync(dir).filter((f) => /^[a-f0-9]{24}\.jsonl$/.test(f)).map((f) => f.slice(0, -6));
  function index() {
    if (refs) return refs;
    refs = new Map();
    for (const id of ids()) for (const e of readLines(id)) for (const k of ["pi", "session", "charge"]) if (e[k]) refs.set(`${k}:${e[k]}`, id);
    return refs;
  }

  return {
    validId,
    ids,
    // Adds a line. Null when its key was taken before: the event was
    // already counted, and counting it again would be paying twice.
    add(id, { kind, micros = 0, key = "", ...rest }) {
      if (!(kind in KINDS)) throw new Error(`Unknown ledger line: ${kind}`);
      const b = book(id);
      const amount = NO_AMOUNT.has(kind) ? 0 : Math.round(Number(micros));
      if (!Number.isFinite(amount)) throw new Error("A ledger amount must be a number.");
      if (KINDS[kind] > 0 && amount < 0) throw new Error(`A ${kind} adds credit.`);
      if (KINDS[kind] < 0 && amount > 0) throw new Error(`A ${kind} takes credit.`);
      if (key && b.keys.has(key)) return null;
      const entry = { at: now(), kind, micros: amount, ...(key ? { key } : {}), ...rest };
      // On the disk before it counts: a line the server has acted on is one it can show.
      const fd = fs.openSync(fileOf(id), "a", 0o600);
      try {
        const text = `${torn.has(id) ? "\n" : ""}${JSON.stringify(entry)}\n`;
        // Whatever goes wrong from here, the file may end mid-line.
        torn.add(id);
        const wrote = fs.writeSync(fd, text);
        if (wrote !== Buffer.byteLength(text)) throw new Error("The ledger line was not written whole.");
        fs.fsyncSync(fd);
        torn.delete(id);
      } finally {
        fs.closeSync(fd);
      }
      apply(b, entry);
      if (refs) for (const k of ["pi", "session", "charge"]) if (entry[k]) refs.set(`${k}:${entry[k]}`, id);
      return entry;
    },
    has: (id, key) => book(id).keys.has(key),
    // The line a key was taken by, or null.
    find: (id, key) => (book(id).keys.has(key) ? readLines(id).find((e) => e.key === key) ?? null : null),
    balance: (id) => book(id).balance,
    // The account's standing: what it has, what it has paid in all, since
    // when, and whether renting on credit is shut for it.
    standing(id) {
      const b = book(id);
      return { balance: b.balance, paid: b.paid, refunded: b.refunded, disputes: b.disputes, firstPaidAt: b.firstPaidAt, frozen: b.frozen, frozenWhy: b.frozenWhy, lines: b.count };
    },
    // Paid in since a moment ago, for the limit on what a day may take.
    paidSince(id, since) {
      return book(id).topups.filter((t) => t.at >= since).reduce((n, t) => n + t.micros, 0);
    },
    // The latest lines, newest first.
    history(id, limit = 50) {
      if (!validId(id)) return [];
      return readLines(id).slice(-limit).reverse();
    },
    // The sum of the lines of one kind that name the same thing (a charge's refunds so far).
    sum(id, kind, field, value) {
      return readLines(id).filter((e) => e.kind === kind && e[field] === value).reduce((n, e) => n + e.micros, 0);
    },
    // What machines cost by day, GPU time apart from disks, for the last `days` days.
    usageByDay(id, days = 7) {
      const since = now() - days * 86400e3;
      const out = new Map();
      for (const e of readLines(id)) {
        if ((e.kind !== "usage" && e.kind !== "trueup") || e.at < since) continue;
        const day = new Date(e.to ?? e.at).toISOString().slice(0, 10);
        const cur = out.get(day) ?? { total: 0, gpu: 0, disk: 0 };
        cur.total -= e.micros;
        cur.gpu -= e.kind === "usage" ? e.gpu ?? e.micros : e.micros;
        cur.disk -= e.kind === "usage" ? e.disk ?? 0 : 0;
        out.set(day, cur);
      }
      return [...out].map(([day, v]) => ({ day, total: toUsd(v.total), gpu: toUsd(v.gpu), disk: toUsd(v.disk) })).sort((a, b) => (a.day < b.day ? 1 : -1));
    },
    // The account a Stripe payment, session or charge was credited to.
    accountOf(field, value) {
      return value ? index().get(`${field}:${value}`) ?? null : null;
    },
  };
}
