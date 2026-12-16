#!/usr/bin/env bash
# Run on the DASHBOARD server:  sudo bash content-engine-server-setup.sh <public IP of the Content Engine server>
# - creates CONTENT_ENGINE_SECRET in /etc/tritorc/social.env (kept if it already exists; never printed)
# - adds one nginx location, /api/hooks/content-engine, that skips the sign-in, accepts POST only from that IP,
#   and adds the secret itself, so the Content Engine server does not need to know it
# - reloads nginx and restarts the dashboard
set -euo pipefail
IP="${1:?Give the public IP of the Content Engine server}"
ENVF=/etc/tritorc/social.env
LINK=/etc/nginx/sites-enabled/tritorc-social
CONF=$(readlink -f "$LINK")
[ -f "$CONF" ] || { echo "nginx config not found: $LINK"; exit 1; }

S=$(grep -E '^CONTENT_ENGINE_SECRET=' "$ENVF" 2>/dev/null | tail -1 | cut -d= -f2- || true)
if [ -z "$S" ]; then
  S=$(openssl rand -hex 24)
  printf 'CONTENT_ENGINE_SECRET=%s\n' "$S" >> "$ENVF"
  echo "created CONTENT_ENGINE_SECRET"
else
  echo "CONTENT_ENGINE_SECRET already set, kept"
fi

if grep -q '/api/hooks/content-engine' "$CONF"; then
  echo "nginx location already present, left as it is"
else
  BAK="/root/$(basename "$CONF").before-content-hook.$(date +%Y%m%d%H%M%S)"
  cp -a "$CONF" "$BAK"
  awk -v ip="$IP" -v s="$S" '
    !done && /^[ \t]*location \/ \{/ {
      print "  # Content Engine hand-off: no sign-in, POST only, only from the Content Engine server; nginx adds the secret"
      print "  location = /api/hooks/content-engine {"
      print "    auth_request off;"
      print "    limit_except POST { deny all; }"
      print "    allow " ip ";"
      print "    deny all;"
      print "    proxy_set_header x-webhook-secret \"" s "\";"
      print "    proxy_set_header X-Tritorc-Role \"\";"
      print "    proxy_pass http://127.0.0.1:3100;"
      print "  }"
      done = 1
    }
    { print }
  ' "$BAK" > "$CONF"
  if ! nginx -t 2>/dev/null; then
    cp -a "$BAK" "$CONF"
    echo "nginx -t failed, the original configuration was restored"
    exit 1
  fi
  echo "nginx location added (backup: $BAK)"
fi
systemctl reload nginx
systemctl restart tritorc-social
sleep 3
echo "dashboard: $(systemctl is-active tritorc-social)"
