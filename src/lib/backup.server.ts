/**
 * Round 26a — read-only backup export / restore against the app SQL store.
 * Never logs row contents, secrets, or the file body.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql } from "@/lib/db";
import { BACKUP_FORMAT, BACKUP_SNAPSHOT, BACKUP_TABLES, MAX_INLINE_BYTES, MAX_PART_BYTES, type BackupTable } from "./backup-catalog.ts";
import {
  BACKUP_INDEX_FORMAT, backupFilename, buildManifest, decodeBinary, encodeBinary, encodeBinaryChunk,
  parseBackup, parseBackupIndex, planBinaryParts, planDataParts, redactRow,
  type BackupFile, type BackupIndex, type BackupManifest, type BackupPartFile, type BackupPartPlan,
} from "./backup.ts";
import { writeAdminAudit } from "./admin-audit.server.ts";

export const BACKUP_MAX_ATTEMPTS = 3;
export const BACKUP_WINDOW_MS = 15 * 60_000;

const buckets = new Map<string, number[]>();

/** True when this key is over the limit (the attempt should be rejected). */
export function backupRateLimited(key: string, max = BACKUP_MAX_ATTEMPTS, windowMs = BACKUP_WINDOW_MS, now = Date.now()): boolean {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(now);
  buckets.set(key, recent);
  return false;
}

export function _resetBackupLimits(): void {
  buckets.clear();
}

export async function getBackupSql(): Promise<Sql> {
  const { getSql } = await import("@/lib/db");
  return getSql();
}

/** Standalone `Sql` from a connection string (restore script / throwaway Postgres). */
export async function createSqlFromUrl(databaseUrl: string): Promise<{ sql: Sql; end: () => Promise<void> }> {
  const { Pool, types } = await import("pg");
  types.setTypeParser(20, Number);
  types.setTypeParser(1082, (v: string) => v);
  types.setTypeParser(1186, (v: string) => v);
  const pool = new Pool({ connectionString: databaseUrl });
  const run = async <T>(text: string, params: unknown[] = []) => {
    const res = await pool.query(text, params);
    return res.rows as T[];
  };
  const sql = (async <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> => {
    let text = strings[0] ?? "";
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return run<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => run<T>(text, params);
  return { sql, end: () => pool.end() };
}

export async function ensureBackupSchema(sql: Sql): Promise<void> {
  for (const table of BACKUP_TABLES) {
    for (const stmt of table.ddl) await sql.query(stmt);
  }
}

async function tableExists(sql: Sql, name: string): Promise<boolean> {
  const rows = await sql.query<{ n: string | number }>(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = $1",
    [name],
  );
  return Number(rows[0]?.n ?? 0) > 0;
}

function releaseStamp(): string {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    return readFileSync(join(root, "RELEASE.txt"), "utf8").trim().split("\n")[0] || "r26b";
  } catch {
    return "r26b";
  }
}

export async function exportBackup(sql: Sql, opts?: { release?: string; notes?: string[]; maxInline?: number }): Promise<{ file: BackupFile; filename: string; bytes: number }> {
  await ensureBackupSchema(sql);
  const tables: Record<string, Record<string, unknown>[]> = {};
  const tableStats: BackupManifest["tables"] = [];
  const clearedCounts = new Map<string, number>();
  let includedBinaries = 0;
  let omittedBinaries = 0;

  for (const table of BACKUP_TABLES) {
    const exists = await tableExists(sql, table.name);
    const raw = exists ? await sql.query<Record<string, unknown>>(`select * from ${table.name}`) : [];
    const rows: Record<string, unknown>[] = [];
    const redactedCols = Object.keys(table.redact);
    let omitted = 0;
    for (const item of raw) {
      const out = redactRow(table, item, opts?.maxInline ?? MAX_INLINE_BYTES);
      rows.push(out.row);
      omitted += out.omittedBinaries;
      includedBinaries += out.includedBinaries;
      omittedBinaries += out.omittedBinaries;
      for (const col of out.cleared) {
        const k = `${table.name}.${col}`;
        clearedCounts.set(k, (clearedCounts.get(k) ?? 0) + 1);
      }
    }
    tables[table.name] = rows;
    tableStats.push({ name: table.name, rows: rows.length, redacted_columns: redactedCols, omitted_binaries: omitted });
  }

  const cleared = [...clearedCounts.entries()].map(([k, count]) => {
    const [table, column] = k.split(".");
    return { table: table!, column: column!, count };
  });
  const notes = [...(opts?.notes ?? [])];
  if (!process.env.DATABASE_URL?.trim()) {
    notes.push(
      "This export did not use DATABASE_URL. On a local or preview app without Postgres, some made-site records may also live in files rather than these tables. The published app with DATABASE_URL keeps them in Postgres.",
    );
  }
  const manifest = buildManifest({
    release: opts?.release ?? releaseStamp(),
    tables: tableStats,
    cleared,
    includedBinaries,
    omittedBinaries,
    notes: notes.length ? notes : undefined,
  });
  const file: BackupFile = { manifest, tables };
  const body = `${JSON.stringify(file)}\n`;
  return { file, filename: backupFilename(), bytes: Buffer.byteLength(body) };
}

export function backupDownloadHeaders(filename: string): Record<string, string> {
  return {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "cache-control": "no-store, max-age=0",
    "x-robots-tag": "noindex, nofollow, noarchive",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  };
}

function jsonDownload(body: unknown, filename: string, status = 200): { response: Response; filename: string; bytes: number } {
  const text = `${JSON.stringify(body)}\n`;
  const bytes = Buffer.byteLength(text);
  return {
    response: new Response(text, { status, headers: backupDownloadHeaders(filename) }),
    filename,
    bytes,
  };
}

function snapshotClause(tableName: string, asOf: string | undefined, already: unknown[]): { sql: string; params: unknown[] } {
  if (!asOf) return { sql: "", params: already };
  const rule = BACKUP_SNAPSHOT[tableName];
  if (!rule) return { sql: "", params: already };
  const i = already.length + 1;
  if ("at" in rule) return { sql: ` ${already.length ? "and" : "where"} ${rule.at} <= $${i}::timestamptz`, params: [...already, asOf] };
  return {
    sql: ` ${already.length ? "and" : "where"} ${rule.childKey} in (select ${rule.parentKey} from ${rule.parent} where ${rule.parentAt} <= $${i}::timestamptz)`,
    params: [...already, asOf],
  };
}

async function databaseNow(sql: Sql): Promise<string> {
  const rows = await sql.query<{ t: unknown }>("select now() as t");
  const t = rows[0]?.t;
  if (t instanceof Date) return t.toISOString();
  if (typeof t === "string") {
    const d = new Date(t);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function rowKey(table: BackupTable, row: Record<string, unknown>): Record<string, string> {
  const key: Record<string, string> = {};
  for (const col of table.primaryKey) key[col] = String(row[col] ?? "");
  return key;
}

async function loadRedactedTable(sql: Sql, table: BackupTable, maxInline: number, asOf?: string): Promise<{
  rows: Record<string, unknown>[];
  omitted: number;
  included: number;
  cleared: string[];
}> {
  const exists = await tableExists(sql, table.name);
  const filter = snapshotClause(table.name, asOf, []);
  const raw = exists ? await sql.query<Record<string, unknown>>(`select * from ${table.name}${filter.sql} order by ${table.primaryKey.map((c) => c).join(", ")}`, filter.params) : [];
  const rows: Record<string, unknown>[] = [];
  const cleared: string[] = [];
  let omitted = 0;
  let included = 0;
  for (const item of raw) {
    const out = redactRow(table, item, maxInline);
    rows.push(out.row);
    omitted += out.omittedBinaries;
    included += out.includedBinaries;
    cleared.push(...out.cleared);
  }
  return { rows, omitted, included, cleared };
}

async function listBinarySizes(sql: Sql, table: BackupTable, asOf?: string): Promise<{ table: string; key: Record<string, string>; bytes: number }[]> {
  if (!(await tableExists(sql, table.name))) return [];
  const pk = table.primaryKey;
  const cols = [...pk, "octet_length(data)::int as bytes"].join(", ");
  const filter = snapshotClause(table.name, asOf, []);
  const rows = await sql.query<Record<string, unknown>>(`select ${cols} from ${table.name}${filter.sql} order by ${pk.join(", ")}`, filter.params);
  return rows.map((row) => {
    const key: Record<string, string> = {};
    for (const col of pk) key[col] = String(row[col] ?? "");
    return { table: table.name, key, bytes: Number(row.bytes ?? 0) };
  });
}

export async function buildBackupIndex(sql: Sql, opts?: { release?: string; notes?: string[]; maxInline?: number; maxPart?: number; asOf?: string; filename?: string }): Promise<BackupIndex> {
  await ensureBackupSchema(sql);
  const maxInline = opts?.maxInline ?? MAX_INLINE_BYTES;
  const maxPart = opts?.maxPart ?? MAX_PART_BYTES;
  const asOf = opts?.asOf ?? (await databaseNow(sql));
  const tableStats: BackupManifest["tables"] = [];
  const clearedCounts = new Map<string, number>();
  let includedBinaries = 0;
  let omittedBinaries = 0;
  let binaryRawBytes = 0;
  const dataForPlan: { name: string; rowBytes: number[]; keys: Record<string, string>[] }[] = [];
  const binaryForPlan: { table: string; key: Record<string, string>; bytes: number }[] = [];

  for (const table of BACKUP_TABLES) {
    const redactedCols = Object.keys(table.redact);
    if (table.binary.length) {
      const sizes = await listBinarySizes(sql, table, asOf);
      let omitted = 0;
      let included = 0;
      for (const row of sizes) {
        binaryRawBytes += row.bytes;
        if (row.bytes > maxInline) omitted += 1;
        else if (row.bytes > 0) included += 1;
        binaryForPlan.push(row);
      }
      includedBinaries += included;
      omittedBinaries += omitted;
      tableStats.push({ name: table.name, rows: sizes.length, redacted_columns: redactedCols, omitted_binaries: omitted });
      continue;
    }
    const loaded = await loadRedactedTable(sql, table, maxInline, asOf);
    for (const col of loaded.cleared) {
      const k = `${table.name}.${col}`;
      clearedCounts.set(k, (clearedCounts.get(k) ?? 0) + 1);
    }
    tableStats.push({ name: table.name, rows: loaded.rows.length, redacted_columns: redactedCols, omitted_binaries: 0 });
    dataForPlan.push({
      name: table.name,
      rowBytes: loaded.rows.map((row) => Buffer.byteLength(JSON.stringify(row))),
      keys: loaded.rows.map((row) => rowKey(table, row)),
    });
  }

  const cleared = [...clearedCounts.entries()].map(([k, count]) => {
    const [table, column] = k.split(".");
    return { table: table!, column: column!, count };
  });
  const notes = [...(opts?.notes ?? [])];
  if (!process.env.DATABASE_URL?.trim()) {
    notes.push(
      "This export did not use DATABASE_URL. On a local or preview app without Postgres, some made-site records may also live in files rather than these tables. The published app with DATABASE_URL keeps them in Postgres.",
    );
  }
  notes.push(
    "This download is split into parts so each response stays under 3 MB (Vercel buffered responses cap out at 4.5 MB). The admin page assembles one JSON file. Images larger than 8 MiB are omitted.",
    "The file is a snapshot as of the index timestamp. Rows written after that moment (including later audit entries) are left out so mid-download activity cannot fail the completeness check.",
  );
  const manifest = buildManifest({
    release: opts?.release ?? releaseStamp(),
    exportedAt: asOf,
    tables: tableStats,
    cleared,
    includedBinaries,
    omittedBinaries,
    notes,
  });
  const dataParts = planDataParts(dataForPlan, maxPart);
  const binParts = planBinaryParts(binaryForPlan, maxPart);
  const parts = [...dataParts, ...binParts];
  const estimated = parts.reduce((n, p) => n + p.estimated_bytes, 0);
  const filename = opts?.filename ?? backupFilename();
  return {
    format: BACKUP_INDEX_FORMAT,
    release: manifest.release,
    exported_at: asOf,
    timezone: "America/Chicago",
    filename,
    snapshot: { at: asOf },
    tables: manifest.tables,
    redacted: manifest.redacted,
    images: { ...manifest.images, raw_bytes: binaryRawBytes },
    needs_reentry: manifest.needs_reentry,
    notes: manifest.notes,
    parts,
    totals: {
      tables: tableStats.length,
      rows: tableStats.reduce((n, t) => n + t.rows, 0),
      binaries: includedBinaries + omittedBinaries,
      binary_raw_bytes: binaryRawBytes,
      parts: parts.length,
      estimated_bytes: estimated,
    },
  };
}

async function fetchBinaryRow(sql: Sql, table: BackupTable, key: Record<string, string>): Promise<Record<string, unknown> | undefined> {
  const wheres = table.primaryKey.map((col, i) => `${col} = $${i + 1}`);
  const params = table.primaryKey.map((col) => key[col]);
  const rows = await sql.query<Record<string, unknown>>(`select * from ${table.name} where ${wheres.join(" and ")}`, params);
  return rows[0];
}

function sliceBuffer(raw: unknown, offset: number, length: number): Buffer {
  const buf = Buffer.isBuffer(raw) ? raw : raw instanceof Uint8Array ? Buffer.from(raw) : Buffer.alloc(0);
  return buf.subarray(offset, offset + length);
}

function asBuf(raw: unknown): Buffer | undefined {
  if (!raw) return undefined;
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  return undefined;
}

export async function exportBackupPartFromPlan(sql: Sql, plan: BackupPartPlan, opts?: { maxInline?: number }): Promise<BackupPartFile> {
  const maxInline = opts?.maxInline ?? MAX_INLINE_BYTES;
  const tables: Record<string, Record<string, unknown>[]> = {};
  const byName = new Map(BACKUP_TABLES.map((t) => [t.name, t]));

  if (plan.kind === "data") {
    for (const slice of plan.slices ?? []) {
      const table = byName.get(slice.table);
      if (!table) continue;
      let rows: Record<string, unknown>[];
      if (slice.keys) {
        rows = [];
        for (const key of slice.keys) {
          const raw = await fetchBinaryRow(sql, table, key); // any-row by PK
          if (!raw) continue;
          rows.push(redactRow(table, raw, maxInline).row);
        }
      } else {
        const loaded = await loadRedactedTable(sql, table, maxInline);
        rows = loaded.rows.slice(slice.offset, slice.offset + slice.count);
      }
      tables[table.name] = [...(tables[table.name] ?? []), ...rows];
    }
    return { format: "reimago-backup-v2-part", part: plan.id, kind: "data", tables };
  }

  for (const item of plan.items ?? []) {
    const table = byName.get(item.table);
    if (!table) continue;
    const raw = await fetchBinaryRow(sql, table, item.key);
    if (!raw) continue;
    const out = redactRow(table, raw, maxInline);
    const col = table.binary[0] ?? "data";
    if (item.chunks && item.chunks > 1 && item.length != null && item.offset != null) {
      const buf = asBuf(raw[col]);
      if (buf && buf.length > maxInline) {
        out.row[col] = encodeBinary(buf, maxInline);
      } else if (buf) {
        out.row[col] = encodeBinaryChunk(buf, item.offset, item.length, item.bytes, item.chunk ?? 0, item.chunks);
      }
    }
    if (!tables[table.name]) tables[table.name] = [];
    tables[table.name]!.push(out.row);
  }
  return { format: "reimago-backup-v2-part", part: plan.id, kind: "binary", tables };
}

export async function exportBackupPartById(
  sql: Sql,
  partId: string,
  opts?: { release?: string; notes?: string[]; maxInline?: number; maxPart?: number; asOf?: string; index?: BackupIndex },
): Promise<BackupPartFile> {
  const index = opts?.index ?? (await buildBackupIndex(sql, opts));
  const plan = index.parts.find((p) => p.id === partId);
  if (!plan) throw new Error(`Unknown backup part: ${partId}`);
  return exportBackupPartFromPlan(sql, plan, { maxInline: opts?.maxInline });
}

export async function backupIndexResponse(sql: Sql, opts?: { release?: string; notes?: string[]; filename?: string }): Promise<{ response: Response; index: BackupIndex; filename: string; bytes: number }> {
  const index = await buildBackupIndex(sql, opts);
  const name = index.filename.replace(/\.json$/, "-index.json");
  const { response, filename, bytes } = jsonDownload(index, name);
  return { response, index, filename, bytes };
}

export async function backupPartResponse(
  sql: Sql,
  partId: string,
  opts?: { release?: string; notes?: string[]; index?: BackupIndex; plan?: BackupPartPlan; asOf?: string },
): Promise<{ response: Response; part: BackupPartFile; filename: string; bytes: number }> {
  const part = opts?.plan
    ? await exportBackupPartFromPlan(sql, opts.plan)
    : await exportBackupPartById(sql, partId, opts);
  const filename = (opts?.index?.filename ?? backupFilename()).replace(/\.json$/, `-${part.part}.json`);
  const { response, bytes } = jsonDownload(part, filename);
  if (bytes > MAX_PART_BYTES + 64 * 1024) {
    console.warn(`[admin] backup part ${part.part} is ${bytes} bytes, over the ${MAX_PART_BYTES} target`);
  }
  return { response, part, filename, bytes };
}

/** @deprecated r26a single-body download; kept for small in-process tests only. Do not use on Vercel. */
export async function backupDownloadResponse(sql: Sql, opts?: { release?: string; notes?: string[] }): Promise<{ response: Response; filename: string; rows: number; bytes: number }> {
  const { file, filename, bytes } = await exportBackup(sql, opts);
  const rows = file.manifest.tables.reduce((n, t) => n + t.rows, 0);
  const { response } = jsonDownload(file, filename);
  return { response, filename, rows, bytes };
}

export async function restoreBackup(sql: Sql, raw: unknown, opts?: { force?: boolean }): Promise<{ tables: { name: string; rows: number }[] }> {
  const parsed = parseBackup(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  await ensureBackupSchema(sql);

  if (!opts?.force) {
    for (const table of BACKUP_TABLES) {
      const n = await countTable(sql, table.name);
      if (n > 0) throw new Error(`Table ${table.name} already has ${n} row(s). Restore into an empty database, or pass force to replace.`);
    }
  } else {
    for (const table of [...BACKUP_TABLES].reverse()) {
      await sql.query(`delete from ${table.name}`);
    }
  }

  const results: { name: string; rows: number }[] = [];
  for (const table of BACKUP_TABLES) {
    const rows = parsed.file.tables[table.name] ?? [];
    for (const row of rows) await insertRow(sql, table, row);
    if (table.name === "render_times") {
      await sql.query(
        `select setval(pg_get_serial_sequence('render_times', 'id'), coalesce((select max(id) from render_times), 1))`,
      ).catch(() => undefined);
    }
    results.push({ name: table.name, rows: rows.length });
  }
  return { tables: results };
}

async function countTable(sql: Sql, name: string): Promise<number> {
  if (!(await tableExists(sql, name))) return 0;
  const rows = await sql.query<{ n: number }>(`select count(*)::int as n from ${name}`);
  return Number(rows[0]?.n ?? 0);
}

async function insertRow(sql: Sql, table: BackupTable, row: Record<string, unknown>): Promise<void> {
  const cols: string[] = [];
  const params: unknown[] = [];
  const placeholders: string[] = [];
  for (const col of table.columns) {
    if (!(col in row) && row[col] === undefined) continue;
    let value: unknown = row[col];
    if (table.redact[col]) value = "";
    if (table.binary.includes(col)) {
      const buf = decodeBinary(value);
      value = buf ?? Buffer.alloc(0);
    } else if (table.json.includes(col) && value !== null && typeof value === "object") {
      value = JSON.stringify(value);
    }
    cols.push(col);
    params.push(value);
    const i = params.length;
    placeholders.push(table.json.includes(col) ? `$${i}::jsonb` : `$${i}`);
  }
  if (!cols.length) return;
  await sql.query(`insert into ${table.name} (${cols.join(", ")}) values (${placeholders.join(", ")})`, params);
}

export async function recordBackupAudit(detail: string): Promise<void> {
  await writeAdminAudit("backup.download", detail);
}

export { BACKUP_FORMAT, BACKUP_INDEX_FORMAT, backupFilename, parseBackup, parseBackupIndex };
