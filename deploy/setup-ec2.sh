#!/usr/bin/env bash
# One-time setup on a fresh Ubuntu 24.04 EC2 instance.
# Run from the uploaded project folder:  sudo bash deploy/setup-ec2.sh
set -euo pipefail
APP_DIR=/opt/secret-agents
IP=$(curl -s http://checkip.amazonaws.com)
HOSTNAME_SSLIP="$(echo "$IP" | tr . -).sslip.io"

echo "==> Installing Node 22 and Caddy"
apt-get update -y
apt-get install -y ca-certificates curl gnupg debian-keyring debian-archive-keyring apt-transport-https rsync
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y && apt-get install -y caddy

echo "==> Copying app to $APP_DIR"
id -u secretagents >/dev/null 2>&1 || useradd --system --home "$APP_DIR" secretagents
mkdir -p "$APP_DIR" /var/lib/secret-agents
rsync -a --delete --exclude node_modules --exclude data --exclude .env ./ "$APP_DIR/"
cd "$APP_DIR" && npm ci --omit=dev
chown -R secretagents:secretagents "$APP_DIR" /var/lib/secret-agents

if [ ! -f /etc/secret-agents.env ]; then
  cp "$APP_DIR/.env.example" /etc/secret-agents.env
  sed -i "s#PUBLIC_URL=.*#PUBLIC_URL=https://$HOSTNAME_SSLIP#" /etc/secret-agents.env
  sed -i "s#HOST_KEY=.*#HOST_KEY=$(openssl rand -hex 6)#" /etc/secret-agents.env
  chmod 600 /etc/secret-agents.env
fi

cat > /etc/systemd/system/secret-agents.service <<UNIT
[Unit]
Description=Secret Santa Thanks
After=network.target
[Service]
User=secretagents
WorkingDirectory=$APP_DIR
EnvironmentFile=/etc/secret-agents.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=2
LimitNOFILE=65536
[Install]
WantedBy=multi-user.target
UNIT

DOMAIN=$(grep -E '^PUBLIC_URL=' /etc/secret-agents.env | sed -E 's#PUBLIC_URL=https?://##')
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
CADDY

systemctl daemon-reload
systemctl enable --now secret-agents
systemctl restart caddy
echo
echo "==> Done."
echo "   Edit secrets:  sudo nano /etc/secret-agents.env   (add GEMINI_API_KEY), then: sudo systemctl restart secret-agents"
echo "   Phones:        https://$DOMAIN/"
echo "   Big screen:    https://$DOMAIN/screen"
echo "   Host panel:    https://$DOMAIN/host   (HOST_KEY is in /etc/secret-agents.env)"
