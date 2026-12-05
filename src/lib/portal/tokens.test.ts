import { test } from "node:test";
import assert from "node:assert/strict";
import { gasPayload, readGasPass, canSpend, chargeFor, cleanAutoFill, cleanDeposit, dollarsToMillis, money, outOfTokens, shouldAutoFill, tankLevel, tokenName } from "./tokens.ts";

test("r85: the tokens carry the install's own name and never the AI's", () => {
  assert.equal(tokenName({ HOUSE_TOKEN_NAME: "Bob Builder Tokens" }), "Bob Builder Tokens");
  assert.equal(tokenName({}), "Builder Tokens");
  assert.equal(tokenName({ HOUSE_TOKEN_NAME: "Claude Tokens" }), "Builder Tokens");
});

test("r85: money is shown to the cent", () => {
  assert.equal(money(dollarsToMillis(10)), "$10.00");
  assert.equal(money(9424), "$9.42");
  assert.equal(money(70), "$0.07");
  assert.equal(money(-1200), "-$1.20");
});

test("r85: a change costs its AI cost times the markup, rounded up to the cent", () => {
  assert.equal(chargeFor(0, 3), 0);
  assert.equal(chargeFor(41, 3), 130, "$0.041 of AI at 3x is $0.123, charged as $0.13");
  assert.equal(chargeFor(1, 3), 10, "never less than a cent when anything was used");
  assert.equal(chargeFor(250, 0.5), 250, "never below cost");
});

test("r85: any balance above zero lets one more change start", () => {
  assert.equal(canSpend(10), true);
  assert.equal(canSpend(0), false);
  assert.equal(canSpend(-40), false);
  assert.match(outOfTokens("Bob Builder Tokens", true), /Add more/);
  assert.match(outOfTokens("Bob Builder Tokens", false), /Confirm your email/);
});

test("r85: deposits are between $5 and $500", () => {
  assert.equal(cleanDeposit("$20"), 20);
  assert.equal(cleanDeposit(50.5), 50.5);
  assert.equal(cleanDeposit(1), undefined);
  assert.equal(cleanDeposit(5000), undefined);
  assert.equal(cleanDeposit("lots"), undefined);
});

test("r85: the gauge reads against the last fill-up, and auto fill-up tops it up when low", () => {
  assert.equal(tankLevel(5000, 10000), 0.5);
  assert.equal(tankLevel(30000, 10000), 1);
  assert.equal(tankLevel(-10, 10000), 0);
  assert.equal(tankLevel(500, 0), 0);
  assert.deepEqual(cleanAutoFill({ on: true, below: "5", add: 20 }), { on: true, below: 5, add: 20 });
  assert.deepEqual(cleanAutoFill({ on: "yes", below: 5000, add: 1 }), { on: false, below: 5, add: 20 });
  assert.equal(shouldAutoFill({ on: true, below: 5, add: 20 }, 4990), true);
  assert.equal(shouldAutoFill({ on: true, below: 5, add: 20 }, 5000), false);
  assert.equal(shouldAutoFill({ on: false, below: 5, add: 20 }, 0), false);
});

test("r89: a gas pass is account, expiry, nonce and signature, and nothing else parses", () => {
  const payload = gasPayload("acct_1234abcd", 1796500000000, "0a1b2c3d4e5f6071");
  assert.equal(payload, "acct_1234abcd.1796500000000.0a1b2c3d4e5f6071");
  const sig = "a".repeat(64);
  assert.deepEqual(readGasPass(`${payload}.${sig}`), { accountId: "acct_1234abcd", expiresAt: 1796500000000, nonce: "0a1b2c3d4e5f6071", signature: sig, payload });
  for (const bad of ["", "x", `${payload}`, `${payload}.short`, `a.b.c.${sig}`, `${payload}.${sig}.extra`]) assert.equal(readGasPass(bad), undefined, bad);
});
