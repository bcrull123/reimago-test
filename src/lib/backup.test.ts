import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKUP_TABLE_NAMES, BACKUP_TABLES, MAX_INLINE_BYTES, MAX_PART_BYTES, backupTable } from "./backup-catalog.ts";
import {
  BACKUP_INDEX_FORMAT,
  assembleBackupFromParts,
  backupFilename,
  buildManifest,
  decodeBinary,
  encodeBinary,
  encodeBinaryChunk,
  parseBackup,
  planBinaryParts,
  planDataParts,
  rawChunkSize,
  redactRow,
  type BackupIndex,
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
  assert.equal(decodeBinary(big)?.length, 0);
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


test("binary parts stay under the 3 MiB cap, and a 6 MB image is split into chunks that reassemble", () => {
  const small = { table: "preview_images", key: { site_id: "s", name: "a.jpg" }, bytes: 800_000 };
  const mid = { table: "preview_images", key: { site_id: "s", name: "b.jpg" }, bytes: 1_600_000 };
  const huge = { table: "preview_images", key: { site_id: "s", name: "hero.jpg" }, bytes: 6_000_000 };
  const parts = planBinaryParts([small, mid, huge]);
  assert.ok(parts.length >= 2);
  for (const part of parts) {
    assert.ok(part.estimated_bytes <= MAX_PART_BYTES, `${part.id} estimated ${part.estimated_bytes}`);
  }
  const heroParts = parts.filter((p) => p.items?.some((i) => i.key.name === "hero.jpg"));
  assert.ok(heroParts.length >= 2);
  const chunkRaw = rawChunkSize();
  assert.ok(chunkRaw < 6_000_000);
  assert.equal(Math.ceil(6_000_000 / chunkRaw), heroParts.length);

  const raw = Buffer.alloc(6_000_000, 7);
  const indexParts = heroParts;
  const files = indexParts.map((plan) => {
    const item = plan.items![0]!;
    const row = {
      site_id: "s",
      name: "hero.jpg",
      type: "image/jpeg",
      data: encodeBinaryChunk(raw, item.offset!, item.length!, item.bytes, item.chunk!, item.chunks!),
      created_at: "2026-12-03T20:00:00.000Z",
    };
    return { format: "reimago-backup-v2-part" as const, part: plan.id, kind: "binary" as const, tables: { preview_images: [row] } };
  });
  const index: BackupIndex = {
    format: BACKUP_INDEX_FORMAT,
    release: "r26b",
    exported_at: "2026-12-03T20:00:00.000Z",
    timezone: "America/Chicago" as const,
    filename: "reimago-backup-2026-12-03-1400.json",
    snapshot: { at: "2026-12-03T20:00:00.000Z" },
    tables: BACKUP_TABLES.map((t) => ({ name: t.name, rows: t.name === "preview_images" ? 1 : 0, redacted_columns: Object.keys(t.redact), omitted_binaries: 0 })),
    redacted: [],
    images: { encoding: "base64" as const, max_inline_bytes: MAX_INLINE_BYTES, included: 1, omitted: 0, raw_bytes: 6_000_000 },
    needs_reentry: [],
    notes: [],
    parts: indexParts,
    totals: { tables: BACKUP_TABLES.length, rows: 1, binaries: 1, binary_raw_bytes: 6_000_000, parts: indexParts.length, estimated_bytes: 0 },
  };
  const assembled = assembleBackupFromParts(index, files);
  assert.equal(assembled.ok, true);
  if (!assembled.ok) return;
  const row = assembled.file.tables.preview_images[0];
  const buf = decodeBinary(row?.data);
  assert.equal(buf?.length, 6_000_000);
  assert.equal(buf?.[0], 7);
  assert.equal(buf?.[5_999_999], 7);
  assert.equal(JSON.stringify(assembled.file).includes("base64-chunk"), false);
});

test("data parts split oversized tables and empty tables still get a slice", () => {
  const parts = planDataParts([
    { name: "leads", rowBytes: [1_000_000, 1_000_000, 1_000_000, 1_000_000] },
    { name: "admin_settings", rowBytes: [200] },
    { name: "mailing_list", rowBytes: [] },
  ]);
  assert.ok(parts.length >= 2);
  for (const part of parts) {
    assert.ok(part.estimated_bytes <= MAX_PART_BYTES || part.slices?.some((s) => s.count === 1), part.id);
    assert.equal(part.kind, "data");
  }
  const tables = new Set(parts.flatMap((p) => p.tables ?? []));
  assert.equal(tables.has("leads"), true);
  assert.equal(tables.has("mailing_list"), true);
});


test("a dropped part fails the completeness check", () => {
  const index: BackupIndex = {
    format: BACKUP_INDEX_FORMAT,
    release: "r26c",
    exported_at: "2026-12-03T20:00:00.000Z",
    timezone: "America/Chicago",
    filename: "reimago-backup-2026-12-03-1400.json",
    snapshot: { at: "2026-12-03T20:00:00.000Z" },
    tables: [
      { name: "leads", rows: 2, redacted_columns: [], omitted_binaries: 0 },
      ...BACKUP_TABLES.filter((t) => t.name !== "leads").map((t) => ({ name: t.name, rows: 0, redacted_columns: Object.keys(t.redact), omitted_binaries: 0 })),
    ],
    redacted: [],
    images: { encoding: "base64", max_inline_bytes: MAX_INLINE_BYTES, included: 0, omitted: 0, raw_bytes: 0 },
    needs_reentry: [],
    notes: [],
    parts: [
      { id: "data-1", kind: "data", tables: ["leads"], rows: 1, estimated_bytes: 10, slices: [{ table: "leads", offset: 0, count: 1 }] },
      { id: "data-2", kind: "data", tables: ["leads"], rows: 1, estimated_bytes: 10, slices: [{ table: "leads", offset: 1, count: 1 }] },
    ],
    totals: { tables: BACKUP_TABLES.length, rows: 2, binaries: 0, binary_raw_bytes: 0, parts: 2, estimated_bytes: 20 },
  };
  const part1 = { format: "reimago-backup-v2-part" as const, part: "data-1", kind: "data" as const, tables: { leads: [{ id: "lead-a", mode: "new_site" }] } };
  const part2 = { format: "reimago-backup-v2-part" as const, part: "data-2", kind: "data" as const, tables: { leads: [{ id: "lead-b", mode: "new_site" }] } };
  const missing = assembleBackupFromParts(index, [part1]);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error, /Missing backup part/);
  const short = assembleBackupFromParts(index, [
    part1,
    { format: "reimago-backup-v2-part", part: "data-2", kind: "data", tables: { leads: [] } },
  ]);
  assert.equal(short.ok, false);
  if (!short.ok) assert.match(short.error, /Row count for leads was 1, expected 2/);
  const complete = assembleBackupFromParts(index, [part1, part2]);
  assert.equal(complete.ok, true);
  if (complete.ok) assert.equal(complete.warnings.length, 0);
  const extra = assembleBackupFromParts(index, [
    part1,
    { format: "reimago-backup-v2-part", part: "data-2", kind: "data", tables: { leads: [{ id: "lead-b", mode: "new_site" }, { id: "lead-c", mode: "new_site" }] } },
  ]);
  assert.equal(extra.ok, true);
  if (extra.ok) {
    assert.ok(extra.warnings.some((w) => w.includes("leads")));
    assert.equal(extra.file.tables.leads.length, 3);
  }
});
