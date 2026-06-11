# Workflow: Create Pull Request

All changes are complete and the build has passed. Now open a PR.

Steps:
1. Stage everything:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git add -A
   ```
2. Show what's staged (so user knows what's going in):
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git status
   ```
3. Commit with a descriptive message derived from the task(s) worked on:
   - Format: `<type>: <short description>` (e.g. `fix: navbar overflow on mobile`)
   - If multiple tasks: `fix: [task1], [task2]` or a summary
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git commit -m "<commit_message>"
   ```
4. Push the branch:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git push origin HEAD
   ```
5. Create the PR using `gh`:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && gh pr create \
     --title "<pr_title>" \
     --body "<pr_body with task summary and what changed>" \
     --base main
   ```
   The PR body should include:
   - What tasks were addressed
   - What files changed and why
   - Any caveats or things to review

6. Capture and report the PR URL.

Report:
```
✅ PR created: <url>
   Branch: <branch-name> → main
   Commit: <hash> "<message>"
   Files changed: <count>
```

If `gh` is not installed or not authenticated, report:
```
⚠️ gh CLI not available.
   Branch pushed. Create PR manually at:
   https://github.com/batapay-io/amalgamic-card-app/compare/<branch-name>
```
