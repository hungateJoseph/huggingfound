import fs from "node:fs";
import path from "node:path";
import { MODEL_ID_RE } from "./hf.js";

// The models a person has used and the ones they marked as favourites.
// A use is counted by day, apart for this computer and for a rented GPU:
// how many times the model was asked, for how long it worked, and on a
// rented GPU what that time cost at the machine's hourly price. Only the
// model's name, the day and those sums are kept, never what was asked or
// what came back.
//
// Amounts are millionths of a dollar, as in the ledger: a short reply on
// a cheap card is a fraction of a cent, and fractions drift as floats.

export const NOTE_MAX = 2000;
// One use is a reply, a picture or a batch of them; a clip can take an hour.
const USE_MAX_SECONDS = 6 * 3600;
const MODELS_MAX = 500;
const DAYS_MAX = 366;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLACES = ["local", "rented"];

export class UsedError extends Error {}

const emptyBook = () => ({ models: {} });
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

function entryFor(book, model) {
  if (!MODEL_ID_RE.test(String(model ?? "")) || String(model).length > 200) throw new UsedError("That is not a model's name.");
  return (book.models[model] ??= { days: {} });
}

// The day as the person's own clock has it, when the page sent one that is
// within a day of the server's; the server's day otherwise.
function dayFor(given, now) {
  if (!DAY_RE.test(String(given ?? ""))) return dayOf(now);
  return Math.abs(Date.parse(`${given}T12:00:00Z`) - now) <= 36 * 3600e3 ? given : dayOf(now);
}

// Days past the last year are folded into one line, so a model used daily
// for years stays a small record.
function foldOldDays(entry) {
  const days = Object.keys(entry.days).filter((d) => d !== "earlier").sort();
  while (days.length > DAYS_MAX) {
    const day = days.shift();
    const into = (entry.days.earlier ??= {});
    for (const place of PLACES) {
      const from = entry.days[day][place];
      if (!from) continue;
      const sum = (into[place] ??= { n: 0, seconds: 0, micros: 0 });
      sum.n += from.n;
      sum.seconds += from.seconds;
      sum.micros += from.micros ?? 0;
    }
    delete entry.days[day];
  }
}

// A book that has grown past its limit lets go of the models used longest
// ago that carry no favourite and no note.
function trim(book) {
  const ids = Object.keys(book.models);
  if (ids.length <= MODELS_MAX) return;
  const loose = ids.filter((id) => !book.models[id].favorite && !book.models[id].note).sort((a, b) => (book.models[a].last ?? 0) - (book.models[b].last ?? 0));
  for (const id of loose.slice(0, ids.length - MODELS_MAX)) delete book.models[id];
}

export function noteUse(book, { model, where, seconds, day, costPerHour = 0 }, now = Date.now()) {
  // The person turned the history off: favorites and notes go on, uses are not written.
  if (book.off) return book;
  if (!PLACES.includes(where)) throw new UsedError("A model is used on this computer or on a rented GPU.");
  const took = Number(seconds);
  if (!Number.isFinite(took) || took < 0) throw new UsedError("How long it was used is a number of seconds.");
  const entry = entryFor(book, model);
  const secs = Math.min(Math.round(took), USE_MAX_SECONDS);
  const sum = ((entry.days[dayFor(day, now)] ??= {})[where] ??= { n: 0, seconds: 0, micros: 0 });
  sum.n += 1;
  sum.seconds += secs;
  if (where === "rented") sum.micros += Math.round((secs / 3600) * Math.max(0, Number(costPerHour) || 0) * 1e6);
  entry.first ??= now;
  entry.last = now;
  foldOldDays(entry);
  trim(book);
  return book;
}

export function setFavorite(book, model, on, now = Date.now()) {
  const entry = entryFor(book, model);
  if (on) entry.favorite ??= now;
  else delete entry.favorite;
  dropIfBare(book, model);
  trim(book);
  return book;
}

export function setNote(book, model, text) {
  if (typeof text !== "string") throw new UsedError("A note is text.");
  const entry = entryFor(book, model);
  const note = text.trim().slice(0, NOTE_MAX);
  if (note) entry.note = note;
  else delete entry.note;
  dropIfBare(book, model);
  return book;
}

// Takes a model out of the history. A favourite stays one, with its note.
export function forgetUse(book, model) {
  const entry = book.models[model];
  if (!entry) return book;
  entry.days = {};
  delete entry.first;
  delete entry.last;
  dropIfBare(book, model);
  return book;
}

// Keeping the history is the person's choice; it is on until they say otherwise.
export function setKeeping(book, on) {
  if (on) delete book.off;
  else book.off = true;
  return book;
}

// Forgets every use. Favorites and notes stay.
export function clearUses(book) {
  for (const id of Object.keys(book.models)) forgetUse(book, id);
  return book;
}

function dropIfBare(book, model) {
  const e = book.models[model];
  if (e && !e.favorite && !e.note && !Object.keys(e.days).length) delete book.models[model];
}

// Dollars to a hundredth of a cent: a short reply on a cheap card costs
// less than a cent, and the page says so instead of showing nothing.
const usd = (micros) => Math.round(micros / 100) / 1e4;
const shown = (sum) => (sum ? { n: sum.n, seconds: sum.seconds, ...(sum.micros != null ? { usd: usd(sum.micros) } : {}) } : null);

// The book as the page shows it: each model with its sums, and its days
// newest first. Models are in the order they were last used; a favourite
// never used comes after them, newest first.
export function overview(book) {
  const out = [];
  for (const [id, e] of Object.entries(book.models ?? {})) {
    const total = { local: { n: 0, seconds: 0 }, rented: { n: 0, seconds: 0, micros: 0 } };
    const days = [];
    for (const day of Object.keys(e.days ?? {}).sort().reverse()) {
      const d = e.days[day];
      for (const place of PLACES) {
        if (!d[place]) continue;
        total[place].n += d[place].n;
        total[place].seconds += d[place].seconds;
        if (place === "rented") total.rented.micros += d.rented.micros ?? 0;
      }
      days.push({ day, local: shown(d.local && { n: d.local.n, seconds: d.local.seconds }), rented: shown(d.rented) });
    }
    // The folded line sorts as text after every date; it belongs last.
    const earlier = days.findIndex((d) => d.day === "earlier");
    if (earlier !== -1) days.push(...days.splice(earlier, 1));
    out.push({
      id,
      used: days.length > 0,
      first: e.first ?? null,
      last: e.last ?? null,
      favorite: Boolean(e.favorite),
      favoriteAt: e.favorite ?? null,
      note: e.note ?? "",
      local: total.local,
      rented: { n: total.rented.n, seconds: total.rented.seconds, usd: usd(total.rented.micros) },
      days,
    });
  }
  return out.sort((a, b) => (b.last ?? 0) - (a.last ?? 0) || (b.favoriteAt ?? 0) - (a.favoriteAt ?? 0));
}

// Where the book is kept on a person's own computer: one file in the app's
// folder. On the hosted site it is kept with the account (accounts.js).
export function fileBook(file) {
  return {
    read() {
      try {
        const book = JSON.parse(fs.readFileSync(file, "utf8"));
        return book && typeof book.models === "object" && book.models ? book : emptyBook();
      } catch {
        return emptyBook();
      }
    },
    write(book) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(book));
      fs.renameSync(tmp, file);
    },
  };
}

export { emptyBook };
