#!/usr/bin/env bash
# Pulls the latest commit, rebuilds, and restarts both services. Run as root
# (or via sudo) on the server after setup-server.sh has already run once.
set -euo pipefail

APP_DIR=/opt/pair-pad
APP_USER=pairpad

cd "$APP_DIR"
sudo -u "$APP_USER" git pull
sudo -u "$APP_USER" bash -c 'set -a; source .env.production; set +a; npm ci && npm run build'

systemctl restart pair-pad-web pair-pad-collab
echo "==> Redeployed."
