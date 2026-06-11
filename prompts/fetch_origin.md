# Workflow: Fetch from Origin

Pull the latest changes from the remote repository.

Steps:
1. Run: `exec bash /home/admin/.openclaw/workspace/scripts/fetch-origin.sh`
2. Show what was fetched (new commits, branches updated)
3. If there are conflicts or diverged branches, report them clearly — do NOT auto-merge
4. If the working tree has uncommitted changes, warn the user before fetching

Post-fetch report:
```
✅ Fetched from origin
   Branch: [branch-name]
   New commits: [count] (or "up to date")
   
⚠️ Behind by [N] commits — run `git pull` to merge
```

If uncommitted changes exist:
```
⚠️ Working tree has uncommitted changes.
   Fetch aborted — please commit or stash first.
```
