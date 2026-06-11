#!/usr/bin/env node
/**
 * notion-poller-state.js
 * Stateful Notion task poller — debounce + dedup
 *
 * Logic:
 * 1. Fetch unchecked tasks from Notion
 * 2. For each task, record first-seen time
 * 3. Only process tasks that have been stable (same text) for DEBOUNCE_MS
 * 4. Skip tasks already in-progress or done (tracked by block_id)
 * 5. Write ready tasks to /tmp/notion-ready-tasks.json for the cron agent to pick up
 */

const fs = require('fs');
const { execSync } = require('child_process');

const STATE_FILE = '/tmp/notion-poller-state.json';
const READY_FILE = '/tmp/notion-ready-tasks.json';
const LOCK_FILE = '/tmp/notion-poller.lock';
const DEBOUNCE_MS = 15000; // 15 seconds stable before processing
const DONE_TTL_MS = 3600000; // forget done tasks after 1 hour

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { seen: {} };
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function fetchTasks() {
  try {
    // Load env
    const envFile = '/home/admin/.openclaw/workspace/.env.notion';
    const envVars = fs.existsSync(envFile)
      ? Object.fromEntries(
          fs.readFileSync(envFile, 'utf8').split('\n')
            .filter(l => l.includes('='))
            .map(l => { const i = l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()]; })
        )
      : {};

    const raw = execSync(
      'bash /home/admin/.openclaw/workspace/scripts/notion-card-tasks.sh 2>/dev/null',
      { timeout: 10000, env: { ...process.env, ...envVars } }
    ).toString();

    // Extract JSON line
    const jsonMatch = raw.match(/JSON:\s*(\[.*\])/);
    if (!jsonMatch) return [];
    return JSON.parse(jsonMatch[1]);
  } catch (e) {
    return [];
  }
}

function run() {
  // Exclusive lock — prevent two cron agents running simultaneously
  try {
    const lockFd = fs.openSync(LOCK_FILE, 'wx'); // fails if exists
    fs.closeSync(lockFd);
  } catch {
    console.log('[poller] Another poller instance is running — skip');
    process.exit(0);
  }

  // Auto-release lock on exit
  process.on('exit', () => { try { fs.unlinkSync(LOCK_FILE); } catch {} });
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));

  const now = Date.now();
  const state = loadState();
  const tasks = fetchTasks();

  // Clean up stale done entries
  for (const [id, entry] of Object.entries(state.seen)) {
    if (entry.status === 'done' && (now - entry.doneAt) > DONE_TTL_MS) {
      delete state.seen[id];
    }
  }

  // Remove tasks no longer on the page (unchecked list shrank — checked off or deleted)
  const currentIds = new Set(tasks.map(t => t.id));
  for (const [id, entry] of Object.entries(state.seen)) {
    if (!currentIds.has(id) && entry.status === 'pending') {
      delete state.seen[id]; // task disappeared — reset
    }
  }

  const readyTasks = [];

  for (const task of tasks) {
    const { id, text } = task;
    if (!text || !text.trim()) continue; // skip empty
    if (!text.trim().endsWith(';')) continue; // skip — user hasn't finished typing (no ; terminator)

    const existing = state.seen[id];

    if (!existing) {
      // First time seeing this task
      state.seen[id] = { text, firstSeenAt: now, status: 'pending' };
      console.log(`[poller] New task seen: "${text}" — waiting for debounce`);
      continue;
    }

    if (existing.text !== text) {
      // Text changed — user still typing, reset debounce
      state.seen[id] = { text, firstSeenAt: now, status: 'pending' };
      console.log(`[poller] Task text changed: "${text}" — reset debounce`);
      continue;
    }

    if (existing.status === 'running') {
      console.log(`[poller] Task already running: "${text}" — skip`);
      continue;
    }

    if (existing.status === 'done') {
      console.log(`[poller] Task already done: "${text}" — skip`);
      continue;
    }

    // status === 'pending' and text is stable
    const age = now - existing.firstSeenAt;
    if (age < DEBOUNCE_MS) {
      const remaining = Math.ceil((DEBOUNCE_MS - age) / 1000);
      console.log(`[poller] Task debouncing: "${text}" — ${remaining}s remaining`);
      continue;
    }

    // Ready to process!
    const cleanText = text.trim().replace(/;+$/, '').trim();
    console.log(`[poller] Task ready: "${cleanText}"`);
    state.seen[id].status = 'running';
    state.seen[id].startedAt = now;
    readyTasks.push({ id, text: cleanText });
  }

  saveState(state);

  if (readyTasks.length > 0) {
    fs.writeFileSync(READY_FILE, JSON.stringify(readyTasks, null, 2));
    console.log(`[poller] ${readyTasks.length} task(s) ready: ${JSON.stringify(readyTasks.map(t=>t.text))}`);
    process.exit(2); // signal: tasks ready
  } else {
    // No ready tasks — clear ready file
    try { fs.unlinkSync(READY_FILE); } catch {}
    process.exit(0); // signal: nothing to do
  }
}

run();
