import assert from "node:assert/strict";
import { test } from "node:test";
import { BILLING_NOT_READY, CARD_NEVER_HERE, noneBillingProvider, resolveBillingProvider } from "./billing.ts";

test("billing has no provider yet and never asks for a card number", async () => {
  const billing = resolveBillingProvider();
  assert.equal(billing.id, "none");
  assert.equal(billing.connected, false);
  assert.equal(billing.label, BILLING_NOT_READY);
  assert.match(CARD_NEVER_HERE, /never pass through/i);
  const setup = await billing.createSetupSession("acct");
  assert.equal(setup.ok, false);
  if (!setup.ok) assert.match(setup.error, /not set up/i);
  assert.deepEqual(await billing.listPaymentMethods("acct"), []);
  assert.deepEqual(await billing.listInvoices("acct"), []);
  assert.equal(await billing.getSubscription("acct"), undefined);
  const cancel = await billing.cancelSubscription("acct");
  assert.equal(cancel.ok, false);
  // The adapter interface is what a later hosted-fields provider will implement.
  for (const name of ["createSetupSession", "listPaymentMethods", "listInvoices", "getSubscription", "cancelSubscription"] as const) {
    assert.equal(typeof noneBillingProvider[name], "function");
  }
});
