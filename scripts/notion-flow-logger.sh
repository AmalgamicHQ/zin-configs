#!/usr/bin/env bash
# notion-flow-logger.sh — Append a timestamped log entry
# Usage: bash notion-flow-logger.sh "message" [log_file]
# Defaults to logs/notion-flow.log if no log_file given

MESSAGE="$1"
LOG_FILE="${2:-/home/admin/.openclaw/workspace/logs/notion-flow.log}"
mkdir -p "$(dirname "$LOG_FILE")"
echo "[$(date -u '+%Y-%m-%d %H:%M:%S UTC')] $MESSAGE" >> "$LOG_FILE"
