#!/usr/bin/env node
/**
 * Load a reimago-backup-v1 JSON file into Postgres via DATABASE_URL.
 *
 * Usage (from the repo root):
 *   DATABASE_URL=postgres://... node scripts/restore-backup.mjs path/to/reimago-backup-YYYY-MM-DD-HHMM.json
 *   DATABASE_URL=... node scripts/restore-backup.mjs backup.json --force
 *
 * The target database must already have a matching (or empty) app schema.
 * Without --force, restore refuses to run if any app table already has rows.
 * Redacted fields (password hashes, session secrets, encrypted hosting
 * passwords, white-label key hashes, one-time login codes) are restored as
 * empty strings and must be re-entered. See BACKUP.md.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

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

function usage(message) {
  if (message) console.error(message);
  console.error("Usage: DATABASE_URL=postgres://... node scripts/restore-backup.mjs <backup.json> [--force]");
  process.exit(1);
}

const args = process.argv.slice(2).filter((a) => a !== "--");
const force = args.includes("--force");
const fileArg = args.find((a) => !a.startsWith("-"));
if (!fileArg) usage("Missing backup file path.");
const url = (process.env.DATABASE_URL ?? "").trim();
if (!url) usage("DATABASE_URL is not set.");

const path = isAbsolute(fileArg) ? fileArg : join(process.cwd(), fileArg);
let raw = readFileSync(path);
if (path.endsWith(".gz") || (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b)) {
  raw = gunzipSync(raw);
}
let parsed;
try {
  parsed = JSON.parse(raw.toString("utf8"));
} catch {
  usage("That file is not valid JSON.");
}

const { createSqlFromUrl, restoreBackup } = await import("../src/lib/backup.server.ts");
const { sql, end } = await createSqlFromUrl(url);
try {
  const result = await restoreBackup(sql, parsed, { force });
  console.log(`Restored ${path}`);
  if (parsed?.manifest?.release) console.log(`Backup release: ${parsed.manifest.release}`);
  if (parsed?.manifest?.exported_at) console.log(`Exported at: ${parsed.manifest.exported_at}`);
  let total = 0;
  for (const row of result.tables) {
    console.log(`  ${row.name}: ${row.rows}`);
    total += row.rows;
  }
  console.log(`Total rows: ${total}`);
  const reentry = parsed?.manifest?.needs_reentry;
  if (Array.isArray(reentry) && reentry.length) {
    console.log("Fields that need re-entry after this restore:");
    for (const line of reentry) console.log(`  - ${line}`);
  } else {
    console.log("No redacted fields were recorded as needing re-entry in this file's manifest.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
} finally {
  await end();
}
