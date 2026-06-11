#!/usr/bin/env bash
# notion-check-approve.sh — Check if a Notion block has an <approve> comment
# Usage: bash notion-check-approve.sh <block_id>
# Exit 0 = approved, Exit 1 = not approved or error

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/../.env.notion"

if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

NOTION_TOKEN="${NOTION_TOKEN:-}"
BLOCK_ID="${1:-}"

if [[ -z "$NOTION_TOKEN" ]]; then
  echo "ERROR: NOTION_TOKEN not set." >&2
  exit 1
fi

if [[ -z "$BLOCK_ID" ]]; then
  echo "ERROR: No block_id provided." >&2
  exit 1
fi

# Fetch comments on this block
curl -s "https://api.notion.com/v1/comments?block_id=${BLOCK_ID}&page_size=100" \
  -H "Authorization: Bearer $NOTION_TOKEN" \
  -H "Notion-Version: 2022-06-28" | python3 -c "
import json, sys

data = json.load(sys.stdin)
if 'results' not in data:
    sys.exit(1)

for comment in data['results']:
    rich_text = comment.get('rich_text', [])
    text = ''.join(t.get('plain_text', '') for t in rich_text)
    if '<approve>' in text.lower():
        print('APPROVED')
        sys.exit(0)

sys.exit(1)
"
