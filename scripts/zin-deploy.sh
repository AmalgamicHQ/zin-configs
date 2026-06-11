#!/usr/bin/env bash
# zin-deploy.sh — Build and atomically deploy Next.js app
# Emits structured phase markers for dashboard monitoring
# Usage: bash zin-deploy.sh [log_file]

set -euo pipefail

export PATH="/home/admin/.npm-global/bin:/home/admin/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

APP_DIR="/home/admin/.openclaw/workspace/amalgamic-card-app"
LOG_FILE="${LOG_FILE:-/home/admin/.openclaw/workspace/logs/zin-deploy.log}"
BUILD_LOCK="/tmp/zin-build.lock"

# Truncate log for fresh deploy
> "$LOG_FILE"

log() { echo "[$(date -u '+%Y-%m-%d %H:%M:%S UTC')] $*" | tee -a "$LOG_FILE"; }
phase() { echo "@@PHASE:$1" >> "$LOG_FILE"; log "── $1 ──"; }

# Exclusive build lock
if [ -f "$BUILD_LOCK" ]; then
  LOCK_PID=$(cat "$BUILD_LOCK" 2>/dev/null || echo "")
  if [ -n "$LOCK_PID" ] && kill -0 "$LOCK_PID" 2>/dev/null; then
    log "ERROR: Another build already running (PID $LOCK_PID)"
    phase "FAILED"
    exit 1
  else
    log "Stale build lock found — clearing"
    rm -f "$BUILD_LOCK"
  fi
fi
echo $$ > "$BUILD_LOCK"
trap 'rm -f "$BUILD_LOCK"' EXIT

cd "$APP_DIR"

# ── Phase: Checkout ──
if [ -n "${DEPLOY_BRANCH:-}" ]; then
  phase "CHECKOUT"
  log "Cleaning working tree..."
  git clean -fd 2>&1 | tee -a "$LOG_FILE"
  git checkout -- . 2>&1 | tee -a "$LOG_FILE" || true
  log "Fetching origin/${DEPLOY_BRANCH}..."
  git fetch origin "$DEPLOY_BRANCH" 2>&1 | tee -a "$LOG_FILE"
  log "Switching to ${DEPLOY_BRANCH}..."
  git checkout "$DEPLOY_BRANCH" 2>&1 | tee -a "$LOG_FILE" || {
    git checkout -b "$DEPLOY_BRANCH" "origin/$DEPLOY_BRANCH" 2>&1 | tee -a "$LOG_FILE"
  }
  git reset --hard "origin/$DEPLOY_BRANCH" 2>&1 | tee -a "$LOG_FILE"
  log "On branch ${DEPLOY_BRANCH} @ $(git rev-parse --short HEAD)"
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD)
COMMIT=$(git rev-parse --short HEAD)
log "Deploy: ${BRANCH} @ ${COMMIT}"

# ── Phase: Install ──
phase "INSTALL"
log "Installing dependencies..."
pnpm install --frozen-lockfile 2>&1 | tee -a "$LOG_FILE" || {
  log "pnpm install failed (non-frozen), trying regular install..."
  pnpm install 2>&1 | tee -a "$LOG_FILE"
}

# ── Phase: Backup ──
phase "BACKUP"
if [ -d ".next" ]; then
  rm -rf .next-old
  cp -r .next .next-old
  log "Backed up existing build to .next-old"
else
  log "No existing build to backup"
fi

# ── Phase: Build ──
phase "BUILD"
log "Running next build..."
set +e
pnpm run build 2>&1 | tee -a "$LOG_FILE"
BUILD_EXIT=${PIPESTATUS[0]}
set -e

if [ "$BUILD_EXIT" -ne 0 ]; then
  phase "FAILED"
  log "ERROR: Build failed (exit $BUILD_EXIT)"
  if [ -d ".next-old" ]; then
    rm -rf .next
    mv .next-old .next
    log "Restored previous build from .next-old"
  fi
  exit 1
fi

log "Build succeeded"

# ── Phase: Restart ──
phase "RESTART"
log "Restarting nextjs-live.service..."
if sudo systemctl restart nextjs-live.service; then
  sleep 3
  STATUS=$(systemctl is-active nextjs-live.service 2>/dev/null || echo "unknown")
  log "Service status: $STATUS"
  if [ "$STATUS" != "active" ]; then
    phase "FAILED"
    log "ERROR: Service failed to start — rolling back"
    if [ -d ".next-old" ]; then
      rm -rf .next
      mv .next-old .next
      sudo systemctl restart nextjs-live.service || true
    fi
    exit 1
  fi
else
  phase "FAILED"
  log "ERROR: systemctl restart failed"
  exit 1
fi

# ── Phase: Verify ──
phase "VERIFY"
log "Verifying service responds..."
sleep 2
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/ 2>/dev/null || echo "000")
log "Health check: HTTP $HTTP_CODE"
if [ "$HTTP_CODE" = "000" ]; then
  log "WARNING: Service not responding yet (may still be starting)"
fi

# ── Done ──
phase "DONE"
log "DEPLOY COMPLETE — ${BRANCH} @ ${COMMIT} is live on /"
