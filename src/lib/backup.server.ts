/**
 * Round 26a — read-only backup export / restore against the app SQL store.
 * Never logs row contents, secrets, or the file body.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql } from "@/lib/db";
import { BACKUP_FORMAT, BACKUP_TABLES, MAX_INLINE_BYTES, type BackupTable } from "./backup-catalog.ts";
import { backupFilename, buildManifest, decodeBinary, parseBackup, redactRow, type BackupFile, type BackupManifest } from "./backup.ts";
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
    return readFileSync(join(root, "RELEASE.txt"), "utf8").trim().split("\n")[0] || "r26a";
  } catch {
    return "r26a";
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

export async function backupDownloadResponse(sql: Sql, opts?: { release?: string; notes?: string[] }): Promise<{ response: Response; filename: string; rows: number; bytes: number }> {
  const { file, filename, bytes } = await exportBackup(sql, opts);
  const body = `${JSON.stringify(file)}\n`;
  const rows = file.manifest.tables.reduce((n, t) => n + t.rows, 0);
  const response = new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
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

export { BACKUP_FORMAT, backupFilename, parseBackup };
