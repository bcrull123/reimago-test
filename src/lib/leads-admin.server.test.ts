import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanLeadInput, newLeadId } from "./leads.ts";
import { deleteLead, listLeads, planDuplicateRemovals, removeDuplicateLeads, saveLead } from "./leads.server.ts";
import { listMailingList, markUnsubscribed, upsertMailingList } from "./mailing-list.server.ts";
import { listAdminAudit, writeAdminAudit } from "./admin-audit.server.ts";
import { handleAdminApi } from "./admin-api.server.ts";
import { sessionCookie } from "./admin-auth.server.ts";
import { appOrTestSql } from "./test-sql.server.ts";

const pick = { look_id: "", look: "", preview_url: "", pages: [] as string[], picked_at: "", formcarry_status: "", webhook_status: "", notify_status: "" };

async function putLead(opts: { email: string; mode?: string; source?: string; name?: string; at?: string }) {
  const input = cleanLeadInput({
    id: newLeadId(),
    mode: opts.mode ?? "reimagine",
    name: opts.name ?? "Ada",
    email: opts.email,
    source: opts.source ?? "Cafe 510",
    pick,
  });
  await saveLead(input, { userAgent: "test", country: "US" });
  if (opts.at) {
    const sql = await appOrTestSql();
    await sql.query("update leads set created_at=$2, updated_at=$2 where id=$1", [input.id, opts.at]);
  }
  return input.id;
}

test("removeDuplicateLeads keeps the most recent of each group and does not unsubscribe", async () => {
  const stamp = Date.now();
  const email = `dup-${stamp}@example.com`;
  await upsertMailingList({ email, consented: true, consentText: "yes", consentVersion: "1" });
  const a = await putLead({ email, name: "Old", at: "2026-01-01T00:00:00.000Z" });
  const b = await putLead({ email, name: "New", at: "2026-06-01T00:00:00.000Z" });
  const c = await putLead({ email, name: "Mid", at: "2026-03-01T00:00:00.000Z" });
  const other = await putLead({ email: `other-${stamp}@example.com`, at: "2026-04-01T00:00:00.000Z" });
  const empty = await putLead({ email: "", source: "Cafe 510", at: "2026-05-01T00:00:00.000Z" });
  const plan = await planDuplicateRemovals();
  assert.ok(plan.ids.includes(a));
  assert.ok(plan.ids.includes(c));
  assert.equal(plan.ids.includes(b), false);
  assert.equal(plan.ids.includes(other), false);
  const result = await removeDuplicateLeads();
  assert.ok(result.deleted >= 2);
  const left = await listLeads({ q: `dup-${stamp}`, limit: 50 });
  const ids = left.map((l) => l.id);
  assert.ok(ids.includes(b));
  assert.equal(ids.includes(a), false);
  assert.equal(ids.includes(c), false);
  const mail = (await listMailingList({ q: email }))[0];
  assert.ok(mail);
  assert.notEqual(mail!.consent, "unsubscribed");
  assert.ok(!mail!.unsubscribed_at);
  // empty-email row is still there (not grouped)
  const all = await listLeads({ limit: 5000 });
  assert.ok(all.some((l) => l.id === empty));
});

test("deleteLead removes only the lead row; delete+suppress leaves the mailing suppression in place", async () => {
  const email = `del-${Date.now()}@example.com`;
  await upsertMailingList({ email, consented: true, consentText: "yes", consentVersion: "1" });
  const id = await putLead({ email });
  const gone = await deleteLead(id);
  assert.equal(gone?.id, id);
  const still = await listLeads({ q: email, limit: 20 });
  assert.equal(still.some((l) => l.id === id), false);
  await markUnsubscribed(email, "admin");
  await writeAdminAudit("leads.delete", `deleted lead ${id}`);
  const mail = (await listMailingList({ q: email }))[0];
  assert.equal(mail?.consent, "unsubscribed");
  assert.ok(mail?.unsubscribed_at);
  // Re-submit without explicit consent stays suppressed.
  await upsertMailingList({ email });
  const again = (await listMailingList({ q: email }))[0];
  assert.equal(again?.consent, "unsubscribed");
  // Explicit re-consent is allowed.
  await upsertMailingList({ email, consented: true, consentText: "yes again", consentVersion: "1" });
  const yes = (await listMailingList({ q: email }))[0];
  assert.equal(yes?.consent, "yes");
  const audit = await listAdminAudit(20);
  assert.ok(audit.some((a) => a.action === "leads.delete" && a.detail.includes(id)));
});

test("admin API delete requires CSRF, unsubscribes, and never returns card or hosting secrets", async () => {
  const cp = "cp-r25adminleadstest1";
  const prev = {
    ADMIN_PATH: process.env.ADMIN_PATH,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
  };
  process.env.ADMIN_PATH = cp;
  process.env.ADMIN_PASSWORD = "correct-horse-battery";
  process.env.ADMIN_SESSION_SECRET = "test-admin-session-secret-ok";
  try {
    const email = `api-del-${Date.now()}@example.com`;
    await upsertMailingList({ email, consented: true, consentText: "yes", consentVersion: "1" });
    const id = await putLead({ email });
    const cookieLine = sessionCookie(cp, false);
    const cookie = /rmg_admin=[^;]+/.exec(cookieLine)?.[0] ?? "";
    const noHeader = await handleAdminApi(
      new Request(`http://localhost/${cp}/api/lead/${id}`, { method: "DELETE", headers: { cookie, origin: "http://localhost" } }),
      cp,
      `lead/${id}`,
    );
    assert.equal(noHeader.status, 400);
    const res = await handleAdminApi(
      new Request(`http://localhost/${cp}/api/lead/${id}`, {
        method: "DELETE",
        headers: { cookie, origin: "http://localhost", "x-rmg-admin": "1" },
      }),
      cp,
      `lead/${id}`,
    );
    assert.equal(res.status, 200, await res.clone().text());
    const body = await res.text();
    assert.equal(body.includes("password"), false);
    const mail = (await listMailingList({ q: email }))[0];
    assert.equal(mail?.consent, "unsubscribed");
    const audit = await listAdminAudit(20);
    assert.ok(audit.some((a) => a.action === "leads.delete"));
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
