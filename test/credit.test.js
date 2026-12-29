import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startStubHub } from "./stub-hub.js";
import { startStubAgent } from "./stub-agent.js";
import { startStubOllama } from "./stub-ollama.js";
import { KEY, startStubRunpod } from "./stub-runpod.js";

process.env.HUGGINGFOUND_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-credit-"));
const { createServer } = await import("../src/server.js");
const { createLedger, toMicros, toUsd } = await import("../src/ledger.js");
const { createStripe, signWebhook } = await import("../src/stripe.js");
const { createManaged } = await import("../src/managed.js");

// Renting on credit: a person pays the site through Stripe and the site
// rents the machine from its own account. The ledger that holds the
// credit, Stripe's signed word on payments, the meter and what it does
// when credit runs out, the limits on a new account, and the whole of it
// through the hosted site, with RunPod and Stripe stood in for.

const home = process.env.HUGGINGFOUND_HOME;
const tmp = (name) => fs.mkdtempSync(path.join(home, `${name}-`));
const A = "a".repeat(24);
const B = "b".repeat(24);
const verified = (id) => ({ id, guest: false, verified: true, email: `${id.slice(0, 3)}@example.com` });

// ---- the ledger -------------------------------------------------------------

test("the ledger adds lines, counts a keyed line once, and reads the same from the disk", () => {
  const dir = tmp("ledger");
  const ledger = createLedger({ dir });
  assert.equal(ledger.balance(A), 0);
  assert.ok(ledger.add(A, { kind: "topup", micros: toMicros(10), key: "stripe:session:cs_1", pi: "pi_1" }));
  // Stripe sends an event again when unsure: the second is not counted.
  assert.equal(ledger.add(A, { kind: "topup", micros: toMicros(10), key: "stripe:session:cs_1", pi: "pi_1" }), null);
  ledger.add(A, { kind: "usage", micros: -toMicros(0.495), cost: toMicros(0.45) });
  assert.equal(toUsd(ledger.balance(A)), 9.51);
  // A line cut short by a crash is not counted, and does not hide the rest.
  fs.appendFileSync(path.join(dir, `${A}.jsonl`), '{"at":1,"kind":"topup","micros":5000');
  const again = createLedger({ dir });
  assert.equal(toUsd(again.balance(A)), 9.51);
  assert.equal(again.add(A, { kind: "topup", micros: toMicros(10), key: "stripe:session:cs_1" }), null);
  assert.equal(again.accountOf("pi", "pi_1"), A);
  assert.equal(again.standing(A).paid, toMicros(10));
  // The file holds amounts and ids, nothing of the person.
  assert.doesNotMatch(fs.readFileSync(path.join(dir, `${A}.jsonl`), "utf8"), /example\.com/);
});

test("a ledger line goes the way its kind says, and only real accounts have one", () => {
  const ledger = createLedger({ dir: tmp("ledger") });
  assert.throws(() => ledger.add(A, { kind: "topup", micros: -5 }), /adds credit/);
  assert.throws(() => ledger.add(A, { kind: "usage", micros: 5 }), /takes credit/);
  assert.throws(() => ledger.add(A, { kind: "gift", micros: 5 }), /Unknown/);
  assert.throws(() => ledger.balance("../../etc/passwd"), /No such account/);
  // A guest's id is not an account's.
  assert.throws(() => ledger.balance(`g${A}`), /No such account/);
  ledger.add(A, { kind: "freeze", note: "a test", micros: 999 });
  assert.equal(ledger.balance(A), 0);
  assert.equal(ledger.standing(A).frozen, true);
  ledger.add(A, { kind: "unfreeze" });
  assert.equal(ledger.standing(A).frozen, false);
});

// ---- Stripe's signature -------------------------------------------------------

test("a webhook is believed only with Stripe's signature over the body as it came, and not when it is old", () => {
  const stripe = createStripe({ secretKey: "sk_test_x", webhookSecret: "whsec_test" });
  const raw = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_1" } } });
  assert.equal(stripe.verify(raw, signWebhook(raw, "whsec_test")).type, "checkout.session.completed");
  assert.throws(() => stripe.verify(raw, signWebhook(raw, "whsec_other")), /signature/);
  assert.throws(() => stripe.verify(`${raw} `, signWebhook(raw, "whsec_test")), /signature/);
  assert.throws(() => stripe.verify(raw, signWebhook(raw, "whsec_test", Date.now() - 10 * 60e3)), /Stale/);
  assert.throws(() => stripe.verify(raw, ""), /Unsigned/);
  // Half the secrets is no payments at all.
  assert.equal(createStripe({ secretKey: "sk_test_x" }).configured(), false);
});

// ---- the meter and the limits, with a stand-in for the rental -----------------

function rig({ policy = {}, billed = null } = {}) {
  const dir = tmp("managed");
  const clock = { t: Date.UTC(2026, 11, 1) };
  const now = () => clock.t;
  const ledger = createLedger({ dir, now });
  const told = [];
  const logs = [];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/billing/balance")) return new Response(JSON.stringify({ balanceAmount: rigState.float, billingMode: "PREPAID" }));
    if (String(url).includes("/billing/pods")) return new Response(JSON.stringify({ records: billed ? billed(new URL(url)) : [] }));
    return new Response("{}", { status: 404 });
  };
  const rigState = { float: 500 };
  const managed = createManaged({ ledger, file: path.join(dir, "machines.json"), keys: { runpod: "rpa_site_key_0123456789abcdef" }, policy, now, fetchImpl, runpodBase: "http://runpod.test", notify: (account, m) => told.push({ account, ...m }), log: (text) => logs.push(text), contact: "help@example.com" });
  const adapter = managed.for(A, () => verified(A));
  const machine = { pod: null, stops: [], removed: [] };
  const rental = {
    meterInfo: async () => (machine.pod ? { id: machine.pod.id, provider: "runpod", status: machine.pod.status, base: machine.pod.base, diskGb: machine.pod.diskGb, diskRate: 0 } : null),
    stop: async ({ reason }) => {
      machine.stops.push(reason);
      machine.pod.status = "EXITED";
    },
    remove: async () => {
      machine.removed.push(machine.pod.id);
      adapter.closed("runpod", machine.pod.id);
      machine.pod = null;
    },
  };
  const rent = (base = 0.44, diskGb = 50) => {
    machine.pod = { id: "pod1abc", status: "RUNNING", base, diskGb };
    adapter.opened({ provider: "runpod", id: "pod1abc", base, diskGb, status: "RUNNING" });
  };
  const pass = (minutes) => (clock.t += minutes * 60e3);
  return { dir, clock, ledger, managed, adapter, machine, rental, rent, pass, told, logs, calls, rigState, tick: () => managed.tick(A, rental) };
}

test("a machine on credit is metered by the minute at the provider's price, with the site's fee on top", async () => {
  const r = rig();
  r.ledger.add(A, { kind: "topup", micros: toMicros(10), key: "t1" });
  r.rent(0.44, 50);
  r.pass(60);
  await r.tick();
  // An hour of the card, and of its disks at RunPod's price: (50 + 20) GB at $0.10 a month.
  const cost = 0.44 + (70 * 0.1) / 720;
  assert.equal(toUsd(r.managed.available(A)), Math.round((10 - cost * 1.1) * 100) / 100);
  const [line] = r.ledger.history(A, 1);
  assert.equal(line.kind, "usage");
  assert.equal(line.pod, "runpod:pod1abc");
  assert.ok(Math.abs(line.cost - toMicros(cost)) <= 2, "the provider's own cost is kept with the line");
  // Minutes not yet written to the ledger still count against what can be spent.
  r.pass(2);
  await r.tick();
  assert.equal(r.ledger.history(A, 10).filter((e) => e.kind === "usage").length, 1);
  assert.ok(r.managed.available(A) < r.ledger.balance(A));
  // A restart of the site loses none of it: the record is on the disk.
  const saved = JSON.parse(fs.readFileSync(path.join(r.dir, "machines.json"), "utf8"));
  assert.ok(saved.pods["runpod:pod1abc"].pendGpu > 0);
  // Stopped, only the disk costs, at RunPod's stopped price.
  r.machine.pod.status = "EXITED";
  await r.tick();
  const before = r.managed.available(A);
  r.pass(720);
  await r.tick();
  assert.ok(Math.abs((before - r.managed.available(A)) / 1e6 - ((50 * 0.2) / 720) * 12 * 1.1) < 0.001);
  assert.deepEqual(r.machine.stops, []);
});

test("when credit runs out the machine is stopped at once, the person is told before and after, and an unpaid disk is deleted in the end", async () => {
  const r = rig();
  r.ledger.add(A, { kind: "topup", micros: toMicros(1), key: "t1" });
  r.rent(0.44, 50);
  // About two hours of credit: nothing said yet.
  r.pass(60);
  await r.tick();
  assert.equal(r.told.length, 0);
  // Down to minutes: told once, however many ticks pass.
  r.pass(58);
  await r.tick();
  r.pass(1);
  await r.tick();
  assert.equal(r.told.length, 1);
  assert.match(r.told[0].title, /running low/);
  // Out: stopped, with the reason kept for the page.
  r.pass(10);
  await r.tick();
  assert.deepEqual(r.machine.stops, ["funds"]);
  assert.equal(r.machine.pod.status, "EXITED");
  assert.match(r.told[1].title, /out of credit/);
  assert.ok(r.managed.available(A) <= 0);
  // The disk goes on costing a little; the machine is kept for a while.
  r.pass(24 * 60);
  await r.tick();
  assert.deepEqual(r.machine.removed, []);
  // After the days of grace it is deleted, and the ledger says why.
  r.pass(49 * 60);
  await r.tick();
  assert.deepEqual(r.machine.removed, ["pod1abc"]);
  assert.match(r.ledger.history(A, 1)[0].note, /deleted/);
  assert.match(r.told[2].title, /deleted/);
  // Nothing more is charged once it is gone.
  const owed = r.managed.available(A);
  r.pass(600);
  await r.tick();
  assert.equal(r.managed.available(A), owed);
  // New credit pays the small debt first, and the account rents again.
  r.ledger.add(A, { kind: "topup", micros: toMicros(10), key: "t2" });
  await r.adapter.guard({ provider: "runpod", basePricePerHour: 0.44, diskGb: 50 });
});

test("a big unpaid disk is deleted when the debt reaches the limit, not days later", async () => {
  const r = rig({ policy: { maxDiskGb: { fresh: 1000, trusted: 1000 } } });
  r.ledger.add(A, { kind: "topup", micros: toMicros(1), key: "t1" });
  r.rent(0.44, 1000);
  r.machine.pod.status = "EXITED";
  await r.tick();
  // 1000 GB stopped is about 30 cents an hour with the fee: the credit lasts three hours, the debt limit seven more.
  r.pass(4 * 60);
  await r.tick();
  assert.deepEqual(r.machine.removed, []);
  r.pass(8 * 60);
  await r.tick();
  assert.deepEqual(r.machine.removed, ["pod1abc"]);
});

test("renting on credit is for a signed-in, verified person with an hour of the card paid for, within a new account's limits", async () => {
  const r = rig();
  const guard = (adapter, args) => adapter.guard({ provider: "runpod", diskGb: 50, ...args });
  // No credit: said with what is needed, for the page to offer adding it.
  await assert.rejects(guard(r.adapter, { basePricePerHour: 0.44 }), (err) => err.status === 402 && err.credit.need === 1 && /add credit/.test(err.message));
  r.ledger.add(A, { kind: "topup", micros: toMicros(25), key: "t1" });
  await guard(r.adapter, { basePricePerHour: 0.44 });
  // A guest, and an address nobody has confirmed, rent with their own key.
  await assert.rejects(guard(r.managed.for(A, () => ({ id: A, guest: true })), { basePricePerHour: 0.44 }), /Sign in/);
  await assert.rejects(guard(r.managed.for(A, () => ({ id: A, guest: false, verified: false })), { basePricePerHour: 0.44 }), /Google/);
  assert.equal(r.managed.for(A, () => ({ id: A, guest: false, verified: false })).offers("runpod"), false);
  assert.equal(r.adapter.offers("runpod"), true);
  assert.equal(r.adapter.offers("vast"), false);
  // A new account's first machines are the cheap ones, with a modest disk.
  await assert.rejects(guard(r.adapter, { basePricePerHour: 2.69 }), (err) => err.status === 403 && /up to \$2\.00 an hour/.test(err.message));
  await assert.rejects(guard(r.adapter, { basePricePerHour: 0.44, diskGb: 500 }), /200 GB/);
  // What may be paid in: small sums, so much a day.
  r.managed.checkTopup(verified(A), 2500);
  assert.throws(() => r.managed.checkTopup(verified(A), 5000), /at a time/);
  assert.throws(() => r.managed.checkTopup(verified(A), 123), /at a time/);
  r.ledger.add(A, { kind: "topup", micros: toMicros(25), key: "t2" });
  assert.throws(() => r.managed.checkTopup(verified(A), 1000), /more today/);
  assert.deepEqual(r.managed.summary(verified(A)).amounts, []);
  // Paid for a while without trouble: the limits rise.
  r.pass(8 * 24 * 60);
  assert.equal(r.managed.summary(verified(A)).trusted, true);
  await guard(r.adapter, { basePricePerHour: 2.69, diskGb: 500 });
  r.managed.checkTopup(verified(A), 10000);
  // The site's own money: no more machines than it can carry, none on an empty float.
  r.rigState.float = 3;
  r.adapter.drop("runpod:float");
  await assert.rejects(guard(r.adapter, { basePricePerHour: 0.44 }), (err) => err.status === 503 && /paused/.test(err.message));
  assert.match(r.logs.at(-1), /RunPod balance/);
  r.rigState.float = 500;
  r.adapter.drop("runpod:float");
  const other = r.managed.for(B, () => verified(B));
  for (let i = 0; i < 6; i++) other.opened({ provider: "runpod", id: `busy${i}`, base: 10, diskGb: 50, status: "RUNNING" });
  await assert.rejects(guard(r.adapter, { basePricePerHour: 0.44 }), (err) => err.status === 503 && /in use/.test(err.message));
});

test("the site's owner rents any card and disk on credit from the first day, with the credit to pay for it", async () => {
  const dir = tmp("owner");
  const ledger = createLedger({ dir });
  const site = { balance: 500, asked: 0 };
  const fetchImpl = async () => new Response(JSON.stringify({ balanceAmount: (site.asked++, site.balance), billingMode: "PREPAID" }));
  const managed = createManaged({ ledger, file: path.join(dir, "machines.json"), keys: { runpod: "rpa_site_key_0123456789abcdef" }, fetchImpl, runpodBase: "http://runpod.test", log: () => {}, owner: (user) => user?.id === B });
  const ask = (id, args) => managed.for(id, () => verified(id)).guard({ provider: "runpod", diskGb: 50, ...args });
  ledger.add(A, { kind: "topup", micros: toMicros(25), key: "a1" });
  ledger.add(B, { kind: "topup", micros: toMicros(25), key: "b1" });
  // Two H200s at $10.58 an hour, $11.64 with the fee: past what anyone else's credit rents, and the owner's rents it.
  await assert.rejects(ask(A, { basePricePerHour: 10.58 }), /up to \$2\.00 an hour/);
  await ask(B, { basePricePerHour: 10.58, diskGb: 2000 });
  managed.for(B, () => verified(B)).guardDisk(3000);
  const mine = managed.summary(verified(B));
  assert.deepEqual({ owner: mine.owner, trusted: mine.trusted, maxHourly: mine.maxHourly, maxDiskGb: mine.maxDiskGb, allAmounts: mine.allAmounts }, { owner: true, trusted: true, maxHourly: null, maxDiskGb: null, allAmounts: [5, 10, 25, 50, 100] });
  assert.equal(managed.summary(verified(A)).owner, undefined);
  managed.checkTopup(verified(B), 10000);
  // An hour of the card is still to be paid for, as for anyone.
  await assert.rejects(ask(B, { basePricePerHour: 30 }), (err) => err.status === 402 && err.credit.need === 33);
  // The site's own account short of two hours of the card: anyone else is told it is paused, the owner what is there and what it takes.
  site.balance = 8;
  managed.for(B, () => verified(B)).drop("runpod:float");
  await assert.rejects(ask(A, { basePricePerHour: 0.44 }), /paused for the moment, on HuggingFound's side/);
  await assert.rejects(ask(B, { basePricePerHour: 10.58 }), (err) => err.status === 503 && /The site's own RunPod account \(the one HF_CREDIT_RUNPOD_KEY belongs to\) holds \$8\.00\. A machine is rented on credit only with two hours of its card there, \$21\.16 for this one\./.test(err.message));
  // Topped up, the owner's next press finds it: RunPod is asked again, not answered from a few minutes ago.
  site.balance = 40;
  await ask(B, { basePricePerHour: 10.58 });
});

test("a payment becomes credit once; a refund takes it back, and a dispute takes it back, freezes the account and stops its machine", async () => {
  const r = rig();
  const session = { id: "cs_test_1", mode: "payment", payment_status: "paid", currency: "usd", amount_subtotal: 2500, client_reference_id: A, metadata: { kind: "credit", account: A }, payment_intent: "pi_1" };
  const event = (type, object) => ({ type, data: { object } });
  assert.deepEqual(r.managed.onStripeEvent(event("checkout.session.completed", session)), { handled: true, account: A });
  r.managed.onStripeEvent(event("checkout.session.completed", session));
  r.managed.creditSession(session);
  assert.equal(toUsd(r.ledger.balance(A)), 25);
  // Not paid, not ours, or not dollars: nothing.
  assert.equal(r.managed.creditSession({ ...session, id: "cs_test_2", payment_status: "unpaid" }), null);
  assert.equal(r.managed.creditSession({ ...session, id: "cs_test_3", metadata: {} }), null);
  assert.equal(r.managed.creditSession({ ...session, id: "cs_test_4", currency: "eur" }), null);
  assert.equal(r.managed.creditSession({ ...session, id: "cs_test_5", client_reference_id: "nobody" }), null);
  assert.equal(toUsd(r.ledger.balance(A)), 25);
  // A refund in two parts: each takes off what is new.
  r.managed.onStripeEvent(event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount_refunded: 500 }));
  r.managed.onStripeEvent(event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount_refunded: 500 }));
  r.managed.onStripeEvent(event("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount_refunded: 1200 }));
  assert.equal(toUsd(r.ledger.balance(A)), 13);
  // A payment nobody here made is nobody's.
  assert.equal(r.managed.onStripeEvent(event("charge.refunded", { id: "ch_9", payment_intent: "pi_unknown", amount_refunded: 500 })).handled, false);
  // A dispute: the money is gone, the account is shut, the machine stops.
  r.rent(0.44, 50);
  const out = r.managed.onStripeEvent(event("charge.dispute.created", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", amount: 2500, reason: "fraudulent" }));
  assert.equal(out.check, true);
  assert.equal(r.ledger.standing(A).frozen, true);
  // Twelve of the twenty-five had gone back already: the dispute takes the thirteen the payment still held, not the whole again.
  assert.equal(toUsd(r.ledger.balance(A)), 0);
  await r.tick();
  assert.deepEqual(r.machine.stops, ["frozen"]);
  await assert.rejects(r.adapter.guard({ provider: "runpod", basePricePerHour: 0.44, diskGb: 50 }), (err) => err.status === 403 && /paused/.test(err.message) && /help@example\.com/.test(err.message));
  assert.throws(() => r.managed.checkTopup(verified(A), 1000), /paused/);
  // Won: the credit is back; the freeze is a person's to lift.
  r.managed.onStripeEvent(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", amount: 2500, status: "won" }));
  r.managed.onStripeEvent(event("charge.dispute.closed", { id: "dp_1", charge: "ch_1", payment_intent: "pi_1", amount: 2500, status: "won" }));
  assert.ok(Math.abs(toUsd(r.ledger.balance(A)) - 13) < 0.05, "what the dispute took comes back, once");
  // A dispute that took nothing here gives nothing back.
  r.managed.onStripeEvent(event("charge.dispute.closed", { id: "dp_never", charge: "ch_1", payment_intent: "pi_1", amount: 2500, status: "won" }));
  assert.ok(toUsd(r.ledger.balance(A)) < 13.05);
  assert.equal(r.ledger.standing(A).frozen, true);
  r.managed.unfreeze(A, "looked at");
  assert.equal(r.ledger.standing(A).frozen, false);
  // The bank's early word of fraud freezes too.
  r.managed.onStripeEvent(event("radar.early_fraud_warning.created", { id: "issfr_1", charge: "ch_1", payment_intent: "pi_1" }));
  assert.equal(r.ledger.standing(A).frozen, true);
});

test("the provider's bill settles what the meter counted: more is taken, less is given back, and a wild difference is left for a person", async () => {
  let amount = 0;
  const r = rig({ billed: (url) => [{ podId: url.searchParams.get("podId"), totalAmount: amount }, { podId: "someone-elses", totalAmount: 99 }] });
  r.ledger.add(A, { kind: "topup", micros: toMicros(25), key: "t1" });
  r.rent(0.44, 50);
  r.pass(120);
  await r.tick();
  const metered = (25 - toUsd(r.ledger.balance(A))) / 1.1;
  // The bill is ahead of the meter while the machine runs (an outage here, say): the difference is taken.
  amount = metered + 0.5;
  await r.managed.reconcile();
  let line = r.ledger.history(A, 1)[0];
  assert.equal(line.kind, "trueup");
  assert.ok(Math.abs(line.micros + toMicros(0.5 * 1.1)) < 20000);
  assert.ok(r.calls.some((u) => u.includes("/billing/pods") && u.includes("podId=pod1abc")));
  // Behind the meter while it runs says nothing: RunPod's bill lags.
  amount = metered - 0.3;
  r.pass(61);
  await r.tick();
  const lines = r.ledger.history(A, 100).length;
  await r.managed.reconcile();
  assert.equal(r.ledger.history(A, 100).filter((e) => e.kind === "trueup").length, 1);
  assert.ok(r.ledger.history(A, 100).length >= lines);
  // Deleted and the bill complete: settled both ways, once.
  await r.rental.remove();
  const counted = (25 - toUsd(r.ledger.balance(A))) / 1.1;
  amount = counted - 0.2;
  r.pass(60);
  await r.managed.reconcile();
  assert.equal(r.ledger.history(A, 100).filter((e) => e.kind === "trueup").length, 1, "not before the bill has had time to come in");
  r.pass(90);
  await r.managed.reconcile();
  line = r.ledger.history(A, 1)[0];
  assert.equal(line.kind, "trueup");
  assert.ok(line.micros > 0 && Math.abs(line.micros - toMicros(0.2 * 1.1)) < 30000);
  await r.managed.reconcile();
  assert.equal(r.ledger.history(A, 100).filter((e) => e.kind === "trueup").length, 2);
  // A bill nothing like the meter is not settled unseen.
  const wild = rig({ billed: (url) => [{ podId: url.searchParams.get("podId"), totalAmount: 400 }] });
  wild.ledger.add(A, { kind: "topup", micros: toMicros(25), key: "t1" });
  wild.rent(0.44, 50);
  wild.pass(120);
  await wild.tick();
  await wild.managed.reconcile();
  assert.equal(wild.ledger.history(A, 100).filter((e) => e.kind === "trueup").length, 0);
  assert.match(wild.logs.at(-1), /too far apart/);
  assert.ok((await wild.managed.overview()).machines[0].review);
  // It is not settled and dropped from sight when the machine is gone, however long it waits.
  await wild.rental.remove();
  wild.pass(5 * 60);
  await wild.managed.reconcile();
  const held = (await wild.managed.overview()).machines.find((m) => m.key === "runpod:pod1abc");
  assert.ok(held?.review, "still waiting for a person");
  assert.equal(wild.logs.filter((l) => /too far apart/.test(l)).length, 1, "said once, not every hour");
  // The owner lets the meter's count stand: nothing is charged, and it is done with.
  const before = wild.ledger.balance(A);
  assert.deepEqual({ applied: wild.managed.settle("runpod:pod1abc", { apply: false }).applied }, { applied: false });
  assert.equal(wild.ledger.balance(A), before);
  assert.equal((await wild.managed.overview()).machines.length, 0);
  assert.throws(() => wild.managed.settle("runpod:pod1abc"), /waiting to be settled/);
});

test("a machine the account's rental no longer holds is deleted at the provider, not just forgotten", async () => {
  const r = rig();
  r.ledger.add(A, { kind: "topup", micros: toMicros(10), key: "t1" });
  r.rent(0.44, 50);
  r.pass(10);
  await r.tick();
  // The account's record of the machine is lost (settings mixed up, a crash): the rental reports none.
  r.machine.pod = null;
  r.pass(5);
  await r.tick();
  assert.ok(r.calls.some((u) => u.endsWith("/pods/pod1abc")), "the site's key deletes it");
  assert.match(r.logs.at(-1), /deleted at the provider/);
  const all = await r.managed.overview();
  assert.equal(all.machines[0].state, "gone");
  // The minutes until then were charged.
  assert.ok(toUsd(r.ledger.balance(A)) < 9.9);
});

test("a machine on the site's account that nobody holds is deleted once it has been seen twice; one an account still holds goes back on record", async () => {
  const dir = tmp("strays");
  const clock = { t: Date.UTC(2026, 11, 1) };
  const ledger = createLedger({ dir, now: () => clock.t });
  const pods = [{ id: "lost1", name: `hf-${A}`, status: "RUNNING" }, { id: "held1", name: `hf-${B}`, status: "RUNNING" }, { id: "own1", name: "huggingfound", status: "RUNNING" }];
  const deleted = [];
  const logs = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (init.method === "DELETE") {
      deleted.push(u.split("/").pop());
      return new Response(null, { status: 204 });
    }
    if (u.includes("/pods?")) return new Response(JSON.stringify(pods.filter((p) => !deleted.includes(p.id))));
    return new Response("{}", { status: 404 });
  };
  const managed = createManaged({ ledger, file: path.join(dir, "machines.json"), keys: { runpod: "rpa_site_key_0123456789abcdef" }, now: () => clock.t, fetchImpl, runpodBase: "http://runpod.test", log: (t) => logs.push(t) });
  const rentalOf = (id) => ({ meterInfo: async () => (id === B ? { id: "held1", provider: "runpod", status: "RUNNING", base: 0.44, diskGb: 50, diskRate: 0 } : null) });
  assert.deepEqual((await managed.strays()).map((s) => s.id), ["lost1", "held1"]);
  await managed.sweepStrays(rentalOf);
  // Seen once: it may be a rent in mid-flight. The held one is on record again.
  assert.deepEqual(deleted, []);
  assert.deepEqual((await managed.overview()).machines.map((m) => m.key), ["runpod:held1"]);
  clock.t += 3600e3;
  await managed.sweepStrays(rentalOf);
  assert.deepEqual(deleted, ["lost1"]);
  assert.match(logs.at(-1), /nobody holding it/);
});

test("payment pages opened and not paid count against what an account may add, and the same page is given again", () => {
  const r = rig();
  const user = verified(A);
  assert.equal(r.managed.checkTopup(user, 2500), null);
  r.managed.sessionOpened(A, { id: "cs_test_a", cents: 2500, url: "https://pay.test/a", expiresAt: r.clock.t + 35 * 60e3 });
  // Asked again for the same amount: the page already open.
  assert.equal(r.managed.checkTopup(user, 2500).url, "https://pay.test/a");
  // A second page that slipped through beside it: the two make the day's $50, and nothing more may be opened.
  r.managed.sessionOpened(A, { id: "cs_test_b", cents: 2500, url: "https://pay.test/b", expiresAt: r.clock.t + 20 * 60e3 });
  assert.throws(() => r.managed.checkTopup(user, 1000), /more today/);
  assert.deepEqual(r.managed.summary(user).amounts, [25]);
  // Paid, a page stops counting as open and counts as paid.
  r.managed.creditSession({ id: "cs_test_a", mode: "payment", payment_status: "paid", currency: "usd", amount_subtotal: 2500, client_reference_id: A, metadata: { kind: "credit", account: A }, payment_intent: "pi_a" });
  assert.equal(r.managed.limits(A).open.length, 1);
  assert.throws(() => r.managed.checkTopup(user, 1000), /more today/);
  // Closed by time, it stops counting at all.
  r.pass(21);
  assert.equal(r.managed.limits(A).open.length, 0);
  assert.equal(r.managed.limits(A).dayLeft, 2500);
  assert.equal(r.managed.checkTopup(user, 1000), null);
});

test("usage written just before the site died is not charged again when it comes back", async () => {
  const r = rig();
  r.ledger.add(A, { kind: "topup", micros: toMicros(10), key: "t1" });
  r.rent(1, 50);
  r.pass(4);
  await r.tick();
  // The record as it was on the disk a moment before the line was written.
  const saved = fs.readFileSync(path.join(r.dir, "machines.json"), "utf8");
  r.pass(2);
  await r.tick();
  const after = r.ledger.balance(A);
  assert.equal(r.ledger.history(A, 10).filter((e) => e.kind === "usage").length, 1);
  // Back up with the old record and the new ledger, ten minutes later.
  fs.writeFileSync(path.join(r.dir, "machines.json"), saved);
  const again = createManaged({ ledger: createLedger({ dir: r.dir, now: () => r.clock.t }), file: path.join(r.dir, "machines.json"), keys: { runpod: "rpa_site_key_0123456789abcdef" }, now: () => r.clock.t, fetchImpl: async () => new Response("{}", { status: 404 }), runpodBase: "http://runpod.test", log: () => {} });
  r.pass(10);
  await again.tick(A, r.rental);
  const lines = createLedger({ dir: r.dir }).history(A, 10).filter((e) => e.kind === "usage");
  // What has gone from the credit, the minutes not yet written to the ledger included.
  const charged = (toMicros(10) - again.available(A)) / 1e6;
  // Sixteen minutes of a dollar-an-hour card and its disks with the fee, once: about 30 cents, not 41.
  const want = ((1 + (70 * 0.1) / 720) * 1.1 * 16) / 60;
  assert.ok(Math.abs(charged - want) < 0.01, `charged ${charged}, wanted about ${want}`);
  assert.equal(lines.length, 1, "the line written before is the only one for that stretch");
  assert.ok(after < toMicros(10));
});

test("a ledger line after one cut short starts on its own line and counts", () => {
  const dir = tmp("ledger");
  const ledger = createLedger({ dir });
  ledger.add(A, { kind: "topup", micros: toMicros(10), key: "t1" });
  fs.appendFileSync(path.join(dir, `${A}.jsonl`), '{"at":1,"kind":"usage","micros":-5');
  const again = createLedger({ dir });
  again.add(A, { kind: "topup", micros: toMicros(25), key: "t2" });
  assert.equal(toUsd(createLedger({ dir }).balance(A)), 35);
});

// ---- through the hosted site ---------------------------------------------------

const CLIENT = "test-client-id.apps.googleusercontent.com";
const SITE_KEY = KEY;
const OWN_KEY = "rpa_someones_own_key_0123456789";
const WHSEC = "whsec_test_secret";
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const b64url = (s) => Buffer.from(s).toString("base64url");
function idToken(email, name = "Ana") {
  const header = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: "https://accounts.google.com", aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, email, email_verified: true, name }));
  return `${header}.${payload}.${crypto.sign("sha256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url")}`;
}

let jwks;
let hub;
let runpod;
let ollama;
let agent;
let stripeStub;
let server;
let base;
const stripeState = { created: [], sessions: {} };
const dead = "http://127.0.0.1:1";

before(async () => {
  jwks = http.createServer((req, res) => res.end(JSON.stringify({ keys: [jwk] })));
  await new Promise((r) => jwks.listen(0, "127.0.0.1", r));
  // Stripe: a Checkout session is made from a form, and read back by its id.
  stripeStub = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      // A live key and a test key, as Stripe has: each makes its own kind of session.
      const live = req.headers.authorization === "Bearer sk_live_site";
      if (!live && req.headers.authorization !== "Bearer sk_test_site") return res.writeHead(401).end(JSON.stringify({ error: { message: "bad key" } }));
      if (req.method === "POST" && req.url === "/v1/checkout/sessions") {
        const form = Object.fromEntries(new URLSearchParams(body));
        // As Stripe does since its 2026-09-30 version.
        if ("payment_method_types[0]" in form) return res.writeHead(400).end(JSON.stringify({ error: { message: "The `payment_method_types` parameter is no longer supported when creating a Checkout Session." } }));
        const id = `cs_${live ? "live" : "test"}_${String(stripeState.created.length + 1).padStart(12, "0")}`;
        stripeState.created.push({ id, form, idempotency: req.headers["idempotency-key"] ?? "" });
        stripeState.sessions[id] = { id, livemode: live, mode: "payment", payment_status: "unpaid", currency: "usd", amount_subtotal: Number(form["line_items[0][price_data][unit_amount]"]), client_reference_id: form.client_reference_id, metadata: { kind: form["metadata[kind]"], account: form["metadata[account]"] }, payment_intent: `pi_${id}` };
        return res.end(JSON.stringify({ id, url: `https://checkout.stripe.test/pay/${id}` }));
      }
      const m = /^\/v1\/checkout\/sessions\/(cs_\w+)$/.exec(req.url);
      if (req.method === "GET" && m && stripeState.sessions[m[1]]) return res.end(JSON.stringify(stripeState.sessions[m[1]]));
      res.writeHead(404).end(JSON.stringify({ error: { message: "no such thing" } }));
    });
  });
  await new Promise((r) => stripeStub.listen(0, "127.0.0.1", r));
  hub = await startStubHub();
  runpod = await startStubRunpod();
  runpod.state.extraKeys = [OWN_KEY];
  runpod.state.balance = 500;
  ollama = await startStubOllama();
  agent = await startStubAgent();
  agent.state.token = () => Object.values(runpod.state.pods).map((p) => p.env?.HF_AGENT_TOKEN).filter(Boolean);
  server = createServer({ envFile: path.join(home, ".env"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: hub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hosted: true, refreshHours: 0, accountsDir: path.join(home, "accounts"), accountsSecret: "test-accounts-secret-0123456789", googleClientId: CLIENT, googleJwks: `http://127.0.0.1:${jwks.address().port}/certs`, runpodBase: runpod.base, runpodProxy: () => ollama.url, runpodAgent: () => agent.url, runpodImageCheck: async () => true, runpodStatusTtl: 0, idleWatch: false, siteOrigin: "https://huggingfound.test", adminEmails: ["owner@example.com"], credit: { runpodKey: SITE_KEY, stripeKey: "sk_live_site", stripeWebhookSecret: WHSEC, stripeBase: `http://127.0.0.1:${stripeStub.address().port}`, dir: path.join(home, "credit"), contact: "help@huggingfound.test" } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  for (const s of [server, hub.server, runpod.server, ollama.server, agent.server, jwks, stripeStub]) s.close();
});

const get = (p, cookie = "") => fetch(base + p, { headers: cookie ? { Cookie: cookie } : {} });
const post = (p, body, cookie = "") => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const json = async (p, cookie = "") => (await get(p, cookie)).json();
const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const signIn = async (email) => cookieOf(await post("/api/auth/google", { credential: idToken(email) }));
const hook = (event, secret = WHSEC) => {
  const raw = JSON.stringify(event);
  return fetch(`${base}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": signWebhook(raw, secret) }, body: raw });
};

let ana;
let ben;

test("the site says it rents on credit: to a visitor that signing in opens it, to a signed-in person what they have and may add", async () => {
  const visitor = (await json("/api/state")).credit;
  assert.equal(visitor.enabled, true);
  assert.equal(visitor.eligible, false);
  assert.match(visitor.why, /Sign in/);
  assert.deepEqual(visitor.providers, { runpod: true, vast: false });
  assert.equal(visitor.feePercent, 10);
  ana = await signIn("ana@example.com");
  const mine = (await json("/api/state", ana)).credit;
  assert.equal(mine.eligible, true);
  assert.equal(mine.balance, 0);
  assert.equal(mine.payments, true);
  assert.deepEqual(mine.amounts, [5, 10, 25]);
  assert.equal(mine.maxHourly, 2);
  // No key of her own, and the sizes are on offer all the same, priced with the fee.
  const state = await json("/api/state", ana);
  assert.equal(state.runpodKey, "");
  const options = await json("/api/rent/options", ana);
  assert.equal(options.configured, true);
  assert.deepEqual(options.providers.managed, { runpod: true, vast: false });
  const t24 = options.tiers.find((t) => t.gb === 24);
  assert.equal(t24.managed, true);
  assert.equal(t24.gpu.basePricePerHour, 0.44);
  assert.equal(t24.pricePerHour, 0.484);
  // What stands for RunPod's balance is her own credit, never the site's.
  assert.deepEqual(options.balance, { usd: 0, prepaid: true, managed: true });
  // The site's key is nowhere in what the page is given.
  assert.doesNotMatch(JSON.stringify([state, options]), new RegExp(SITE_KEY));
  assert.deepEqual((await json("/api/rent/registries", ana)).registries, []);
});

test("without credit nothing is rented, and the answer says what to add", async () => {
  const res = await post("/api/rent", { gb: 24, diskGb: 50 }, ana);
  assert.equal(res.status, 402);
  const body = await res.json();
  assert.match(body.error, /add credit/);
  assert.deepEqual(body.credit, { balance: 0, need: 1 });
  assert.equal(runpod.state.created.length, 0);
});

test("credit is bought on a page at Stripe: an allowed amount, the terms agreed to, 3-D Secure asked for, the account named", async () => {
  assert.equal((await post("/api/credit/checkout", { amount: 10, agree: true })).status, 403);
  assert.equal((await post("/api/credit/checkout", { amount: 10 }, ana)).status, 400);
  assert.equal((await post("/api/credit/checkout", { amount: 500, agree: true }, ana)).status, 400);
  assert.equal((await post("/api/credit/checkout", { amount: 0.5, agree: true }, ana)).status, 400);
  const res = await post("/api/credit/checkout", { amount: 10, agree: true, attempt: "click-0001" }, ana);
  assert.equal(res.status, 200);
  const { url } = await res.json();
  assert.match(url, /^https:\/\/checkout\.stripe\.test\/pay\/cs_live_/);
  const made = stripeState.created.at(-1);
  assert.equal(made.form.mode, "payment");
  assert.equal(made.form["line_items[0][price_data][unit_amount]"], "1000");
  assert.equal(made.form["line_items[0][price_data][currency]"], "usd");
  assert.equal(made.form["payment_method_options[card][request_three_d_secure]"], "any");
  assert.equal(made.form["allowed_payment_method_types[0]"], "card");
  assert.equal(made.form["wallet_options[link][display]"], "never");
  assert.equal(made.form.customer_email, "ana@example.com");
  assert.match(made.form.client_reference_id, /^[a-f0-9]{24}$/);
  assert.equal(made.form["payment_intent_data[metadata][account]"], made.form.client_reference_id);
  assert.equal(made.form.success_url, "https://huggingfound.test/?credit=paid&session_id={CHECKOUT_SESSION_ID}");
  assert.match(made.idempotency, /click-0001$/);
  // The page closes in about half an hour: an unpaid one is not kept for a day to be paid on later.
  const closes = Number(made.form.expires_at) * 1000 - Date.now();
  assert.ok(closes > 30 * 60e3 && closes < 40 * 60e3);
  // Asked again for the same amount, the same page: pages do not pile up past the limits.
  const again = await (await post("/api/credit/checkout", { amount: 10, agree: true, attempt: "click-0002" }, ana)).json();
  assert.equal(again.url, url);
  assert.equal(stripeState.created.length, 1);
  assert.deepEqual((await json("/api/credit", ana)).amounts, [5, 10, 25]);
  // Nothing is credited for a page that was only opened.
  assert.equal((await json("/api/credit", ana)).balance, 0);
});

test("Stripe's signed word turns the payment into credit, once, whichever of the webhook and the returning page comes first", async () => {
  const session = stripeState.sessions[stripeState.created.at(-1).id];
  // Back on the site before paying: nothing yet.
  let back = await (await post("/api/credit/confirm", { session: session.id }, ana)).json();
  assert.deepEqual(back, { paid: false, amount: 10, balance: 0 });
  session.payment_status = "paid";
  // Unsigned, or signed by someone else: refused, and nothing credited.
  assert.equal((await hook({ type: "checkout.session.completed", data: { object: session } }, "whsec_guess")).status, 400);
  assert.equal((await fetch(`${base}/api/stripe/webhook`, { method: "POST", body: JSON.stringify({ type: "checkout.session.completed", data: { object: session } }) })).status, 400);
  assert.equal((await json("/api/credit", ana)).balance, 0);
  assert.equal((await hook({ type: "checkout.session.completed", data: { object: session } })).status, 200);
  assert.equal((await hook({ type: "checkout.session.completed", data: { object: session } })).status, 200);
  back = await (await post("/api/credit/confirm", { session: session.id }, ana)).json();
  assert.deepEqual(back, { paid: true, amount: 10, balance: 10 });
  const mine = await json("/api/credit", ana);
  assert.equal(mine.balance, 10);
  assert.equal(mine.lines.length, 1);
  assert.deepEqual({ kind: mine.lines[0].kind, usd: mine.lines[0].usd }, { kind: "topup", usd: 10 });
  // Another person cannot claim it, and holds nothing.
  ben = await signIn("ben@example.com");
  assert.equal((await post("/api/credit/confirm", { session: session.id }, ben)).status, 403);
  assert.equal((await json("/api/credit", ben)).balance, 0);
  // An event Stripe sends that is none of this is taken and ignored.
  assert.equal((await hook({ type: "customer.created", data: { object: { id: "cus_1" } } })).status, 200);
});

test("with credit a machine is rented from the site's account under the account's own name, at the price with the fee, and metered", async () => {
  const res = await post("/api/rent", { gb: 24, diskGb: 50 }, ana);
  assert.equal(res.status, 200);
  const rented = await res.json();
  assert.equal(rented.managed, true);
  assert.equal(rented.costPerHour, 0.484);
  const made = runpod.state.created.at(-1);
  assert.match(made.name, /^hf-[a-f0-9]{24}$/);
  assert.equal(made.gpu.id, "NVIDIA GeForce RTX 4090");
  // One machine at a time, and one rent at a time.
  assert.equal((await post("/api/rent", { gb: 24, diskGb: 50 }, ana)).status, 409);
  // The machine is hers to see; the meter knows whose it is.
  let status = await json("/api/rent", ana);
  status = await json("/api/rent", ana);
  status = await json("/api/rent", ana);
  assert.equal(status.status, "RUNNING");
  assert.equal(status.managed, true);
  const overview = await server.credit.managed.overview();
  assert.equal(overview.machines.length, 1);
  assert.equal(overview.machines[0].key, `runpod:${rented.id}`);
  assert.equal(overview.credit, 10);
  await server.checkCredit();
  assert.ok((await json("/api/credit", ana)).balance <= 10);
  // Her bill is her own ledger, not the site's account's.
  const spend = await json("/api/rent/spend", ana);
  assert.equal(spend.managed, true);
  assert.deepEqual(spend.pods, []);
});

test("one account's machines are never another's: not listed, not deleted, and a person's own key keeps to its own account", async () => {
  // Ben, on credit too, sees none of Ana's machine among "other machines", and cannot delete it.
  assert.deepEqual((await json("/api/rent/others", ben)).others, []);
  assert.deepEqual((await (await post("/api/rent/others/delete", {}, ben)).json()).deleted, []);
  assert.equal((await json("/api/rent", ben)).rented, false);
  const anaPod = Object.values(runpod.state.pods).find((p) => /^hf-/.test(p.name));
  assert.equal(anaPod.status, "RUNNING");
  // Ana herself has no "other" machines either: the one she has is the one in force.
  assert.deepEqual((await json("/api/rent/others", ana)).others, []);
  // Ben saves a key of his own: from then on his rentals are his account's, by the old name, with no fee.
  assert.equal((await post("/api/settings", { RUNPOD_API_KEY: OWN_KEY }, ben)).status, 200);
  const options = await json("/api/rent/options?fresh=1", ben);
  assert.deepEqual(options.providers.managed, { runpod: false, vast: false });
  assert.equal(options.tiers.find((t) => t.gb === 24).pricePerHour, 0.44);
  const mine = await (await post("/api/rent", { gb: 24, diskGb: 50 }, ben)).json();
  assert.equal(mine.managed, false);
  assert.equal(mine.costPerHour, 0.44);
  assert.equal(runpod.state.created.at(-1).name, "huggingfound");
  assert.equal((await server.credit.managed.overview()).machines.length, 1);
  assert.equal((await post("/api/rent/delete", {}, ben)).status, 200);
  assert.equal((await post("/api/settings", { RUNPOD_API_KEY: "" }, ben)).status, 200);
});

test("a dispute stops the machine at once and shuts the account; the owner sees it all and can set it right, and nobody else can", async () => {
  const session = stripeState.sessions[stripeState.created.at(-1).id];
  assert.equal((await hook({ type: "charge.dispute.created", data: { object: { id: "dp_1", charge: "ch_1", payment_intent: session.payment_intent, amount: 1000, reason: "fraudulent" } } })).status, 200);
  // The stop is asked for straight away, not at the next minute.
  for (let i = 0; i < 40 && !runpod.state.actions.some((a) => a.endsWith(":stop")); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(runpod.state.actions.some((a) => a.endsWith(":stop")));
  const mine = await json("/api/credit", ana);
  assert.equal(mine.frozen, true);
  assert.ok(mine.balance < 0.5);
  assert.match(mine.frozenWhy, /help@huggingfound\.test/);
  assert.equal((await json("/api/rent", ana)).stopReason, "frozen");
  assert.equal((await post("/api/rent/start", {}, ana)).status, 403);
  assert.equal((await post("/api/credit/checkout", { amount: 10, agree: true }, ana)).status, 403);
  // The owner's view, and nobody else's.
  assert.equal((await get("/api/credit/admin", ana)).status, 403);
  assert.equal((await get("/api/credit/admin")).status, 403);
  const owner = await signIn("owner@example.com");
  const all = await json("/api/credit/admin", owner);
  assert.equal(all.accounts.length, 1);
  assert.equal(all.accounts[0].frozen, true);
  assert.equal(all.runpodBalance, 500);
  assert.deepEqual(all.strays, []);
  // Set right by hand, with a note, by email address.
  assert.equal((await post("/api/credit/admin", { email: "ana@example.com", action: "adjust", usd: 5 }, owner)).status, 400);
  assert.equal((await post("/api/credit/admin", { email: "ana@example.com", action: "adjust", usd: 12, note: "dispute withdrawn" }, owner)).status, 200);
  const lifted = await (await post("/api/credit/admin", { email: "ana@example.com", action: "unfreeze", note: "dispute withdrawn" }, owner)).json();
  assert.equal(lifted.frozen, false);
  const started = await post("/api/rent/start", {}, ana);
  assert.equal(started.status, 200);
  // The answer is the machine as it is now, not the stopped one seen a moment ago; the meter counts it as running.
  assert.notEqual((await started.json()).status, "EXITED");
  await server.checkCredit();
  assert.notEqual((await server.credit.managed.overview()).machines[0].state, "EXITED");
});

test("deleting the account deletes the machine rented on credit, and the record of the money stays", async () => {
  const id = stripeState.created.at(-1).form.client_reference_id;
  assert.equal((await post("/api/account/delete", {}, ana)).status, 200);
  assert.ok(Object.values(runpod.state.pods).filter((p) => /^hf-/.test(p.name)).every((p) => p.status === "TERMINATED"));
  assert.ok(fs.existsSync(path.join(home, "credit", `${id}.jsonl`)));
  const overview = await server.credit.managed.overview();
  assert.ok(overview.machines.every((m) => m.state === "gone"));
});

test("an account deleted while paused does not start clean with the same address, until the owner clears it", async () => {
  const cal = await signIn("cal@example.com");
  const id = server.accounts.findId("cal@example.com");
  server.credit.managed.freeze(id, "a test");
  assert.equal((await post("/api/account/delete", {}, cal)).status, 200);
  const back = await signIn("cal@example.com");
  assert.notEqual(server.accounts.findId("cal@example.com"), id);
  const credit = (await json("/api/state", back)).credit;
  assert.equal(credit.eligible, false);
  assert.match(credit.why, /paused for this address/);
  assert.equal((await json("/api/rent/options", back)).configured, false);
  // The mark is not the address.
  assert.doesNotMatch(fs.readFileSync(path.join(home, "credit", "machines.json"), "utf8"), /cal@example/);
  const owner = await signIn("owner@example.com");
  assert.equal((await json("/api/credit/admin", owner)).barred.length, 1);
  assert.equal((await post("/api/credit/admin", { email: "cal@example.com", action: "unfreeze", note: "cleared" }, owner)).status, 200);
  assert.equal((await json("/api/state", back)).credit.eligible, true);
  // An account in good standing leaves no mark.
  const dee = await signIn("dee@example.com");
  await post("/api/account/delete", {}, dee);
  assert.equal((await json("/api/state", await signIn("dee@example.com"))).credit.eligible, true);
});

test("with a key of their own and credit both, credit pays while there is any, and the person can say which it is to be", async () => {
  // Ben has a key of his own and no credit: his own account is billed, and there is nothing to choose between.
  assert.equal((await post("/api/settings", { RUNPOD_API_KEY: OWN_KEY }, ben)).status, 200);
  assert.deepEqual((await json("/api/state", ben)).credit.pay, { pay: "own", said: false, providers: ["runpod"] });
  assert.deepEqual((await json("/api/rent/options?fresh=1", ben)).providers.managed, { runpod: false, vast: false });
  // Credit arrives: it was bought to be used, so it pays, at the price with the fee.
  const owner = await signIn("owner@example.com");
  assert.equal((await post("/api/credit/admin", { email: "ben@example.com", action: "adjust", usd: 25, note: "a test" }, owner)).status, 200);
  assert.deepEqual((await json("/api/state", ben)).credit.pay, { pay: "credit", said: false, providers: ["runpod"] });
  let options = await json("/api/rent/options", ben);
  assert.deepEqual(options.providers.managed, { runpod: true, vast: false });
  assert.equal(options.tiers.find((t) => t.gb === 24).pricePerHour, 0.484);
  assert.deepEqual(options.balance, { usd: 25, prepaid: true, managed: true });
  // He says his own account should be billed: no fee, and no credit used.
  assert.equal((await post("/api/settings", { RENT_PAY: "sometimes" }, ben)).status, 400);
  assert.equal((await post("/api/settings", { RENT_PAY: "own" }, ben)).status, 200);
  assert.deepEqual((await json("/api/state", ben)).credit.pay, { pay: "own", said: true, providers: ["runpod"] });
  options = await json("/api/rent/options", ben);
  assert.deepEqual(options.providers.managed, { runpod: false, vast: false });
  assert.equal(options.tiers.find((t) => t.gb === 24).pricePerHour, 0.44);
  // And back: the machine is rented from the site's account under his account's name, and stays there whatever is said afterwards.
  assert.equal((await post("/api/settings", { RENT_PAY: "credit" }, ben)).status, 200);
  const rented = await (await post("/api/rent", { gb: 24, diskGb: 50 }, ben)).json();
  assert.equal(rented.managed, true);
  assert.equal(rented.costPerHour, 0.484);
  assert.match(runpod.state.created.at(-1).name, /^hf-[a-f0-9]{24}$/);
  assert.equal((await post("/api/settings", { RENT_PAY: "own" }, ben)).status, 200);
  assert.equal((await json("/api/rent", ben)).managed, true);
  assert.equal((await post("/api/rent/delete", {}, ben)).status, 200);
  assert.equal(runpod.state.pods[rented.id].status, "TERMINATED");
  assert.equal((await post("/api/settings", { RENT_PAY: "", RUNPOD_API_KEY: "" }, ben)).status, 200);
  assert.equal((await json("/api/state", ben)).credit.pay, null);
});

test("a guest's machine record is never mixed into an account that has a machine of its own", () => {
  const accounts = server.accounts;
  const user = accounts.findOrCreate({ email: "eve@example.com" });
  accounts.saveSettings(user.id, { RUNPOD_POD_ID: "podmine", RUNPOD_POD_MANAGED: "1", RUNPOD_POD_BASE: "0.44" });
  const guest = accounts.guest();
  accounts.saveSettings(guest.id, { VAST_API_KEY: "vast_key_of_the_guest", RUNPOD_POD_ID: "999", RUNPOD_POD_PROVIDER: "vast", RUNPOD_POD_URL: "http://elsewhere", RUNPOD_IDLE_MINUTES: "0" });
  accounts.adopt(guest.id, user.id);
  const merged = accounts.settings(user.id);
  // The key comes over; the machine stays the account's, with nothing of the other's beside it.
  assert.equal(merged.VAST_API_KEY, "vast_key_of_the_guest");
  assert.equal(merged.RUNPOD_POD_ID, "podmine");
  assert.equal(merged.RUNPOD_POD_MANAGED, "1");
  assert.equal(merged.RUNPOD_POD_PROVIDER, undefined);
  assert.equal(merged.RUNPOD_POD_URL, undefined);
  // With no machine of its own, an account takes the guest's whole, as before.
  const other = accounts.findOrCreate({ email: "fay@example.com" });
  const guest2 = accounts.guest();
  accounts.saveSettings(guest2.id, { VAST_API_KEY: "k", RUNPOD_POD_ID: "999", RUNPOD_POD_PROVIDER: "vast" });
  accounts.adopt(guest2.id, other.id);
  assert.equal(accounts.settings(other.id).RUNPOD_POD_PROVIDER, "vast");
});

test("starts and stops on the site's account are so many a minute for one person", async () => {
  const gus = await signIn("gus@example.com");
  const codes = [];
  for (let i = 0; i < 14; i++) codes.push((await post("/api/rent/stop", {}, gus)).status);
  assert.deepEqual(codes.slice(0, 12), Array(12).fill(404));
  assert.deepEqual(codes.slice(12), [429, 429]);
  // Looking is not counted.
  assert.equal((await get("/api/rent", gus)).status, 200);
});

test("a site without a key of its own rents on nobody's credit", async () => {
  const plain = createServer({ envFile: path.join(home, ".env2"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: hub.base, hosted: true, refreshHours: 0, accountsDir: path.join(home, "accounts2"), accountsSecret: "test-accounts-secret-0123456789", idleWatch: false, credit: { runpodKey: "", vastKey: "" } });
  await new Promise((resolve) => plain.listen(0, "127.0.0.1", resolve));
  const at = `http://127.0.0.1:${plain.address().port}`;
  assert.equal((await (await fetch(`${at}/api/state`)).json()).credit, null);
  assert.equal((await fetch(`${at}/api/credit`)).status, 404);
  assert.equal((await fetch(`${at}/api/stripe/webhook`, { method: "POST", body: "{}" })).status, 404);
  plain.close();
});

test("with one of Stripe's test keys, whose cards anyone can look up, paying in is the owner's alone; with a live key a payment made on a test page is not credit", async () => {
  const trial = createServer({ envFile: path.join(home, ".env3"), scanFile: path.join(home, "scan.json"), voicesFile: path.join(home, "voices.json"), hubBase: hub.base, civitaiBase: dead, redditAuthBase: dead, redditApiBase: dead, githubBase: dead, hnBase: dead, lemmyBase: dead, youtubeBase: dead, hosted: true, refreshHours: 0, accountsDir: path.join(home, "accounts3"), accountsSecret: "test-accounts-secret-0123456789", googleClientId: CLIENT, googleJwks: `http://127.0.0.1:${jwks.address().port}/certs`, runpodBase: runpod.base, runpodStatusTtl: 0, idleWatch: false, siteOrigin: "https://huggingfound.test", adminEmails: ["owner@example.com"], credit: { runpodKey: SITE_KEY, stripeKey: "sk_test_site", stripeWebhookSecret: WHSEC, stripeBase: `http://127.0.0.1:${stripeStub.address().port}`, dir: path.join(home, "credit3") } });
  await new Promise((resolve) => trial.listen(0, "127.0.0.1", resolve));
  try {
    const at = `http://127.0.0.1:${trial.address().port}`;
    const ask = (p, body, cookie = "") => fetch(at + p, { method: body ? "POST" : "GET", headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const enter = async (email) => cookieOf(await ask("/api/auth/google", { credential: idToken(email) }));
    const told = (event) => {
      const raw = JSON.stringify(event);
      return fetch(`${at}/api/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": signWebhook(raw, WHSEC) }, body: raw });
    };
    const paid = (id, account) => ({ id, livemode: false, mode: "payment", payment_status: "paid", currency: "usd", amount_subtotal: 1000, client_reference_id: account, metadata: { kind: "credit", account }, payment_intent: `pi_${id}` });
    // Anyone else: credit is here, paying for it is not, and no page is made at Stripe.
    const hal = await enter("hal@example.com");
    const his = (await (await ask("/api/state", null, hal)).json()).credit;
    assert.equal(his.eligible, true);
    assert.equal(his.payments, false);
    assert.equal(his.sandbox, undefined);
    const pages = stripeState.created.length;
    assert.equal((await ask("/api/credit/checkout", { amount: 10, agree: true }, hal)).status, 503);
    assert.equal(stripeState.created.length, pages);
    // A page he had open from before, paid with a test card: Stripe's word comes, and it is not credit.
    const halId = trial.accounts.findId("hal@example.com");
    assert.equal((await told({ type: "checkout.session.completed", data: { object: paid("cs_test_before", halId) } })).status, 200);
    stripeState.sessions.cs_test_before = paid("cs_test_before", halId);
    await ask("/api/credit/confirm", { session: "cs_test_before" }, hal);
    assert.equal((await (await ask("/api/credit", null, hal)).json()).balance, 0);
    // The owner tries the whole of it, and is told it is test mode.
    const owner = await enter("owner@example.com");
    const theirs = (await (await ask("/api/state", null, owner)).json()).credit;
    assert.equal(theirs.payments, true);
    assert.equal(theirs.sandbox, true);
    const res = await ask("/api/credit/checkout", { amount: 10, agree: true }, owner);
    assert.equal(res.status, 200);
    assert.match((await res.json()).url, /cs_test_/);
    const session = stripeState.sessions[stripeState.created.at(-1).id];
    session.payment_status = "paid";
    assert.equal((await told({ type: "checkout.session.completed", data: { object: session } })).status, 200);
    assert.equal((await (await ask("/api/credit", null, owner)).json()).balance, 10);
    // The site with a live key: Stripe's word of a test payment, were it ever to come, adds nothing.
    const ivy = await signIn("ivy@example.com");
    const ivyId = server.accounts.findId("ivy@example.com");
    assert.equal((await json("/api/state", ivy)).credit.sandbox, undefined);
    assert.equal((await hook({ type: "checkout.session.completed", data: { object: paid("cs_test_stray", ivyId) } })).status, 200);
    assert.equal((await hook({ type: "checkout.session.completed", data: { object: { ...paid("cs_live_odd", ivyId), livemode: false } } })).status, 200);
    assert.equal((await json("/api/credit", ivy)).balance, 0);
    assert.equal((await hook({ type: "checkout.session.completed", data: { object: { ...paid("cs_live_real", ivyId), livemode: true } } })).status, 200);
    assert.equal((await json("/api/credit", ivy)).balance, 10);
  } finally {
    trial.close();
  }
});
