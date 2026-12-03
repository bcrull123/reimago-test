/**
 * Round 26a — pure backup helpers (no I/O). Redaction, binary encoding,
 * filename, and the manifest shape. Secret values never belong in a backup file.
 */
import { BACKUP_FORMAT, BACKUP_TABLES, MAX_INLINE_BYTES, MAX_PART_BYTES, REDACT_REASONS, type BackupTable } from "./backup-catalog.ts";

export type BinaryValue =
  | { __binary: true; encoding: "base64"; bytes: number; base64: string }
  | { __binary: true; encoding: "base64-chunk"; bytes: number; chunk: number; chunks: number; offset: number; length: number; base64: string }
  | { __binary: true; omitted: true; bytes: number; reason: string };

export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  release: string;
  exported_at: string;
  timezone: "America/Chicago";
  tables: { name: string; rows: number; redacted_columns: string[]; omitted_binaries: number }[];
  redacted: { table: string; column: string; reason: string; nonempty_cleared: number }[];
  images: { encoding: "base64"; max_inline_bytes: number; included: number; omitted: number };
  needs_reentry: string[];
  notes: string[];
};

export type BackupFile = {
  manifest: BackupManifest;
  tables: Record<string, Record<string, unknown>[]>;
};

const PLACEHOLDER = "";

export function bytesToBase64(raw: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(raw).toString("base64");
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < raw.length; i += step) {
    binary += String.fromCharCode(...raw.subarray(i, i + step));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  if (typeof Buffer !== "undefined") return Buffer.from(value, "base64");
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}


export function isBinaryMarker(v: unknown): v is BinaryValue {
  return Boolean(v && typeof v === "object" && (v as { __binary?: unknown }).__binary === true);
}

export function encodeBinary(raw: Uint8Array | Buffer | null | undefined, max = MAX_INLINE_BYTES): BinaryValue | null {
  if (!raw || raw.length === 0) return null;
  const bytes = raw.length;
  if (bytes > max) {
    return { __binary: true, omitted: true, bytes, reason: `Larger than the ${max} byte inline limit. Re-upload this file after restore.` };
  }
  const base64 = bytesToBase64(raw instanceof Uint8Array ? raw : new Uint8Array(raw));
  return { __binary: true, encoding: "base64", bytes, base64 };
}

export function decodeBinary(v: unknown): Uint8Array | undefined {
  if (!isBinaryMarker(v)) return undefined;
  if ("omitted" in v && v.omitted) return new Uint8Array();
  if ("encoding" in v && (v.encoding === "base64" || v.encoding === "base64-chunk") && typeof v.base64 === "string") {
    return base64ToBytes(v.base64);
  }
  return undefined;
}

export function encodeBinaryChunk(raw: Uint8Array, offset: number, length: number, totalBytes: number, chunk: number, chunks: number): BinaryValue {
  const slice = raw.subarray(offset, offset + length);
  return {
    __binary: true,
    encoding: "base64-chunk",
    bytes: totalBytes,
    chunk,
    chunks,
    offset,
    length: slice.length,
    base64: bytesToBase64(slice),
  };
}

function asBuffer(v: unknown): Uint8Array | undefined {
  if (!v) return undefined;
  if (v instanceof Uint8Array) return v;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(v)) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (typeof v === "object" && v !== null && "type" in (v as object) && (v as { type: string }).type === "Buffer" && Array.isArray((v as { data?: unknown }).data)) {
    return Buffer.from((v as { data: number[] }).data);
  }
  return undefined;
}

export function redactRow(table: BackupTable, row: Record<string, unknown>, maxInline = MAX_INLINE_BYTES): {
  row: Record<string, unknown>;
  cleared: string[];
  omittedBinaries: number;
  includedBinaries: number;
} {
  const out: Record<string, unknown> = {};
  const cleared: string[] = [];
  let omittedBinaries = 0;
  let includedBinaries = 0;
  for (const col of table.columns) {
    if (Object.prototype.hasOwnProperty.call(table.redact, col)) {
      const prev = row[col];
      const nonempty = prev !== null && prev !== undefined && String(prev) !== "";
      out[col] = PLACEHOLDER;
      if (nonempty) cleared.push(col);
      continue;
    }
    if (table.binary.includes(col)) {
      const buf = asBuffer(row[col]);
      const encoded = encodeBinary(buf, maxInline);
      out[col] = encoded;
      if (encoded && "omitted" in encoded && encoded.omitted) omittedBinaries += 1;
      else if (encoded && "encoding" in encoded) includedBinaries += 1;
      continue;
    }
    out[col] = normalizeCell(row[col]);
  }
  return { row: out, cleared, omittedBinaries, includedBinaries };
}

function normalizeCell(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "bigint") return Number(v);
  return v ?? null;
}

export function backupFilename(at = new Date(), timeZone = "America/Chicago"): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `reimago-backup-${get("year")}-${get("month")}-${get("day")}-${get("hour")}${get("minute")}.json`;
}

export function buildManifest(opts: {
  release: string;
  exportedAt?: string;
  tables: { name: string; rows: number; redacted_columns: string[]; omitted_binaries: number }[];
  cleared: { table: string; column: string; count: number }[];
  includedBinaries: number;
  omittedBinaries: number;
  notes?: string[];
}): BackupManifest {
  const clearedBy = new Map(opts.cleared.map((c) => [`${c.table}.${c.column}`, c.count]));
  const redacted = REDACT_REASONS.map((r) => ({
    table: r.table,
    column: r.column,
    reason: r.reason,
    nonempty_cleared: clearedBy.get(`${r.table}.${r.column}`) ?? 0,
  }));
  const needs_reentry: string[] = [];
  for (const r of redacted) {
    if (r.nonempty_cleared > 0) needs_reentry.push(`${r.table}.${r.column}: ${r.reason}`);
  }
  if (opts.omittedBinaries > 0) {
    needs_reentry.push(`${opts.omittedBinaries} image or file row(s) were larger than ${MAX_INLINE_BYTES} bytes and were left out. Re-upload those files after restore.`);
  }
  return {
    format: BACKUP_FORMAT,
    release: opts.release,
    exported_at: opts.exportedAt ?? new Date().toISOString(),
    timezone: "America/Chicago",
    tables: opts.tables,
    redacted,
    images: { encoding: "base64", max_inline_bytes: MAX_INLINE_BYTES, included: opts.includedBinaries, omitted: opts.omittedBinaries },
    needs_reentry,
    notes: opts.notes ?? [
      "This file is a read-only snapshot. It does not include password hashes, hosting passwords, session secrets, API keys, tokens, or card data.",
      "A restore of redacted fields requires re-entry (admin / portal passwords, hosting passwords, and new white-label site codes).",
      "Card numbers are never stored in this app and are not present here.",
    ],
  };
}

export function parseBackup(raw: unknown): { ok: true; file: BackupFile } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "That file is not a backup." };
  const f = raw as BackupFile;
  if (!f.manifest || f.manifest.format !== BACKUP_FORMAT) return { ok: false, error: "That file is not a reimago-backup-v1 backup." };
  if (!f.tables || typeof f.tables !== "object") return { ok: false, error: "That backup has no tables object." };
  const known = new Set(BACKUP_TABLES.map((t) => t.name));
  for (const name of Object.keys(f.tables)) {
    if (!known.has(name)) return { ok: false, error: `Unexpected table in the backup: ${name}` };
  }
  return { ok: true, file: f };
}

export const BACKUP_INDEX_FORMAT = "reimago-backup-v2-index";

export type BackupPartItem = {
  table: string;
  key: Record<string, string>;
  bytes: number;
  chunk?: number;
  chunks?: number;
  offset?: number;
  length?: number;
};

export type BackupPartPlan = {
  id: string;
  kind: "data" | "binary";
  tables?: string[];
  slices?: { table: string; offset: number; count: number; keys?: Record<string, string>[] }[];
  rows: number;
  estimated_bytes: number;
  items?: BackupPartItem[];
};

export type BackupIndex = {
  format: typeof BACKUP_INDEX_FORMAT;
  release: string;
  exported_at: string;
  timezone: "America/Chicago";
  filename: string;
  tables: BackupManifest["tables"];
  redacted: BackupManifest["redacted"];
  images: BackupManifest["images"] & { raw_bytes: number };
  needs_reentry: string[];
  notes: string[];
  parts: BackupPartPlan[];
  snapshot: { at: string };
  totals: {
    tables: number;
    rows: number;
    binaries: number;
    binary_raw_bytes: number;
    parts: number;
    estimated_bytes: number;
  };
};

export type BackupPartFile = {
  format: "reimago-backup-v2-part";
  part: string;
  kind: "data" | "binary";
  tables: Record<string, Record<string, unknown>[]>;
};

const PART_OVERHEAD = 1024;

export function encodedBase64Length(rawBytes: number): number {
  if (rawBytes <= 0) return 0;
  return 4 * Math.ceil(rawBytes / 3);
}

/** Largest raw slice whose base64 plus JSON wrapper stays under maxPart. */
export function rawChunkSize(maxPart = MAX_PART_BYTES, overhead = 2048): number {
  return Math.max(16_384, Math.floor(((maxPart - overhead) * 3) / 4));
}

export function planBinaryParts(rows: { table: string; key: Record<string, string>; bytes: number }[], maxPart = MAX_PART_BYTES): BackupPartPlan[] {
  const chunkRaw = rawChunkSize(maxPart);
  const parts: BackupPartPlan[] = [];
  let current: BackupPartPlan | undefined;

  const flush = () => {
    if (current) parts.push(current);
    current = undefined;
  };
  const start = () => {
    current = { id: `bin-${parts.length + 1}`, kind: "binary", rows: 0, estimated_bytes: PART_OVERHEAD, items: [] };
  };

  for (const row of rows) {
    const wrapper = 256 + JSON.stringify(row.key).length + row.table.length;
    const enc = encodedBase64Length(row.bytes) + wrapper;
    if (row.bytes <= 0 || enc <= maxPart - PART_OVERHEAD) {
      if (!current || current.estimated_bytes + enc > maxPart) {
        flush();
        start();
      }
      current!.items!.push({ table: row.table, key: row.key, bytes: row.bytes });
      current!.rows += 1;
      current!.estimated_bytes += enc;
      continue;
    }
    const chunks = Math.ceil(row.bytes / chunkRaw);
    for (let i = 0; i < chunks; i += 1) {
      const offset = i * chunkRaw;
      const length = Math.min(chunkRaw, row.bytes - offset);
      const encC = encodedBase64Length(length) + wrapper + 64;
      flush();
      start();
      current!.items!.push({ table: row.table, key: row.key, bytes: row.bytes, chunk: i, chunks, offset, length });
      current!.rows += 1;
      current!.estimated_bytes += encC;
    }
  }
  flush();
  return parts;
}

export function planDataParts(
  tables: { name: string; rowBytes: number[]; keys?: Record<string, string>[] }[],
  maxPart = MAX_PART_BYTES,
): BackupPartPlan[] {
  type Slice = { table: string; offset: number; count: number; bytes: number; keys?: Record<string, string>[] };
  const slices: Slice[] = [];
  for (const table of tables) {
    let offset = 0;
    const sizes = table.rowBytes;
    while (offset < sizes.length) {
      let count = 0;
      let bytes = 0;
      while (offset + count < sizes.length) {
        const next = sizes[offset + count] ?? 0;
        if (count > 0 && bytes + next > maxPart - PART_OVERHEAD) break;
        bytes += next;
        count += 1;
        if (next > maxPart - PART_OVERHEAD && count === 1) break;
      }
      const keys = table.keys?.slice(offset, offset + count);
      slices.push({ table: table.name, offset, count, bytes: Math.max(bytes, 2), keys });
      offset += count;
    }
    if (!sizes.length) slices.push({ table: table.name, offset: 0, count: 0, bytes: 2, keys: [] });
  }

  const parts: BackupPartPlan[] = [];
  let current: BackupPartPlan | undefined;
  const flush = () => {
    if (current) parts.push(current);
    current = undefined;
  };
  const start = () => {
    current = { id: `data-${parts.length + 1}`, kind: "data", tables: [], slices: [], rows: 0, estimated_bytes: PART_OVERHEAD };
  };
  for (const slice of slices) {
    if (!current || (current.slices!.length > 0 && current.estimated_bytes + slice.bytes > maxPart)) {
      flush();
      start();
    }
    current!.slices!.push({ table: slice.table, offset: slice.offset, count: slice.count, keys: slice.keys });
    if (!current!.tables!.includes(slice.table)) current!.tables!.push(slice.table);
    current!.rows += slice.count;
    current!.estimated_bytes += slice.bytes;
  }
  flush();
  return parts;
}

function keyOf(table: string, key: Record<string, string>, chunk?: number): string {
  const k = `${table}:${Object.keys(key).sort().map((n) => `${n}=${key[n]}`).join(",")}`;
  return chunk === undefined ? k : `${k}#${chunk}`;
}

export function assembleBackupFromParts(index: BackupIndex, parts: BackupPartFile[]): { ok: true; file: BackupFile; warnings: string[] } | { ok: false; error: string } {
  if (!index || index.format !== BACKUP_INDEX_FORMAT) return { ok: false, error: "That file is not a backup index." };
  const byId = new Map(parts.map((p) => [p.part, p]));
  const missing = index.parts.filter((p) => !byId.has(p.id));
  if (missing.length) return { ok: false, error: `Missing backup part${missing.length === 1 ? "" : "s"}: ${missing.map((p) => p.id).join(", ")}.` };

  const tables: Record<string, Record<string, unknown>[]> = {};
  const chunkBuf = new Map<string, { table: string; row: Record<string, unknown>; col: string; chunks: number; parts: (Uint8Array | undefined)[]; bytes: number }>();

  for (const plan of index.parts) {
    const part = byId.get(plan.id)!;
    if (part.kind !== plan.kind) return { ok: false, error: `Part ${plan.id} has the wrong kind.` };
    for (const [name, rows] of Object.entries(part.tables)) {
      const table = BACKUP_TABLES.find((t) => t.name === name);
      if (!table) return { ok: false, error: `Unexpected table in part ${plan.id}: ${name}` };
      if (!tables[name]) tables[name] = [];
      if (plan.kind === "data") {
        tables[name]!.push(...rows);
        continue;
      }
      const col = table.binary[0] ?? "data";
      for (const row of rows) {
        const val = row[col];
        if (isBinaryMarker(val) && "encoding" in val && val.encoding === "base64-chunk") {
          const key = keyOf(name, pkFromRow(table, row));
          let slot = chunkBuf.get(key);
          if (!slot) {
            const copy = { ...row };
            slot = { table: name, row: copy, col, chunks: val.chunks, parts: Array.from({ length: val.chunks }), bytes: val.bytes };
            chunkBuf.set(key, slot);
          }
          slot.parts[val.chunk] = decodeBinary(val) ?? new Uint8Array();
        } else {
          tables[name]!.push(row);
        }
      }
    }
  }

  for (const slot of chunkBuf.values()) {
    if (slot.parts.some((p) => !p)) return { ok: false, error: `Incomplete image data in ${slot.table}.` };
    const joined = concatBytes(slot.parts as Uint8Array[]);
    if (joined.length !== slot.bytes) return { ok: false, error: `Reassembled image in ${slot.table} was ${joined.length} bytes, expected ${slot.bytes}.` };
    slot.row[slot.col] = encodeBinary(joined, Number.MAX_SAFE_INTEGER);
    tables[slot.table]!.push(slot.row);
  }

  const file: BackupFile = {
    manifest: {
      format: BACKUP_FORMAT,
      release: index.release,
      exported_at: index.exported_at,
      timezone: index.timezone,
      tables: index.tables,
      redacted: index.redacted,
      images: { encoding: "base64", max_inline_bytes: index.images.max_inline_bytes, included: index.images.included, omitted: index.images.omitted },
      needs_reentry: index.needs_reentry,
      notes: index.notes,
    },
    tables,
  };
  const got = Object.fromEntries(BACKUP_TABLES.map((t) => [t.name, (tables[t.name] ?? []).length]));
  const warnings: string[] = [];
  for (const stat of index.tables) {
    const actual = got[stat.name] ?? 0;
    if (actual < stat.rows) {
      return { ok: false, error: `Row count for ${stat.name} was ${actual}, expected ${stat.rows}. The file is incomplete.` };
    }
    if (actual > stat.rows) {
      warnings.push(`${stat.name} had ${actual} rows in the parts and the index expected ${stat.rows} (rows were added while the backup ran). Extra rows were kept in the file; it is still usable.`);
    }
  }
  return { ok: true, file, warnings };
}

function pkFromRow(table: BackupTable, row: Record<string, unknown>): Record<string, string> {
  const key: Record<string, string> = {};
  for (const col of table.primaryKey) key[col] = String(row[col] ?? "");
  return key;
}

export function parseBackupIndex(raw: unknown): { ok: true; index: BackupIndex } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "That file is not a backup index." };
  const index = raw as BackupIndex;
  if (index.format !== BACKUP_INDEX_FORMAT) return { ok: false, error: "That file is not a reimago-backup-v2-index." };
  if (!Array.isArray(index.parts) || !index.filename) return { ok: false, error: "That backup index is missing its part list." };
  return { ok: true, index };
}

export function parseBackupPart(raw: unknown): { ok: true; part: BackupPartFile } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "That file is not a backup part." };
  const part = raw as BackupPartFile;
  if (part.format !== "reimago-backup-v2-part" || !part.part || !part.tables) return { ok: false, error: "That file is not a reimago-backup-v2-part." };
  return { ok: true, part };
}

export { BACKUP_FORMAT, BACKUP_TABLES, MAX_INLINE_BYTES, MAX_PART_BYTES };
