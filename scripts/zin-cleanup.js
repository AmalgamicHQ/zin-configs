#!/usr/bin/env node
/**
 * zin-cleanup.js — Clean up preview builds.
 *
 * Usage:
 *   node zin-cleanup.js <jobId|taskId>   # Clean specific build
 *   node zin-cleanup.js --all            # Stop and remove all previews
 */

const registry = require('./zin-registry.js');

const LOG_FILE = '/home/admin/.openclaw/workspace/logs/zin-cleanup.log';
const fs = require('fs');

function log(msg) {
  const line = `[${new Date().toISOString()}] [cleanup] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch {}
}

function cleanupBuild(jobId) {
  const build = registry.getByJobId(jobId);
  if (!build) {
    log(`job ${jobId} not found in registry`);
    return false;
  }
  if (build.status === 'removed') {
    log(`job ${jobId} already removed`);
    return false;
  }

  log(`cleaning up ${jobId} (status: ${build.status}, task: "${build.taskText?.substring(0, 40)}")`);
  registry.remove(jobId);
  registry.regenerateNginxRoutes();
  log(`${jobId} cleaned up successfully`);
  return true;
}

function cleanupByTaskId(taskId) {
  const build = registry.getByTaskId(taskId);
  if (!build) {
    // Also search stopped/failed builds
    const reg = registry.readRegistry();
    const match = reg.builds.find(b => b.taskId === taskId && b.status !== 'removed');
    if (match) return cleanupBuild(match.jobId);
    log(`no active build for task ${taskId}`);
    return false;
  }
  return cleanupBuild(build.jobId);
}

function cleanupAll() {
  const builds = registry.listAll();
  let count = 0;
  for (const build of builds) {
    if (build.status === 'removed') continue;
    log(`cleaning up ${build.jobId}...`);
    registry.remove(build.jobId);
    count++;
  }
  if (count > 0) registry.regenerateNginxRoutes();
  log(`cleaned up ${count} build(s)`);
  return count;
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

if (require.main === module) {
  const [,, arg] = process.argv;

  if (!arg) {
    console.log('Usage: node zin-cleanup.js <jobId|taskId> | --all');
    process.exit(1);
  }

  if (arg === '--all') {
    cleanupAll();
  } else {
    // Try as jobId first, then as taskId
    const build = registry.getByJobId(arg);
    if (build) {
      cleanupBuild(arg);
    } else {
      cleanupByTaskId(arg);
    }
  }
}

module.exports = { cleanupBuild, cleanupByTaskId, cleanupAll };
