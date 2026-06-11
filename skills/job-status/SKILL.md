---
name: job-status
description: Show current job status and active branch
user-invocable: true
---

# Job Status Skill

When triggered (via `/job_status`):

1. Check for a running job lock:
   `exec cat /home/admin/.openclaw/workspace/.job-lock 2>/dev/null || echo "No job lock found"`

2. Check the current git branch in the repo:
   `exec cd /home/admin/.openclaw/workspace/amalgamic-card-app && git branch --show-current && git status --short`

3. Check pm2 status:
   `exec pm2 list 2>/dev/null || echo "pm2 not running"`

Report format:
```
🔍 Job Status

Lock:    [contents of .job-lock or "None"]
Branch:  [current git branch]
Changes: [git status --short output, or "clean"]
PM2:     [app name + status, or "not running"]
```
