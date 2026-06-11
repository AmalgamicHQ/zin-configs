---
name: fetch-origin
description: >
  Fetch latest changes from the remote git repository (origin).
  Checks for uncommitted changes first. Does NOT auto-merge.
  Triggered by /fetch_origin or queue<fetch_origin>.
user-invocable: true
---

# Fetch Origin Skill

When triggered, run the fetch_origin workflow:

1. Read the template: `/home/admin/.openclaw/workspace/prompts/fetch_origin.md`
2. Execute the steps described in that template

Script location: `/home/admin/.openclaw/workspace/scripts/fetch-origin.sh`

Repo location: `/home/admin/.openclaw/workspace/amalgamic-card-app`
