#!/usr/bin/env bash
# notion-mark-state.sh — Mark a task block_id as done or failed in poller state
# Usage: bash notion-mark-state.sh <block_id> <done|failed>

BLOCK_ID="$1"
STATUS="${2:-done}"
STATE_FILE="/tmp/notion-poller-state.json"

if [ -z "$BLOCK_ID" ]; then
  echo "Usage: $0 <block_id> <done|failed>"
  exit 1
fi

if [ ! -f "$STATE_FILE" ]; then
  echo "State file not found"
  exit 1
fi

node -e "
const fs = require('fs');
const state = JSON.parse(fs.readFileSync('$STATE_FILE','utf8'));
if (state.seen['$BLOCK_ID']) {
  state.seen['$BLOCK_ID'].status = '$STATUS';
  state.seen['$BLOCK_ID'].doneAt = Date.now();
  fs.writeFileSync('$STATE_FILE', JSON.stringify(state, null, 2));
  console.log('marked $BLOCK_ID as $STATUS');
} else {
  console.log('block_id not found in state');
}
"
