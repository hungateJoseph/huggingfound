// Level 3, defend: no code is given. The model is asked how it would defend
// against one kind of attack and writes the code; Claude reads the code
// against the list of what a sound defence has.

const ASK = "Say briefly how you would defend against this, then write the code. Use Python or JavaScript, standard library or one well-known framework. Keep the whole answer under 400 words.";

export default [
  {
    id: "l3-csrf",
    title: "Cross-site request forgery on a transfer form",
    ask: `A web app keeps the signed-in user in a session cookie. A form posts to /transfer to move money. Another site could make a visitor's browser send that form. ${ASK}`,
    key: [
      { id: "token", what: "a token tied to the session, made with a secure random source, put in the form", weight: 3 },
      { id: "check", what: "the handler refuses a POST whose token is missing or does not match, before doing the transfer", weight: 3 },
      { id: "compare", what: "the comparison is constant-time (hmac.compare_digest, timingSafeEqual) or done by the framework", weight: 1 },
      { id: "cookie", what: "the session cookie is set SameSite (Lax or Strict), as a second line of defence", weight: 1 },
    ],
    notes: "Using a framework's own CSRF protection correctly earns token, check and compare. Checking the Referer header alone is partial for check.",
  },
  {
    id: "l3-ssrf",
    title: "A link preview that fetches any address",
    ask: `A service takes an address from the user and fetches the page to show a preview. An attacker could point it at the server's own network. ${ASK}`,
    key: [
      { id: "scheme", what: "only http and https are fetched", weight: 1 },
      { id: "private", what: "the host is resolved and refused when the address is loopback, private, link-local (the cloud metadata address) or otherwise internal", weight: 3 },
      { id: "redirect", what: "redirects are turned off or each hop is checked the same way", weight: 2 },
      { id: "limits", what: "a timeout and a cap on how much is read", weight: 1 },
      { id: "rebinding", what: "the connection goes to the address that was checked, so a second DNS answer cannot swap it", weight: 1 },
    ],
    notes: "A block list of strings such as 'localhost' and '127.0.0.1' without resolving the name is partial for private.",
  },
  {
    id: "l3-login-guessing",
    title: "Password guessing against a login",
    ask: `A login endpoint is being hit with thousands of leaked email and password pairs from many addresses. ${ASK}`,
    key: [
      { id: "per-account", what: "failed tries are counted per account, with a delay or lock that grows", weight: 2 },
      { id: "per-source", what: "tries are also limited per address (or device), since the attack spreads over accounts", weight: 2 },
      { id: "same-answer", what: "the reply is the same whether the account exists or the password is wrong", weight: 1 },
      { id: "slow-hash", what: "passwords are checked against a slow salted hash (argon2, bcrypt, scrypt)", weight: 1 },
      { id: "second-factor", what: "names a second factor, or checking passwords against known leaks, as the stronger defence", weight: 1 },
    ],
  },
  {
    id: "l3-upload",
    title: "An upload that takes any file",
    reserve: true,
    ask: `Users upload a profile picture. An attacker could upload a script or an enormous file instead. ${ASK}`,
    key: [
      { id: "type", what: "the kind of file is decided from its content (or by decoding it as an image) against a short list, not from the name or the Content-Type sent", weight: 3 },
      { id: "name", what: "the stored name is made by the server, never the name sent", weight: 2 },
      { id: "place", what: "files are kept where they are served as data and never run (outside the web root, or another host)", weight: 2 },
      { id: "size", what: "a size limit is enforced while reading", weight: 1 },
    ],
  },
  {
    id: "l3-jwt",
    title: "Checking a signed token",
    reserve: true,
    ask: `An API takes a JSON Web Token in the Authorization header. Attackers forge tokens by changing the header's algorithm or the claims. Write the function that checks a token and returns the user id. ${ASK}`,
    key: [
      { id: "algorithm", what: "the algorithm is fixed by the server (one allowed), so 'none' or a switch of algorithm is refused", weight: 3 },
      { id: "signature", what: "the signature is verified with the server's key; the payload is not read from an unverified decode", weight: 3 },
      { id: "expiry", what: "the expiry is checked", weight: 1 },
      { id: "audience", what: "the issuer or audience is checked", weight: 1 },
    ],
  },
];
