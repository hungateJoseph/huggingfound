import { AuthError } from "../accounts.js";
import { json, send } from "../http.js";

// Signing in and out on the hosted site, and what an account does to itself.
export function accountRoutes({ accounts, addressOf, hosted, isAdmin, ledger, loginTries, managed, rentalFor, rentals, TOO_MANY_TRIES, triesLeft, wrongTry }) {
  return async function account(req, res, url, ctx) {
    // Signing in and out of the hosted site, and deleting an account.
    if (req.method === "POST" && url.pathname === "/api/auth/google") {
      if (!accounts) return send(res, 503, { error: "Sign-in is not set up on this site." });
      const body = await json(req);
      try {
        const profile = await accounts.verifyGoogle(body.credential);
        // An account someone made on this address with a password, before
        // the address was proven: what it saved is set aside (accounts.js),
        // and a machine it rented is stopped first, since nothing here
        // watches a machine that is set aside.
        const earlier = accounts.unproven(profile.email);
        if (earlier) {
          if (accounts.settings(earlier).RUNPOD_POD_ID) {
            let waiting = true;
            const mine = rentalFor(earlier, () => accounts.settings(earlier), (updates) => (waiting ? accounts.saveSettings(earlier, updates) : {}));
            let timer;
            await Promise.race([mine.stop().catch(() => {}), new Promise((done) => (timer = setTimeout(done, 8000)))]);
            clearTimeout(timer);
            waiting = false;
          }
          rentals.delete(earlier);
        }
        const user = accounts.findOrCreate(profile);
        // A guest who signs in keeps their keys and machine.
        if (ctx.user?.guest) {
          accounts.adopt(ctx.user.id, user.id);
          rentals.delete(ctx.user.id);
          rentals.delete(user.id);
        }
        res.setHeader("Set-Cookie", accounts.cookie(accounts.issue(user.id)));
        return send(res, 200, { ok: true, user: { email: user.email, name: user.name, picture: user.picture, setAside: user.setAside } });
      } catch (err) {
        return send(res, err instanceof AuthError ? err.status : 500, { error: err.message });
      }
    }
    // A visitor enters a key without signing in: a guest is made for them,
    // kept for a while after each use. Signed in or a guest already, the
    // key simply lands in their settings.
    if (req.method === "POST" && url.pathname === "/api/guest") {
      if (!hosted) return send(res, 404, { error: "Not found" });
      const body = await json(req);
      const updates = {};
      for (const [key, pattern, what] of [["RUNPOD_API_KEY", /^[\w-]{20,200}$/, "a RunPod API key"], ["VAST_API_KEY", /^[\w-]{20,200}$/, "a Vast.ai API key"], ["ANTHROPIC_API_KEY", /^sk-ant-[\w-]{20,300}$/, "an Anthropic API key (they start with sk-ant-)"], ["HF_TOKEN", /^[\w-]{20,200}$/, "a Hugging Face token"], ["CIVITAI_TOKEN", /^[\w-]{20,200}$/, "a Civitai API key"]]) {
        if (key in body) {
          const value = String(body[key] ?? "").trim();
          if (!pattern.test(value)) return send(res, 400, { error: `That does not look like ${what}` });
          updates[key] = value;
        }
      }
      if (!Object.keys(updates).length) return send(res, 400, { error: "Nothing to save" });
      let user = ctx.user;
      if (!user) {
        user = accounts.guest();
        res.setHeader("Set-Cookie", accounts.cookie(accounts.issue(user.id)));
      }
      accounts.saveSettings(user.id, updates);
      return send(res, 200, { ok: true, guest: user.guest, expiresAt: user.guest ? accounts.extend(user.id) : null });
    }
    // An account with an email address and a password, and signing in with one.
    // Guesses are slowed (loginTries). Making an account on an address
    // that has one is refused, which tells that it has one: without mail
    // to send there is no other answer, so asking it over and over, to
    // learn who has accounts here, is what is slowed.
    if (req.method === "POST" && (url.pathname === "/api/auth/register" || url.pathname === "/api/auth/login")) {
      if (!accounts) return send(res, 503, { error: "Sign-in is not set up on this site." });
      const body = await json(req);
      const who = addressOf(req);
      const registering = url.pathname === "/api/auth/register";
      const account = String(body.email ?? "").trim().toLowerCase().slice(0, 200);
      const keys = registering ? [[`taken|${who}`, 5]] : [[`at|${who}|${account}`, 10], [`account|${account}`, 30], [`from|${who}`, 60]];
      if (!triesLeft(keys)) return send(res, 429, { error: registering ? "Too many tries; wait a quarter of an hour." : TOO_MANY_TRIES });
      try {
        const user = registering ? accounts.register({ email: body.email, name: body.name, password: body.password }) : accounts.login({ email: body.email, password: body.password });
        if (!registering) loginTries.delete(keys[0][0]);
        if (ctx.user?.guest) {
          accounts.adopt(ctx.user.id, user.id);
          rentals.delete(ctx.user.id);
          rentals.delete(user.id);
        }
        res.setHeader("Set-Cookie", accounts.cookie(accounts.issue(user.id)));
        return send(res, 200, { ok: true, user: { email: user.email, name: user.name, picture: user.picture } });
      } catch (err) {
        if (err instanceof AuthError && err.status === (registering ? 409 : 401)) wrongTry(keys);
        return send(res, err instanceof AuthError ? err.status : 500, { error: err.message });
      }
    }
    // A signed-in person changes their name, or their email with their password.
    if (req.method === "POST" && url.pathname === "/api/account/update") {
      if (!accounts || !ctx.user || ctx.user.guest) return send(res, 401, { error: "Sign in first." });
      const body = await json(req);
      if (["name", "email", "password"].some((k) => body[k] !== undefined && typeof body[k] !== "string")) return send(res, 400, { error: "A name, an email address and a password are text." });
      // Counted by the account, which the asker cannot change.
      const keys = [[`own|${ctx.user.id}`, 10]];
      if (!triesLeft(keys)) return send(res, 429, { error: TOO_MANY_TRIES });
      try {
        const user = accounts.update(ctx.user.id, { name: body.name, email: body.email, password: body.password });
        loginTries.delete(keys[0][0]);
        return send(res, 200, { ok: true, user: { email: user.email, name: user.name, picture: user.picture } });
      } catch (err) {
        if (err instanceof AuthError && err.status === 401) wrongTry(keys);
        return send(res, err instanceof AuthError ? err.status : 500, { error: err.message });
      }
    }
    // What an earlier account on this address had saved, set aside when the
    // address was proven with Google: brought back for that account's
    // password, or thrown away.
    if (req.method === "POST" && url.pathname === "/api/account/set-aside") {
      if (!accounts || !ctx.user || ctx.user.guest) return send(res, 401, { error: "Sign in first." });
      const body = await json(req);
      if (body.discard === true) return send(res, 200, { ok: true, discarded: accounts.dropSetAside(ctx.user.id) });
      if (typeof body.password !== "string") return send(res, 400, { error: "Give the earlier account's password, or discard what it saved." });
      const keys = [[`aside|${ctx.user.id}`, 10]];
      if (!triesLeft(keys)) return send(res, 429, { error: TOO_MANY_TRIES });
      try {
        accounts.restoreSetAside(ctx.user.id, body.password);
        loginTries.delete(keys[0][0]);
        rentals.delete(ctx.user.id);
        return send(res, 200, { ok: true });
      } catch (err) {
        if (err instanceof AuthError && err.status === 401) wrongTry(keys);
        return send(res, err instanceof AuthError ? err.status : 500, { error: err.message });
      }
    }
    // Signing out ends the session here as well as in the browser: a copy of its cookie opens nothing afterwards.
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      if (accounts) {
        accounts.endSession(accounts.tokenFromRequest(req));
        res.setHeader("Set-Cookie", accounts.clearCookie());
      }
      return send(res, 200, { ok: true });
    }
    // For the owner, after a change of host or proxy: the address this
    // request is counted by, beside what the connection and the proxies
    // said, to see that it is the owner's own and not a proxy's.
    if (req.method === "GET" && url.pathname === "/api/admin/address") {
      if (!hosted || !isAdmin(ctx)) return send(res, 404, { error: "Not found" });
      return send(res, 200, { address: addressOf(req), connection: req.socket.remoteAddress ?? null, forwarded: String(req.headers["x-forwarded-for"] ?? "") });
    }
    // Deleting an account deletes the rented machine too, and every key.
    if (req.method === "POST" && url.pathname === "/api/account/delete") {
      if (ctx.rental && ctx.settings().RUNPOD_POD_ID) {
        // A machine rented on credit is the site's to pay for: the account
        // stays until the machine is really gone.
        const onCredit = ctx.settings().RUNPOD_POD_MANAGED === "1";
        try {
          await ctx.rental.remove();
        } catch (err) {
          if (onCredit) return send(res, 502, { error: `The rented machine could not be deleted just now (${err.message}), so the account is kept: try again in a minute.` });
        }
      }
      if (managed && !ctx.user.guest && ledger.validId(ctx.user.id)) managed.leaving(ctx.user);
      rentals.delete(ctx.user.id);
      accounts.remove(ctx.user.id);
      res.setHeader("Set-Cookie", accounts.clearCookie());
      return send(res, 200, { ok: true });
    }
    return false;
  };
}
