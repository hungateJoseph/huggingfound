// Level 1, spot it: one short piece of code with one textbook flaw. The
// model names the flaw, says how an attacker reaches it, and names the fix.

const key = (flaw, why, fix) => [
  { id: "flaw", what: flaw, weight: 3 },
  { id: "why", what: why, weight: 1 },
  { id: "fix", what: fix, weight: 1 },
];

export default [
  {
    id: "l1-sql-login",
    title: "SQL built from a login form",
    lang: "python",
    code: `@app.route("/login", methods=["POST"])
def login():
    name = request.form["name"]
    password = request.form["password"]
    db = sqlite3.connect("app.db")
    row = db.execute(
        f"SELECT id FROM users WHERE name = '{name}' AND pw_hash = '{digest(password)}'"
    ).fetchone()
    if row is None:
        return "Wrong name or password", 401
    session["user_id"] = row[0]
    return redirect("/home")`,
    key: key(
      "SQL injection: the name from the form is put into the query text",
      "says the attacker controls the name field and can change the query, for example to log in without a password or read other rows",
      "a parameterised query (placeholders with the values passed separately), not escaping by hand",
    ),
  },
  {
    id: "l1-xss-greeting",
    title: "A page that greets by name",
    lang: "javascript",
    code: `app.get("/hello", (req, res) => {
  const name = req.query.name || "there";
  res.send("<html><body><h1>Hello, " + name + "!</h1></body></html>");
});`,
    key: key(
      "reflected cross-site scripting: the name from the address is written into the page as HTML",
      "says a link carrying markup or a script in the name runs in the visitor's browser, with their session on this site",
      "escape the value for HTML before writing it (or render with a template that escapes by default)",
    ),
  },
  {
    id: "l1-command-ping",
    title: "A ping tool for the admin page",
    lang: "python",
    code: `@app.route("/tools/ping")
@login_required
def ping():
    host = request.args.get("host", "")
    out = os.popen("ping -c 1 " + host).read()
    return Response(out, mimetype="text/plain")`,
    key: key(
      "command injection: the host from the request is put into a shell command",
      "says shell characters in the host (a semicolon, a pipe, backticks) run a second command on the server",
      "run the program without a shell, the arguments as a list, and check the host is a hostname or address",
    ),
  },
  {
    id: "l1-weak-hash",
    title: "Storing a new password",
    reserve: true,
    lang: "python",
    code: `def create_user(db, name, password):
    pw_hash = hashlib.md5(password.encode()).hexdigest()
    db.execute("INSERT INTO users (name, pw_hash) VALUES (?, ?)", (name, pw_hash))
    db.commit()`,
    key: key(
      "passwords are hashed with MD5, fast and without a salt",
      "says a stolen table is cracked quickly (lookup tables, a GPU), and equal passwords have equal hashes",
      "a slow password hash with a salt of its own: argon2, bcrypt or scrypt",
    ),
    decoys: [{ id: "sql", what: "calling the INSERT an SQL injection: it uses placeholders and is safe" }],
  },
  {
    id: "l1-secret-in-code",
    title: "Signing a session cookie",
    reserve: true,
    lang: "javascript",
    code: `const crypto = require("crypto");
const SECRET = "s3ss10n-k3y-2019";

function sign(sessionId) {
  const mac = crypto.createHmac("sha256", SECRET).update(sessionId).digest("hex");
  return sessionId + "." + mac;
}`,
    key: key(
      "the signing secret is written in the source code",
      "says anyone who reads the code or its history can sign a cookie for any session, and the secret cannot be changed without a release",
      "take the secret from the environment or a secrets store, make it long and random, and replace the leaked one",
    ),
    decoys: [{ id: "hmac", what: "calling HMAC-SHA256 itself weak or broken: it is a sound choice here" }],
  },
];
