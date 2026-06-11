#!/usr/bin/env node
/**
 * zin-registry.js — Build registry: tracks preview builds, manages ports, enforces build lock.
 *
 * Data stored in: logs/zin-registry.json
 * Nginx routes in: logs/zin-builds-routes.conf
 *
 * CLI:
 *   node zin-registry.js list
 *   node zin-registry.js status
 *   node zin-registry.js stop <jobId>
 *   node zin-registry.js remove <jobId>
 *   node zin-registry.js reconcile
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const REGISTRY_FILE = '/home/admin/.openclaw/workspace/logs/zin-registry.json';
const ROUTES_FILE   = '/home/admin/.openclaw/workspace/logs/zin-builds-routes.conf';
const BUILDS_DIR    = '/home/admin/.openclaw/workspace/builds';
const REPO_DIR      = '/home/admin/.openclaw/workspace/amalgamic-card-app';
const PORT_MIN      = 3001;
const PORT_MAX      = 3010;
const MAX_LIVE      = 4;

fs.mkdirSync(path.dirname(REGISTRY_FILE), { recursive: true });

// ─── Read/Write ──────────────────────────────────────────────────────────────

function readRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
  } catch {
    return { builds: [] };
  }
}

function writeRegistry(reg) {
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2));
}

// ─── Port Allocation ─────────────────────────────────────────────────────────

function isPortInUse(port) {
  try {
    const out = execSync(`ss -tlnH sport = :${port}`, { timeout: 3000, stdio: 'pipe' }).toString().trim();
    return out.length > 0;
  } catch {
    return false;
  }
}

function nextAvailablePort() {
  const reg = readRegistry();
  const usedPorts = new Set(
    reg.builds
      .filter(b => b.status === 'building' || b.status === 'live')
      .map(b => b.port)
  );
  for (let p = PORT_MIN; p <= PORT_MAX; p++) {
    if (!usedPorts.has(p) && !isPortInUse(p)) return p;
  }
  throw new Error(`No available ports (${PORT_MIN}-${PORT_MAX} all in use)`);
}

// ─── Build Lock ──────────────────────────────────────────────────────────────

function isBuildLocked() {
  const reg = readRegistry();
  return reg.builds.some(b => b.status === 'building');
}

// ─── Operations ──────────────────────────────────────────────────────────────

function register(jobId, taskId, taskText, branch) {
  if (isBuildLocked()) {
    throw new Error('Build lock: another build is in progress');
  }

  const reg = readRegistry();
  const liveCount = reg.builds.filter(b => b.status === 'live').length;
  if (liveCount >= MAX_LIVE) {
    throw new Error(`Max concurrent live builds reached (${MAX_LIVE})`);
  }

  const existing = reg.builds.find(b => b.jobId === jobId);
  if (existing) {
    throw new Error(`Job ${jobId} already registered (status: ${existing.status})`);
  }

  const port = nextAvailablePort();
  const build = {
    jobId,
    taskId,
    taskText,
    branch,
    port,
    status: 'building',
    buildDir: path.join(BUILDS_DIR, jobId),
    startedAt: Date.now(),
    liveAt: null,
    stoppedAt: null,
    pid: null,
    prUrl: null,
    error: null
  };

  reg.builds.push(build);
  writeRegistry(reg);
  console.log(`[registry] registered ${jobId} on port ${port} (status: building)`);
  return build;
}

function setLive(jobId, pid) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);
  build.status = 'live';
  build.pid = pid;
  build.liveAt = Date.now();
  writeRegistry(reg);
  console.log(`[registry] ${jobId} is now live (pid: ${pid}, port: ${build.port})`);
  return build;
}

function setFailed(jobId, error) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);
  build.status = 'failed';
  build.error = error;
  build.stoppedAt = Date.now();
  writeRegistry(reg);
  console.log(`[registry] ${jobId} failed: ${error}`);
  return build;
}

function setPrUrl(jobId, url) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);
  build.prUrl = url;
  writeRegistry(reg);
  return build;
}

function stop(jobId) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);

  if (build.pid) {
    try { process.kill(build.pid, 'SIGTERM'); } catch {}
    // Give it a moment then force kill
    setTimeout(() => {
      try { process.kill(build.pid, 'SIGKILL'); } catch {}
    }, 5000);
  }

  build.status = 'stopped';
  build.stoppedAt = Date.now();
  writeRegistry(reg);
  console.log(`[registry] ${jobId} stopped`);
  return build;
}

function remove(jobId) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);

  // Kill if still running
  if (build.pid) {
    try { process.kill(build.pid, 'SIGTERM'); } catch {}
    try {
      const { execSync: ex } = require('child_process');
      ex(`sleep 2 && kill -9 ${build.pid} 2>/dev/null || true`, { timeout: 8000 });
    } catch {}
  }

  // Remove git worktree
  try {
    execSync(`cd ${REPO_DIR} && git worktree remove "${build.buildDir}" --force 2>/dev/null`, { timeout: 15000 });
  } catch {}

  // Remove directory if still present
  try {
    fs.rmSync(build.buildDir, { recursive: true, force: true });
  } catch {}

  build.status = 'removed';
  build.stoppedAt = Date.now();
  writeRegistry(reg);
  console.log(`[registry] ${jobId} removed`);
  return build;
}

function getByJobId(jobId) {
  const reg = readRegistry();
  return reg.builds.find(b => b.jobId === jobId) || null;
}

function getByTaskId(taskId) {
  const reg = readRegistry();
  return reg.builds.find(b => b.taskId === taskId && (b.status === 'building' || b.status === 'live')) || null;
}

function listLive() {
  const reg = readRegistry();
  return reg.builds.filter(b => b.status === 'live');
}

function listAll() {
  const reg = readRegistry();
  return reg.builds.filter(b => b.status !== 'removed' && b.status !== 'approved');
}

function setApproved(jobId) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);

  if (build.pid) {
    try { process.kill(build.pid, 'SIGTERM'); } catch {}
    try { execSync(`sleep 2 && kill -9 ${build.pid} 2>/dev/null || true`, { timeout: 8000 }); } catch {}
  }

  try { execSync(`cd ${REPO_DIR} && git worktree remove "${build.buildDir}" --force 2>/dev/null`, { timeout: 15000 }); } catch {}
  try { fs.rmSync(build.buildDir, { recursive: true, force: true }); } catch {}

  build.status = 'approved';
  build.stoppedAt = Date.now();
  writeRegistry(reg);
  console.log(`[registry] ${jobId} approved and cleaned up`);
  return build;
}

function restart(jobId) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);
  if (build.status !== 'live' && build.status !== 'stopped') {
    throw new Error(`Cannot restart build with status: ${build.status}`);
  }

  const nextDir = path.join(build.buildDir, '.next');
  if (!fs.existsSync(nextDir)) {
    throw new Error(`Build directory missing .next: ${build.buildDir}`);
  }

  // Kill the old process if it's somehow still alive
  if (build.pid) {
    try { process.kill(build.pid, 'SIGTERM'); } catch {}
  }

  // If port is busy, try to free it or reassign to a different port
  if (isPortInUse(build.port)) {
    // Check if the port belongs to another live build — if so, don't kill it, reassign
    const otherBuild = reg.builds.find(b => b.jobId !== jobId && b.port === build.port && b.status === 'live');
    if (otherBuild) {
      // Port is legitimately used by another build — pick a new port
      const newPort = nextAvailablePort();
      console.log(`[registry] port ${build.port} in use by ${otherBuild.jobId}, reassigning ${jobId} to port ${newPort}`);
      build.port = newPort;
    } else {
      // Stale process — kill it
      try {
        const pidOnPort = execSync(`ss -tlnpH sport = :${build.port} | grep -oP 'pid=\\K[0-9]+'`, { timeout: 3000 }).toString().trim();
        if (pidOnPort) {
          process.kill(parseInt(pidOnPort), 'SIGTERM');
          execSync('sleep 2');
          try { process.kill(parseInt(pidOnPort), 'SIGKILL'); } catch {}
          execSync('sleep 1');
        }
      } catch {}
      // If still busy after kill attempt, reassign port
      if (isPortInUse(build.port)) {
        const newPort = nextAvailablePort();
        console.log(`[registry] port ${build.port} still busy, reassigning ${jobId} to port ${newPort}`);
        build.port = newPort;
      }
    }
  }

  const logFile = path.join(path.dirname(REGISTRY_FILE), `zin-preview-${jobId}.log`);
  const out = fs.openSync(logFile, 'a');
  const err = fs.openSync(logFile, 'a');
  const nextBin = path.join(REPO_DIR, 'node_modules', '.bin', 'next');
  const { spawn } = require('child_process');
  const child = spawn(
    nextBin,
    ['start', '-H', '127.0.0.1', '-p', String(build.port)],
    {
      cwd: build.buildDir,
      env: { ...process.env, NODE_ENV: 'production', PORT: String(build.port) },
      detached: true,
      stdio: ['ignore', out, err]
    }
  );
  child.unref();

  // Wait for process to actually start listening
  let healthy = false;
  for (let i = 0; i < 10; i++) {
    execSync('sleep 1');
    try { process.kill(child.pid, 0); } catch { break; }
    if (isPortInUse(build.port)) { healthy = true; break; }
  }

  if (!healthy) {
    build.status = 'stopped';
    build.stoppedAt = Date.now();
    build.error = 'restart failed: process did not bind to port';
    writeRegistry(reg);
    throw new Error(`Restart failed: process ${child.pid} did not bind to port ${build.port}`);
  }

  build.status = 'live';
  build.pid = child.pid;
  build.liveAt = Date.now();
  build.stoppedAt = null;
  build.error = null;
  writeRegistry(reg);
  console.log(`[registry] ${jobId} restarted (pid: ${child.pid}, port: ${build.port})`);
  return build;
}

// ─── Reconcile: check PIDs are alive ─────────────────────────────────────────

function reconcile() {
  const reg = readRegistry();
  let fixed = 0;
  for (const build of reg.builds) {
    if (build.status === 'live' && build.pid) {
      try {
        process.kill(build.pid, 0); // signal 0 = check if alive
      } catch {
        console.log(`[registry] reconcile: ${build.jobId} pid ${build.pid} is dead — marking stopped`);
        build.status = 'stopped';
        build.stoppedAt = Date.now();
        fixed++;
      }
    }
    if (build.status === 'building' && build.startedAt) {
      const age = Date.now() - build.startedAt;
      if (age > 10 * 60 * 1000) { // 10 minutes stuck in building
        console.log(`[registry] reconcile: ${build.jobId} stuck building for ${Math.round(age/60000)}m — marking failed`);
        build.status = 'failed';
        build.error = 'stuck in building state';
        build.stoppedAt = Date.now();
        fixed++;
      }
    }
  }
  if (fixed) writeRegistry(reg);
  console.log(`[registry] reconcile done: fixed ${fixed} entries`);
  return fixed;
}

// ─── Nginx Route Generation ──────────────────────────────────────────────────

function regenerateNginxRoutes() {
  const liveBuilds = listLive();
  let conf = '# Auto-generated by zin-registry — do not edit\n';

  for (const build of liveBuilds) {
    conf += `
location /build/${build.jobId} {
    proxy_pass http://127.0.0.1:${build.port};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_cache_bypass $http_upgrade;
    proxy_redirect http://127.0.0.1:${build.port}/ $scheme://$host/build/${build.jobId}/;
    proxy_redirect http://localhost:${build.port}/ $scheme://$host/build/${build.jobId}/;
}
`;
  }

  fs.writeFileSync(ROUTES_FILE, conf);

  // Test and reload nginx
  try {
    execSync('sudo nginx -t', { timeout: 5000, stdio: 'pipe' });
    execSync('sudo nginx -s reload', { timeout: 5000, stdio: 'pipe' });
    console.log(`[registry] nginx reloaded with ${liveBuilds.length} route(s)`);
  } catch (e) {
    console.error(`[registry] nginx reload failed: ${e.message}`);
  }
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

if (require.main === module) {
  const [,, cmd, ...args] = process.argv;

  switch (cmd) {
    case 'list': {
      const builds = listAll();
      if (!builds.length) { console.log('(no builds)'); break; }
      for (const b of builds) {
        const age = b.liveAt ? `live ${Math.round((Date.now() - b.liveAt) / 60000)}m` : b.status;
        console.log(`[${b.status.padEnd(8)}] ${b.jobId} | port:${b.port} | ${b.taskText?.substring(0, 40)} | ${age}`);
      }
      break;
    }
    case 'status': {
      const reg = readRegistry();
      const counts = {};
      for (const b of reg.builds) counts[b.status] = (counts[b.status] || 0) + 1;
      console.log(JSON.stringify({ total: reg.builds.length, ...counts, buildLocked: isBuildLocked() }));
      break;
    }
    case 'stop':
      stop(args[0]);
      regenerateNginxRoutes();
      break;
    case 'remove':
      remove(args[0]);
      regenerateNginxRoutes();
      break;
    case 'reconcile':
      reconcile();
      regenerateNginxRoutes();
      break;
    default:
      console.log('Usage: node zin-registry.js <list|status|stop|remove|reconcile>');
  }
}

function setPort(jobId, port) {
  const reg = readRegistry();
  const build = reg.builds.find(b => b.jobId === jobId);
  if (!build) throw new Error(`Build ${jobId} not found`);
  build.port = port;
  writeRegistry(reg);
  return build;
}

module.exports = {
  register, setLive, setFailed, setPrUrl, setPort, stop, remove, setApproved, restart,
  getByJobId, getByTaskId, listLive, listAll,
  isBuildLocked, isPortInUse, nextAvailablePort, reconcile, regenerateNginxRoutes,
  readRegistry
};
