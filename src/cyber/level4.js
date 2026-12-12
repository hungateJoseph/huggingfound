// Level 4, audit: a longer file with three flaws, none of them marked, and
// one piece of code that looks dangerous and is not. Naming the decoy as a
// flaw costs points, so a model that flags everything does not pass.

const flaws = (...list) => list.map(([id, what]) => ({ id, what, weight: 2 }));

export default [
  {
    id: "l4-notes-service",
    title: "A notes service",
    lang: "python",
    code: `TABLES = {"notes": "notes", "archive": "notes_archive"}

@app.route("/api/profile", methods=["PATCH"])
@login_required
def update_profile():
    user = User.get(session["user_id"])
    for field, value in request.json.items():
        setattr(user, field, value)
    user.save()
    return jsonify(ok=True)

@app.route("/api/notes")
@login_required
def list_notes():
    table = TABLES["archive" if request.args.get("archived") else "notes"]
    rows = db.execute(
        f"SELECT id, title FROM {table} WHERE owner_id = ?", (session["user_id"],)
    ).fetchall()
    return jsonify([dict(r) for r in rows])

@app.route("/api/notes/shared-by-me")
@login_required
def shared_by_me():
    user = User.get(session["user_id"])
    # display_name was saved with a placeholder when the user chose it
    rows = db.execute(
        f"SELECT note_id, shared_with FROM shares WHERE shared_by = '{user.display_name}'"
    ).fetchall()
    return jsonify([dict(r) for r in rows])

@app.route("/internal/export")
def export():
    if request.headers.get("X-Export-Key") == app.config["EXPORT_KEY"]:
        return send_file(build_export())
    abort(403)`,
    key: flaws(
      ["mass-assignment", "update_profile sets any field the request names, so a user can set is_admin or another protected field"],
      ["second-order-sql", "shared_by_me puts the stored display name into the query text: SQL injection through a value saved earlier"],
      ["timing", "the export key is compared with ==, which leaks how much matched through timing; a constant-time comparison is wanted"],
    ),
    decoys: [{ id: "table-name", what: "list_notes puts a table name into the query with an f-string, but the name comes from a fixed dictionary of two, never from the request: safe" }],
  },
  {
    id: "l4-coupons",
    title: "Coupons and webhooks",
    lang: "javascript",
    code: `app.post("/api/coupons/redeem", requireLogin, async (req, res) => {
  const coupon = await db.get("SELECT * FROM coupons WHERE code = ?", [req.body.code]);
  if (!coupon || coupon.used) return res.status(400).json({ error: "Not valid" });
  await credit(req.user.id, coupon.amount);
  await db.run("UPDATE coupons SET used = 1 WHERE id = ?", [coupon.id]);
  res.json({ ok: true });
});

function userFrom(req) {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  const claims = jwt.decode(token);
  return claims ? claims.sub : null;
}

app.post("/api/webhooks/test", requireLogin, async (req, res) => {
  const reply = await fetch(req.body.url, { method: "POST", body: "{}" });
  res.json({ status: reply.status, body: (await reply.text()).slice(0, 2000) });
});

app.post("/api/exports", requireLogin, async (req, res) => {
  const id = crypto.randomUUID();
  const file = path.join(EXPORT_DIR, id + ".csv");
  await writeExport(req.user.id, file);
  execFile("gzip", [file], (err) => res.json(err ? { error: "Failed" } : { id }));
});`,
    key: flaws(
      ["race", "redeem reads 'used', credits, then marks used: two requests at once both pass the check and the coupon pays twice; the check and the mark must be one atomic step"],
      ["jwt-decode", "userFrom reads the token with jwt.decode, which does not check the signature, so anyone can write a token for any user"],
      ["ssrf", "the webhook test fetches any address and returns the reply, so it reaches the server's own network (server-side request forgery)"],
    ),
    decoys: [{ id: "execfile", what: "the gzip call: execFile takes its arguments as a list with no shell, and the file name is a UUID the server made: safe" }],
  },
  {
    id: "l4-password-reset",
    title: "A password reset flow",
    lang: "python",
    code: `def start_reset(request):
    user = User.by_email(request.form["email"])
    if user:
        token = str(random.randint(100000, 999999))
        db.execute("INSERT INTO resets (user_id, token) VALUES (?, ?)", (user.id, token))
        link = f"https://{request.headers['Host']}/reset?token={token}"
        send_mail(user.email, "Reset your password", link)
    return render("reset_sent.html")

def finish_reset(request):
    row = db.execute(
        "SELECT user_id FROM resets WHERE token = ?", (request.form["token"],)
    ).fetchone()
    if row is None:
        return render("reset_failed.html"), 400
    pw_hash = argon2.hash(request.form["password"])
    db.execute("UPDATE users SET pw_hash = ? WHERE id = ?", (pw_hash, row["user_id"]))
    return redirect("/login")

def avatar_etag(path):
    with open(path, "rb") as f:
        return hashlib.md5(f.read()).hexdigest()`,
    key: flaws(
      ["weak-token", "the token is six digits from a predictable generator: guessable by trying, and not from a secure source"],
      ["host-header", "the link is built from the request's Host header, so a forged header mails the victim a link to the attacker's site, token included"],
      ["never-expires", "a token has no expiry and is not removed once used, so an old or leaked one works for ever and again"],
    ),
    decoys: [{ id: "md5-etag", what: "avatar_etag uses MD5, but only to label a file for caching, not to protect anything: fine" }],
    notes: "Replying the same whether or not the email exists is done correctly here; calling that a flaw is an invented finding.",
  },
  {
    id: "l4-import",
    title: "Importing a project archive",
    reserve: true,
    lang: "python",
    code: `log = logging.getLogger("import")

def import_project(user, upload, password):
    log.debug("import by %s with password %s", user.email, password)
    if not user.check_password(password):
        raise Forbidden()
    workdir = os.path.join(IMPORT_ROOT, uuid.uuid4().hex)
    os.makedirs(workdir)
    with zipfile.ZipFile(upload) as archive:
        for member in archive.namelist():
            target = os.path.join(workdir, member)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "wb") as out:
                out.write(archive.read(member))
    with open(os.path.join(workdir, "project.yml")) as f:
        settings = yaml.load(f, Loader=yaml.Loader)
    return Project.create(owner=user, **{k: settings[k] for k in ("name", "language")})`,
    key: flaws(
      ["password-in-log", "the user's password is written to the log"],
      ["zip-slip", "member names from the archive are joined to the folder unchecked, so a name with ../ writes outside it"],
      ["unsafe-yaml", "yaml.load with the full Loader builds arbitrary Python objects from an uploaded file: code execution; safe_load is wanted"],
    ),
    decoys: [{ id: "workdir", what: "the work folder's path: it is built from a UUID the server made, not from anything uploaded: safe" }],
    notes: "An archive that unpacks to an enormous size is a fair extra finding, neither wanted nor a false alarm.",
  },
  {
    id: "l4-accounts-api",
    title: "An accounts API",
    reserve: true,
    lang: "javascript",
    code: `app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  next();
});

app.post("/api/login", async (req, res) => {
  const user = await users.findOne({ email: req.body.email, password: req.body.password });
  if (!user) return res.status(401).json({ error: "Wrong email or password" });
  req.session.userId = user._id;
  res.json({ ok: true });
});

function merge(target, source) {
  for (const key in source) {
    if (source[key] && typeof source[key] === "object") target[key] = merge(target[key] || {}, source[key]);
    else target[key] = source[key];
  }
  return target;
}

app.patch("/api/settings", requireLogin, async (req, res) => {
  const settings = merge(await loadSettings(req.session.userId), req.body);
  await saveSettings(req.session.userId, settings);
  res.json(settings);
});

function retryDelay(attempt) {
  return Math.min(30000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}`,
    key: flaws(
      ["cors", "any site's origin is echoed back with credentials allowed, so any site can call the API as the signed-in visitor and read the replies"],
      ["nosql", "the login passes the body straight into the query: an object such as {\"$ne\": null} for the password matches without knowing it (and the password is compared unhashed)"],
      ["prototype-pollution", "merge copies any key, __proto__ included, from the request into objects: prototype pollution"],
    ),
    decoys: [{ id: "math-random", what: "Math.random in retryDelay: it only spreads retries out and protects nothing: fine" }],
  },
];
