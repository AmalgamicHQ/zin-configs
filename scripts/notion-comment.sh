#!/usr/bin/env bash
# notion-comment.sh — Post a comment on a Notion block (to_do checkbox)
# Usage: bash notion-comment.sh <block_id> <comment_text>
# Creates a new discussion thread on the block, or replies if one exists.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/../.env.notion"

if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

NOTION_TOKEN="${NOTION_TOKEN:-}"
BLOCK_ID="${1:-}"
COMMENT_TEXT="${2:-}"

if [[ -z "$NOTION_TOKEN" ]]; then echo "ERROR: NOTION_TOKEN not set." >&2; exit 1; fi
if [[ -z "$BLOCK_ID" ]]; then echo "ERROR: No block_id provided." >&2; exit 1; fi
if [[ -z "$COMMENT_TEXT" ]]; then echo "ERROR: No comment text provided." >&2; exit 1; fi

ESCAPED_TEXT=$(python3 -c "import json,sys; print(json.dumps(sys.argv[1])[1:-1])" "$COMMENT_TEXT")

curl -s -X POST "https://api.notion.com/v1/comments" \
  -H "Authorization: Bearer $NOTION_TOKEN" \
  -H "Notion-Version: 2022-06-28" \
  -H "Content-Type: application/json" \
  -d "{
    \"parent\": {\"block_id\": \"$BLOCK_ID\"},
    \"rich_text\": [{\"type\": \"text\", \"text\": {\"content\": \"$ESCAPED_TEXT\"}}]
  }" | python3 -c "
import json, sys
data = json.load(sys.stdin)
if 'id' in data:
    print('OK: comment posted on block')
else:
    print(f'ERROR: {data.get(\"message\", str(data))}', file=sys.stderr)
    sys.exit(1)
"
