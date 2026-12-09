#!/usr/bin/env bash
# Deploys the social dashboard on the existing TRITORC Lightsail server (Ubuntu), next to the SEO dashboard.
#   sudo bash setup-server.sh [domain]        default domain: social.tritorc.com
# Safe to re-run: it pulls the latest code, rebuilds and restarts. Secrets are copied from /etc/tritorc/api.env on the server,
# never typed or committed.
set -euo pipefail
DOMAIN="${1:-social.tritorc.com}"
APP=/opt/tritorc-social
PORT=3100
USER_=tritorc
API_ENV=/etc/tritorc/api.env
ENV_FILE=/etc/tritorc/social.env
REPO=https://github.com/tritorc-ai/dashboard.git

# 0. The server has 1 GB of RAM; the Next.js build needs more, so add a 2 GB swap file once (kept across reboots)
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
free -m | sed -n 1,3p

# 1. Node 20+ (Next.js 16 needs it)
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "node $(node -v), npm $(npm -v)"

# 2. code
if [ -d "$APP/.git" ]; then
  sudo -u "$USER_" git -C "$APP" pull --ff-only
else
  git clone "$REPO" "$APP"
  chown -R "$USER_":"$USER_" "$APP"
fi

# 3. environment. The keys managed here come from the SEO dashboard's env file on this server. Any other line already in
# social.env (YouTube, Meta, Meta Ads, Brevo ... added by hand) is kept, so re-running this script never wipes a key.
get() { grep -E "^$1=" "$API_ENV" | head -1 | cut -d= -f2- || true; }
KEEP=""
if [ -f "$ENV_FILE" ]; then
  KEEP="$(grep -Ev '^(MONGODB_URI|MONGODB_DB|GA4_PROPERTY_ID|GA4_KEY_FILE|PORT|HOSTNAME|NODE_ENV)=|^[[:space:]]*$' "$ENV_FILE" || true)"
fi
{
  echo "MONGODB_URI=$(get MONGODB_URI)"
  echo "MONGODB_DB=tritorc_social"
  echo "GA4_PROPERTY_ID=$(get GA4_PROPERTY_ID)"
  sa="$(get GOOGLE_SERVICE_ACCOUNT_FILE)"; [ -n "$sa" ] && echo "GA4_KEY_FILE=$sa"
  echo "PORT=$PORT"
  echo "HOSTNAME=127.0.0.1"
  echo "NODE_ENV=production"
  if [ -n "$KEEP" ]; then echo "$KEEP"; fi
} > "$ENV_FILE"
chown root:"$USER_" "$ENV_FILE"; chmod 640 "$ENV_FILE"

# 4. build
sudo -u "$USER_" bash -c "cd $APP && npm ci --no-audit --no-fund && NODE_OPTIONS=--max-old-space-size=1536 npm run build"

# 5. service
cat > /etc/systemd/system/tritorc-social.service <<UNIT
[Unit]
Description=TRITORC social dashboard
After=network.target

[Service]
User=$USER_
WorkingDirectory=$APP
EnvironmentFile=$ENV_FILE
ExecStart=$(command -v npm) run start -- -p $PORT -H 127.0.0.1
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable tritorc-social
systemctl restart tritorc-social

# 6. nginx: same password file as the SEO dashboard
# only on first install: later runs must not overwrite the HTTPS settings certbot added
if [ ! -f /etc/nginx/sites-available/tritorc-social ]; then
cat > /etc/nginx/sites-available/tritorc-social <<NGINX
server {
  listen 80;
  server_name $DOMAIN;
  auth_basic "TRITORC";
  auth_basic_user_file /etc/nginx/.htpasswd;
  client_max_body_size 25m;
  location / {
    proxy_pass http://127.0.0.1:$PORT;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_read_timeout 120s;
  }
}
NGINX
fi
ln -sf /etc/nginx/sites-available/tritorc-social /etc/nginx/sites-enabled/tritorc-social
nginx -t && systemctl reload nginx

sleep 3
echo "service: $(systemctl is-active tritorc-social)"
curl -s -o /dev/null -w "local check: HTTP %{http_code}\n" "http://127.0.0.1:$PORT/api/state"
echo "Next: point DNS for $DOMAIN to this server, then run: sudo certbot --nginx -d $DOMAIN"
