# Workflow: Local Deploy

Deploy the current state of the app to local environment.

Steps:
1. Run: `exec bash /home/admin/.openclaw/workspace/scripts/deploy-local.sh`
2. Capture and display the build output
3. Check service status: `exec systemctl is-active nextjs-live.service`
4. If active, confirm success
5. If failed, run: `exec sudo journalctl -u nextjs-live.service --lines 30 --no-pager` and report the tail

Success report:
```
✅ Local deploy successful
   Build: passed
   PM2: [process-name] running (uptime: Xs)
```

Failure report:
```
❌ Local deploy failed
   Stage: [build|pm2-start|pm2-check]
   Error: [summary of error]
   Logs: [relevant lines]
```
