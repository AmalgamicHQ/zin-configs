#!/usr/bin/env bash
# notion-card-tasks.sh — Fetch unchecked checkbox tasks from the "Zin fixes bugs" Notion card
# Usage: bash notion-card-tasks.sh [page_id]
#   page_id: optional override; otherwise reads ZIN_CARD_PAGE_ID from env/.env.notion

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/../.env.notion"

# Load .env.notion if it exists
if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

NOTION_TOKEN="${NOTION_TOKEN:-}"
PAGE_ID="${1:-${ZIN_CARD_PAGE_ID:-}}"

if [[ -z "$NOTION_TOKEN" ]]; then
  echo "ERROR: NOTION_TOKEN not set." >&2
  exit 1
fi

if [[ -z "$PAGE_ID" ]]; then
  echo "ERROR: No page ID provided. Pass as argument or set ZIN_CARD_PAGE_ID in .env.notion" >&2
  exit 1
fi

echo "Fetching tasks from Notion card: $PAGE_ID"
echo "---"

# Fetch all blocks (children) of the card page
curl -s "https://api.notion.com/v1/blocks/${PAGE_ID}/children?page_size=100" \
  -H "Authorization: Bearer $NOTION_TOKEN" \
  -H "Notion-Version: 2022-06-28" | python3 -c "
import json, sys

data = json.load(sys.stdin)

if 'results' not in data:
    print('ERROR: Could not fetch page blocks.')
    print(json.dumps(data, indent=2))
    sys.exit(1)

blocks = data['results']
unchecked = []

for block in blocks:
    btype = block.get('type', '')
    # to_do blocks are Notion checkboxes
    if btype == 'to_do':
        todo = block.get('to_do', {})
        checked = todo.get('checked', False)
        if not checked:
            # Extract the text content
            rich_text = todo.get('rich_text', [])
            text = ''.join(t.get('plain_text', '') for t in rich_text)
            unchecked.append({'id': block['id'], 'text': text})

if not unchecked:
    print('NO_TASKS')
    sys.exit(0)

print(f'Found {len(unchecked)} unchecked task(s):')
for i, task in enumerate(unchecked, 1):
    print(f'{i}. {task[\"text\"]}')
    print(f'   block_id: {task[\"id\"]}')
print()
print('JSON:', json.dumps(unchecked))
"
