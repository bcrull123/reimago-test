/**
 * Round 26a — pure backup helpers (no I/O). Redaction, binary encoding,
 * filename, and the manifest shape. Secret values never belong in a backup file.
 */
import { BACKUP_FORMAT, BACKUP_TABLES, MAX_INLINE_BYTES, REDACT_REASONS, type BackupTable } from "./backup-catalog.ts";

export type BinaryValue =
  | { __binary: true; encoding: "base64"; bytes: number; base64: string }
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

export function isBinaryMarker(v: unknown): v is BinaryValue {
  return Boolean(v && typeof v === "object" && (v as { __binary?: unknown }).__binary === true);
}

export function encodeBinary(raw: Uint8Array | Buffer | null | undefined, max = MAX_INLINE_BYTES): BinaryValue | null {
  if (!raw || raw.length === 0) return null;
  const bytes = raw.length;
  if (bytes > max) {
    return { __binary: true, omitted: true, bytes, reason: `Larger than the ${max} byte inline limit. Re-upload this file after restore.` };
  }
  const base64 = Buffer.from(raw).toString("base64");
  return { __binary: true, encoding: "base64", bytes, base64 };
}

export function decodeBinary(v: unknown): Buffer | undefined {
  if (!isBinaryMarker(v)) return undefined;
  if ("omitted" in v && v.omitted) return Buffer.alloc(0);
  if ("encoding" in v && v.encoding === "base64" && typeof v.base64 === "string") return Buffer.from(v.base64, "base64");
  return undefined;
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

export { BACKUP_FORMAT, BACKUP_TABLES, MAX_INLINE_BYTES };
