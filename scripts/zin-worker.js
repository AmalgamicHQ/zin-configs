#!/usr/bin/env node
/**
 * zin-worker.js — Worker utilities (stale job recovery etc.)
 * Usage: node zin-worker.js check-stale
 */

const { readAll } = require('./zin-queue.js');
const fs = require('fs');

const STALE_MS = 15 * 60 * 1000; // 15 minutes — if a job is still "running" after this, it's stale

const [,, cmd] = process.argv;

if (cmd === 'check-stale') {
  const jobs = readAll();
  const now = Date.now();
  const stale = jobs.filter(j => j.status === 'running' && j.startedAt && (now - j.startedAt) > STALE_MS);
  if (!stale.length) {
    console.log('[worker] no stale jobs');
    process.exit(0);
  }
  // Re-queue stale jobs
  const QUEUE_FILE = '/home/admin/.openclaw/workspace/logs/zin-queue.jsonl';
  for (const j of stale) {
    console.log(`[worker] stale job detected: ${j.jobId} (running for ${Math.round((now - j.startedAt)/60000)}m) — requeuing`);
    j.status = 'queued';
    j.startedAt = null;
    j.agentRunId = null;
    j.error = 'stale — requeued by worker';
  }
  fs.writeFileSync(QUEUE_FILE, jobs.map(j => JSON.stringify(j)).join('\n') + '\n');
  console.log(`[worker] recovered ${stale.length} stale job(s)`);
}
