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
sudo -H -u engine bash -euo pipefail -c "
  cd '$APP'
  git fetch -q --tags origin
  git checkout -q -- . && git clean -fdq .vercel
  git checkout -q '$REF' 2>/dev/null || git checkout -q -b '$REF' 'origin/$REF'
  if git show-ref -q --verify 'refs/remotes/origin/$REF'; then git reset -q --hard 'origin/$REF'; fi
  npm ci >/srv/engine/npm.log 2>&1
  rm -rf node_modules/cpu-features
  DEPLOY_TARGET=node npm run build >/srv/engine/build.log 2>&1
  set -a; . /etc/engine/env; set +a
  npm run db:migrate >/srv/engine/migrate.log 2>&1
"
test -s .output/server/index.mjs
systemctl restart engine
sleep 6
systemctl is-active --quiet engine
CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || true)"
echo "deployed $(cat RELEASE.txt) (was $BEFORE), home page answers $CODE"
