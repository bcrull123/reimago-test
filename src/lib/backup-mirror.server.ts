/**
 * Mirror the production database into a second Postgres the owner controls (BACKUP_DATABASE_URL).
 *
 * Why this exists next to the JSON download (backup.server.ts):
 *   - The platform injects the production DATABASE_URL and does not show it, so the owner cannot run pg_dump
 *     against production. Once the data is mirrored into a database he owns, he can.
 *   - It runs server to server. Nothing is assembled in the browser, so there is no string-size limit.
 *   - It is FULL FIDELITY. Password hashes, encrypted hosting passwords and site-key hashes are copied as they
 *     are, because the destination is the owner's own database. Nothing here is ever sent to the browser.
 *
 * How it works: one call copies a time-boxed batch and returns a cursor; the admin page calls again with that
 * cursor until `done`. Rows are read in primary-key order (keyset paging) and written with upserts, so a run
 * can be interrupted and resumed, and running it again later only refreshes the mirror. Rows deleted from
 * production are not deleted from the mirror (a mirror that never deletes is the safer backup).
 *
 * Never logs or returns row contents or either connection string.
 */
import type { Sql } from "@/lib/db";
import { BACKUP_TABLES, type BackupTable } from "./backup-catalog.ts";

export type MirrorCursor = { table: number; after: unknown[] | null };
export type MirrorStep = { done: boolean; cursor: MirrorCursor; table: string; copied: number; copiedByTable: Record<string, number> };
export type MirrorCounts = { table: string; source: number; mirror: number; match: boolean }[];

/** Rows per query for ordinary tables, and for tables that carry image bytes (kept tiny: one row can be 6 MB). */
export const MIRROR_BATCH_ROWS = 200;
export const MIRROR_BATCH_BINARY_ROWS = 2;
/** Stop starting new batches after this long, so one call stays well inside the host's function time limit. */
export const MIRROR_STEP_MS = 6000;

export const START_CURSOR: MirrorCursor = { table: 0, after: null };

const ident = (name: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe identifier: ${name.slice(0, 40)}`);
  return `"${name}"`;
};

type Column = { name: string; type: string };

/** The table's real columns and types on the SOURCE, so a column added after the catalog was written still copies. */
async function sourceColumns(sql: Sql, table: string): Promise<Column[]> {
  const rows = await sql.query<{ column_name: string; data_type: string; udt_name: string }>(
    "select column_name, data_type, udt_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position",
    [table],
  );
  return rows.map((r) => ({ name: String(r.column_name), type: String(r.udt_name || r.data_type) }));
}

const SAFE_TYPE = /^(text|varchar|bpchar|int2|int4|int8|numeric|float4|float8|bool|bytea|json|jsonb|timestamptz|timestamp|date|uuid)$/;

/** Create the app schema on the mirror, then add any source column the catalog does not know about yet. */
export async function ensureMirrorSchema(source: Sql, mirror: Sql): Promise<void> {
  for (const table of BACKUP_TABLES) {
    for (const stmt of table.ddl) await mirror.query(stmt);
    const have = new Set((await sourceColumns(mirror, table.name)).map((c) => c.name));
    for (const col of await sourceColumns(source, table.name)) {
      if (have.has(col.name) || !SAFE_TYPE.test(col.type)) continue;
      await mirror.query(`alter table ${ident(table.name)} add column if not exists ${ident(col.name)} ${col.type}`);
    }
  }
}

function encode(value: unknown, type: string): unknown {
  if (value === null || value === undefined) return null;
  if (type === "json" || type === "jsonb") return typeof value === "string" ? value : JSON.stringify(value);
  if (type === "bytea") return value instanceof Uint8Array ? Buffer.from(value) : value;
  return value;
}

async function copyBatch(source: Sql, mirror: Sql, table: BackupTable, cols: Column[], after: unknown[] | null): Promise<{ rows: number; last: unknown[] | null }> {
  const pk = table.primaryKey;
  const limit = table.binary.length ? MIRROR_BATCH_BINARY_ROWS : MIRROR_BATCH_ROWS;
  const pkList = pk.map(ident).join(", ");
  const where = after ? `where (${pkList}) > (${pk.map((_, i) => `$${i + 1}`).join(", ")})` : "";
  const rows = await source.query<Record<string, unknown>>(
    `select ${cols.map((c) => ident(c.name)).join(", ")} from ${ident(table.name)} ${where} order by ${pkList} limit ${limit}`,
    after ?? [],
  );
  if (!rows.length) return { rows: 0, last: null };
  const names = cols.map((c) => ident(c.name)).join(", ");
  const placeholders = cols.map((c, i) => `$${i + 1}::${c.type}`).join(", ");
  const updates = cols.filter((c) => !pk.includes(c.name)).map((c) => `${ident(c.name)} = excluded.${ident(c.name)}`);
  const conflict = updates.length ? `do update set ${updates.join(", ")}` : "do nothing";
  const text = `insert into ${ident(table.name)} (${names}) values (${placeholders}) on conflict (${pkList}) ${conflict}`;
  for (const row of rows) {
    await mirror.query(text, cols.map((c) => encode(row[c.name], c.type)));
  }
  const lastRow = rows[rows.length - 1]!;
  return { rows: rows.length, last: pk.map((k) => lastRow[k]) };
}

/**
 * Copy one time-boxed slice. Call again with the returned cursor until `done`.
 * `now` and `budgetMs` are injectable so a test can force a step to stop after a single batch.
 */
export async function mirrorStep(source: Sql, mirror: Sql, cursor: MirrorCursor = START_CURSOR, opts?: { budgetMs?: number; now?: () => number }): Promise<MirrorStep> {
  const now = opts?.now ?? Date.now;
  const budget = opts?.budgetMs ?? MIRROR_STEP_MS;
  const started = now();
  let index = Math.max(0, Math.floor(cursor.table));
  let after = Array.isArray(cursor.after) ? cursor.after : null;
  const copiedByTable: Record<string, number> = {};
  let copied = 0;
  if (index === 0 && !after) await ensureMirrorSchema(source, mirror);
  while (index < BACKUP_TABLES.length) {
    const table = BACKUP_TABLES[index]!;
    const mirrorHas = new Set((await sourceColumns(mirror, table.name)).map((c) => c.name));
    const cols = (await sourceColumns(source, table.name)).filter((c) => mirrorHas.has(c.name));
    if (!cols.length || !table.primaryKey.every((k) => cols.some((c) => c.name === k))) {
      // The table does not exist on the source yet (a feature never used). Nothing to copy.
      index += 1;
      after = null;
      continue;
    }
    for (;;) {
      const batch = await copyBatch(source, mirror, table, cols, after);
      copied += batch.rows;
      if (batch.rows) copiedByTable[table.name] = (copiedByTable[table.name] ?? 0) + batch.rows;
      if (!batch.rows) {
        index += 1;
        after = null;
        break;
      }
      after = batch.last;
      if (now() - started >= budget) {
        return { done: false, cursor: { table: index, after }, table: table.name, copied, copiedByTable };
      }
    }
    if (now() - started >= budget && index < BACKUP_TABLES.length) {
      return { done: false, cursor: { table: index, after: null }, table: BACKUP_TABLES[index]!.name, copied, copiedByTable };
    }
  }
  return { done: true, cursor: { table: BACKUP_TABLES.length, after: null }, table: "", copied, copiedByTable };
}

async function count(sql: Sql, table: string): Promise<number> {
  try {
    const rows = await sql.query<{ n: number | string }>(`select count(*)::int as n from ${ident(table)}`);
    return Number(rows[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

/** Row counts on both sides. The mirror may hold MORE than the source (it keeps rows production later deleted). */
export async function mirrorCounts(source: Sql, mirror: Sql): Promise<MirrorCounts> {
  const out: MirrorCounts = [];
  for (const table of BACKUP_TABLES) {
    const [a, b] = [await count(source, table.name), await count(mirror, table.name)];
    out.push({ table: table.name, source: a, mirror: b, match: b >= a });
  }
  return out;
}

/** The owner's mirror database, from BACKUP_DATABASE_URL. Undefined when the setting is missing or looks wrong. */
export function mirrorUrl(env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {}): string | undefined {
  const raw = (env.BACKUP_DATABASE_URL ?? "").trim();
  if (!/^postgres(ql)?:\/\/\S+$/i.test(raw)) return undefined;
  const live = (env.DATABASE_URL ?? "").trim();
  // Mirroring a database onto itself would be a no-op at best; refuse it outright.
  if (live && live === raw) return undefined;
  return raw;
}

/** Parse the cursor the browser sends back. Anything odd restarts from the beginning (safe: the copy is an upsert). */
export function parseCursor(raw: unknown): MirrorCursor {
  const c = (raw ?? {}) as { table?: unknown; after?: unknown };
  const table = Number(c.table);
  if (!Number.isInteger(table) || table < 0 || table > BACKUP_TABLES.length) return START_CURSOR;
  const after = Array.isArray(c.after) && c.after.length <= 4 && c.after.every((v) => v === null || ["string", "number", "boolean"].includes(typeof v)) ? c.after : null;
  return { table, after };
}
