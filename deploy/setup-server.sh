#!/usr/bin/env bash

set -euo pipefail

: "${REPO_URL:?set REPO_URL}"
: "${SITE_ADDRESS:?set SITE_ADDRESS}"
: "${AUTH_SECRET:?set AUTH_SECRET}"
: "${RESEND_API_KEY:?set RESEND_API_KEY}"
: "${EMAIL_FROM:?set EMAIL_FROM}"

APP_DIR=/opt/pair-pad
APP_USER=pairpad

echo "==> Installing base packages"
apt-get update -y
apt-get install -y ca-certificates curl gnupg git ufw

echo "==> Installing Docker Engine"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi
systemctl enable --now docker

echo "==> Installing Node.js 22"
if ! command -v node >/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> Installing Caddy"
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Creating service user"
id -u "$APP_USER" &>/dev/null || useradd -m -s /usr/sbin/nologin "$APP_USER"
usermod -aG docker "$APP_USER"

echo "==> Cloning/updating repo"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull
else
  git clone "$REPO_URL" "$APP_DIR"
fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "==> Starting MongoDB"
(cd "$APP_DIR/deploy" && docker compose up -d)

echo "==> Writing environment file"
cat > "$APP_DIR/.env.production" <<EOF
AUTH_SECRET=$AUTH_SECRET
RESEND_API_KEY=$RESEND_API_KEY
EMAIL_FROM="$EMAIL_FROM"
AUTH_URL=https://$SITE_ADDRESS
MONGODB_URI=mongodb://localhost:27017/pair-pad
NEXT_PUBLIC_WS_URL=wss://$SITE_ADDRESS/collab
PORT=1234
NODE_ENV=production
EOF
chown "$APP_USER:$APP_USER" "$APP_DIR/.env.production"
chmod 600 "$APP_DIR/.env.production"

echo "==> Installing dependencies and building (NEXT_PUBLIC_* vars are baked in at build time)"
cd "$APP_DIR"
sudo -u "$APP_USER" bash -c 'set -a; source .env.production; set +a; npm ci && npm run build'

echo "==> Pulling sandbox execution images"
docker pull node:20-alpine
docker pull python:3.12-alpine
docker pull node:22-alpine
docker pull eclipse-temurin:21-jdk-alpine
docker pull mcr.microsoft.com/dotnet/sdk:10.0-alpine
docker pull gcc:14
docker pull rust:1-alpine
docker pull ruby:3.3-alpine
docker pull php:8.3-cli-alpine

echo "==> Building Go sandbox image"
docker build -t pair-pad-go-sandbox:1.23-alpine deploy/go-sandbox

echo "==> Installing systemd services"
cp deploy/pair-pad-web.service /etc/systemd/system/
cp deploy/pair-pad-collab.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now pair-pad-web pair-pad-collab

echo "==> Configuring Caddy"
sed "s/SITE_ADDRESS_PLACEHOLDER/$SITE_ADDRESS/" deploy/Caddyfile > /etc/caddy/Caddyfile
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "==> Firewall (SSH + HTTP/HTTPS only - app/collab/Mongo ports stay unreachable from outside)"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "==> Done: https://$SITE_ADDRESS"
echo "    (Let's Encrypt cert issuance on first request may take a few seconds)"
