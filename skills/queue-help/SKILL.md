---
name: queue-help
description: List all available prompt templates that can be used in queue<...>
user-invocable: true
---

# Queue Help Skill

When triggered (via `/queue_help` or any request to list available workflows):

1. Run: `exec ls /home/admin/.openclaw/workspace/prompts/`
2. Strip the `.md` extension from each filename
3. Format as a clean list

Output format:
```
## Available Workflows

  • create_branch
  • create_pr
  • commit_gh
  • fetch_origin
  • fetch_tasks
  • local_deploy
  • make_changes
  • notion

Chain them with: queue<template1, template2, ...>

Example: queue<create_branch, notion, make_changes, local_deploy, create_pr>
```

That's it. No other action needed — just list and format.
