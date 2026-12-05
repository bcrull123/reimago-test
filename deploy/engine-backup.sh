#!/usr/bin/env bash
# Round 50 — nightly database backup for one of our own servers. Run as root (cron does, see engine-deploy).
#   1. A compressed copy of the whole database in /var/backups/engine (the last 7 nights are kept).
#   2. If BACKUP_DATABASE_URL is set in /etc/engine/env: that copy is loaded into the off-site database
#      (a Postgres we own somewhere else, e.g. Neon), replacing what was there, all or nothing.
# Prints one line per step: outcomes and sizes only, never an address or a password.
set -uo pipefail
ENV=/etc/engine/env
get() { grep "^$1=" "$ENV" | head -1 | cut -d= -f2- | sed "s/^['\"]//;s/['\"]\$//"; }
hide() { sed -E 's#postgres(ql)?://[^[:space:]]+#postgres://***#g'; }
SRC="$(get DATABASE_URL)"
DST="$(get BACKUP_DATABASE_URL)"
DIR=/var/backups/engine
STAMP="$(date -u +%Y-%m-%dT%H:%MZ)"
[ -n "$SRC" ] || { echo "$STAMP backup FAILED: no DATABASE_URL in $ENV"; exit 1; }
mkdir -p "$DIR" && chmod 700 "$DIR"
FILE="$DIR/engine-$(date -u +%Y%m%d-%H%M).sql.gz"
if ! pg_dump --no-owner --no-privileges --clean --if-exists "$SRC" 2> >(hide >&2) | gzip > "$FILE.part"; then
  rm -f "$FILE.part"; echo "$STAMP backup FAILED: could not read the database"; exit 1
fi
mv "$FILE.part" "$FILE" && chmod 600 "$FILE"
ls -1t "$DIR"/engine-*.sql.gz 2>/dev/null | tail -n +8 | xargs -r rm -f
echo "$STAMP local copy: ok ($(du -h "$FILE" | cut -f1), $(ls -1 "$DIR"/engine-*.sql.gz | wc -l) kept)"
if [ -z "$DST" ]; then echo "$STAMP off-site copy: NOT SET (add BACKUP_DATABASE_URL with engine-secrets)"; exit 0; fi
if gunzip -c "$FILE" | psql -q --single-transaction -v ON_ERROR_STOP=1 "$DST" >/dev/null 2> >(hide | tail -3 >&2); then
  TABLES="$(psql -Atq "$DST" -c "select count(*) from information_schema.tables where table_schema='public'" 2>/dev/null || echo '?')"
  echo "$STAMP off-site copy: ok ($TABLES tables)"
else
  echo "$STAMP off-site copy: FAILED"; exit 1
fi
