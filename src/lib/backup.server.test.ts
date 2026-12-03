import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db";
import { BACKUP_TABLES, MAX_PART_BYTES, VERCEL_BUFFERED_RESPONSE_LIMIT } from "./backup-catalog.ts";
import { assembleBackupFromParts } from "./backup.ts";
import { _resetBackupLimits, backupRateLimited, buildBackupIndex, ensureBackupSchema, exportBackup, exportBackupPartById, restoreBackup } from "./backup.server.ts";

function sqlFromPglite(pg: PGlite): Sql {
  const run = async <T>(text: string, params: unknown[] = []) => {
    const res = await pg.query(text, params);
    return res.rows as T[];
  };
  const sql = (async <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> => {
    let text = strings[0] ?? "";
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return run<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => run<T>(text, params);
  return sql;
}

const SECRETS = [
  "SECRET_HASH_MUST_NOT_APPEAR",
  "SECRET_SESSION_MUST_NOT_APPEAR",
  "SECRET_CIPHER_MUST_NOT_APPEAR",
  "SECRET_KEYHASH_MUST_NOT_APPEAR",
  "SECRET_CODEHASH_MUST_NOT_APPEAR",
  "SECRET_PORTAL_HASH_MUST_NOT_APPEAR",
];

async function seed(sql: Sql): Promise<void> {
  await ensureBackupSchema(sql);
  await sql.query(
    `insert into admin_settings (id, owner_email, password_hash, admin_path, session_secret, brand_name, brand_color)
     values ('default', 'bob@example.com', $1, 'cp-testpath', $2, 'Reimago', '')`,
    [SECRETS[0], SECRETS[1]],
  );
  await sql.query(`insert into admin_audit (id, actor, action, detail) values ('aud1', 'admin', 'login', 'ok')`);
  await sql.query(
    `insert into leads (id, mode, name, email, change_requests, looks, picks, extras, attribution, notes)
     values ('lead1', 'new_site', 'Ada', 'ada@example.com', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, '{"site":"house"}'::jsonb, '[]'::jsonb)`,
  );
  await sql.query(`insert into mailing_list (email, consent) values ('ada@example.com', 'yes')`);
  await sql.query(`insert into preview_sites (id, host, data) values ('site1', 'example.com', '{"name":"Cafe"}'::jsonb)`);
  await sql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'hero.jpg', 'image/jpeg', $1)`, [
    Buffer.from("tiny-hero-bytes"),
  ]);
  await sql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'huge.bin', 'application/octet-stream', $1)`, [
    Buffer.alloc(200, 9),
  ]);
  await sql.query(`insert into render_times (kind, ms) values ('looks', 1200)`);
  await sql.query(
    `insert into reseller_sites (id, slug, name, domains, key_hash, key_hint) values ('rs1', 'acme', 'Acme', '["acme.test"]'::jsonb, $1, 'ab12')`,
    [SECRETS[3]],
  );
  await sql.query(`insert into reseller_usage (site_id, month, kind, count) values ('rs1', '2026-12', 'looks', 4)`);
  await sql.query(
    `insert into portal_customers (id, name, email, password_cipher) values ('c1', 'Ada', 'ada@example.com', $1)`,
    [SECRETS[2]],
  );
  await sql.query(
    `insert into portal_sites (id, customer_id, live_domain, password_cipher) values ('ps1', 'c1', 'ada.test', $1)`,
    [SECRETS[2]],
  );
  await sql.query(
    `insert into portal_accounts (id, name, email, password_hash, customer_id) values ('a1', 'Ada', 'ada@example.com', $1, 'c1')`,
    [SECRETS[5]],
  );
  await sql.query(
    `insert into portal_login_codes (id, customer_id, channel, code_hash, expires_at) values ('lc1', 'c1', 'link', $1, now() + interval '10 minutes')`,
    [SECRETS[4]],
  );
  await sql.query(
    `insert into portal_versions (id, customer_id, n, kind, summary, site_json, site_id)
     values ('v1', 'c1', 1, 'publish', 'first', '{"ok":true}'::jsonb, 'ps1')`,
  );
  await sql.query(`insert into portal_files (version_id, path, type, data, sha256) values ('v1', 'index.html', 'text/html', $1, 'abc')`, [
    Buffer.from("<html>ok</html>"),
  ]);
  await sql.query(`insert into portal_requests (id, customer_id, text, status, site_id) values ('rq1', 'c1', 'Make the hero bigger', 'received', 'ps1')`);
  await sql.query(`insert into portal_request_images (request_id, name, type, data) values ('rq1', 'ref.png', 'image/png', $1)`, [
    Buffer.from("png-bytes"),
  ]);
  await sql.query(`insert into portal_audit (id, customer_id, actor, action, detail, ip_hash, site_id) values ('pa1', 'c1', 'ada', 'login', 'ok', 'abcd', 'ps1')`);
  await sql.query(`insert into portal_billing_consent (account_id, renewal_terms, consented) values ('a1', 'v1 terms', true)`);
}

test("backup downloads are rate limited to a few tries per window", () => {
  _resetBackupLimits();
  assert.equal(backupRateLimited("t", 3, 60_000, 1_000), false);
  assert.equal(backupRateLimited("t", 3, 60_000, 1_010), false);
  assert.equal(backupRateLimited("t", 3, 60_000, 1_020), false);
  assert.equal(backupRateLimited("t", 3, 60_000, 1_030), true);
  assert.equal(backupRateLimited("other", 3, 60_000, 1_030), false);
  _resetBackupLimits();
});

test("export then restore on a throwaway store matches row counts and drops secrets", async () => {
  const src = new PGlite();
  const srcSql = sqlFromPglite(src);
  await seed(srcSql);
  const { file, bytes } = await exportBackup(srcSql, { release: "r26a", maxInline: 100 });
  const body = JSON.stringify(file);
  for (const secret of SECRETS) {
    assert.equal(body.includes(secret), false, `backup leaked ${secret}`);
  }
  assert.ok(bytes > 0);
  assert.equal(file.manifest.release, "r26a");
  assert.equal(file.tables.admin_settings[0]?.password_hash, "");
  assert.equal(file.tables.admin_settings[0]?.session_secret, "");
  assert.equal(file.tables.portal_customers[0]?.password_cipher, "");
  assert.equal(file.tables.portal_sites[0]?.password_cipher, "");
  assert.equal(file.tables.reseller_sites[0]?.key_hash, "");
  assert.equal(file.tables.portal_accounts[0]?.password_hash, "");
  assert.equal(file.tables.portal_login_codes[0]?.code_hash, "");
  const hero = file.tables.preview_images.find((r) => r.name === "hero.jpg");
  assert.equal((hero?.data as { encoding?: string })?.encoding, "base64");
  const huge = file.tables.preview_images.find((r) => r.name === "huge.bin");
  assert.equal((huge?.data as { omitted?: boolean })?.omitted, true);
  assert.equal(file.manifest.images.omitted, 1);
  assert.ok(file.manifest.needs_reentry.length >= 1);

  const dst = new PGlite();
  const dstSql = sqlFromPglite(dst);
  const restored = await restoreBackup(dstSql, file);
  const expected = Object.fromEntries(BACKUP_TABLES.map((t) => [t.name, file.tables[t.name]?.length ?? 0]));
  const got: Record<string, number> = {};
  for (const row of restored.tables) got[row.name] = row.rows;
  assert.deepEqual(got, expected);

  const live: Record<string, number> = {};
  for (const table of BACKUP_TABLES) {
    const rows = await dstSql.query<{ n: number }>(`select count(*)::int as n from ${table.name}`);
    live[table.name] = Number(rows[0]?.n ?? 0);
  }
  assert.deepEqual(live, expected);

  const settings = await dstSql.query<{ password_hash: string; session_secret: string }>("select password_hash, session_secret from admin_settings");
  assert.equal(settings[0]?.password_hash, "");
  assert.equal(settings[0]?.session_secret, "");

  const heroRows = await dstSql.query<{ data: Uint8Array }>("select data from preview_images where name = 'hero.jpg'");
  const heroBuf = Buffer.from(heroRows[0]?.data ?? []);
  assert.equal(heroBuf.toString(), "tiny-hero-bytes");

  await assert.rejects(() => restoreBackup(dstSql, file), /already has/);
  await src.close();
  await dst.close();
});


test("a realistically large image set is split into parts under 3 MiB and restores with matching bytes", async () => {
  const src = new PGlite();
  const srcSql = sqlFromPglite(src);
  await ensureBackupSchema(srcSql);
  await srcSql.query(`insert into preview_sites (id, host, data) values ('site1', 'example.com', '{"name":"Cafe"}'::jsonb)`);
  await srcSql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'a.jpg', 'image/jpeg', $1)`, [Buffer.alloc(1_600_000, 11)]);
  await srcSql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'b.jpg', 'image/jpeg', $1)`, [Buffer.alloc(1_600_000, 12)]);
  await srcSql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'c.jpg', 'image/jpeg', $1)`, [Buffer.alloc(1_600_000, 13)]);
  await srcSql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'hero.jpg', 'image/jpeg', $1)`, [Buffer.alloc(6_000_000, 14)]);

  const single = await exportBackup(srcSql, { release: "r26b" });
  assert.ok(single.bytes > VERCEL_BUFFERED_RESPONSE_LIMIT, `expected the old single-file export to exceed 4.5 MB, got ${single.bytes}`);

  const index = await buildBackupIndex(srcSql, { release: "r26b" });
  assert.equal(index.format, "reimago-backup-v2-index");
  assert.ok(index.parts.length >= 2);
  assert.equal(index.totals.rows, 5); // 1 preview_sites + 4 images, other tables created empty
  // empty tables still count 0 rows; preview_sites 1 + images 4 = 5, plus maybe 0 others
  assert.equal(index.tables.find((t) => t.name === "preview_images")?.rows, 4);

  const parts = [];
  for (const plan of index.parts) {
    const part = await exportBackupPartById(srcSql, plan.id, { release: "r26b", index });
    const bytes = Buffer.byteLength(JSON.stringify(part));
    assert.ok(bytes <= MAX_PART_BYTES + 32 * 1024, `${plan.id} was ${bytes} bytes`);
    parts.push(part);
  }
  const assembled = assembleBackupFromParts(index, parts);
  assert.equal(assembled.ok, true);
  if (!assembled.ok) return;
  const body = JSON.stringify(assembled.file);
  assert.equal(body.includes("SECRET_"), false);
  assert.ok(Buffer.byteLength(body) > VERCEL_BUFFERED_RESPONSE_LIMIT);

  const dst = new PGlite();
  const dstSql = sqlFromPglite(dst);
  const restored = await restoreBackup(dstSql, assembled.file);
  assert.equal(restored.tables.find((t) => t.name === "preview_images")?.rows, 4);
  const hero = await dstSql.query<{ data: Uint8Array }>("select data from preview_images where name = 'hero.jpg'");
  assert.equal(Buffer.from(hero[0]?.data ?? []).length, 6_000_000);
  assert.equal(Buffer.from(hero[0]?.data ?? [])[0], 14);
  const a = await dstSql.query<{ data: Uint8Array }>("select data from preview_images where name = 'a.jpg'");
  assert.equal(Buffer.from(a[0]?.data ?? []).length, 1_600_000);
  await src.close();
  await dst.close();
});


test("rows inserted after the index (including a new audit) do not break the assembled file", async () => {
  const src = new PGlite();
  const srcSql = sqlFromPglite(src);
  await ensureBackupSchema(srcSql);
  await srcSql.query(
    `insert into admin_audit (id, actor, action, detail) values ('aud-start', 'admin', 'backup.download', 'start file=reimago-backup-test.json')`,
  );
  await srcSql.query(
    `insert into leads (id, mode, name, email, change_requests, looks, picks, extras, attribution, notes)
     values ('lead-existing', 'new_site', 'Ada', 'ada@example.com', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb)`,
  );
  const index = await buildBackupIndex(srcSql, { release: "r26c" });
  assert.equal(index.tables.find((t) => t.name === "admin_audit")?.rows, 1);
  assert.equal(index.tables.find((t) => t.name === "leads")?.rows, 1);
  assert.ok(index.snapshot.at);

  await srcSql.query(
    `insert into admin_audit (id, actor, action, detail) values ('aud-later', 'admin', 'login', 'after snapshot')`,
  );
  await srcSql.query(
    `insert into leads (id, mode, name, email, change_requests, looks, picks, extras, attribution, notes)
     values ('lead-later', 'new_site', 'Bea', 'bea@example.com', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb)`,
  );

  const parts = [];
  for (const plan of index.parts) {
    const part = await exportBackupPartById(srcSql, plan.id, { release: "r26c", index });
    parts.push(part);
  }
  const assembled = assembleBackupFromParts(index, parts);
  assert.equal(assembled.ok, true);
  if (!assembled.ok) return;
  assert.equal(assembled.warnings.length, 0);
  assert.equal(assembled.file.tables.admin_audit.length, 1);
  assert.equal(assembled.file.tables.admin_audit[0]?.id, "aud-start");
  assert.equal(assembled.file.tables.leads.length, 1);
  assert.equal(assembled.file.tables.leads[0]?.id, "lead-existing");
  const body = JSON.stringify(assembled.file);
  assert.equal(body.includes("lead-later"), false);
  assert.equal(body.includes("aud-later"), false);

  const rebuilt = await buildBackupIndex(srcSql, { release: "r26c" });
  assert.equal(rebuilt.tables.find((t) => t.name === "admin_audit")?.rows, 2);
  assert.equal(rebuilt.tables.find((t) => t.name === "leads")?.rows, 2);
  await src.close();
});
