#!/usr/bin/env bash
# deploy-local.sh — Build and deploy the app locally
# Customize the BUILD_CMD and APP_DIR for your project

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/../.env"
APP_DIR="${APP_DIR:-/home/admin/.openclaw/workspace/amalgamic-card-app}"

# Load .env if it exists
if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

echo "=== Local Deploy ==="
echo "App dir: $APP_DIR"
echo "---"

# Check the app dir exists
if [[ ! -d "$APP_DIR" ]]; then
  echo "ERROR: App directory not found: $APP_DIR" >&2
  exit 1
fi

cd "$APP_DIR"

# Install dependencies if node_modules is missing or package.json changed
if [[ ! -d "node_modules" ]]; then
  echo "Installing dependencies..."
  npm install
  echo "---"
fi

# Run the build
echo "Running build..."
npm run build

echo "---"
echo "Build complete."

# Reload the systemd service
SERVICE="nextjs-live.service"
echo ""
echo "=== Reloading $SERVICE ==="
if systemctl is-active --quiet "$SERVICE"; then
  sudo systemctl restart "$SERVICE"
  sleep 2
  STATUS=$(systemctl is-active "$SERVICE")
  echo "✅ $SERVICE restarted — status: $STATUS"
else
  sudo systemctl start "$SERVICE"
  sleep 2
  STATUS=$(systemctl is-active "$SERVICE")
  echo "✅ $SERVICE started — status: $STATUS"
fi
