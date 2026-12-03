import assert from "node:assert/strict";
import test from "node:test";
import { cleanMailingFilters, consentLabel, CONSENT_VERSION, MAILING_CSV_COLUMNS } from "./mailing-list.ts";

test("consent label uses Reimago on the house site and the reseller name on a reseller site", () => {
  assert.equal(consentLabel("Anything", false), "Email me tips and offers from Reimago. Unsubscribe anytime.");
  assert.equal(consentLabel("Acme Web", true), "Email me tips and offers from Acme Web. Unsubscribe anytime.");
  assert.equal(CONSENT_VERSION, "v1");
});

test("cleanMailingFilters accepts consent and verified flags", () => {
  assert.deepEqual(cleanMailingFilters({ q: "  Bob@X.com ", consent: "yes", verified: "true" }), { q: "bob@x.com", consent: "yes", verified: "yes" });
  assert.equal(cleanMailingFilters({ consent: "maybe" }).consent, "");
});

test("csv columns stay stable", () => {
  assert.ok(MAILING_CSV_COLUMNS.includes("email"));
  assert.ok(MAILING_CSV_COLUMNS.includes("consent"));
  assert.ok(MAILING_CSV_COLUMNS.includes("verified"));
});
