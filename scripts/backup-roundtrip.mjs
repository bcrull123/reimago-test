#!/usr/bin/env node
/**
 * Local proof: export then restore against a throwaway Postgres, and check
 * row counts plus redaction. Not part of the default npm test suite.
 *
 *   node scripts/backup-roundtrip.mjs
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const needsLoader =
  !process.execArgv.some((a) => a.includes("strip-types")) ||
  !process.execArgv.some((a) => a.includes("alias-register"));
if (needsLoader) {
  const self = fileURLToPath(import.meta.url);
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "--import", join(here, "alias-register.mjs"), self, ...process.argv.slice(2)],
    { stdio: "inherit", cwd: root, env: process.env },
  );
  process.exit(result.status ?? 1);
}

const BIN = "/usr/lib/postgresql/17/bin";
const initdb = join(BIN, "initdb");
const pgCtl = join(BIN, "pg_ctl");
const createdb = "/usr/bin/createdb";
const PORT = process.env.BACKUP_PG_PORT || "55432";
const dataDir = mkdtempSync(join(tmpdir(), "reimago-backup-pg-"));

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim();
    throw new Error(`${cmd} ${args.join(" ")} failed (${result.status}): ${err}`);
  }
  return result;
}

const SECRETS = [
  "SECRET_HASH_MUST_NOT_APPEAR",
  "SECRET_SESSION_MUST_NOT_APPEAR",
  "SECRET_CIPHER_MUST_NOT_APPEAR",
  "SECRET_KEYHASH_MUST_NOT_APPEAR",
  "SECRET_CODEHASH_MUST_NOT_APPEAR",
  "SECRET_PORTAL_HASH_MUST_NOT_APPEAR",
];

try {
  if (!existsSync(initdb) || !existsSync(pgCtl)) {
    throw new Error(`Postgres 17 binaries not found under ${BIN}`);
  }
  run(initdb, ["-D", dataDir, "--auth=trust", "--no-instructions", "-U", "box", "-A", "trust"]);
  run(pgCtl, ["-D", dataDir, "-l", join(dataDir, "pg.log"), "-w", "start", "-o", `-p ${PORT} -k ${dataDir} -h 127.0.0.1`]);
  run(createdb, ["-h", "127.0.0.1", "-p", PORT, "-U", "box", "reimago_backup_src"]);
  run(createdb, ["-h", "127.0.0.1", "-p", PORT, "-U", "box", "reimago_backup_dst"]);

  const srcUrl = `postgres://box@127.0.0.1:${PORT}/reimago_backup_src`;
  const dstUrl = `postgres://box@127.0.0.1:${PORT}/reimago_backup_dst`;

  const { createSqlFromUrl, ensureBackupSchema, exportBackup, exportBackupPartById, buildBackupIndex, restoreBackup } = await import("../src/lib/backup.server.ts");
  const { BACKUP_TABLES, MAX_PART_BYTES, VERCEL_BUFFERED_RESPONSE_LIMIT } = await import("../src/lib/backup-catalog.ts");
  const { assembleBackupFromParts } = await import("../src/lib/backup.ts");

  const src = await createSqlFromUrl(srcUrl);
  const dst = await createSqlFromUrl(dstUrl);
  const sql = src.sql;
  await ensureBackupSchema(sql);

  await sql.query(
    `insert into admin_settings (id, owner_email, password_hash, admin_path, session_secret, brand_name)
     values ('default', 'bob@example.com', $1, 'cp-testpath', $2, 'Reimago')`,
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
  await sql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'a.jpg', 'image/jpeg', $1)`, [Buffer.alloc(1_600_000, 11)]);
  await sql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'b.jpg', 'image/jpeg', $1)`, [Buffer.alloc(1_600_000, 12)]);
  await sql.query(`insert into preview_images (site_id, name, type, data) values ('site1', 'wide.jpg', 'image/jpeg', $1)`, [Buffer.alloc(6_000_000, 14)]);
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

  const single = await exportBackup(src.sql, { release: "r26c" });
  if (single.bytes <= VERCEL_BUFFERED_RESPONSE_LIMIT) {
    throw new Error(`Expected the combined export to exceed 4.5 MB (got ${single.bytes}) so the r26a failure mode is reproduced.`);
  }
  await src.sql.query(`insert into admin_audit (id, actor, action, detail) values ('aud-start', 'admin', 'backup.download', 'start file=roundtrip')`);
  const index = await buildBackupIndex(src.sql, { release: "r26c" });
  await src.sql.query(
    `insert into leads (id, mode, name, email, change_requests, looks, picks, extras, attribution, notes)
     values ('lead-later', 'new_site', 'Bea', 'bea@example.com', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb)`,
  );
  await src.sql.query(`insert into admin_audit (id, actor, action, detail) values ('aud-later', 'admin', 'login', 'after snapshot')`);
  const parts = [];
  for (const plan of index.parts) {
    const part = await exportBackupPartById(src.sql, plan.id, { release: "r26c", index });
    const partBytes = Buffer.byteLength(`${JSON.stringify(part)}\n`);
    if (partBytes > MAX_PART_BYTES + 32 * 1024) throw new Error(`Part ${plan.id} was ${partBytes} bytes, over the 3 MiB target`);
    parts.push(part);
  }
  const assembled = assembleBackupFromParts(index, parts);
  if (!assembled.ok) throw new Error(assembled.error);
  const file = assembled.file;
  const filename = index.filename;
  const body = `${JSON.stringify(file)}\n`;
  const bytes = Buffer.byteLength(body);
  for (const secret of SECRETS) {
    if (body.includes(secret)) throw new Error(`Backup leaked ${secret}`);
  }
  if (body.includes("lead-later") || body.includes("aud-later")) throw new Error("Rows inserted after the index snapshot leaked into the backup");
  const outFile = join(dataDir, filename);
  writeFileSync(outFile, body);

  const restored = await restoreBackup(dst.sql, file);
  const mismatches = [];
  for (const table of BACKUP_TABLES) {
    const expected = file.tables[table.name]?.length ?? 0;
    const reported = restored.tables.find((t) => t.name === table.name)?.rows ?? -1;
    const live = await dst.sql.query(`select count(*)::int as n from ${table.name}`);
    const count = Number(live[0]?.n ?? 0);
    if (expected !== reported || expected !== count) {
      mismatches.push(`${table.name}: export=${expected} restore=${reported} dst=${count}`);
    }
  }
  const settings = await dst.sql.query(`select password_hash, session_secret from admin_settings`);
  if (settings[0]?.password_hash !== "" || settings[0]?.session_secret !== "") {
    mismatches.push("admin secrets were not empty after restore");
  }
  const hero = await dst.sql.query(`select data from preview_images where name = 'hero.jpg'`);
  const heroBuf = Buffer.from(hero[0]?.data ?? []);
  if (heroBuf.toString() !== "tiny-hero-bytes") mismatches.push("hero image bytes did not round-trip");
  const wide = await dst.sql.query(`select data from preview_images where name = 'wide.jpg'`);
  const wideBuf = Buffer.from(wide[0]?.data ?? []);
  if (wideBuf.length !== 6_000_000 || wideBuf[0] !== 14) mismatches.push("6 MB image did not round-trip");

  await src.end();
  await dst.end();

  console.log(`Throwaway Postgres on 127.0.0.1:${PORT}`);
  console.log(`Assembled file: ${filename} (${bytes} bytes); single-file export would have been ${single.bytes} bytes (over the 4.5 MB Vercel cap).`);
  console.log(`Parts: ${index.parts.length} (each under ${MAX_PART_BYTES} bytes)`);
  console.log("Row counts (export = restore = destination):");
  let total = 0;
  for (const table of BACKUP_TABLES) {
    const n = file.tables[table.name]?.length ?? 0;
    total += n;
    console.log(`  ${table.name}: ${n}`);
  }
  console.log(`Total rows: ${total}`);
  console.log(`Redacted columns restored as empty: ${file.manifest.redacted.filter((r) => r.nonempty_cleared > 0).map((r) => `${r.table}.${r.column} (${r.nonempty_cleared})`).join(", ")}`);
  if (mismatches.length) {
    console.error("ROUNDTRIP FAILED:");
    for (const line of mismatches) console.error(`  ${line}`);
    process.exitCode = 1;
  } else {
    console.log("ROUNDTRIP OK: row counts match and secret values are absent from the file.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exitCode = 1;
} finally {
  spawnSync(pgCtl, ["-D", dataDir, "-m", "fast", "stop"], { encoding: "utf8" });
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}
