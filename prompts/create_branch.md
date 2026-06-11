# Workflow: Create Feature Branch

Before making any code changes, create a clean branch off main.

Steps:
1. Navigate to the repo and ensure we're on main with latest:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git checkout main && git pull origin main
   ```
2. Generate a branch name from context:
   - If a Notion task title is available: use `fix/<task-slug>` or `feat/<task-slug>`
   - Slug rules: lowercase, spaces → hyphens, remove special chars, max 40 chars
   - Examples: `fix/navbar-overflow`, `feat/add-login-page`, `fix/task-123-button-color`
   - If no task context: use `fix/agent-changes-<YYYYMMDD>`
3. Create and switch to the branch:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git checkout -b <branch-name>
   ```
4. Confirm success:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git branch --show-current
   ```

Report:
```
✅ Branch created: <branch-name>
   Base: main (up to date)
   Ready to make changes.
```

⛔ Do NOT touch any source files until this step is confirmed complete.
