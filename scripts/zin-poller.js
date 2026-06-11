#!/usr/bin/env node
/**
 * zin-poller.js — Lightweight Notion task poller (no agent, pure node)
 *
 * Runs every 20s via systemEvent cron.
 * - Fetches unchecked tasks from Notion
 * - Diffs against last state (hash-based debounce)
 * - Only enqueues tasks that:
 *     1. End with ";" (user signals done typing)
 *     2. Have been stable (unchanged) for 15s
 *     3. Are not already queued/running
 */

const fs   = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const crypto = require('crypto');

const LOCK_FILE    = '/tmp/zin-poller.lock';
const STATE_FILE   = '/tmp/zin-poller.state.json';
const LOG_FILE     = '/home/admin/.openclaw/workspace/logs/zin-poller.log';
const DEBOUNCE_MS  = 5000;
const SCRIPTS_DIR  = '/home/admin/.openclaw/workspace/scripts';

fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
}

// ─── Lock ─────────────────────────────────────────────────────────────────────
try {
  const lockFd = fs.openSync(LOCK_FILE, 'wx');
  fs.closeSync(lockFd);
} catch {
  log('Another poller running — exit');
  process.exit(0);
}
process.on('exit', () => { try { fs.unlinkSync(LOCK_FILE); } catch {} });
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

// ─── State ────────────────────────────────────────────────────────────────────
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { tasks: {} }; }
}
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); }

// ─── Fetch tasks from Notion ──────────────────────────────────────────────────
function fetchTasks() {
  try {
    const envFile = '/home/admin/.openclaw/workspace/.env.notion';
    const envVars = fs.existsSync(envFile)
      ? Object.fromEntries(
          fs.readFileSync(envFile, 'utf8').split('\n')
            .filter(l => l.includes('='))
            .map(l => { const i = l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()]; })
        )
      : {};
    const raw = execSync(
      `bash ${SCRIPTS_DIR}/notion-card-tasks.sh 2>/dev/null`,
      { timeout: 10000, env: { ...process.env, ...envVars } }
    ).toString();
    const m = raw.match(/JSON:\s*(\[.*\])/s);
    if (!m) return [];
    return JSON.parse(m[1]);
  } catch(e) {
    log(`fetch error: ${e.message}`);
    return [];
  }
}

function hash(text) {
  return crypto.createHash('md5').update(text).digest('hex').substring(0, 8);
}

// ─── Main ─────────────────────────────────────────────────────────────────────
const now   = Date.now();
const state = loadState();
const tasks = fetchTasks();
const { push, readAll } = require(`${SCRIPTS_DIR}/zin-queue.js`);

log(`fetched ${tasks.length} unchecked task(s)`);

// Build set of taskIds already completed with same text (prevent re-enqueue loop)
const allJobs = readAll();
const completedTaskTexts = {};
for (const j of allJobs) {
  if (j.status === 'done') {
    completedTaskTexts[j.taskId] = j.taskText;
  }
}

// Clean up tasks no longer on the page
const currentIds = new Set(tasks.map(t => t.id));
for (const id of Object.keys(state.tasks)) {
  if (!currentIds.has(id)) {
    log(`task ${id} gone from Notion — removing from state`);
    delete state.tasks[id];
  }
}

for (const { id, text } of tasks) {
  if (!text || !text.trim()) continue;

  // Must end with ";" to be considered ready
  if (!text.trim().endsWith(';')) {
    log(`task ${id} skipped — no ";" terminator: "${text.substring(0,40)}"`);
    continue;
  }

  // Skip if this task was already completed with the same text (prevents re-enqueue loop)
  const cleanTextCheck = text.trim().replace(/;+$/, '').trim();
  if (completedTaskTexts[id] === cleanTextCheck) {
    log(`task ${id} skipped — already completed with same text`);
    continue;
  }

  const h = hash(text);
  const existing = state.tasks[id];

  if (!existing || existing.hash !== h) {
    // New or changed — start/reset debounce
    state.tasks[id] = { text, hash: h, firstSeenAt: now };
    log(`task ${id} debounce started: "${text.substring(0,40)}"`);
    continue;
  }

  // Hash stable — check debounce
  const age = now - existing.firstSeenAt;
  if (age < DEBOUNCE_MS) {
    log(`task ${id} debouncing (${Math.ceil((DEBOUNCE_MS-age)/1000)}s remaining)`);
    continue;
  }

  // Ready — enqueue (push handles dedup)
  const cleanText = text.trim().replace(/;+$/, '').trim();
  const job = push(id, cleanText);
  if (job) {
    log(`task ${id} enqueued as job ${job.jobId}: "${cleanText}"`);
    // Remove from debounce state so we don't re-enqueue
    delete state.tasks[id];
  } else {
    log(`task ${id} already in queue — skip`);
  }
}

saveState(state);

// ─── Approval check: scan live builds for <approve> comments ─────────────────
const registry = require(`${SCRIPTS_DIR}/zin-registry.js`);
const { cleanupBuild } = require(`${SCRIPTS_DIR}/zin-cleanup.js`);

const liveBuilds = registry.listLive();
if (liveBuilds.length > 0) {
  log(`checking ${liveBuilds.length} live build(s) for <approve> comments`);
  for (const build of liveBuilds) {
    try {
      const envFile = '/home/admin/.openclaw/workspace/.env.notion';
      const envVars = fs.existsSync(envFile)
        ? Object.fromEntries(
            fs.readFileSync(envFile, 'utf8').split('\n')
              .filter(l => l.includes('='))
              .map(l => { const i = l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()]; })
          )
        : {};
      const result = execSync(
        `bash ${SCRIPTS_DIR}/notion-check-approve.sh ${build.taskId}`,
        { timeout: 10000, env: { ...process.env, ...envVars } }
      ).toString().trim();
      if (result === 'APPROVED') {
        log(`task ${build.taskId} approved — marking build ${build.jobId} as approved`);
        registry.setApproved(build.jobId);
        registry.regenerateNginxRoutes();
      }
    } catch {
      // exit 1 = not approved, ignore
    }
  }
}

log('poller done');
