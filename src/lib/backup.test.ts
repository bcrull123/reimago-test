import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKUP_TABLE_NAMES, BACKUP_TABLES, MAX_INLINE_BYTES, backupTable } from "./backup-catalog.ts";
import {
  backupFilename,
  buildManifest,
  decodeBinary,
  encodeBinary,
  parseBackup,
  redactRow,
} from "./backup.ts";

test("the catalog covers the app tables discovered from schema, in parent-before-child order", () => {
  assert.deepEqual(BACKUP_TABLE_NAMES, [
    "admin_settings",
    "admin_audit",
    "leads",
    "mailing_list",
    "preview_sites",
    "preview_images",
    "render_times",
    "reseller_sites",
    "reseller_usage",
    "portal_customers",
    "portal_sites",
    "portal_accounts",
    "portal_login_codes",
    "portal_versions",
    "portal_files",
    "portal_requests",
    "portal_request_images",
    "portal_audit",
    "portal_billing_consent",
  ]);
  const names = BACKUP_TABLE_NAMES.join(" ");
  assert.ok(names.indexOf("portal_customers") < names.indexOf("portal_sites"));
  assert.ok(names.indexOf("portal_versions") < names.indexOf("portal_files"));
  assert.ok(names.indexOf("portal_requests") < names.indexOf("portal_request_images"));
  assert.equal(backupTable("leads")?.columns.includes("marketing_consent"), true);
});

test("backup filenames use America/Chicago wall time", () => {
  // 2026-12-03 20:07 UTC is 14:07 in America/Chicago (CST, UTC-6).
  const name = backupFilename(new Date("2026-12-03T20:07:00.000Z"));
  assert.equal(name, "reimago-backup-2026-12-03-1407.json");
});

test("redactRow clears secret columns and never copies the previous values", () => {
  const table = backupTable("admin_settings")!;
  const out = redactRow(table, {
    id: "default",
    owner_email: "bob@example.com",
    password_hash: "SECRET_HASH_MUST_NOT_APPEAR",
    admin_path: "cp-secretpath",
    session_secret: "SECRET_SESSION_MUST_NOT_APPEAR",
    brand_name: "Reimago",
    brand_color: "",
    claimed_at: new Date("2026-12-01T12:00:00.000Z"),
    updated_at: "2026-12-01T12:00:00.000Z",
  });
  assert.equal(out.row.password_hash, "");
  assert.equal(out.row.session_secret, "");
  assert.equal(out.row.owner_email, "bob@example.com");
  assert.equal(out.row.claimed_at, "2026-12-01T12:00:00.000Z");
  assert.deepEqual(out.cleared.sort(), ["password_hash", "session_secret"]);
  const json = JSON.stringify(out.row);
  assert.equal(json.includes("SECRET_HASH_MUST_NOT_APPEAR"), false);
  assert.equal(json.includes("SECRET_SESSION_MUST_NOT_APPEAR"), false);
});

test("small binaries are base64; over the inline cap are omitted with a byte count", () => {
  const small = encodeBinary(Buffer.from("hello-image"), 100);
  assert.equal(small && "encoding" in small ? small.encoding : undefined, "base64");
  assert.equal(small && "base64" in small ? Buffer.from(small.base64, "base64").toString() : "", "hello-image");
  assert.deepEqual(decodeBinary(small), Buffer.from("hello-image"));

  const big = encodeBinary(Buffer.alloc(200, 7), 100);
  assert.equal(big && "omitted" in big && big.omitted, true);
  assert.equal(big?.bytes, 200);
  assert.deepEqual(decodeBinary(big), Buffer.alloc(0));
  assert.ok(MAX_INLINE_BYTES >= 8 * 1024 * 1024);
});

test("the manifest lists redacted columns, row counts, and re-entry notes", () => {
  const manifest = buildManifest({
    release: "r26a",
    exportedAt: "2026-12-03T20:00:00.000Z",
    tables: [
      { name: "admin_settings", rows: 1, redacted_columns: ["password_hash", "session_secret"], omitted_binaries: 0 },
      { name: "leads", rows: 2, redacted_columns: [], omitted_binaries: 0 },
    ],
    cleared: [
      { table: "admin_settings", column: "password_hash", count: 1 },
      { table: "admin_settings", column: "session_secret", count: 1 },
    ],
    includedBinaries: 3,
    omittedBinaries: 1,
  });
  assert.equal(manifest.format, "reimago-backup-v1");
  assert.equal(manifest.release, "r26a");
  assert.equal(manifest.timezone, "America/Chicago");
  assert.equal(manifest.images.included, 3);
  assert.equal(manifest.images.omitted, 1);
  const pw = manifest.redacted.find((r) => r.table === "admin_settings" && r.column === "password_hash");
  assert.equal(pw?.nonempty_cleared, 1);
  assert.ok(manifest.needs_reentry.some((s) => s.includes("admin_settings.password_hash")));
  assert.ok(manifest.needs_reentry.some((s) => s.includes("were left out")));
  assert.ok(manifest.notes.some((n) => n.toLowerCase().includes("card")));
});

test("parseBackup accepts v1 files and rejects unknown tables or the wrong format", () => {
  const ok = parseBackup({
    manifest: {
      format: "reimago-backup-v1",
      release: "r26a",
      exported_at: "2026-12-03T20:00:00.000Z",
      timezone: "America/Chicago",
      tables: [],
      redacted: [],
      images: { encoding: "base64", max_inline_bytes: 1, included: 0, omitted: 0 },
      needs_reentry: [],
      notes: [],
    },
    tables: { leads: [] },
  });
  assert.equal(ok.ok, true);
  const badFormat = parseBackup({ manifest: { format: "other" }, tables: {} });
  assert.equal(badFormat.ok, false);
  const badTable = parseBackup({
    manifest: { format: "reimago-backup-v1" },
    tables: { not_a_table: [] },
  });
  assert.equal(badTable.ok, false);
});
