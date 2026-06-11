# Workflow: Fetch Notion Tasks

Fetch all pending frontend tasks from Notion.

Steps:
1. Run: `exec bash /home/admin/.openclaw/workspace/scripts/fetch-tasks.sh`
2. Parse the output — each task has a title, description, and optionally a file hint
3. Group tasks by component or area (e.g., "Auth", "Dashboard", "API", "UI")
4. List them back clearly with numbering

Output format:
```
## Pending Notion Tasks

### [Component Name]
1. [Task title] — [brief description]
2. ...

### [Another Component]
...
```

Do NOT make any code changes. Just report what needs to be done.
If the script fails or returns no tasks, report that clearly.
