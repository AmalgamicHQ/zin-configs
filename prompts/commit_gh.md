# Workflow: Commit and Push to GitHub

Commit current changes and push to the remote repository.

Steps:
1. Check what will be committed:
   `exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git status`
2. Show the user a summary of staged/unstaged changes
3. **STOP and ask the user to confirm** before proceeding:
   - Show the file list
   - Ask: "Commit message?" or use `{{commit_message}}` if provided
4. Once confirmed, run:
   ```
   exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git add -A && git commit -m "{{commit_message}}" && git push
   ```
5. Report the result:
   - On success: show the commit hash and push confirmation
   - On failure: show the exact error (auth issues, conflicts, etc.)

Safety rules:
- Never push directly to `main` or `master` without explicit user instruction
- If on main/master, warn the user and ask to confirm before pushing
- If there are merge conflicts, report them and stop — do not auto-resolve

Success report:
```
✅ Pushed to GitHub
   Branch: [branch-name]
   Commit: [hash] "[message]"
   Files changed: [count]
```
