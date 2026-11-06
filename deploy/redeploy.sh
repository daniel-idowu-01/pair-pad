#!/usr/bin/env bash
#
# Full production redeploy for pair-pad. Run as root (or via sudo) — the app
# runs under systemd as the 'pairpad' service user, and this script needs
# root to restart those services and reload Caddy. git/npm run as 'pairpad'
# via sudo -u, matching how the app itself runs.
#
# Safe to re-run: every step is idempotent.
#
# Usage: sudo ./deploy/redeploy.sh [--skip-build] [--skip-caddy]

set -euo pipefail

SKIP_BUILD=false
SKIP_CADDY=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=true ;;
    --skip-caddy) SKIP_CADDY=true ;;
    *)
      echo "ERROR: unknown argument: $arg" >&2
      echo "Usage: $0 [--skip-build] [--skip-caddy]" >&2
      exit 1
      ;;
  esac
done

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

step() { echo; echo "==> $*"; }
fail() { echo "ERROR: $*" >&2; exit 1; }

trap 'echo "ERROR: redeploy failed (see above)." >&2' ERR

# --- 1. Pull latest code ---------------------------------------------------
step "Pulling latest code"
[ -d .git ] || fail "$APP_DIR is not a git checkout"
sudo -u pairpad git -C "$APP_DIR" status --porcelain --untracked-files=no | grep -q . && fail "working tree has uncommitted changes - resolve or stash before redeploying"
BRANCH="$(sudo -u pairpad git -C "$APP_DIR" branch --show-current)"
[ -n "$BRANCH" ] || fail "not on a branch (detached HEAD) - checkout the deploy branch first"
sudo -u pairpad git -C "$APP_DIR" fetch origin
sudo -u pairpad git -C "$APP_DIR" merge --ff-only "origin/$BRANCH" || fail "local $BRANCH has diverged from origin/$BRANCH - resolve manually"

# --- 2. Install dependencies -----------------------------------------------
step "Installing dependencies (npm ci)"
sudo -u pairpad npm ci --prefix "$APP_DIR"

# --- 3/4. Build (NEXT_PUBLIC_* vars are baked in at build time, so a stale
# build silently keeps old values - never just restart after an .env change).
ENV_FILE="$APP_DIR/.env.production"
[ -f "$ENV_FILE" ] || ENV_FILE="$APP_DIR/.env"
[ -f "$ENV_FILE" ] || fail "neither .env.production nor .env found in $APP_DIR - required for NEXT_PUBLIC_* build-time vars"
echo "Using env file: $ENV_FILE"

# NextAuth throws a generic "server configuration" error with either of these
# missing - not always obvious from the symptom, so check explicitly here.
for var in AUTH_SECRET AUTH_URL RESEND_API_KEY EMAIL_FROM; do
  grep -qE "^${var}=.+" "$ENV_FILE" || echo "WARNING: $var is not set in $ENV_FILE - sign-in will fail with a 'server configuration' error." >&2
done

NEEDS_BUILD=true
if $SKIP_BUILD; then
  NEEDS_BUILD=false
  if [ -f .next/BUILD_ID ] && [ "$ENV_FILE" -nt .next/BUILD_ID ]; then
    echo "WARNING: $ENV_FILE changed since the last build; ignoring --skip-build" >&2
    echo "         because NEXT_PUBLIC_* vars are baked in at build time." >&2
    NEEDS_BUILD=true
  fi
fi

if $NEEDS_BUILD; then
  step "Building (npm run build)"
  sudo -u pairpad npm run build --prefix "$APP_DIR"
else
  step "Skipping build (--skip-build)"
fi

# --- 5. Verify the sandbox temp-dir permission fix is present --------------
step "Checking sandbox temp-dir permission fix"
SANDBOX_FILE="$APP_DIR/src/lib/sandbox.ts"
if [ -f "$SANDBOX_FILE" ] \
  && grep -q 'chmod(dir, 0o755)' "$SANDBOX_FILE" \
  && grep -q 'chmod(path.join(dir, fileName), 0o644)' "$SANDBOX_FILE"; then
  echo "OK: chmod 0755/0644 fix present in src/lib/sandbox.ts"
else
  echo "WARNING: the mkdtemp chmod 0755/0644 fix was NOT found in src/lib/sandbox.ts." >&2
  echo "         Code execution will likely fail inside the --cap-drop ALL sandbox" >&2
  echo "         containers (CAP_DAC_OVERRIDE is stripped, so a mkdtemp default of" >&2
  echo "         0700 makes /code invisible to the container's root user)." >&2
fi

# --- 6. Restart both systemd services ---------------------------------------
step "Restarting pair-pad-web and pair-pad-collab"
systemctl restart pair-pad-web pair-pad-collab
sleep 2
systemctl is-active --quiet pair-pad-web || fail "pair-pad-web failed to start - check: journalctl -u pair-pad-web -n 50"
systemctl is-active --quiet pair-pad-collab || fail "pair-pad-collab failed to start - check: journalctl -u pair-pad-collab -n 50"
echo "OK: both services active"

# --- 7. Sync and reload Caddy -----------------------------------------------
if $SKIP_CADDY; then
  step "Skipping Caddy (--skip-caddy)"
else
  step "Syncing and reloading Caddy"
  CADDY_LIVE=/etc/caddy/Caddyfile
  cp "$APP_DIR/deploy/Caddyfile" "$CADDY_LIVE"
  caddy validate --config "$CADDY_LIVE" || fail "Caddy config failed validation - not reloading"
  systemctl reload caddy || fail "systemctl reload caddy failed"
fi

# --- 8. Ensure the Mongo container is running (never recreate/remove it) ---
step "Checking pair-pad-mongo container"
RUNNING="$(docker inspect -f '{{.State.Running}}' pair-pad-mongo 2>/dev/null)" || fail "pair-pad-mongo container not found - it must already exist (this script never creates/removes it)"
if [ "$RUNNING" = "true" ]; then
  echo "OK: pair-pad-mongo already running"
else
  echo "pair-pad-mongo is stopped - starting it"
  docker start pair-pad-mongo >/dev/null || fail "failed to start pair-pad-mongo"
  echo "OK: pair-pad-mongo started"
fi

step "Redeployed successfully."
