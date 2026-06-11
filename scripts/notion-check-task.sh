#!/usr/bin/env bash
# notion-check-task.sh — Mark a Notion checkbox block as checked (done)
# Usage: bash notion-check-task.sh <block_id>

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

curl -s -X PATCH "https://api.notion.com/v1/blocks/${BLOCK_ID}" \
  -H "Authorization: Bearer $NOTION_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Notion-Version: 2022-06-28" \
  -d '{"to_do": {"checked": true}}' | python3 -c "
import json, sys
data = json.load(sys.stdin)
if data.get('object') == 'block':
    print('✅ Task marked as done:', data['id'])
else:
    print('ERROR:', json.dumps(data, indent=2))
    sys.exit(1)
"
