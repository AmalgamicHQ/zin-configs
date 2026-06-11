#!/usr/bin/env node
/**
 * zin-autorestart.js — Monitor live builds, restart dead ones.
 * Runs via systemd timer every 30s.
 * Never restarts removed/approved/failed builds.
 */

const fs = require('fs');
const path = require('path');
const registry = require('./zin-registry.js');

const LOG_DIR = '/home/admin/.openclaw/workspace/logs';

function log(msg) {
  const line = `[${new Date().toISOString()}] [autorestart] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(path.join(LOG_DIR, 'zin-autorestart.log'), line + '\n'); } catch {}
}

function run() {
  const regBefore = registry.readRegistry();
  const liveBeforeReconcile = regBefore.builds.filter(b => b.status === 'live');

  registry.reconcile();

  const reg = registry.readRegistry();

  // Log which builds just died (were live, now stopped)
  for (const build of reg.builds) {
    if (build.status === 'stopped') {
      const wasLive = liveBeforeReconcile.find(b => b.jobId === build.jobId);
      if (wasLive) {
        log(`DETECTED DEAD: ${build.jobId} (port:${build.port}, pid was:${wasLive.pid}) — will attempt restart`);
        // Check preview log for crash reason
        const previewLog = path.join(LOG_DIR, `zin-preview-${build.jobId}.log`);
        if (fs.existsSync(previewLog)) {
          const lastLines = fs.readFileSync(previewLog, 'utf8').split('\n').filter(Boolean).slice(-5).join(' | ');
          log(`  last log: ${lastLines.substring(0, 200)}`);
        }
      }
    }
  }

  let restarted = 0;

  for (const build of reg.builds) {
    if (build.status !== 'stopped') continue;

    const nextDir = path.join(build.buildDir, '.next');
    if (!fs.existsSync(nextDir)) {
      log(`skip ${build.jobId}: .next dir missing`);
      continue;
    }

    try {
      const result = registry.restart(build.jobId);
      log(`restarted ${build.jobId} (pid: ${result.pid}, port: ${result.port})`);
      restarted++;
    } catch (e) {
      log(`failed to restart ${build.jobId}: ${e.message}`);
    }
  }

  if (restarted > 0) {
    registry.regenerateNginxRoutes();
  }
  if (restarted > 0 || liveBeforeReconcile.length > reg.builds.filter(b => b.status === 'live').length) {
    log(`done: restarted ${restarted} build(s)`);
  }
}


run();
