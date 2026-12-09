#!/usr/bin/env bash
# Deploys the latest main when GitHub has new commits. Run every few minutes by tritorc-social-deploy.timer (see
# install-auto-deploy.sh); safe to run by hand: sudo bash /opt/tritorc-social/deploy/auto-deploy.sh
# If the build fails, the previous version is restored and keeps running.
set -euo pipefail
APP=/opt/tritorc-social
USER_=tritorc
SERVICE=tritorc-social
LOG=/var/log/tritorc-social-deploy.log

exec 9>/run/lock/tritorc-social-deploy.lock
flock -n 9 || exit 0 # a deploy is already running

as_app() { sudo -u "$USER_" "$@"; }
say() { echo "$(date '+%F %T') $*" >> "$LOG"; }

cd "$APP"
as_app git fetch -q origin main
OLD="$(as_app git rev-parse HEAD)"
NEW="$(as_app git rev-parse origin/main)"
[ "$OLD" = "$NEW" ] && exit 0

say "deploying ${NEW:0:7} (was ${OLD:0:7})"
as_app git checkout -q main
as_app git merge --ff-only -q origin/main

rm -rf .next.bak
[ -d .next ] && cp -a .next .next.bak
if as_app bash -c "cd $APP && npm ci --no-audit --no-fund && NODE_OPTIONS=--max-old-space-size=1536 npm run build" >> "$LOG" 2>&1; then
  systemctl restart "$SERVICE"
  sleep 5
  if systemctl is-active --quiet "$SERVICE"; then
    say "deployed ${NEW:0:7}"
    exit 0
  fi
fi

say "FAILED ${NEW:0:7}: rolling back to ${OLD:0:7}"
as_app git reset -q --hard "$OLD"
rm -rf .next && [ -d .next.bak ] && mv .next.bak .next
as_app bash -c "cd $APP && npm ci --no-audit --no-fund" >> "$LOG" 2>&1 || true
systemctl restart "$SERVICE" || true
exit 1
