#!/bin/bash
# rebuild-nextjs.sh
# Rebuilds the Next.js app on the current branch and restarts the service.

set -e

APP_DIR="/home/admin/.openclaw/workspace/amalgamic-card-app"
SERVICE="nextjs-live"

echo "==> Working directory: $APP_DIR"
echo "==> Current branch: $(git -C "$APP_DIR" branch --show-current)"
echo ""

echo "==> Installing dependencies..."
cd "$APP_DIR"
pnpm install --frozen-lockfile

echo ""
echo "==> Building..."
pnpm build

echo ""
echo "==> Restarting $SERVICE service..."
sudo systemctl restart "$SERVICE"

echo ""
echo "==> Service status:"
systemctl is-active "$SERVICE" && echo "✅ $SERVICE is running" || echo "❌ $SERVICE failed to start"
