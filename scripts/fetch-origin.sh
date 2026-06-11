#!/usr/bin/env bash
# fetch-origin.sh — Safely fetch latest from remote origin
# Does NOT merge — fetch only. Reports status.

set -euo pipefail

REPO_DIR="${REPO_DIR:-/home/admin/.openclaw/workspace/amalgamic-card-app}"

echo "=== Fetch from Origin ==="
echo "Repo: $REPO_DIR"
echo "---"

if [[ ! -d "$REPO_DIR/.git" ]]; then
  echo "ERROR: Not a git repository: $REPO_DIR" >&2
  exit 1
fi

cd "$REPO_DIR"

# Check for uncommitted changes
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "WARNING: Uncommitted changes detected in working tree."
  echo ""
  git status --short
  echo ""
  echo "Fetch aborted. Please commit or stash your changes first."
  exit 1
fi

# Current branch
BRANCH=$(git rev-parse --abbrev-ref HEAD)
echo "Current branch: $BRANCH"
echo ""

# Fetch without merging
echo "Fetching from origin..."
git fetch origin

# Compare local vs remote
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse "origin/$BRANCH" 2>/dev/null || echo "")

if [[ -z "$REMOTE" ]]; then
  echo "Branch '$BRANCH' does not exist on origin (new local branch)."
  exit 0
fi

if [[ "$LOCAL" == "$REMOTE" ]]; then
  echo "✅ Already up to date with origin/$BRANCH"
else
  AHEAD=$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 0)
  BEHIND=$(git rev-list --count "HEAD..origin/$BRANCH" 2>/dev/null || echo 0)
  
  echo "Local:  $(git log -1 --oneline HEAD)"
  echo "Remote: $(git log -1 --oneline "origin/$BRANCH")"
  echo ""
  
  if [[ "$AHEAD" -gt 0 && "$BEHIND" -gt 0 ]]; then
    echo "⚠️  Diverged: $AHEAD commit(s) ahead, $BEHIND commit(s) behind origin/$BRANCH"
    echo "   Manual merge/rebase required."
  elif [[ "$BEHIND" -gt 0 ]]; then
    echo "⬇️  Behind by $BEHIND commit(s) — run: git pull origin $BRANCH"
  elif [[ "$AHEAD" -gt 0 ]]; then
    echo "⬆️  Ahead by $AHEAD commit(s) — ready to push"
  fi
fi
