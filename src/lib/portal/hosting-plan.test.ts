import { test } from "node:test";
import assert from "node:assert/strict";
import { nextPaidUntil, onFreeAddress, planLabel, planOffer, removeKind, removeWarning } from "./hosting-plan.ts";

test("r94: the offer after the free design is hosting, with the gas inside it", () => {
  assert.deepEqual(planOffer({ hostingYear: 99, deposit: 20 }), { hosting: 99, deposit: 20, total: 99 });
  assert.deepEqual(planOffer({ hostingYear: 99.5, deposit: 0 }), { hosting: 99.5, deposit: 0, total: 99.5 });
  assert.deepEqual(planOffer({ hostingYear: 10, deposit: 20 }), { hosting: 10, deposit: 10, total: 10 });
});

test("r94: only a built site on a free address is asked", () => {
  const own = "this-server";
  assert.equal(onFreeAddress({ host: own, live_domain: "cafe501.bob.me", made_site_id: "a".repeat(16) }, own, "bob.me"), true);
  assert.equal(onFreeAddress({ host: own, live_domain: "rocketflier.com", made_site_id: "a".repeat(16) }, own, "bob.me"), false);
  assert.equal(onFreeAddress({ host: "sftp.example.com", live_domain: "x.bob.me", made_site_id: "a".repeat(16) }, own, "bob.me"), false);
  assert.equal(onFreeAddress({ host: own, live_domain: "bob.me", made_site_id: "a".repeat(16) }, own, "bob.me"), false);
  assert.equal(onFreeAddress({ host: own, live_domain: "cafe501.bob.me", made_site_id: "a".repeat(16) }, own, ""), false);
});

test("r94: a year is added to whichever is later, today or the paid-until day", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  assert.equal(nextPaidUntil(now).toISOString().slice(0, 10), "2027-12-05");
  assert.equal(nextPaidUntil(now, new Date("2027-03-01T00:00:00Z")).toISOString().slice(0, 10), "2028-03-01");
  assert.equal(nextPaidUntil(now, new Date("2025-01-01T00:00:00Z")).toISOString().slice(0, 10), "2027-12-05");
  assert.equal(planLabel("2027-12-05T18:00:00Z"), "Hosting paid until Dec 5, 2027");
  assert.equal(planLabel(""), "");
});

test("r94: what removing a site means depends on where it lives", () => {
  const own = "this-server";
  assert.equal(removeKind({ host: "sftp.example.com", live_domain: "rocketsalsa.com", made_site_id: "" }, own, "bob.me"), "outside");
  assert.equal(removeKind({ host: "", live_domain: "rocketsalsa.com", made_site_id: "" }, own, "bob.me"), "outside");
  assert.equal(removeKind({ host: own, live_domain: "cafe501.bob.me", made_site_id: "a".repeat(16) }, own, "bob.me"), "free");
  assert.equal(removeKind({ host: own, live_domain: "rocketflier.com", made_site_id: "a".repeat(16) }, own, "bob.me"), "own-name");
  assert.equal(removeKind({ host: own, live_domain: "later.com", made_site_id: "" }, own, "bob.me"), "name-only");
  assert.match(removeWarning("outside", "rocketsalsa.com"), /Nothing on its own server is touched/);
  assert.match(removeWarning("own-name", "rocketflier.com"), /stays registered to you/);
  assert.match(removeWarning("free", "cafe501.bob.me"), /goes offline/);
});
