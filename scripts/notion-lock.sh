#!/usr/bin/env bash
# notion-lock.sh — Simple lock mechanism to prevent duplicate notion_flow runs
# Usage:
#   bash notion-lock.sh acquire  → exits 0 if lock acquired, 1 if already locked
#   bash notion-lock.sh release  → releases the lock
#   bash notion-lock.sh status   → prints "locked" or "free"

LOCK_FILE="/tmp/notion-flow.lock"
MAX_AGE=600  # 10 minutes — auto-expire stale locks

action="${1:-status}"

case "$action" in
  acquire)
    # Check if lock exists and is still fresh
    if [[ -f "$LOCK_FILE" ]]; then
      lock_age=$(( $(date +%s) - $(stat -c %Y "$LOCK_FILE") ))
      if [[ $lock_age -lt $MAX_AGE ]]; then
        echo "LOCKED (age: ${lock_age}s)"
        exit 1
      else
        echo "Stale lock found (age: ${lock_age}s), removing..."
        rm -f "$LOCK_FILE"
      fi
    fi
    echo $$ > "$LOCK_FILE"
    echo "Lock acquired (pid: $$)"
    exit 0
    ;;
  release)
    rm -f "$LOCK_FILE"
    echo "Lock released"
    exit 0
    ;;
  status)
    if [[ -f "$LOCK_FILE" ]]; then
      echo "locked (pid: $(cat $LOCK_FILE))"
    else
      echo "free"
    fi
    ;;
esac
