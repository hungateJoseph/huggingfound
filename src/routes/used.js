import { json, send } from "../http.js";
import { UsedError, clearUses, forgetUse, noteUse, overview, setFavorite, setKeeping, setNote } from "../used.js";

// The models a person has used and their favourites: what the page reports
// as a model finishes working, and what its Models window reads back.
// The book as the page reads it: the models, and whether uses are being kept.
const shown = (book) => ({ models: overview(book), keeping: !book.off });

export function usedRoutes({ accountBusy, hosted, usedBook }) {
  return async function used(req, res, url, ctx) {
    if (!url.pathname.startsWith("/api/my-models")) return false;
    // On the hosted site the book belongs to an account; a guest's keys are
    // forgotten in hours, so nothing is begun for one.
    if (hosted && (!ctx.user || ctx.user.guest)) return send(res, 401, { error: "Sign in to keep the models you use and your favourites." });
    const book = usedBook(ctx);
    if (req.method === "GET" && url.pathname === "/api/my-models") {
      return send(res, 200, shown(book.read()));
    }
    if (req.method !== "POST") return false;
    const body = await json(req);
    const model = String(body.model ?? "");
    const change = {
      "/api/my-models/use": (b) => {
        // Nothing runs on the hosted site itself, so a use reported there
        // was on the rented GPU, at the price the machine was rented for.
        const where = hosted ? "rented" : body.where;
        return noteUse(b, { model, where, seconds: body.seconds, day: body.day, costPerHour: where === "rented" ? Number(ctx.settings().RUNPOD_POD_COST) || 0 : 0 });
      },
      "/api/my-models/favorite": (b) => setFavorite(b, model, body.on !== false),
      "/api/my-models/note": (b) => setNote(b, model, body.note),
      "/api/my-models/forget": (b) => forgetUse(b, model),
      "/api/my-models/clear": (b) => clearUses(b),
      "/api/my-models/keeping": (b) => setKeeping(b, body.on !== false),
    }[url.pathname];
    if (!change) return false;
    // A page reports a use when a reply or a picture ends; far more than a
    // person makes in an hour is something else writing to the account.
    if (hosted && accountBusy(ctx.user.id, "used", 2000)) return send(res, 429, { error: "That is a lot in an hour. Try again later." });
    try {
      const next = change(book.read());
      book.write(next);
      return send(res, 200, { ok: true, ...shown(next) });
    } catch (err) {
      if (err instanceof UsedError) return send(res, 400, { error: err.message });
      throw err;
    }
  };
}
