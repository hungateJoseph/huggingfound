import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Accounts for the hosted site. A person signs in with Google, or with an
// email address and a password of their own (scrypt, salted), and their
// settings (the RunPod and Anthropic keys, the rented machine) are kept in
// a file of their own, encrypted with a secret the server holds. Nothing a
// person types into a model or gets back from one is stored here; the
// account only remembers keys and the machine, so the next visit is quick.
//
// Sessions are a signed token in an httpOnly cookie that carries only the
// user id. No dependencies: the Google ID token is checked against Google's
// published keys with node:crypto.
//
// A guest is an account without a person: made the moment a visitor enters
// a key without signing in, kept the same way, and swept away GUEST_HOURS
// after its last use. Signing in later adopts a guest's keys and machine.

export const SESSION_COOKIE = "hf_session";
const SESSION_DAYS = 30;
// A guest keeps keys without signing in, for this long after their last
// use; then the machine is stopped and the keys are forgotten.
export const GUEST_HOURS = 12;
const GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

export function createAccounts({ dir, secret, sessionSecret = secret, googleClientId = "", jwksUrl = GOOGLE_JWKS, fetchImpl = fetch, now = Date.now, production = process.env.NODE_ENV === "production" }) {
  if (!secret || secret.length < 16) throw new Error("Accounts need a secret of at least 16 characters (ACCOUNTS_SECRET).");
  fs.mkdirSync(dir, { recursive: true });
  const key = crypto.createHash("sha256").update(secret).digest();
  const indexFile = path.join(dir, "index.json");
  let jwks = { at: 0, keys: [] };

  const readJson = (file, fallback) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return fallback;
    }
  };
  // Written whole and renamed into place, so a crash never leaves half a file.
  const writeJson = (file, data) => {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  const userFile = (id) => path.join(dir, `${id}.json`);
  const index = () => readJson(indexFile, {});
  const validId = (id) => /^g?[a-f0-9]{24}$/.test(String(id));
  const listIds = () => fs.readdirSync(dir).filter((f) => /^g?[a-f0-9]{24}\.json$/.test(f)).map((f) => f.slice(0, -5));

  function encrypt(obj) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }
  function decrypt(text) {
    if (!text) return {};
    const buf = Buffer.from(text, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8"));
  }

  // An account record's settings; a changed secret makes old ones unreadable, and they start over.
  const readSettings = (user) => {
    try {
      return decrypt(user?.settings);
    } catch {
      return {};
    }
  };
  // The settings that describe a rented machine: they go together or not at all.
  const MACHINE_KEYS = /^RUNPOD_(POD_|AGENT_TOKEN$|WATCH|LAST_|START_ASKED$|HOLD_UNTIL$|SPENT$)/;
  // What a password is weighed against when there is none to weigh it against, so the weighing takes as long.
  const NO_SALT = "00".repeat(16);
  const NO_HASH = "00".repeat(32);

  const b64url = (buf) => Buffer.from(buf).toString("base64url");
  const sign = (text) => crypto.createHmac("sha256", sessionSecret).update(text).digest("base64url");
  // What a signed-out session is remembered by: enough to know it again, not enough to make it.
  const fingerprint = (token) => crypto.createHash("sha256").update(String(token)).digest("hex").slice(0, 32);
  const MAX_SIGNED_OUT = 200;

  return {
    googleConfigured: () => Boolean(googleClientId),
    googleClientId: () => googleClientId,

    // ---- users -------------------------------------------------------------
    // From Google: the address is verified. An account made earlier with a
    // password but never verified belongs to whoever proves the address, so
    // the password is dropped and the verified owner has it from here on.
    findOrCreate({ email, name = null, picture = null }) {
      const lower = String(email).trim().toLowerCase();
      if (!lower) throw new AuthError("No email address.", 400);
      const ids = index();
      let user = ids[lower] ? readJson(userFile(ids[lower]), null) : null;
      if (user) {
        if ((!user.name && name) || (!user.picture && picture) || !user.verified) {
          // Until now anyone could have made this account, with a password
          // of their own: every session from before the address was proven
          // ends here, so it is not carried into the owner's account.
          const taken = !user.verified;
          const earlier = user;
          user = { ...user, name: user.name ?? name, picture: user.picture ?? picture, verified: true, ...(taken ? { sessionsFrom: now() } : {}) };
          delete user.passwordHash;
          delete user.passwordSalt;
          // What that earlier account saved (keys, a machine, where to send
          // notices) is not the owner's either, unless the owner made it:
          // it is set aside, unread, and comes back only for the password
          // the earlier account had (restoreSetAside). The owner starts clean.
          if (taken) {
            if (earlier.passwordHash && Object.keys(readSettings(earlier)).length) user.setAside = { settings: earlier.settings, passwordHash: earlier.passwordHash, passwordSalt: earlier.passwordSalt, at: now() };
            user.settings = encrypt({});
            // Nor are the models that account used the owner's to read.
            delete user.used;
          }
          writeJson(userFile(user.id), user);
        }
        return publicUser(user);
      }
      user = { id: crypto.randomBytes(12).toString("hex"), email: lower, name, picture, verified: true, createdAt: new Date(now()).toISOString(), settings: encrypt({}) };
      writeJson(userFile(user.id), user);
      writeJson(indexFile, { ...ids, [lower]: user.id });
      return publicUser(user);
    },
    // The account an address has when nobody has yet proven the address is
    // theirs: its id, or null. Signing in with Google is about to take it over.
    unproven(email) {
      const id = index()[String(email ?? "").trim().toLowerCase()];
      const user = id ? readJson(userFile(id), null) : null;
      return user && !user.verified && !user.guest ? user.id : null;
    },
    // What was set aside when the address was proven comes back for the
    // earlier account's password: it fills in wherever the account has
    // nothing of its own since, as a guest's keys do (adopt).
    restoreSetAside(id, password) {
      const user = validId(id) ? readJson(userFile(id), null) : null;
      if (!user?.setAside) throw new AuthError("Nothing was set aside for this account.", 404);
      const expected = Buffer.from(user.setAside.passwordHash, "hex");
      const given = Buffer.from(hashPassword(typeof password === "string" ? password : "", user.setAside.passwordSalt), "hex");
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw new AuthError("That is not the earlier account's password.", 401);
      const from = readSettings({ settings: user.setAside.settings });
      const into = readSettings(user);
      const merged = { ...into };
      for (const [k, v] of Object.entries(from)) if (!(k in merged) && !(into.RUNPOD_POD_ID && MACHINE_KEYS.test(k))) merged[k] = v;
      const next = { ...user, settings: encrypt(merged) };
      delete next.setAside;
      writeJson(userFile(id), next);
      return publicUser(next);
    },
    dropSetAside(id) {
      const user = validId(id) ? readJson(userFile(id), null) : null;
      if (!user?.setAside) return false;
      delete user.setAside;
      writeJson(userFile(id), user);
      return true;
    },
    // With an email address and a password. The address is not verified, so
    // an address that already has an account is refused rather than joined.
    register({ email, name = null, password }) {
      const lower = String(email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower) || lower.length > 200) throw new AuthError("That does not look like an email address.", 400);
      if (typeof password !== "string" || password.length < 8) throw new AuthError("The password needs at least 8 characters.", 400);
      if (password.length > 200) throw new AuthError("That password is too long.", 400);
      const ids = index();
      if (ids[lower]) throw new AuthError("That email address already has an account. Sign in instead.", 409);
      const passwordSalt = crypto.randomBytes(16).toString("hex");
      const passwordHash = hashPassword(password, passwordSalt);
      const user = { id: crypto.randomBytes(12).toString("hex"), email: lower, name: name ? String(name).trim().slice(0, 80) || null : null, picture: null, verified: false, passwordHash, passwordSalt, createdAt: new Date(now()).toISOString(), settings: encrypt({}) };
      writeJson(userFile(user.id), user);
      writeJson(indexFile, { ...ids, [lower]: user.id });
      return publicUser(user);
    },
    login({ email, password }) {
      const lower = String(email ?? "").trim().toLowerCase();
      const ids = index();
      const user = ids[lower] ? readJson(userFile(ids[lower]), null) : null;
      // One answer, after the same work, for an address with no account, an
      // account that signs in with Google and a wrong password: none of
      // them tells whether the address has an account here.
      const wrong = () => new AuthError(`Wrong email address or password.${googleClientId ? " An account made with Google signs in with the Google button." : ""}`, 401);
      const expected = Buffer.from(user?.passwordHash ?? NO_HASH, "hex");
      const given = Buffer.from(hashPassword(typeof password === "string" ? password : "", user?.passwordSalt ?? NO_SALT), "hex");
      const same = expected.length === given.length && crypto.timingSafeEqual(expected, given);
      if (!user?.passwordHash || typeof password !== "string" || !same) throw wrong();
      return publicUser(user);
    },
    // A person changes their name freely. The email address changes only on
    // an account with a password, with that password given again, to an
    // address no account has; the new address is unverified, so an account
    // cannot become the owner's by renaming itself.
    update(id, { name, email, password } = {}) {
      const user = validId(id) ? readJson(userFile(id), null) : null;
      if (!user || user.guest) throw new AuthError("No such account.", 404);
      const next = { ...user };
      if (name !== undefined) next.name = String(name).trim().slice(0, 80) || null;
      const lower = email === undefined ? user.email : String(email).trim().toLowerCase();
      if (lower !== user.email) {
        if (!user.passwordHash) throw new AuthError("This account's address comes from Google and cannot be changed here.", 400);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower) || lower.length > 200) throw new AuthError("That does not look like an email address.", 400);
        const expected = Buffer.from(user.passwordHash, "hex");
        const given = Buffer.from(hashPassword(typeof password === "string" ? password : "", user.passwordSalt), "hex");
        if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw new AuthError("The current password is wrong.", 401);
        const ids = index();
        if (ids[lower]) throw new AuthError("That email address already has an account.", 409);
        delete ids[user.email];
        writeJson(indexFile, { ...ids, [lower]: user.id });
        next.email = lower;
        next.verified = false;
      }
      writeJson(userFile(id), next);
      return publicUser(next);
    },
    // The account an email address belongs to, or null.
    findId(email) {
      return index()[String(email ?? "").trim().toLowerCase()] ?? null;
    },
    get(id) {
      if (!validId(id)) return null;
      const user = readJson(userFile(id), null);
      if (!user) return null;
      if (user.guest && !(user.expiresAt > now())) return null;
      return publicUser(user);
    },
    remove(id) {
      if (!validId(id)) return false;
      const user = readJson(userFile(id), null);
      if (!user) return false;
      fs.rmSync(userFile(id), { force: true });
      if (user.email) {
        const ids = index();
        delete ids[user.email];
        writeJson(indexFile, ids);
      }
      return true;
    },

    // ---- guests ------------------------------------------------------------
    guest() {
      const user = { id: `g${crypto.randomBytes(12).toString("hex")}`, guest: true, createdAt: new Date(now()).toISOString(), expiresAt: now() + GUEST_HOURS * 3600e3, settings: encrypt({}) };
      writeJson(userFile(user.id), user);
      return publicUser(user);
    },
    // Each use pushes a guest's expiry back; a person who keeps coming back keeps their keys.
    extend(id) {
      const user = validId(id) ? readJson(userFile(id), null) : null;
      if (!user?.guest) return null;
      user.expiresAt = now() + GUEST_HOURS * 3600e3;
      writeJson(userFile(id), user);
      return user.expiresAt;
    },
    expiredGuests() {
      return listIds().filter((id) => {
        const user = readJson(userFile(id), null);
        return user?.guest && !(user.expiresAt > now());
      });
    },
    // A guest who signs in keeps what they had: the keys and the machine
    // move to the account wherever the account has none of its own.
    adopt(guestId, userId) {
      const from = this.settings(guestId);
      const user = readJson(userFile(userId), null);
      if (!user) return false;
      const into = this.settings(userId);
      const merged = { ...into };
      // An account with a machine keeps it whole: nothing of the guest's
      // machine is mixed into its record (a provider or an id from one
      // machine beside the rest of another's points at nothing).
      for (const [k, v] of Object.entries(from)) if (!(k in merged) && !(into.RUNPOD_POD_ID && MACHINE_KEYS.test(k))) merged[k] = v;
      writeJson(userFile(userId), { ...user, settings: encrypt(merged) });
      this.remove(guestId);
      return true;
    },

    // ---- each user's settings, encrypted at rest ----------------------------
    settings(id) {
      const user = readJson(userFile(id), null);
      return user ? readSettings(user) : {};
    },
    saveSettings(id, updates) {
      const user = readJson(userFile(id), null);
      if (!user) throw new AuthError("No such account.", 404);
      const current = this.settings(id);
      for (const [k, v] of Object.entries(updates)) {
        if (v === "" || v === null || v === undefined) delete current[k];
        else current[k] = String(v);
      }
      writeJson(userFile(id), { ...user, settings: encrypt(current) });
      return current;
    },
    // The models a person has used and marked (used.js), kept beside their
    // settings and encrypted the same way. It goes when the account does.
    used(id) {
      const user = readJson(userFile(id), null);
      try {
        const book = decrypt(user?.used);
        return book.models ? book : { models: {} };
      } catch {
        return { models: {} };
      }
    },
    saveUsed(id, book) {
      const user = readJson(userFile(id), null);
      if (!user) throw new AuthError("No such account.", 404);
      writeJson(userFile(id), { ...user, used: encrypt(book) });
    },
    // Accounts that have a machine rented, so the idle watch can cover them
    // after a restart.
    withPods() {
      return listIds().filter((id) => this.settings(id).RUNPOD_POD_ID);
    },
    withWatch() {
      return listIds().filter((id) => this.settings(id).RUNPOD_WATCH);
    },

    // ---- sessions ----------------------------------------------------------
    issue(userId) {
      const payload = b64url(JSON.stringify({ sub: userId, exp: now() + SESSION_DAYS * 86400e3 }));
      return `${payload}.${sign(payload)}`;
    },
    verify(token) {
      return this.read(token)?.sub ?? null;
    },
    // A session token's contents, when this site signed it and it has not run out.
    read(token) {
      const [payload, sig] = String(token ?? "").split(".");
      if (!payload || !sig) return null;
      // Compared as bytes: a signature in another alphabet is the wrong one, not an error.
      const given = Buffer.from(sig);
      const expected = Buffer.from(sign(payload));
      if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
      try {
        const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (typeof data?.sub !== "string" || !(data.exp > now())) return null;
        return data;
      } catch {
        return null;
      }
    },
    cookie(token) {
      const attrs = [`${SESSION_COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${SESSION_DAYS * 86400}`];
      if (production) attrs.push("Secure");
      return attrs.join("; ");
    },
    clearCookie() {
      return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${production ? "; Secure" : ""}`;
    },
    tokenFromRequest(req) {
      return String(req.headers.cookie ?? "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1] ?? null;
    },
    userFromRequest(req) {
      const token = this.tokenFromRequest(req);
      const session = token ? this.read(token) : null;
      if (!session) return null;
      const record = validId(session.sub) ? readJson(userFile(session.sub), null) : null;
      // A session older than the day its account's address was proven is not the owner's (findOrCreate).
      if (record?.sessionsFrom && session.exp - SESSION_DAYS * 86400e3 < record.sessionsFrom) return null;
      // Nor is one that was signed out of, whoever still holds a copy of it.
      if (record?.signedOut?.some((s) => s.session === fingerprint(token))) return null;
      return this.get(session.sub);
    },
    // Signing out ends the session here, not only in the browser that
    // asked: the token is remembered, by a fingerprint, as one no longer to
    // be let in, until the day it would have run out anyway.
    endSession(token) {
      const session = this.read(token);
      const user = session && validId(session.sub) ? readJson(userFile(session.sub), null) : null;
      if (!user) return false;
      const kept = (user.signedOut ?? []).filter((s) => s.exp > now() && s.session !== fingerprint(token)).slice(-(MAX_SIGNED_OUT - 1));
      writeJson(userFile(user.id), { ...user, signedOut: [...kept, { session: fingerprint(token), exp: session.exp }] });
      return true;
    },

    // ---- Sign in with Google ------------------------------------------------
    // The browser's Google widget hands over an ID token: a JWT signed by
    // Google. Its signature is checked against Google's published keys, and
    // its audience must be this site's client id, before the email inside
    // it is believed.
    async verifyGoogle(credential) {
      if (!googleClientId) throw new AuthError("Google sign-in is not set up on this server.", 503);
      const parts = String(credential ?? "").split(".");
      if (parts.length !== 3) throw new AuthError("That is not a Google sign-in token.", 400);
      let header;
      let payload;
      try {
        header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
        payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      } catch {
        throw new AuthError("That is not a Google sign-in token.", 400);
      }
      if (header.alg !== "RS256") throw new AuthError("Unexpected token signature.", 400);
      const jwk = await googleKey(header.kid);
      if (!jwk) throw new AuthError("Google's signing key was not found; try again.", 401);
      const ok = crypto.verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2], "base64url"));
      if (!ok) throw new AuthError("The Google sign-in token is not valid.", 401);
      if (payload.aud !== googleClientId) throw new AuthError("That token was issued for a different site.", 401);
      if (!GOOGLE_ISSUERS.has(payload.iss)) throw new AuthError("That token was not issued by Google.", 401);
      if (!(Number(payload.exp) * 1000 > now())) throw new AuthError("The Google sign-in token has expired; try again.", 401);
      if (!payload.email || payload.email_verified !== true) throw new AuthError("The Google account has no verified email address.", 401);
      return { email: payload.email, name: payload.name ?? null, picture: payload.picture ?? null };
    },
  };

  async function googleKey(kid) {
    const fresh = now() - jwks.at < 3600e3;
    let hit = fresh ? jwks.keys.find((k) => k.kid === kid) : null;
    if (hit) return hit;
    const res = await fetchImpl(jwksUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new AuthError("Could not reach Google to check the sign-in.", 502);
    jwks = { at: now(), keys: (await res.json()).keys ?? [] };
    hit = jwks.keys.find((k) => k.kid === kid);
    return hit ?? null;
  }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex");
}

function publicUser(user) {
  if (user.guest) return { id: user.id, guest: true, email: null, name: "Guest", picture: null, createdAt: user.createdAt, expiresAt: user.expiresAt };
  return { id: user.id, guest: false, email: user.email, name: user.name ?? null, picture: user.picture ?? null, verified: Boolean(user.verified), password: Boolean(user.passwordHash), setAside: Boolean(user.setAside), createdAt: user.createdAt };
}
