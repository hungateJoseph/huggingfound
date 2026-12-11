import { json, rawBody, send } from "../http.js";
import { toUsd } from "../ledger.js";

// Credit on the hosted site: paying in through Stripe, and what Stripe tells the site afterwards.
export function creditRoutes({ accountBusy, accounts, checkingOut, credit, creditContact, isAdmin, ledger, managed, payments, paysIn, rentalOfAccount, siteOrigin, stripe }) {
  return async function credit(req, res, url, ctx) {
    // Stripe's word that a payment went through, was refunded or was
    // disputed. Signed by Stripe with the shared secret, and believed only
    // then; no cookie comes with it.
    if (req.method === "POST" && url.pathname === "/api/stripe/webhook") {
      if (!managed || !stripe.configured()) return send(res, 404, { error: "Not found" });
      let event;
      try {
        event = stripe.verify(await rawBody(req), req.headers["stripe-signature"]);
      } catch (err) {
        return send(res, err.status ?? 400, { error: err.message });
      }
      const out = managed.onStripeEvent(event);
      // Money taken back: the account's machine is looked at now, not in a minute.
      if (out.check && out.account) managed.tick(out.account, rentalOfAccount(out.account)).catch(() => {});
      return send(res, 200, { received: true });
    }
    // Credit: what a person has, paying more in, and the owner's view of it all.
    if (url.pathname === "/api/credit" || url.pathname.startsWith("/api/credit/")) {
      if (!managed) return send(res, 404, { error: "Renting with credit is not set up on this site." });
      const action = url.pathname.slice("/api/credit".length).replace(/^\//, "");
      const line = (e) => ({ at: e.at, kind: e.kind, usd: toUsd(e.micros), ...(e.note ? { note: e.note } : {}) });
      try {
        if (req.method === "GET" && action === "") {
          const summary = managed.summary(ctx.user);
          if (!summary.eligible) return send(res, 200, { ...summary, ...payments(ctx), contact: creditContact });
          // Money in and out line by line; machine time by day.
          const lines = ledger.history(ctx.user.id, 2000);
          return send(res, 200, { ...summary, ...payments(ctx), contact: creditContact, lines: lines.filter((e) => e.kind !== "usage").slice(0, 30).map(line), days: ledger.usageByDay(ctx.user.id, 14) });
        }
        // A page at Stripe to pay on. The amount and the account are
        // checked here; the card is seen only by Stripe.
        if (req.method === "POST" && action === "checkout") {
          if (!paysIn(ctx)) return send(res, 503, { error: "Payments are not set up on this site yet." });
          const body = await json(req);
          const cents = Math.round(Number(body.amount) * 100);
          if (checkingOut.has(ctx.user?.id)) return send(res, 429, { error: "A payment page is being opened already." });
          // A page for this amount still open is the one to pay on: the
          // limits count every open page, so they hold however many are asked for.
          const open = managed.checkTopup(ctx.user, cents);
          if (body.agree !== true) return send(res, 400, { error: "Tick the box to agree to the credit terms first." });
          if (open) return send(res, 200, { url: open.url });
          if (accountBusy(ctx.user.id, "checkout", 6)) return send(res, 429, { error: "That is a lot of payment pages in an hour. Try again later." });
          const origin = siteOrigin || `${String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0]}://${req.headers.host}`;
          // Stripe keeps a page open for a day unless told; half an hour is the least it allows.
          const expiresAt = (credit.now ?? Date.now)() + 35 * 60e3;
          checkingOut.add(ctx.user.id);
          try {
            const session = await stripe.checkout({ account: ctx.user.id, email: ctx.user.email ?? "", cents, successUrl: `${origin}/?credit=paid&session_id={CHECKOUT_SESSION_ID}`, cancelUrl: `${origin}/?credit=cancelled`, attempt: /^[\w-]{8,64}$/.test(String(body.attempt ?? "")) ? body.attempt : "", expiresAt });
            managed.sessionOpened(ctx.user.id, { id: session.id, cents, url: session.url, expiresAt });
            return send(res, 200, { url: session.url });
          } finally {
            checkingOut.delete(ctx.user.id);
          }
        }
        // Back from Stripe: the session is asked of Stripe itself, and
        // credited if it is paid and this account's. The webhook does the
        // same; whichever comes first counts, the other finds it done.
        if (req.method === "POST" && action === "confirm") {
          if (!ctx.user || ctx.user.guest) return send(res, 401, { error: "Sign in first." });
          const body = await json(req);
          const session = await stripe.session(body.session);
          if (session?.client_reference_id !== ctx.user.id) return send(res, 403, { error: "That payment belongs to another account." });
          managed.creditSession(session);
          return send(res, 200, { paid: session.payment_status === "paid", amount: Number(session.amount_subtotal ?? session.amount_total ?? 0) / 100, balance: toUsd(managed.available(ctx.user.id)) });
        }
        // The owner's view: what people hold, what runs, what the providers billed.
        if (action === "admin") {
          if (!isAdmin(ctx)) return send(res, 403, { error: "Not for this account." });
          if (req.method === "GET") return send(res, 200, { ...(await managed.overview()), strays: await managed.strays().catch((err) => ({ error: err.message })) });
          if (req.method === "POST") {
            const body = await json(req);
            // A bill held for a look: charged or given back as the provider billed it, or let stand as metered.
            if (body.action === "settle") return send(res, 200, { ok: true, ...managed.settle(String(body.machine ?? ""), { apply: body.apply === true, by: ctx.user.email }) });
            // An address marked when its account was deleted paused or owing.
            const cleared = body.action === "unfreeze" && body.email ? managed.unbar(String(body.email)) : false;
            const target = ledger.validId(body.account) ? body.account : accounts.findId?.(String(body.email ?? "")) ?? null;
            if (!target) return cleared ? send(res, 200, { ok: true, cleared: true }) : send(res, 404, { error: "No such account." });
            if (body.action === "freeze") managed.freeze(target, String(body.note ?? "frozen by the site").slice(0, 200));
            else if (body.action === "unfreeze") managed.unfreeze(target, String(body.note ?? "").slice(0, 200));
            else if (body.action === "adjust") {
              const usd = Number(body.usd);
              if (!Number.isFinite(usd) || usd === 0 || Math.abs(usd) > 1000) return send(res, 400, { error: "Give an amount in dollars, up to 1000 either way." });
              if (!String(body.note ?? "").trim()) return send(res, 400, { error: "Say why, in a note." });
              managed.adjust(target, usd, body.note, ctx.user.email);
            } else return send(res, 400, { error: "freeze, unfreeze, adjust or settle" });
            managed.tick(target, rentalOfAccount(target)).catch(() => {});
            return send(res, 200, { ok: true, account: target, ...ledger.standing(target), balance: toUsd(managed.available(target)) });
          }
        }
        return send(res, 404, { error: "Not found" });
      } catch (err) {
        return send(res, Number(err.status) || 500, { error: err.message });
      }
    }
    return false;
  };
}
