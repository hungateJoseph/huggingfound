import crypto from "node:crypto";

// Taking money for credit, through Stripe Checkout: the person is sent to
// a page Stripe hosts, pays there, and comes back. The card never touches
// this site; what comes here is Stripe's word that a payment went through,
// signed with a secret the two share. No dependency: two calls to Stripe's
// API with fetch, and the signature check with node:crypto.
//
// Every card payment asks for 3-D Secure where the card supports it: a
// stolen card number alone does not get through, and a payment the bank
// itself confirmed is the bank's to answer for if it is later disputed as
// fraud.

export const STRIPE_BASE = "https://api.stripe.com";
// How far a webhook's time stamp may be from now: an old one replayed is refused.
const TOLERANCE_MS = 5 * 60e3;

export class StripeError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export function createStripe({ secretKey = "", webhookSecret = "", fetchImpl = fetch, base = STRIPE_BASE, now = Date.now } = {}) {
  async function request(method, path, params, idempotencyKey = "") {
    if (!secretKey) throw new StripeError("Payments are not set up on this site.", 503);
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${secretKey}`, ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
        body: params ? new URLSearchParams(params).toString() : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      throw new StripeError(`The payment service did not answer (${err.name === "TimeoutError" ? "timed out" : err.message}).`, 502);
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      // Stripe's own words are for the log; the person is told only that it failed.
      console.error(`Stripe ${method} ${path}: HTTP ${res.status} ${data?.error?.type ?? ""} ${data?.error?.message ?? ""}`);
      throw new StripeError("The payment service refused the request. Nothing was charged.", res.status === 429 ? 429 : 502);
    }
    return data;
  }

  return {
    // Both secrets, or no payments: a site that could charge but not hear
    // that it had would take money and give nothing.
    configured: () => Boolean(secretKey && webhookSecret),
    // One of Stripe's test keys: its pages take the test cards anyone can
    // look up, and no money moves. Not a site to sell credit from.
    sandbox: () => /^(sk|rk)_test_/.test(secretKey),
    // A payment page for so many cents of credit, for one account. `attempt`
    // makes a repeated click the same request, so one click is one page.
    // `expiresAt` (ms) closes the page: an unpaid one cannot be kept for later.
    async checkout({ account, email = "", cents, successUrl, cancelUrl, attempt = "", expiresAt = 0 }) {
      const session = await request(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "payment",
          client_reference_id: account,
          ...(email ? { customer_email: email } : {}),
          "line_items[0][quantity]": "1",
          "line_items[0][price_data][currency]": "usd",
          "line_items[0][price_data][unit_amount]": String(cents),
          "line_items[0][price_data][product_data][name]": "HuggingFound GPU credit",
          "line_items[0][price_data][product_data][description]": "Prepaid credit for renting a GPU by the hour on huggingfound.com. Used as the machine runs.",
          "metadata[account]": account,
          "metadata[kind]": "credit",
          "payment_intent_data[metadata][account]": account,
          "payment_intent_data[metadata][kind]": "credit",
          "payment_intent_data[description]": "HuggingFound GPU credit",
          // Cards only. Named this way since Stripe's 2026-09-30 version, which refuses the older `payment_method_types`.
          "allowed_payment_method_types[0]": "card",
          // Link is a wallet beside the card and brings a bank account and Klarna with it: not offered.
          "wallet_options[link][display]": "never",
          "payment_method_options[card][request_three_d_secure]": "any",
          success_url: successUrl,
          cancel_url: cancelUrl,
          ...(expiresAt ? { expires_at: String(Math.floor(expiresAt / 1000)) } : {}),
        },
        attempt ? `checkout:${account}:${attempt}` : "",
      );
      if (!session?.url || !session.id) throw new StripeError("The payment service returned no page to pay on.", 502);
      return { id: session.id, url: session.url };
    },
    // A session as Stripe has it now, for the page a person lands on after
    // paying: the credit shows at once, whether or not the webhook has come.
    session(id) {
      if (!/^cs_[\w]{10,200}$/.test(String(id))) throw new StripeError("That is not a payment session.", 400);
      return request("GET", `/v1/checkout/sessions/${id}`);
    },
    // Whether a webhook body is Stripe's: the header carries a time stamp
    // and an HMAC of "time.body" under the shared secret. The event, or a
    // StripeError.
    verify(raw, header) {
      if (!webhookSecret) throw new StripeError("Payments are not set up on this site.", 503);
      const parts = String(header ?? "").split(",").map((p) => p.trim().split("="));
      const t = parts.find(([k]) => k === "t")?.[1];
      const given = parts.filter(([k]) => k === "v1").map(([, v]) => v);
      if (!t || !given.length) throw new StripeError("Unsigned webhook.", 400);
      if (Math.abs(now() - Number(t) * 1000) > TOLERANCE_MS) throw new StripeError("Stale webhook.", 400);
      const expected = crypto.createHmac("sha256", webhookSecret).update(`${t}.${raw}`).digest("hex");
      // Compared as bytes: a signature in another alphabet is the wrong one, not an error.
      const want = Buffer.from(expected);
      const ok = given.some((sig) => Buffer.from(String(sig)).length === want.length && crypto.timingSafeEqual(Buffer.from(String(sig)), want));
      if (!ok) throw new StripeError("Bad webhook signature.", 400);
      try {
        return JSON.parse(raw);
      } catch {
        throw new StripeError("Bad webhook body.", 400);
      }
    },
  };
}

// A webhook header for a body, as Stripe would sign it: for tests.
export function signWebhook(raw, secret, at = Date.now()) {
  const t = Math.floor(at / 1000);
  return `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
}
