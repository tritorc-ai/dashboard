#!/usr/bin/env bash
# One-time (safe to re-run): makes the server deploy main by itself within a few minutes of every merge.
# Run on the server: sudo bash /opt/tritorc-social/deploy/install-auto-deploy.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }

cat > /etc/systemd/system/tritorc-social-deploy.service <<UNIT
[Unit]
Description=Deploy the latest main of the TRITORC social dashboard

[Service]
Type=oneshot
ExecStart=/bin/bash /opt/tritorc-social/deploy/auto-deploy.sh
UNIT

cat > /etc/systemd/system/tritorc-social-deploy.timer <<UNIT
[Unit]
Description=Check GitHub for a new main every 3 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=3min

[Install]
WantedBy=timers.target
UNIT

touch /var/log/tritorc-social-deploy.log
systemctl daemon-reload
systemctl enable --now tritorc-social-deploy.timer
echo "Auto-deploy is on. Log: /var/log/tritorc-social-deploy.log"
systemctl list-timers tritorc-social-deploy.timer --no-pager | head -3
