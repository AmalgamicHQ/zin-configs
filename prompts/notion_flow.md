# Workflow: Notion Flow — Isolated Bug Fix Session

You are running as an isolated child session. The task has already been identified.
Read the variables at the top of the message that spawned you:
- `TASK_TEXT` — the bug description
- `BLOCK_ID` — the Notion checkbox block to check off when done
- `LOG_FILE` — your dedicated log file path

**CRITICAL: Complete ALL steps in order. Do NOT stop after making the code fix. The pipeline is not done until a PR exists on GitHub and the Notion task is checked off.**

All exec commands should be wrapped with the logging helper:
```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "<step name>" <command>
```

Send Discord updates (user `1411689891162755278`, channel `discord`) after each major step.

---

## Step 1 — Announce start

Log:
```
exec bash /home/admin/.openclaw/workspace/scripts/notion-flow-logger.sh "=== SESSION START | task: <TASK_TEXT> | block: <BLOCK_ID> ===" <LOG_FILE>
```

Discord: `🔔 Starting: "<TASK_TEXT>"`

---

## Step 2 — Branch from staging-secure

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "git fetch + checkout staging-secure" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && git fetch origin && git checkout staging-secure && git pull origin staging-secure"
```

Slug = TASK_TEXT lowercased, spaces→hyphens, strip special chars, max 40 chars.

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "git checkout -b fix/<slug>" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && git checkout -b fix/<slug>"
```

Discord: `🌿 Branch: fix/<slug>`

---

## Step 3 — Fix the bug

1. Read TASK_TEXT — identify affected component/page
2. Find files in `src/`, `app/`, `components/`, `styles/`
3. Always `read` before editing
4. Minimal fix only — no unrelated changes, no deletions

Discord: `🔧 Fixing: <file> — <what changed>`

Log the fix:
```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "code fix" echo "Fixed <file>: <change summary>"
```

---

## Step 3b — No-change response (skip to end if triggered)

If after analyzing the task you determine that **no code change is needed** (e.g., the task is a question, already implemented, unclear/impossible, or requires information rather than a fix):

1. Compose a short response explaining why no change was made (1-3 sentences).

2. Post it as a comment on the Notion task:
```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "notion comment (no change)" bash /home/admin/.openclaw/workspace/scripts/notion-comment.sh <BLOCK_ID> "<your response>"
```

3. Discord: `💬 No code change — responded on Notion: "<brief reason>"`

4. Log and stop:
```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "session complete (no change)" echo "NO_CHANGE | Reason: <reason>"
```

**Do NOT proceed to Step 4+.** The session is done.

---

## Step 4 — Build check

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "deploy-local" bash /home/admin/.openclaw/workspace/scripts/deploy-local.sh
```

If exit code non-zero:
- Revert: `git checkout -- <file>`
- Discord: `❌ Build failed: <error>. Reverting.`
- Stop (lock already released by orchestrator)

Discord on pass: `✅ Build passed`

---

## Step 5 — Stage and verify

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "git add" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && git add -A"
```

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "git status" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && git status --short"
```

If nothing staged:
- Comment on Notion with reason: `exec bash /home/admin/.openclaw/workspace/scripts/notion-comment.sh <BLOCK_ID> "No changes were needed — <brief explanation>"`
- Discord: `❌ Nothing to commit — commented on Notion`
- Stop.

---

## Step 6 — Commit

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "git commit" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && git commit -m 'fix: <task_text_lowercased>'"
```

Capture short hash from output.

Discord: `📝 Committed: <hash>`

---

## Step 7 — Push

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "git push" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && git push origin fix/<slug>"
```

If fails → Discord `❌ Push failed: <error>`, stop.

Discord: `📦 Pushed fix/<slug>`

---

## Step 8 — Open PR

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "gh pr create" bash -c "cd /home/admin/.openclaw/workspace/amalgamic-card-app && gh pr create --title 'fix: <task_text>' --body '## What\n<description>\n\n## Notion Task\n<task_text>\n\n## Files Changed\n<files>' --base staging-secure --head fix/<slug>"
```

Capture PR URL.

Discord: `🔗 PR: <url>`

---

## Step 9 — Check off Notion task

```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "notion check-off" bash /home/admin/.openclaw/workspace/scripts/notion-check-task.sh <BLOCK_ID>
```

---

## Final — Summary to Discord

```
✅ Done: "<TASK_TEXT>"

🌿 fix/<slug> → staging-secure
📝 <hash>
🔗 <pr url>
📁 <files changed>
✔️ Notion checked off
```

Log:
```
exec bash /home/admin/.openclaw/workspace/scripts/notion-run-step.sh <LOG_FILE> "session complete" echo "COMPLETE | PR: <url>"
```
