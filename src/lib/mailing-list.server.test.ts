import assert from "node:assert/strict";
import test from "node:test";
import {
  _resetMailingSql,
  _testInsertLead,
  consentOnly,
  issueUnsubscribeToken,
  listMailingList,
  mailingListToCsv,
  markUnsubscribed,
  markVerified,
  upsertMailingList,
  verifyUnsubscribeToken,
} from "./mailing-list.server.ts";
import { CONSENT_VERSION, consentLabel } from "./mailing-list.ts";

test("unsubscribe tokens bind to one email and reject a tampered signature", () => {
  const token = issueUnsubscribeToken("Bob@Crull.com");
  assert.equal(typeof token, "string");
  const ok = verifyUnsubscribeToken(token as string);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.email, "bob@crull.com");
  const raw = token as string;
  const bad = verifyUnsubscribeToken(raw.slice(0, -1) + (raw.endsWith("a") ? "b" : "a"));
  assert.equal(bad.ok, false);
  assert.equal(verifyUnsubscribeToken("not-a-token").ok, false);
});

test("consent is stored, unique emails are aggregated, and unsubscribed addresses leave the consent-only CSV", async () => {
  _resetMailingSql();
  const text = consentLabel("Reimago", false);
  await _testInsertLead({
    id: "lead-a",
    email: "Alex@Example.com",
    mode: "reimagine",
    attribution: { site: "acme", site_name: "Acme Web" },
    created_at: "2026-01-01T12:00:00.000Z",
    marketing_consent: true,
    marketing_consent_text: text,
    marketing_consent_version: CONSENT_VERSION,
  });
  await upsertMailingList({ email: "Alex@Example.com", consented: true, consentText: text, consentVersion: CONSENT_VERSION, siteTag: "Acme Web", at: new Date("2026-01-01T12:00:00.000Z") });
  await _testInsertLead({
    id: "lead-b",
    email: "alex@example.com",
    mode: "new_site",
    created_at: "2026-02-01T12:00:00.000Z",
    marketing_consent: false,
    marketing_consent_text: text,
    marketing_consent_version: CONSENT_VERSION,
  });
  await upsertMailingList({ email: "alex@example.com", consented: false, consentText: text, consentVersion: CONSENT_VERSION, at: new Date("2026-02-01T12:00:00.000Z") });
  await _testInsertLead({ id: "lead-old", email: "old@example.com", created_at: "2025-12-01T12:00:00.000Z", marketing_consent: null });
  await upsertMailingList({ email: "old@example.com", at: new Date("2025-12-01T12:00:00.000Z") });
  await markVerified("ALEX@example.com");

  const all = await listMailingList();
  const alex = all.find((r) => r.email === "alex@example.com");
  const older = all.find((r) => r.email === "old@example.com");
  assert.ok(alex);
  assert.ok(older);
  assert.equal(alex!.lead_count, 2);
  assert.deepEqual(alex!.form_types.sort(), ["new_site", "reimagine"]);
  assert.ok(alex!.site_tags.includes("Acme Web"));
  assert.equal(alex!.consent, "yes");
  assert.equal(alex!.consent_version, CONSENT_VERSION);
  assert.equal(alex!.verified, true);
  assert.equal(older!.consent, "unknown");
  assert.equal(older!.verified, false);

  const yesOnly = await listMailingList({ consent: "yes" });
  assert.equal(yesOnly.length, 1);
  assert.equal(yesOnly[0]!.email, "alex@example.com");
  const verifiedOnly = await listMailingList({ verified: "yes" });
  assert.equal(verifiedOnly.length, 1);
  const searched = await listMailingList({ q: "old@" });
  assert.equal(searched.length, 1);

  await markUnsubscribed("alex@example.com", "admin");
  const after = await listMailingList();
  const alex2 = after.find((r) => r.email === "alex@example.com");
  assert.equal(alex2!.consent, "unsubscribed");
  const csvRows = consentOnly(after);
  assert.equal(csvRows.find((r) => r.email === "alex@example.com"), undefined);
  const csv = mailingListToCsv(consentOnly(after));
  assert.match(csv, /email,first_seen_chicago/);
  assert.doesNotMatch(csv, /alex@example.com/);

  // Re-consent after unsubscribe is allowed.
  await upsertMailingList({ email: "alex@example.com", consented: true, consentText: text, consentVersion: CONSENT_VERSION });
  const again = (await listMailingList()).find((r) => r.email === "alex@example.com");
  assert.equal(again!.consent, "yes");
});
