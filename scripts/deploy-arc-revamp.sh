#!/bin/bash
# deploy-arc-revamp.sh
# Pull latest arc-revamp branch, build, and restart nextjs-live service

set -e

REPO_DIR="/home/admin/.openclaw/workspace/amalgamic-card-app"
BRANCH="arc-revamp"
SERVICE="nextjs-live.service"

echo "==> Pulling latest from $BRANCH..."
cd "$REPO_DIR"
git pull origin "$BRANCH"

echo "==> Building..."
npm run build

echo "==> Restarting $SERVICE..."
sudo systemctl restart "$SERVICE"

echo "==> Done! Service status:"
systemctl status "$SERVICE" --no-pager
