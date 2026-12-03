# App data backup (r26c)

The published admin has a **Download backup** button on Settings. It is available only to a signed-in admin, on the same secret admin path as the rest of the control panel.

The host (Vercel / Grok Build) caps a **non-streamed** function response at **4.5 MB**. Made-site images are stored as bytes in Postgres (each preview image can be up to 6 MB). The r26a single JSON file inlined those images as base64 in one response, which could exceed that cap; the browser then showed a failed download named `backup.txt` and "site wasn't available."

r26b downloads the backup in **parts**, each planned to stay under **3 MB**. Large images are split across parts and reassembled in the browser. The Settings button (not a plain navigation link) fetches the parts, checks the totals, and saves one file named `reimago-backup-YYYY-MM-DD-HHMM.json` (America/Chicago). If a part fails, the page shows an error and does not save a partial file.

The index request is rate limited to 3 starts per 15 minutes per client (an in-memory counter, not a database table). Part fetches of an in-progress download are not counted as new starts. An audit entry for the start is written **before** the index is built, so that row is part of the snapshot rather than appearing after the counts were recorded. The index stores a cutoff timestamp and the primary keys of each part; later parts only export those rows. A new lead, mailing-list entry, or audit row during the download is left out of the file and does not fail the completeness check. A missing part or missing rows still fail, and nothing is saved. Rate-limit state is not stored in Postgres.

## The file

The saved file is still a single JSON document, format `reimago-backup-v1`, so the restore script is unchanged for the usual download. It contains:

- A **manifest**: release stamp, export timestamp, each table with its row count, the list of redacted columns, image include/omit counts, and `needs_reentry` notes.
- **Rows** from every app table discovered from the schema code (not guessed): `admin_settings`, `admin_audit`, `leads`, `mailing_list`, `preview_sites`, `preview_images`, `render_times`, `reseller_sites`, `reseller_usage`, `portal_customers`, `portal_sites`, `portal_accounts`, `portal_login_codes`, `portal_versions`, `portal_files`, `portal_requests`, `portal_request_images`, `portal_audit`, `portal_billing_consent`.

The optional Better Auth schema under `migrations/auth/` and the `_migrations` tooling table are not included.

Made-site images and portal file/request image bytes are embedded as base64 when each value is 8 MiB or smaller (preview images are already capped at 6 MB in the app). Larger binaries are left out of the file, with the byte count and a re-upload note in the manifest.

During the download, the admin first loads an index (`reimago-backup-v2-index`) that lists every part and the totals (rows, images, estimated bytes). You can confirm completeness from the success message on the Settings page, which repeats those totals after every part has been received.

When the app is running **without** `DATABASE_URL`, some made-site records can also live in local files rather than Postgres. The published app (with `DATABASE_URL`) keeps them in these tables. The manifest notes that case when an export is taken without `DATABASE_URL`.

## What is redacted (must be re-entered after restore)

Secret values are never written to the file. The columns below are exported as empty strings. A restore will load the rows, but those fields will not work until you set them again in the admin or portal:

| Table | Column | Why it was cleared |
| --- | --- | --- |
| `admin_settings` | `password_hash` | Admin password hash |
| `admin_settings` | `session_secret` | Admin session secret |
| `portal_accounts` | `password_hash` | Portal account password hash |
| `portal_customers` | `password_cipher` | SITE_CRED_KEY-encrypted hosting (SFTP) password |
| `portal_sites` | `password_cipher` | SITE_CRED_KEY-encrypted hosting (SFTP) password |
| `reseller_sites` | `key_hash` | White-label site-key hash (issue a new site code) |
| `portal_login_codes` | `code_hash` | One-time login code hash (issue a new code) |

The file does **not** include API keys, session cookies, environment secrets, or card data. This app never stores card numbers; `portal_billing_consent` holds only terms text and a consent flag. Mailing-list unsubscribe links are signed with a server secret and are not stored as raw tokens. `portal_audit.ip_hash` is already a hash and is kept.

After restore you will need to: set the admin password (or use the env-override recovery path), re-enter hosting passwords on each customer site, set portal account passwords (or send new login codes), and issue new white-label site keys for resellers.

## Restore

Restore into an **empty** database that already has (or will receive) a matching schema. The script creates the app tables if they are missing, then inserts rows in parent-before-child order. It refuses to run if any of those tables already have rows, unless you pass `--force` (which deletes existing rows in those app tables first).

From the repo root, with `DATABASE_URL` pointing at the target Postgres, pass the assembled file the admin saved:

```bash
DATABASE_URL=postgres://USER:PASS@HOST/DB node scripts/restore-backup.mjs path/to/reimago-backup-YYYY-MM-DD-HHMM.json
```

If you have an index file plus part files instead of the assembled download, pass the index (and optionally the part paths). The script will look next to the index for parts and assemble them first:

```bash
DATABASE_URL=postgres://USER:PASS@HOST/DB node scripts/restore-backup.mjs path/to/reimago-backup-YYYY-MM-DD-HHMM-index.json
```

Add `--force` only when you intend to replace the current rows in the app tables. A gzipped `.json.gz` file is also accepted. The script prints per-table row counts and the manifest's re-entry list. It never logs row contents.

Do not point this at the live production database unless you mean to replace its data.


## Mirror to a database you own (r27)

The JSON download above is a portable copy with the secrets removed, and for a large database it cannot be
assembled in a browser (one JavaScript string cannot exceed about 512 MB). The mirror is the full backup.

**What it does.** Settings → "Mirror to backup database" copies every table in `src/lib/backup-catalog.ts` from
the production database into a second Postgres named by the secret `BACKUP_DATABASE_URL`, server to server.
Nothing passes through the browser. It is **full fidelity**: password hashes, encrypted hosting passwords and
site-key hashes are copied unchanged, so a restore from the mirror needs nothing re-entered (as long as
`SITE_CRED_KEY` and the other secrets are the same).

**Why it exists.** The platform injects the production `DATABASE_URL` and does not show it, so `pg_dump` cannot
be pointed at production. It can be pointed at the mirror.

**How to use it.**
1. Create a Postgres database you control (for example a paid Neon project) and copy its connection string.
2. Add it as the secret `BACKUP_DATABASE_URL` on the master and publish.
3. In the admin, Settings → "Copy to backup database". The page repeats short steps until it is done, then shows
   row counts for both sides. If it stops, press it again: it resumes, and the copy is an upsert.
4. From any machine with the Postgres tools:
   `pg_dump "<your connection string>" --format=custom --file=onesite-backup.dump`
   Restore with `pg_restore --dbname "<target>" onesite-backup.dump`.

**Rules it follows.** Rows are read in primary-key order and upserted. Running it again refreshes changed rows
and adds new ones. It never deletes from the mirror, so a row removed from production stays in the copy. A column
added to a table after the catalog was written is still copied. It refuses to run if `BACKUP_DATABASE_URL` is
the same as `DATABASE_URL`. Neither connection string is ever logged or returned.

Code: `src/lib/backup-mirror.server.ts`, route `backup-mirror` in `src/lib/admin-api.server.ts`,
`src/components/admin/mirror-card.tsx`. Tests: `src/lib/backup-mirror.server.test.ts`.
