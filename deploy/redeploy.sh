#!/usr/bin/env bash
#
# Full production redeploy for pair-pad. Run on the VPS as the user that owns
# the PM2 daemon (PM2 daemons are per-user - running this under sudo/root
# would manage a different, empty PM2 instance), from inside the app's
# working copy. Safe to re-run: every step is idempotent.
#
# docker/systemctl/caddy calls use sudo internally since those need root;
# git/npm/pm2 run as whoever invoked the script.
#
# Usage: ./deploy/redeploy.sh [--skip-build] [--skip-caddy]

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
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "working tree has uncommitted changes - resolve or stash before redeploying"
BRANCH="$(git branch --show-current)"
[ -n "$BRANCH" ] || fail "not on a branch (detached HEAD) - checkout the deploy branch first"
git fetch origin
git merge --ff-only "origin/$BRANCH" || fail "local $BRANCH has diverged from origin/$BRANCH - resolve manually"

# --- 2. Install dependencies -----------------------------------------------
step "Installing dependencies (npm ci)"
npm ci

# --- 3/4. Build (NEXT_PUBLIC_* vars are baked in at build time, so a stale
# build silently keeps old values - never just restart after an .env change).
ENV_FILE="$APP_DIR/.env.production"
[ -f "$ENV_FILE" ] || ENV_FILE="$APP_DIR/.env"
[ -f "$ENV_FILE" ] || fail "neither .env.production nor .env found in $APP_DIR - required for NEXT_PUBLIC_* build-time vars"
echo "Using env file: $ENV_FILE"

# NextAuth throws a generic "server configuration" error with either of these
# missing - not always obvious from the symptom, so check explicitly here.
for var in AUTH_SECRET AUTH_URL; do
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
  npm run build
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

# --- 6. Restart both PM2 processes -----------------------------------------
step "Restarting PM2 processes"
command -v pm2 >/dev/null || fail "pm2 not found on PATH"
pm2 startOrReload "$APP_DIR/ecosystem.config.js"
pm2 save

# --- 7. Sync and reload Caddy -----------------------------------------------
if $SKIP_CADDY; then
  step "Skipping Caddy (--skip-caddy)"
else
  step "Syncing and reloading Caddy"
  CADDY_LIVE=/etc/caddy/Caddyfile
  sudo cp "$APP_DIR/deploy/Caddyfile" "$CADDY_LIVE"
  sudo caddy validate --config "$CADDY_LIVE" || fail "Caddy config failed validation - not reloading"
  sudo systemctl reload caddy || fail "systemctl reload caddy failed"
fi

# --- 8. Ensure the Mongo container is running (never recreate/remove it) ---
step "Checking pair-pad-mongo container"
docker_running() {
  if docker inspect -f '{{.State.Running}}' pair-pad-mongo 2>/dev/null; then
    return 0
  elif sudo docker inspect -f '{{.State.Running}}' pair-pad-mongo 2>/dev/null; then
    return 0
  fi
  return 1
}
RUNNING="$(docker_running)" || fail "pair-pad-mongo container not found - it must already exist (this script never creates/removes it)"
if [ "$RUNNING" = "true" ]; then
  echo "OK: pair-pad-mongo already running"
else
  echo "pair-pad-mongo is stopped - starting it"
  docker start pair-pad-mongo >/dev/null 2>&1 || sudo docker start pair-pad-mongo >/dev/null || fail "failed to start pair-pad-mongo"
  echo "OK: pair-pad-mongo started"
fi

step "Redeployed successfully."
