---
name: queue
description: >
  Run one or more stored prompt workflows in sequence.
  Triggered when the user sends a message matching queue<...> syntax.
  Example: queue<notion, make_changes> or queue<local_deploy>
user-invocable: true
---

# Queue Skill

## Trigger

Activate this skill when the user's message matches the pattern:

```
queue<name1, name2, ...>
```

Case-insensitive. Spaces around commas are fine. Examples:
- `queue<notion>`
- `queue<notion, make_changes>`
- `queue<notion, make_changes, local_deploy>`
- `queue<fetch_origin, notion, make_changes, commit_gh>`

## Instructions

### Step 1 — Parse

Extract the comma-separated names from inside the angle brackets.
Trim whitespace from each name. Normalize to lowercase with underscores
(e.g. "make changes" → "make_changes", "localDeploy" → "localdeploy").

### Step 2 — Resolve Templates

For each name, attempt to read:
```
/home/admin/.openclaw/workspace/prompts/<name>.md
```

If a file does not exist, collect it as an **invalid name**.

### Step 3 — Validate

If ANY names are invalid, stop and report:
```
❌ Unknown workflow(s): [name1, name2]

Available workflows:
  [list all .md filenames from /home/admin/.openclaw/workspace/prompts/ without extension]

Usage: queue<workflow1, workflow2, ...>
```

Do not proceed if any name is invalid.

### Step 4 — Compose

If all names resolved, compose a single execution prompt:

```
# Queued Workflows: [name1] → [name2] → ...

---

## Step 1: [name1]

[contents of name1.md]

---

## Step 2: [name2]

[contents of name2.md]

---
[continue for each workflow]
```

### Step 5 — Execute

Run the composed prompt as your next action. Work through each workflow
step in sequence. Do not skip steps. If a step fails and is marked as
blocking (e.g., build failure in make_changes), stop the queue and
report the failure before proceeding.

## Notes

- Prompt templates live in: `/home/admin/.openclaw/workspace/prompts/`
- To list available workflows: `exec ls /home/admin/.openclaw/workspace/prompts/`
- Templates can reference `{{variables}}` — fill them from context or ask the user
- The queue runs in the current session with all available tools
