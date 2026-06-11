---
name: fetch-tasks
description: >
  Fetch and display pending tasks from Notion.
  Triggered by /fetch_tasks or queue<fetch_tasks>.
user-invocable: true
---

# Fetch Tasks Skill

When triggered, run the fetch_tasks workflow:

1. Read the template: `/home/admin/.openclaw/workspace/prompts/fetch_tasks.md`
2. Execute the steps described in that template

Script location: `/home/admin/.openclaw/workspace/scripts/fetch-tasks.sh`

If the script doesn't exist yet, inform the user it needs to be created
and provide the placeholder instructions from the template.
