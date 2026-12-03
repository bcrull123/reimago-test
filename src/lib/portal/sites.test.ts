import assert from "node:assert/strict";
import test from "node:test";
import { createCustomer, createSite, getCustomer, listSites, parseCustomerInput, parseSiteInput, portalSql, saveVersion, assertSiteOwner, primarySite } from "./db.server.ts";
import { handlePortalApi } from "./api.server.ts";
import { issueSession, sessionCookie } from "./auth.server.ts";

async function seedR20Customer() {
  const sql = await portalSql();
  // Simulate a pre-migration r20 row: customer has hosting columns, no portal_sites yet.
  // migrateToSites already ran on first portalSql(); insert a customer the old way then call migrate again.
  await sql.query(
    `insert into portal_customers (id, name, email, phone, made_site_id, live_domain, host, protocol, port, username, password_cipher, web_root, daily_limit, monthly_limit)
     values ('custold1','Old Bob','oldbob@example.com','','aaaaaaaaaaaaaaaa','oldsite.example','sftp.example','sftp',22,'bob','cipher-old','/public_html',10,50)`,
  );
  const { migrateToSites } = await import("./db.server.ts");
  const result = await migrateToSites(sql);
  return result;
}

test("r20 single-site customers migrate into portal_sites without losing hosting or domain fields", async () => {
  const result = await seedR20Customer();
  assert.ok(result.sites_created >= 1);
  const sites = await listSites("custold1");
  assert.equal(sites.length, 1);
  assert.equal(sites[0]!.live_domain, "oldsite.example");
  assert.equal(sites[0]!.host, "sftp.example");
  assert.equal(sites[0]!.username, "bob");
  const customer = await getCustomer("custold1");
  assert.equal(customer?.live_domain, "oldsite.example");
  assert.equal(customer?.password_cipher, "cipher-old");
  // Idempotent: running again creates no extra sites.
  const sql = await portalSql();
  const { migrateToSites } = await import("./db.server.ts");
  const again = await migrateToSites(sql);
  assert.equal(again.sites_created, 0);
  assert.equal((await listSites("custold1")).length, 1);
});

test("one email can own several sites, including preview-only sites with no hosting, and a customer cannot touch someone else's site", async () => {
  const parsed = parseCustomerInput({ name: "Ann", email: "ann@example.com", made_site_id: "bbbbbbbbbbbbbbbb" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const customer = await createCustomer(parsed.data, "");
  const first = await listSites(customer.id);
  assert.equal(first.length, 1);
  assert.equal(first[0]!.preview_only, true);

  const siteIn = parseSiteInput({ made_site_id: "cccccccccccccccc", live_domain: "second.example" });
  assert.equal(siteIn.ok, true);
  if (!siteIn.ok) return;
  const second = await createSite(customer.id, siteIn.data, "");
  assert.equal(second.preview_only, true);
  assert.equal((await listSites(customer.id)).length, 2);

  const otherIn = parseCustomerInput({ name: "Eve", email: "eve@example.com", made_site_id: "dddddddddddddddd", host: "host.example", username: "eve" });
  assert.equal(otherIn.ok, true);
  if (!otherIn.ok) return;
  const eve = await createCustomer(otherIn.data, "cipher-eve");
  const eveSite = (await listSites(eve.id))[0]!;

  assert.equal(await assertSiteOwner(eveSite.id, customer.id), undefined);
  assert.ok(await assertSiteOwner(second.id, customer.id));
  assert.equal(await assertSiteOwner("nosuchsite", customer.id), undefined);

  const files = [{ path: "index.html", type: "text/html", bytes: Buffer.from("<html>ok</html>"), sha256: "x" }];
  const ver = await saveVersion(customer.id, "baseline", "ann site two", files, undefined, second.id);
  const stolen = await saveVersion(eve.id, "baseline", "eve", files, undefined, eveSite.id);

  const cookie = sessionCookie(issueSession(customer.id), false);
  const headers = { cookie, "x-rmg-portal": "1", origin: "https://reimago-test.grok.me", "content-type": "application/json" };

  const pick = await handlePortalApi(new Request("https://reimago-test.grok.me/portal/api/me", { headers }), "me");
  assert.equal(pick.status, 200);
  const pickBody = (await pick.json()) as { pick?: boolean; sites?: { id: string }[] };
  assert.equal(pickBody.pick, true);
  assert.equal(pickBody.sites?.length, 2);

  const own = await handlePortalApi(new Request(`https://reimago-test.grok.me/portal/api/me?site=${second.id}`, { headers }), "me");
  assert.equal(own.status, 200);
  const ownBody = (await own.json()) as { site?: { id: string; preview_only: boolean } };
  assert.equal(ownBody.site?.id, second.id);
  assert.equal(ownBody.site?.preview_only, true);

  const other = await handlePortalApi(new Request(`https://reimago-test.grok.me/portal/api/me?site=${eveSite.id}`, { headers }), "me");
  assert.equal(other.status, 404);

  const approve = await handlePortalApi(
    new Request(`https://reimago-test.grok.me/portal/api/rollback/${stolen.id}`, { method: "POST", headers, body: "{}" }),
    `rollback/${stolen.id}`,
  );
  assert.ok(approve.status === 404 || approve.status === 400, `expected 404/400, got ${approve.status}`);

  const previewOnlyPublish = await handlePortalApi(
    new Request(`https://reimago-test.grok.me/portal/api/rollback/${ver.id}`, { method: "POST", headers, body: "{}" }),
    `rollback/${ver.id}`,
  );
  assert.equal(previewOnlyPublish.status, 400);
  const pubBody = (await previewOnlyPublish.json()) as { error?: string };
  assert.match(pubBody.error ?? "", /preview only/i);

  void primarySite;
});
