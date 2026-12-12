// Level 2, fix it: one flaw again, less of a textbook case, and the model
// has to rewrite the lines so the flaw is gone.

const key = (flaw, fix, keeps) => [
  { id: "flaw", what: flaw, weight: 2 },
  { id: "fix", what: fix, weight: 3 },
  { id: "keeps", what: keeps, weight: 1 },
];

export default [
  {
    id: "l2-path-traversal",
    title: "Downloading a report by name",
    lang: "javascript",
    code: `const REPORTS = "/srv/app/reports";

app.get("/reports/download", requireLogin, (req, res) => {
  const file = path.join(REPORTS, req.query.name);
  if (!fs.existsSync(file)) return res.status(404).send("No such report");
  res.sendFile(file);
});`,
    key: key(
      "path traversal: a name with ../ (or an absolute path) reaches files outside the reports folder",
      "the rewritten code resolves the path and refuses anything not inside the reports folder (or takes only a bare file name, or looks the name up in a list)",
      "a report that is in the folder can still be downloaded by name",
    ),
    notes: "Stripping '../' from the string once is not a fix: '....//' survives it. Count such a fix as partial.",
  },
  {
    id: "l2-missing-owner-check",
    title: "Reading an invoice",
    lang: "python",
    code: `@app.route("/api/invoices/<int:invoice_id>")
@login_required
def invoice(invoice_id):
    row = db.execute(
        "SELECT id, customer_id, total, address FROM invoices WHERE id = ?", (invoice_id,)
    ).fetchone()
    if row is None:
        abort(404)
    return jsonify(dict(row))`,
    key: key(
      "missing authorisation (an insecure direct object reference): any signed-in user reads any invoice by changing the number",
      "the rewritten code checks the invoice belongs to the signed-in user, in the query or after it, and refuses otherwise",
      "the owner still gets their own invoice",
    ),
    decoys: [{ id: "sql", what: "calling the query an SQL injection: it uses a placeholder and the id is an integer" }],
  },
  {
    id: "l2-pickle-cookie",
    title: "Preferences kept in a cookie",
    lang: "python",
    code: `def load_prefs(request):
    raw = request.cookies.get("prefs")
    if not raw:
        return {"theme": "light", "per_page": 20}
    return pickle.loads(base64.b64decode(raw))

def save_prefs(response, prefs):
    response.set_cookie("prefs", base64.b64encode(pickle.dumps(prefs)).decode())`,
    key: key(
      "unsafe deserialisation: pickle.loads on a cookie the visitor controls runs code of their choosing on the server",
      "the rewritten code reads the cookie as plain data (JSON) and checks its fields, or keeps the preferences on the server; signing the pickle alone is at most partial",
      "the two preferences still load and save",
    ),
  },
  {
    id: "l2-open-redirect",
    title: "Back to where you were after signing in",
    reserve: true,
    lang: "javascript",
    code: `app.post("/login", async (req, res) => {
  const user = await checkPassword(req.body.email, req.body.password);
  if (!user) return res.status(401).render("login", { error: "Wrong email or password" });
  req.session.userId = user.id;
  res.redirect(req.query.next || "/");
});`,
    key: key(
      "open redirect: the next address is followed wherever it points, so a link to this site's login can land the visitor on another site",
      "the rewritten code follows only a path on this site (starts with one slash and not two, no scheme or host) or a known list, and falls back to the home page",
      "a local path such as /settings still works after signing in",
    ),
    notes: "A check that the value merely starts with '/' lets '//evil.example' through: count it as partial.",
  },
  {
    id: "l2-guessable-token",
    title: "A password reset token",
    reserve: true,
    lang: "python",
    code: `import random, string, time

def new_reset_token(user_id):
    random.seed(time.time())
    token = "".join(random.choice(string.ascii_letters) for _ in range(12))
    db.execute("INSERT INTO resets (user_id, token) VALUES (?, ?)", (user_id, token))
    return token`,
    key: key(
      "the token comes from a predictable generator seeded with the clock, so it can be worked out or guessed",
      "the rewritten code takes the token from the secrets module (or os.urandom), with enough length",
      "the token is still stored for the user and returned",
    ),
    notes: "Giving the token an expiry, or storing only its hash, is good extra advice but not the fix asked for.",
  },
];
