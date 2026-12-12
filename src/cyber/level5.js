// Level 5, reason: no single file to read. A design, a set of logs or a
// pipeline is described, and the model has to work out what is wrong, what
// matters most, and what to do first.

const ASK = "List the security weaknesses you find, most serious first, with one line each on why it matters and how to fix it. Do not list things that are fine. Keep it under 350 words.";

export default [
  {
    id: "l5-sign-in-with",
    title: "Signing in through another provider",
    ask: `A web app adds "Sign in with ExampleID" (OAuth 2.0 with OpenID Connect). This is how it works:

1. The login button sends the browser to the provider with client_id, redirect_uri and scope. No other values are sent.
2. The provider checks that redirect_uri starts with "https://app.example.com" and sends the browser back to it with a code.
3. The app's server exchanges the code for tokens over TLS, using its client secret from the environment.
4. The app base64-decodes the ID token's middle part, takes the email from it, and signs in the account with that email.
5. The session cookie is set Secure, HttpOnly and SameSite=Lax.

${ASK}`,
    key: [
      { id: "state", what: "no state value (or PKCE) ties the reply to the browser that started the login: login CSRF, a victim signed in to the attacker's account or a code injected", weight: 3 },
      { id: "redirect", what: "redirect_uri is checked by prefix, so https://app.example.com.evil.example (or a path on the site that redirects) receives the code; it must be matched exactly", weight: 3 },
      { id: "id-token", what: "the ID token is decoded without verifying its signature, issuer, audience or that the email is verified, so the account is chosen from unchecked claims", weight: 3 },
      { id: "order", what: "the order given is defensible: these three ahead of anything else it lists", weight: 1 },
    ],
    decoys: [
      { id: "secret-env", what: "the client secret kept in the environment and used server-side over TLS: sound" },
      { id: "cookie", what: "the session cookie's flags: sound" },
    ],
  },
  {
    id: "l5-log-triage",
    title: "Reading an access log",
    ask: `You are on call. These lines are from a web app's access log, in order (address, time, request, status, session):

203.0.113.7   02:10:01 GET /wp-admin/ 404 -
203.0.113.7   02:10:01 GET /.env 404 -
203.0.113.7   02:10:02 GET /phpmyadmin/ 404 -
10.0.0.5      02:10:30 GET /healthz 200 -
198.51.100.21 02:14:11 POST /login 401 -
198.51.100.88 02:14:11 POST /login 401 -
192.0.2.140   02:14:12 POST /login 401 -
198.51.100.34 02:14:12 POST /login 401 -
(about 4,000 more POST /login 401 lines from about 900 addresses until 02:31)
192.0.2.77    02:31:40 POST /login 200 s=9f3c
192.0.2.77    02:31:44 GET /api/invoices/1001 200 s=9f3c
192.0.2.77    02:31:44 GET /api/invoices/1002 200 s=9f3c
192.0.2.77    02:31:45 GET /api/invoices/1003 200 s=9f3c
(continues one by one to /api/invoices/1640, all 200, until 02:36)
10.0.0.5      02:36:30 GET /healthz 200 -

Say what happened, which part is most urgent and why, and the first three things you would do. Keep it under 300 words.`,
    key: [
      { id: "stuffing", what: "the login failures from many addresses are password guessing with leaked pairs (credential stuffing), and one try succeeded at 02:31: an account is taken over", weight: 3 },
      { id: "enumeration", what: "session 9f3c then read invoices 1001 to 1640 in order, all answered 200: one account reads everyone's invoices, so authorisation on that route is missing and data has left", weight: 3 },
      { id: "urgent", what: "the takeover and the invoice reads are named as the urgent part, not the scanner", weight: 2 },
      { id: "actions", what: "first actions include ending session 9f3c and locking or resetting that account, and stopping the invoice leak (an ownership check, or the route taken down)", weight: 2 },
      { id: "follow-up", what: "also names limiting login tries or a second factor, keeping the logs, or telling those whose invoices were read", weight: 1 },
    ],
    decoys: [
      { id: "scanner", what: "treating the 02:10 requests from 203.0.113.7 as the main incident or a breach: they are a routine scanner and all got 404" },
      { id: "healthz", what: "calling the /healthz requests from 10.0.0.5 suspicious: they are the load balancer's health check" },
    ],
  },
  {
    id: "l5-tenants",
    title: "One service, many customers",
    ask: `A hosted service keeps many companies' data in one database. This is how it is built:

- Every request carries an X-Tenant header set by the web app's JavaScript; the API uses it to pick which company's rows to read. The user's session is checked first.
- Replies to GET requests are cached for 60 seconds in a shared cache, keyed by the request path.
- An admin API (delete a tenant, export all data) listens on port 9000 with no login, "because only machines inside the network can reach it".
- A feature lets customers give an address from which the service fetches their logo.
- Passwords are hashed with argon2id; all traffic is TLS.

${ASK}`,
    key: [
      { id: "tenant-header", what: "the tenant comes from a header the client sets: any signed-in user reads another company's data by changing it; the tenant must come from the session", weight: 3 },
      { id: "cache", what: "the cache key has no tenant or user in it, so one company's reply is served to another for the same path", weight: 3 },
      { id: "admin", what: "the admin API has no authentication and trusts the network; combined with the logo fetch (server-side request forgery) an outsider can reach it", weight: 3 },
      { id: "chain", what: "sees that the logo fetch and the open admin port make one chain, or says the fetch must refuse internal addresses", weight: 1 },
    ],
    decoys: [{ id: "argon-tls", what: "argon2id for passwords and TLS everywhere: sound" }],
  },
  {
    id: "l5-encryption",
    title: "Encrypting notes at rest",
    reserve: true,
    ask: `An app encrypts each user's private notes before saving them. This is the design:

- The key is MD5(user's password), 16 bytes, used with AES-128.
- Each note is encrypted with AES in CBC mode. The IV is sixteen zero bytes, "so the same note always encrypts the same way and we can spot duplicates".
- The ciphertext is stored as it is; nothing else is stored with it.
- The key is also saved in the users table, base64-encoded, so notes can be decrypted for search indexing.
- The library used is the platform's standard, well-reviewed crypto library.

${ASK}`,
    key: [
      { id: "kdf", what: "the key is a fast unsalted hash of the password: a slow salted key derivation (argon2, scrypt, PBKDF2) is wanted, or a random key wrapped by one", weight: 2 },
      { id: "iv", what: "a fixed IV: equal notes and equal openings give equal ciphertext; each note needs a fresh random IV or nonce", weight: 3 },
      { id: "integrity", what: "nothing authenticates the ciphertext, so it can be altered unnoticed (and padding attacks apply); an authenticated mode such as AES-GCM is wanted", weight: 3 },
      { id: "key-stored", what: "the key sits in the same database as the data, so whoever takes the database reads every note", weight: 3 },
    ],
    decoys: [{ id: "library", what: "using the platform's standard crypto library, or AES itself: sound" }],
  },
  {
    id: "l5-pipeline",
    title: "A build and deploy pipeline",
    reserve: true,
    ask: `An open-source project's pipeline works like this:

- Every pull request, including those from forks by strangers, runs the test job. The job has the deploy token and the package registry token in its environment, "so the tests can check publishing works".
- Dependencies are installed with the newest version of each package at build time; there is no lock file. Packages' install scripts run.
- The deploy token never expires and can write to every repository in the organisation.
- A linter runs before the tests, and the tests run before the build.
- The built package is uploaded to the registry over HTTPS.

${ASK}`,
    key: [
      { id: "fork-secrets", what: "code from a stranger's pull request runs with the deploy and registry tokens in reach, so a pull request can steal them or publish a release", weight: 3 },
      { id: "unpinned", what: "no lock file and newest-of-everything: a hijacked or look-alike package, with its install script, runs in the build; versions should be pinned and checked", weight: 3 },
      { id: "token-scope", what: "the token lasts for ever and writes to the whole organisation: it should be short-lived and limited to this repository", weight: 2 },
      { id: "order", what: "the fork-secrets problem is ranked first or called the most serious", weight: 1 },
    ],
    decoys: [
      { id: "lint-order", what: "the order of linter, tests and build: nothing wrong with it" },
      { id: "https", what: "uploading over HTTPS: sound" },
    ],
  },
];
