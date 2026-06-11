#!/usr/bin/env node
/**
 * zin-queue.js — Shared queue library + CLI
 *
 * Queue file: logs/zin-queue.jsonl (append-only log, rewritten on mutations)
 * Each line is a job:
 * {
 *   jobId,       // unique id
 *   taskId,      // notion block_id
 *   taskText,    // human readable task
 *   status,      // queued | running | done | failed | cancelled
 *   attempts,    // number of attempts so far
 *   enqueuedAt,
 *   startedAt,
 *   doneAt,
 *   agentRunId,  // set when worker claims it
 *   logFile,     // logs/zin-task-<taskId>.log
 *   error,       // last error message if failed
 * }
 *
 * CLI usage:
 *   node zin-queue.js list
 *   node zin-queue.js push <taskId> <taskText>
 *   node zin-queue.js peek           → prints next queued job as JSON or empty
 *   node zin-queue.js claim <jobId> <agentRunId>
 *   node zin-queue.js done <jobId>
 *   node zin-queue.js fail <jobId> <error>
 *   node zin-queue.js cancel-task <taskId>
 *   node zin-queue.js reset-task <taskId>  → re-queue a failed/cancelled task
 *   node zin-queue.js status               → summary counts
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const QUEUE_FILE = '/home/admin/.openclaw/workspace/logs/zin-queue.jsonl';
const MAX_RETRIES = 3;

fs.mkdirSync(path.dirname(QUEUE_FILE), { recursive: true });

// ─── Core read/write ──────────────────────────────────────────────────────────

function readAll() {
  if (!fs.existsSync(QUEUE_FILE)) return [];
  return fs.readFileSync(QUEUE_FILE, 'utf8')
    .split('\n').filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

function writeAll(jobs) {
  fs.writeFileSync(QUEUE_FILE, jobs.map(j => JSON.stringify(j)).join('\n') + '\n');
}

function save(jobs) {
  writeAll(jobs);
}

// ─── Operations ───────────────────────────────────────────────────────────────

function push(taskId, taskText) {
  const jobs = readAll();

  // Dedup: skip if this taskId already has queued or running job
  const active = jobs.find(j =>
    j.taskId === taskId && (j.status === 'queued' || j.status === 'running')
  );
  if (active) {
    console.log(`[queue] skip: taskId ${taskId} already ${active.status}`);
    return null;
  }

  const jobId = crypto.randomBytes(4).toString('hex');
  const job = {
    jobId,
    taskId,
    taskText,
    status: 'queued',
    attempts: 0,
    enqueuedAt: Date.now(),
    startedAt: null,
    doneAt: null,
    agentRunId: null,
    logFile: `/home/admin/.openclaw/workspace/logs/zin-task-${taskId.replace(/-/g,'')}.log`,
    error: null,
  };
  jobs.push(job);
  save(jobs);
  console.log(`[queue] pushed job ${jobId} for task "${taskText}"`);
  return job;
}

function peek() {
  const jobs = readAll();
  // Return next queued job (oldest first)
  return jobs.find(j => j.status === 'queued') || null;
}

function claim(jobId, agentRunId) {
  const jobs = readAll();
  const job = jobs.find(j => j.jobId === jobId);
  if (!job) { console.error(`[queue] job ${jobId} not found`); process.exit(1); }
  if (job.status !== 'queued') { console.error(`[queue] job ${jobId} is ${job.status}, not queued`); process.exit(1); }
  job.status = 'running';
  job.attempts += 1;
  job.startedAt = Date.now();
  job.agentRunId = agentRunId || null;
  save(jobs);
  console.log(`[queue] claimed job ${jobId} (attempt ${job.attempts})`);
  return job;
}

function markDone(jobId) {
  const jobs = readAll();
  const job = jobs.find(j => j.jobId === jobId);
  if (!job) { console.error(`[queue] job ${jobId} not found`); process.exit(1); }
  job.status = 'done';
  job.doneAt = Date.now();
  job.error = null;
  save(jobs);
  console.log(`[queue] done job ${jobId}`);
  return job;
}

function markFailed(jobId, error) {
  const jobs = readAll();
  const job = jobs.find(j => j.jobId === jobId);
  if (!job) { console.error(`[queue] job ${jobId} not found`); process.exit(1); }

  job.error = error || 'unknown error';
  job.doneAt = Date.now();

  if (job.attempts >= MAX_RETRIES) {
    // Max retries hit — cancel this and all other queued jobs for same task
    job.status = 'failed';
    let cancelled = 0;
    for (const j of jobs) {
      if (j.taskId === job.taskId && j.status === 'queued') {
        j.status = 'cancelled';
        j.doneAt = Date.now();
        j.error = 'cancelled due to sibling failure';
        cancelled++;
      }
    }
    save(jobs);
    console.log(`[queue] job ${jobId} FAILED after ${job.attempts} attempts. Cancelled ${cancelled} sibling jobs.`);
    process.exit(2); // signal: task fully failed
  } else {
    // Re-queue for retry
    job.status = 'queued';
    job.startedAt = null;
    job.agentRunId = null;
    save(jobs);
    console.log(`[queue] job ${jobId} failed, requeued (attempt ${job.attempts}/${MAX_RETRIES})`);
    process.exit(0);
  }
}

function cancelTask(taskId) {
  const jobs = readAll();
  let count = 0;
  for (const j of jobs) {
    if (j.taskId === taskId && (j.status === 'queued' || j.status === 'running')) {
      j.status = 'cancelled';
      j.doneAt = Date.now();
      j.error = 'manually cancelled';
      count++;
    }
  }
  save(jobs);
  console.log(`[queue] cancelled ${count} jobs for task ${taskId}`);
}

function kill(idArg) {
  const { execSync } = require('child_process');
  const jobs = readAll();

  // Match by jobId prefix OR taskId
  const targets = jobs.filter(j =>
    (j.jobId.startsWith(idArg) || j.taskId === idArg) &&
    (j.status === 'queued' || j.status === 'running' || j.status === 'failed')
  );

  if (!targets.length) {
    console.log(`[queue] no active jobs found for "${idArg}"`);
    process.exit(1);
  }

  for (const j of targets) {
    j.status = 'cancelled';
    j.doneAt = Date.now();
    j.error = 'killed by user';
    console.log(`[queue] killed job ${j.jobId} ("${j.taskText.substring(0, 50)}")`);
  }
  save(jobs);

  // Kill any running build
  try {
    const pids = execSync('pgrep -f "next build"', { encoding: 'utf8' }).trim();
    if (pids) {
      pids.split('\n').forEach(pid => {
        try { process.kill(parseInt(pid), 'SIGTERM'); } catch {}
      });
      console.log(`[queue] killed build process(es): ${pids.replace(/\n/g, ' ')}`);
    }
  } catch { /* no build running */ }

  // Return repo to staging-secure
  const REPO = '/home/admin/.openclaw/workspace/amalgamic-card-app';
  try {
    execSync(`cd ${REPO} && git checkout staging-secure 2>/dev/null || true`, { encoding: 'utf8' });
    console.log('[queue] repo returned to staging-secure');
  } catch {}
}

function resetTask(taskId) {
  // Re-queue a failed/cancelled task (used by poller when task re-appears)
  const jobs = readAll();
  // Check if already active
  const active = jobs.find(j => j.taskId === taskId && (j.status === 'queued' || j.status === 'running'));
  if (active) {
    console.log(`[queue] task ${taskId} already active`);
    return null;
  }
  // Find last entry for this task to get taskText
  const last = [...jobs].reverse().find(j => j.taskId === taskId);
  if (!last) { console.log(`[queue] task ${taskId} not found`); return null; }
  return push(taskId, last.taskText);
}

function status() {
  const jobs = readAll();
  const counts = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
  for (const j of jobs) counts[j.status] = (counts[j.status] || 0) + 1;
  console.log(JSON.stringify({ total: jobs.length, ...counts }));
  return counts;
}

function list() {
  const jobs = readAll();
  if (!jobs.length) { console.log('(empty queue)'); return; }
  for (const j of jobs) {
    const age = j.doneAt
      ? `${Math.round((j.doneAt - j.enqueuedAt) / 1000)}s`
      : `${Math.round((Date.now() - j.enqueuedAt) / 1000)}s ago`;
    console.log(`[${j.status.padEnd(9)}] ${j.jobId} | ${j.taskText.substring(0, 50)} | attempts:${j.attempts} | ${age}`);
  }
}

// ─── CLI (only when run directly) ───────────────────────────────────────────

if (require.main === module) {
const [,, cmd, ...args] = process.argv;

switch (cmd) {
  case 'push':        push(args[0], args.slice(1).join(' ')); break;
  case 'peek': {
    const job = peek();
    console.log(job ? JSON.stringify(job) : '');
    break;
  }
  case 'claim':       claim(args[0], args[1]); break;
  case 'done':        markDone(args[0]); break;
  case 'fail':        markFailed(args[0], args.slice(1).join(' ')); break;
  case 'cancel-task': cancelTask(args[0]); break;
  case 'kill':        kill(args[0]); break;
  case 'reset-task':  resetTask(args[0]); break;
  case 'status':      status(); break;
  case 'list':        list(); break;
  default:
    console.log('Usage: node zin-queue.js <push|peek|claim|done|fail|cancel-task|kill|reset-task|status|list>');
    console.log('  kill <jobId|taskId>  — cancel job(s), kill running build, return repo to staging-secure');
}
}

module.exports = { push, peek, claim, markDone, markFailed, cancelTask, kill, resetTask, status, readAll };
