#!/usr/bin/env bash
# fetch-tasks.sh — Fetch pending tasks from Notion
# Requires: NOTION_TOKEN and NOTION_DATABASE_ID in .env or environment

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/../.env"

# Load .env if it exists
if [[ -f "$ENV_FILE" ]]; then
  # shellcheck source=/dev/null
  set -a; source "$ENV_FILE"; set +a
fi

# Validate required vars
if [[ -z "${NOTION_TOKEN:-}" ]]; then
  echo "ERROR: NOTION_TOKEN not set. Add it to $ENV_FILE" >&2
  exit 1
fi
if [[ -z "${NOTION_DATABASE_ID:-}" ]]; then
  echo "ERROR: NOTION_DATABASE_ID not set. Add it to $ENV_FILE" >&2
  exit 1
fi

echo "Fetching tasks from Notion database: $NOTION_DATABASE_ID"
echo "---"

# Query the Notion database for pending tasks
curl -s -X POST "https://api.notion.com/v1/databases/${NOTION_DATABASE_ID}/query" \
  -H "Authorization: Bearer ${NOTION_TOKEN}" \
  -H "Content-Type: application/json" \
  -H "Notion-Version: 2022-06-28" \
  -d '{
    "filter": {
      "property": "Status",
      "status": {
        "does_not_equal": "Done"
      }
    },
    "sorts": [
      {
        "property": "Created time",
        "direction": "descending"
      }
    ]
  }' | python3 -c "
import json, sys

data = json.load(sys.stdin)

if 'results' not in data:
    print('ERROR: Unexpected response from Notion API')
    print(json.dumps(data, indent=2))
    sys.exit(1)

results = data['results']
if not results:
    print('No pending tasks found.')
    sys.exit(0)

print(f'Found {len(results)} pending task(s):\n')

for i, page in enumerate(results, 1):
    props = page.get('properties', {})
    
    # Try common title field names
    title = ''
    for field in ['Name', 'Title', 'Task', 'name', 'title']:
        if field in props:
            title_arr = props[field].get('title', [])
            if title_arr:
                title = title_arr[0].get('plain_text', '')
                break
    
    # Try common status field
    status = ''
    for field in ['Status', 'status']:
        if field in props:
            st = props[field].get('status', {})
            if st:
                status = st.get('name', '')
                break
    
    print(f'{i}. {title or \"(untitled)\"} [{status or \"no status\"}]')
    print(f'   ID: {page[\"id\"]}')
    print()
"
