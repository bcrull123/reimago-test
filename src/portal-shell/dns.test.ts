import assert from "node:assert/strict";
import { test } from "node:test";
import { isApexName, isSensitiveDelete, normalizeRecordName, ownedZones, validateDnsRecord, zoneAllowed } from "./dns.ts";
import { createMemoryDnsProvider } from "./dns-memory.ts";
import { noneDnsProvider } from "./dns-none.ts";

test("record name normalization and apex detection", () => {
  assert.equal(normalizeRecordName("@", "cafe510.example"), "@");
  assert.equal(normalizeRecordName("cafe510.example", "cafe510.example"), "@");
  assert.equal(normalizeRecordName("www.cafe510.example", "cafe510.example"), "www");
  assert.equal(normalizeRecordName("www", "cafe510.example"), "www");
  assert.equal(isApexName("@", "cafe510.example"), true);
  assert.equal(isApexName("www", "cafe510.example"), false);
});

test("validateDnsRecord accepts good A/MX/CNAME and rejects bad values", () => {
  const a = validateDnsRecord({ zone: "cafe510.example", name: "@", type: "A", value: "203.0.113.10" });
  assert.equal(a.ok, true);
  const bad = validateDnsRecord({ zone: "cafe510.example", name: "@", type: "A", value: "999.1.1.1" });
  assert.equal(bad.ok, false);
  const cnameApex = validateDnsRecord({ zone: "cafe510.example", name: "@", type: "CNAME", value: "elsewhere.example" });
  assert.equal(cnameApex.ok, false);
  const mx = validateDnsRecord({ zone: "cafe510.example", name: "@", type: "MX", value: "10 mail.cafe510.example", priority: 10 });
  assert.equal(mx.ok, true);
  const txt = validateDnsRecord({ zone: "cafe510.example", name: "@", type: "TXT", value: "v=spf1 -all" });
  assert.equal(txt.ok, true);
});

test("MX, NS, and apex deletes are sensitive", () => {
  assert.equal(isSensitiveDelete({ zone: "cafe510.example", name: "@", type: "A" }), true);
  assert.equal(isSensitiveDelete({ zone: "cafe510.example", name: "@", type: "MX" }), true);
  assert.equal(isSensitiveDelete({ zone: "cafe510.example", name: "www", type: "NS" }), true);
  assert.equal(isSensitiveDelete({ zone: "cafe510.example", name: "www", type: "CNAME" }), false);
});

test("ownedZones only includes the customer's live domains", () => {
  const zones = ownedZones([{ live_domain: "https://Cafe510.example/path" }, { live_domain: "" }, { live_domain: "not a host" }]);
  assert.deepEqual(zones, ["cafe510.example"]);
  assert.equal(zoneAllowed("cafe510.example", zones), true);
  assert.equal(zoneAllowed("other.example", zones), false);
});

test("the none adapter stays disconnected", async () => {
  assert.equal(noneDnsProvider.connected, false);
  const listed = await noneDnsProvider.listRecords("cafe510.example");
  assert.deepEqual(listed, []);
  const add = await noneDnsProvider.apply({ op: "add", zone: "cafe510.example", name: "@", type: "A", value: "203.0.113.10" });
  assert.equal(add.ok, false);
});

test("memory adapter add/update/delete and extra confirm for MX", async () => {
  const dns = createMemoryDnsProvider();
  const added = await dns.apply({ op: "add", zone: "cafe510.example", name: "@", type: "A", value: "203.0.113.10" });
  assert.equal(added.ok, true);
  if (!added.ok) return;
  assert.equal(added.records.length, 1);
  const mx = await dns.apply({ op: "add", zone: "cafe510.example", name: "@", type: "MX", value: "10 mail.cafe510.example", priority: 10 });
  assert.equal(mx.ok, true);
  if (!mx.ok) return;
  const mxRec = mx.records.find((r) => r.type === "MX")!;
  const blocked = await dns.apply({ op: "delete", zone: "cafe510.example", id: mxRec.id });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.needsConfirm, true);
  const gone = await dns.apply({ op: "delete", zone: "cafe510.example", id: mxRec.id, confirmSensitive: true });
  assert.equal(gone.ok, true);
  if (gone.ok) assert.equal(gone.records.some((r) => r.type === "MX"), false);
  const a = (await dns.listRecords("cafe510.example"))[0]!;
  const updated = await dns.apply({ op: "update", zone: "cafe510.example", id: a.id, value: "203.0.113.20" });
  assert.equal(updated.ok, true);
  if (updated.ok) assert.equal(updated.records[0]?.value, "203.0.113.20");
});
