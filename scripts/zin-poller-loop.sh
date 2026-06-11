#!/usr/bin/env bash
# Runs zin-poller.js every 5 seconds — launched by cron every minute
for i in 0 1 2 3 4 5 6 7 8 9 10 11; do
  node /home/admin/.openclaw/workspace/scripts/zin-poller.js >> /home/admin/.openclaw/workspace/logs/zin-poller.log 2>&1
  sleep 5
done
