# Workflow: Make Code Changes from Task List

You have a list of pending tasks (from Notion or provided inline). For each task:

1. Identify the relevant file(s) in the project (check `/home/admin/.openclaw/workspace/amalgamic-card-app/` or ask if unclear)
2. Read the file first using the `read` tool before making any edits
3. Make the minimal change required to fulfill the task
4. After all changes, run the build:
   `exec bash /home/admin/.openclaw/workspace/scripts/deploy-local.sh`
5. If the build passes, report what changed per task
6. If the build fails:
   - Show the error output
   - Revert the last changed file(s)
   - Report which task caused the failure and why

Rules:
- One task at a time — do not batch multiple file edits before verifying
- Always read before writing
- Never delete files without explicit user confirmation
- If a task is ambiguous, make a conservative interpretation and note it

Report format per task:
```
✅ Task: [title]
   File: [path]
   Change: [one-line summary]

❌ Task: [title]
   Error: [what went wrong]
   Status: reverted
```
