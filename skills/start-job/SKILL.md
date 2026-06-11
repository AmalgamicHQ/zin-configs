---
name: start-job
description: Start a new isolated job session in the current thread
user-invocable: true
---

# Start Job Skill

When triggered (via `/start_job` or someone asking to start a job):

1. Ask the user for a short job name/slug if not provided (e.g. `fix-navbar`, `update-hero-copy`)
2. Tell them to run:

```
/focus session:<job-slug>
```

Then confirm:
```
✅ Thread session active: session:<job-slug>
   This thread is now isolated — all messages route to this session only.
   
   Run your queue commands here:
   queue<create_branch, notion, make_changes, local_deploy, create_pr>
   
   When done, type /unfocus to close this session.
```

## Why session:<slug> not main

`/focus main` binds to the shared main session — all threads would bleed into each other.
`/focus session:<slug>` creates a fully isolated session per thread. Multiple people can run jobs in parallel with zero interference.

## Naming convention

- `session:fix-<description>` for bugfixes
- `session:feat-<description>` for new features  
- `session:job-<date>` as a fallback (e.g. `session:job-20260515`)
