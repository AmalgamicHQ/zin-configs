#!/usr/bin/env node
/**
 * zin-worker-daemon.js — Build daemon (hybrid mode)
 *
 * The openclaw agent handles: fix code → commit → push → PR → mark done.
 * This daemon watches for completed jobs and creates preview builds for them.
 *
 * Polls every 10s. For each "done" job without a build in the registry:
 *   1. Determines the branch from the job
 *   2. Registers in the build registry
 *   3. Creates a git worktree with basePath
 *   4. Builds Next.js
 *   5. Starts a preview server on an assigned port
 *   6. Updates nginx routes
 *
 * Only one build runs at a time (registry build lock).
 */

const fs   = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

const QUEUE_FILE  = '/home/admin/.openclaw/workspace/logs/zin-queue.jsonl';
const LOG_FILE    = '/home/admin/.openclaw/workspace/logs/zin-worker.log';
const LOCK_FILE   = '/tmp/zin-worker.lock';
const SCRIPTS_DIR = '/home/admin/.openclaw/workspace/scripts';
const REPO        = '/home/admin/.openclaw/workspace/amalgamic-card-app';
const POLL_MS     = 10000;

// ── Lock: ensure only one daemon runs ────────────────────────────────────────
if (fs.existsSync(LOCK_FILE)) {
  const pid = fs.readFileSync(LOCK_FILE, 'utf8').trim();
  try { process.kill(parseInt(pid), 0); console.error(`Already running (PID ${pid})`); process.exit(1); } catch {}
}
fs.writeFileSync(LOCK_FILE, String(process.pid));
process.on('exit', () => { try { fs.unlinkSync(LOCK_FILE); } catch {} });
['SIGINT','SIGTERM'].forEach(s => process.on(s, () => process.exit(0)));

function log(msg) {
  const line = `[${new Date().toISOString().replace('T',' ').substring(0,19)} UTC] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch {}
}

// ── Queue helpers ─────────────────────────────────────────────────────────────
function readQueue() {
  if (!fs.existsSync(QUEUE_FILE)) return [];
  return fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// ── Build registry + preview ──────────────────────────────────────────────────
const registry = require(`${SCRIPTS_DIR}/zin-registry.js`);
const { buildAndServe } = require(`${SCRIPTS_DIR}/zin-build-preview.js`);

// ── Track which jobs we've already processed (built or skipped) ──────────────
const PROCESSED_FILE = '/home/admin/.openclaw/workspace/logs/zin-builds-processed.json';

function loadProcessed() {
  try { return JSON.parse(fs.readFileSync(PROCESSED_FILE, 'utf8')); }
  catch { return { jobIds: [] }; }
}
function markProcessed(jobId) {
  const data = loadProcessed();
  if (!data.jobIds.includes(jobId)) data.jobIds.push(jobId);
  // Keep only last 100
  if (data.jobIds.length > 100) data.jobIds = data.jobIds.slice(-100);
  fs.writeFileSync(PROCESSED_FILE, JSON.stringify(data, null, 2));
}

// ── Find the latest done job that needs a build ──────────────────────────────
function findNextJobToBuild() {
  const jobs = readQueue();
  const processed = loadProcessed();
  const doneJobs = jobs
    .filter(j => j.status === 'done' && !processed.jobIds.includes(j.jobId))
    .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)); // newest first

  if (!doneJobs.length) return null;

  // Only build the most recent one, mark older ones as processed (skipped)
  const latest = doneJobs[0];
  for (const j of doneJobs.slice(1)) {
    log(`Skipping older job ${j.jobId}: "${j.taskText?.substring(0,40)}"`);
    markProcessed(j.jobId);
  }

  return latest;
}

// ── Determine branch for a done job ──────────────────────────────────────────
function getBranchForJob(job) {
  const { jobId } = job;

  // New convention: fix/<jobId>-<short-slug>
  // Try exact prefix match first
  try {
    const refs = execSync(`cd ${REPO} && git ls-remote --heads origin 2>/dev/null | grep "refs/heads/fix/${jobId}"`, { timeout: 10000 }).toString().trim();
    if (refs) {
      const m = refs.split('\n')[0].match(/refs\/heads\/(.+)/);
      if (m) return m[1];
    }
  } catch {}

  // Fallback: keyword search for older branches (pre-convention)
  const words = job.taskText.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(w => w.length > 2);
  try {
    const refs = execSync(`cd ${REPO} && git ls-remote --heads origin 2>/dev/null | grep "refs/heads/fix/"`, { timeout: 10000 }).toString();
    const lines = refs.trim().split('\n').filter(Boolean);
    let bestMatch = null, bestScore = 0;
    for (const line of lines) {
      const m = line.match(/refs\/heads\/(.+)/);
      if (!m) continue;
      const refName = m[1];
      const score = words.filter(w => refName.includes(w)).length;
      if (score > bestScore) { bestScore = score; bestMatch = refName; }
    }
    if (bestMatch && bestScore >= Math.min(3, words.length)) {
      log(`  branch matched by keywords (score ${bestScore}/${words.length}): ${bestMatch}`);
      return bestMatch;
    }
  } catch {}

  // Last resort: compute it the same way the agent would
  const slug = words.slice(0, 4).join('-').substring(0, 30);
  return `fix/${jobId}-${slug}`;
}

// ── Process a single build ───────────────────────────────────────────────────
async function processBuild(job) {
  const { jobId, taskId, taskText } = job;
  const logFile = `/home/admin/.openclaw/workspace/logs/zin-preview-${jobId}.log`;

  log(`Building preview for job ${jobId}: "${taskText}"`);
  fs.appendFileSync(logFile, `[${new Date().toISOString().replace('T',' ').substring(0,19)} UTC] ▶ START preview build for job ${jobId}\n`);

  const branch = getBranchForJob(job);
  log(`  branch: ${branch}`);

  try {
    // Fetch latest so worktree can use the remote branch
    execSync(`cd ${REPO} && git fetch origin ${branch} 2>&1`, { timeout: 30000 });

    // Register build (enforces build lock — only 1 build at a time)
    const buildEntry = registry.register(jobId, taskId, taskText, branch);
    log(`  registered on port ${buildEntry.port}`);

    // Build and serve
    const { port, pid } = buildAndServe(jobId, branch);
    log(`  preview live at /build/${jobId}/ (port: ${port}, pid: ${pid})`);

    // Try to find PR URL from GitHub
    try {
      const prOut = execSync(
        `cd ${REPO} && gh pr list --head ${branch} --json url --jq '.[0].url' 2>/dev/null`,
        { timeout: 10000 }
      ).toString().trim();
      if (prOut) registry.setPrUrl(jobId, prOut);
    } catch {}

    fs.appendFileSync(logFile, `[${new Date().toISOString().replace('T',' ').substring(0,19)} UTC] ✅ Preview live at /build/${jobId}/ (port: ${port})\n`);

    // Comment on Notion task with preview link
    try {
      const previewUrl = `http://13.206.250.43/build/${jobId}`;
      const prUrl = registry.getByJobId(jobId)?.prUrl;
      const comment = prUrl
        ? `Preview: ${previewUrl}\nPR: ${prUrl}`
        : `Preview: ${previewUrl}`;
      execSync(
        `bash ${SCRIPTS_DIR}/notion-comment.sh "${taskId}" "${comment}"`,
        { timeout: 10000 }
      );
      log(`  commented on Notion task with preview link`);
    } catch (e) {
      log(`  failed to comment on Notion: ${e.message}`);
    }

  } catch (err) {
    log(`  build failed: ${err.message}`);
    fs.appendFileSync(logFile, `[${new Date().toISOString().replace('T',' ').substring(0,19)} UTC] ❌ Build failed: ${err.message}\n`);
  }
}

// ── Main poll loop ────────────────────────────────────────────────────────────
log(`Zin build daemon started (PID ${process.pid})`);
registry.reconcile();

async function poll() {
  try {
    // Skip if a build is already in progress
    if (registry.isBuildLocked()) {
      setTimeout(poll, POLL_MS);
      return;
    }

    const job = findNextJobToBuild();
    if (job) {
      await processBuild(job);
      markProcessed(job.jobId);
    }
  } catch (err) {
    log(`Poll error: ${err.message}`);
  }

  setTimeout(poll, POLL_MS);
}

poll();
