# Workflow: Notion Orchestrator — Spawn a fix session per task

You are the orchestrator. Your only job is to read the pre-validated ready tasks and spawn an isolated session for each one.

## Step 1 — Read ready tasks

```
exec cat /tmp/notion-ready-tasks.json
```

- File missing or empty array `[]` → stop immediately, NO_REPLY.
- Tasks found → use ONLY these tasks (do NOT re-fetch from Notion).

## Step 2 — Delete the ready tasks file immediately (prevent double-pickup)

```
exec rm -f /tmp/notion-ready-tasks.json
```

## Step 3 — Spawn one isolated session per task

For EACH task in the list, call `sessions_spawn` with:

```json
{
  "task": "Run the notion_flow pipeline for this specific task.\n\nTASK_TEXT: <task text>\nBLOCK_ID: <block_id>\nLOG_FILE: /home/admin/.openclaw/workspace/logs/notion-flow-<slug>.log\n\nRead /home/admin/.openclaw/workspace/prompts/notion_flow.md and execute it using the TASK_TEXT and BLOCK_ID above. Do not fetch tasks from Notion — they are already provided.",
  "mode": "run",
  "label": "notion-fix-<slug>"
}
```

Where `<slug>` = task text lowercased, spaces→hyphens, max 30 chars.

Spawn all sessions in parallel — do NOT wait for one to finish before spawning the next.

## Step 4 — Mark tasks as running in state

For each task spawned, run:

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-mark-state.sh <block_id> running
```

## Step 5 — Report to Discord

Use the `message` tool with channel=discord, to=1411689891162755278:

```
🚀 Pipeline started for <N> task(s):
<list each task on a new line with a bullet>

Each task is running in an isolated session. You'll get a ✅ per task when done.
```
