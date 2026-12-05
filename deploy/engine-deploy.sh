#!/usr/bin/env bash
# Round 43 — put the latest code on one of our own servers (not Grok's hosting).
# Run as root on the server:  engine-deploy            (branch next-build)
#                             engine-deploy r43-stable (a tag or branch)
# It fetches from GitHub, builds a plain Node server, and restarts the service only when the build worked.
# Settings and secrets live in /etc/engine/env and are never touched or printed here.
set -euo pipefail
REF="${1:-next-build}"
APP=/srv/engine/app
cd "$APP"
BEFORE="$(cat RELEASE.txt 2>/dev/null || echo none)"
# Only the database address is needed for the build step. The settings file is NOT run as shell (r45): a key
# or password in it may hold characters a shell would act on.
DBURL="$(grep '^DATABASE_URL=' /etc/engine/env | head -1 | cut -d= -f2- | sed "s/^['\"]//;s/['\"]\$//")"
sudo -H -u engine env "ENGINE_REF=$REF" "ENGINE_DBURL=$DBURL" bash -euo pipefail -c '
  cd /srv/engine/app
  git fetch -q --tags origin
  git checkout -q -- . && git clean -fdq .vercel
  git checkout -q "$ENGINE_REF" 2>/dev/null || git checkout -q -b "$ENGINE_REF" "origin/$ENGINE_REF"
  if git show-ref -q --verify "refs/remotes/origin/$ENGINE_REF"; then git reset -q --hard "origin/$ENGINE_REF"; fi
  npm ci >/srv/engine/npm.log 2>&1
  rm -rf node_modules/cpu-features
  DEPLOY_TARGET=node npm run build >/srv/engine/build.log 2>&1
  DATABASE_URL="$ENGINE_DBURL" npm run db:migrate >/srv/engine/migrate.log 2>&1
'
test -s .output/server/index.mjs
# Keep the installed copies of these two scripts in step with the code just deployed.
install -m 755 deploy/engine-deploy.sh /usr/local/bin/engine-deploy
# r58: the folder customers' finished sites are served from (one sub-folder per domain; see deploy/Caddyfile.hosted).
install -d -o engine -g engine -m 755 /srv/sites
[ -f deploy/engine-secrets.sh ] && install -m 755 deploy/engine-secrets.sh /usr/local/bin/engine-secrets
if [ -f deploy/engine-backup.sh ]; then
  install -m 755 deploy/engine-backup.sh /usr/local/bin/engine-backup
  # Every night at 09:17 UTC (about 3 in the morning, US Central). One line per step in the log.
  printf 'SHELL=/bin/bash\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n17 9 * * * root /usr/local/bin/engine-backup >> /var/log/engine-backup.log 2>&1\n' > /etc/cron.d/engine-backup
fi
systemctl restart engine
sleep 6
systemctl is-active --quiet engine
CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || true)"
echo "deployed $(cat RELEASE.txt) (was $BEFORE), home page answers $CODE"
