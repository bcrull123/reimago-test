#!/usr/bin/env node
/**
 * Load a reimago-backup-v1 JSON file into Postgres via DATABASE_URL.
 *
 * Usage (from the repo root):
 *   DATABASE_URL=postgres://... node scripts/restore-backup.mjs path/to/reimago-backup-YYYY-MM-DD-HHMM.json
 *   DATABASE_URL=... node scripts/restore-backup.mjs backup.json --force
 *   DATABASE_URL=... node scripts/restore-backup.mjs backup-index.json [part.json ...]
 *
 * The target database must already have a matching (or empty) app schema.
 * Without --force, restore refuses to run if any app table already has rows.
 * Redacted fields (password hashes, session secrets, encrypted hosting
 * passwords, white-label key hashes, one-time login codes) are restored as
 * empty strings and must be re-entered. See BACKUP.md.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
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
  console.error("Usage: DATABASE_URL=postgres://... node scripts/restore-backup.mjs <backup.json|index.json> [part.json ...] [--force]");
  process.exit(1);
}

function resolvePath(p) {
  return isAbsolute(p) ? p : join(process.cwd(), p);
}

function readJsonFile(filePath) {
  let raw = readFileSync(filePath);
  if (filePath.endsWith(".gz") || (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b)) raw = gunzipSync(raw);
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    usage(`${filePath} is not valid JSON.`);
  }
}

function findPartFile(dir, indexFilename, partId, extra) {
  const candidates = [
    join(dir, `${partId}.json`),
    join(dir, indexFilename.replace(/\.json$/, `-${partId}.json`)),
    ...extra,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const json = readJsonFile(candidate);
      if (json && json.format === "reimago-backup-v2-part" && json.part === partId) return json;
    } catch {
      // keep looking
    }
  }
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json") && !name.endsWith(".json.gz")) continue;
      if (!name.includes(partId)) continue;
      const json = readJsonFile(join(dir, name));
      if (json && json.format === "reimago-backup-v2-part" && json.part === partId) return json;
    }
  } catch {
    // ignore
  }
  return null;
}

const args = process.argv.slice(2).filter((a) => a !== "--");
const force = args.includes("--force");
const fileArgs = args.filter((a) => !a.startsWith("-"));
const fileArg = fileArgs[0];
if (!fileArg) usage("Missing backup file path.");
const url = (process.env.DATABASE_URL ?? "").trim();
if (!url) usage("DATABASE_URL is not set.");

const path = resolvePath(fileArg);
const parsed = readJsonFile(path);
const { assembleBackupFromParts, parseBackup, parseBackupIndex } = await import("../src/lib/backup.ts");
let file = parsed;
const asBackup = parseBackup(parsed);
if (asBackup.ok) {
  file = asBackup.file;
} else {
  const asIndex = parseBackupIndex(parsed);
  if (!asIndex.ok) usage(asBackup.error);
  const extra = fileArgs.slice(1).map(resolvePath);
  const parts = [];
  for (const plan of asIndex.index.parts) {
    const part = findPartFile(dirname(path), asIndex.index.filename, plan.id, extra);
    if (!part) usage(`Could not find backup part ${plan.id} next to ${path}.`);
    parts.push(part);
  }
  const assembled = assembleBackupFromParts(asIndex.index, parts);
  if (!assembled.ok) usage(assembled.error);
  file = assembled.file;
  console.log(`Assembled ${asIndex.index.parts.length} parts into ${asIndex.index.filename}`);
}

const { createSqlFromUrl, restoreBackup } = await import("../src/lib/backup.server.ts");
const { sql, end } = await createSqlFromUrl(url);
try {
  const result = await restoreBackup(sql, file, { force });
  console.log(`Restored ${path}`);
  if (file?.manifest?.release) console.log(`Backup release: ${file.manifest.release}`);
  if (file?.manifest?.exported_at) console.log(`Exported at: ${file.manifest.exported_at}`);
  let total = 0;
  for (const row of result.tables) {
    console.log(`  ${row.name}: ${row.rows}`);
    total += row.rows;
  }
  console.log(`Total rows: ${total}`);
  const reentry = file?.manifest?.needs_reentry;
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
