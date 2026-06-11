# Workflow: Fetch Tasks

Fetch the latest task list from Notion and display a clean summary.

Steps:
1. Run: `exec bash /home/admin/.openclaw/workspace/scripts/fetch-tasks.sh`
2. Parse the output
3. Display tasks in a clean list grouped by status or component

This is a read-only operation. Do not modify any tasks or files.

If the script is not yet configured (Notion token missing, etc.), report:
```
⚠️ fetch-tasks.sh requires configuration.
   Set NOTION_TOKEN in /home/admin/.openclaw/workspace/.env
   Set NOTION_DATABASE_ID in the same file
```
