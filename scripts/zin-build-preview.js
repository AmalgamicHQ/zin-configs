#!/usr/bin/env node
/**
 * zin-build-preview.js — Build and serve a preview for a job.
 *
 * Creates a git worktree, patches basePath, builds, starts Next.js on assigned port.
 *
 * Usage:
 *   node zin-build-preview.js <jobId> <branch>
 *
 * Called by zin-worker-daemon.js after registering in the registry.
 * Expects the build to already be registered (status: building).
 */

const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');
const http = require('http');

const registry = require('./zin-registry.js');
const queue = require('./zin-queue.js');

const REPO_DIR    = '/home/admin/.openclaw/workspace/amalgamic-card-app';
const BUILDS_DIR  = '/home/admin/.openclaw/workspace/builds';
const LOG_DIR     = '/home/admin/.openclaw/workspace/logs';
const BUILD_TIMEOUT = 300000; // 5 minutes

fs.mkdirSync(BUILDS_DIR, { recursive: true });
fs.mkdirSync(LOG_DIR, { recursive: true });

function log(msg) {
  const line = `[${new Date().toISOString()}] [build-preview] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(path.join(LOG_DIR, 'zin-build-preview.log'), line + '\n'); } catch {}
}

/**
 * Build and serve a preview.
 * @param {string} jobId
 * @param {string} branch
 * @returns {{ port: number, pid: number }}
 */
function buildAndServe(jobId, branch) {
  const build = registry.getByJobId(jobId);
  if (!build) throw new Error(`Job ${jobId} not in registry`);
  if (build.status !== 'building') throw new Error(`Job ${jobId} status is ${build.status}, expected building`);

  const buildDir = build.buildDir;
  let port = build.port;
  const logFile = path.join(LOG_DIR, `zin-preview-${jobId}.log`);

  try {
    // 1. Create git worktree (use detached HEAD from origin to avoid local branch conflicts)
    log(`creating worktree for ${branch} at ${buildDir}`);
    execSync(
      `cd ${REPO_DIR} && git worktree add --detach "${buildDir}" "origin/${branch}" 2>&1`,
      { timeout: 30000 }
    );

    // 2. Install dependencies — run pnpm install if package.json differs from main repo
    const nmLink = path.join(buildDir, 'node_modules');
    if (fs.existsSync(nmLink)) fs.rmSync(nmLink, { recursive: true, force: true });

    const mainPkg = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'package.json'), 'utf8'));
    const branchPkg = JSON.parse(fs.readFileSync(path.join(buildDir, 'package.json'), 'utf8'));
    const depsChanged =
      JSON.stringify(mainPkg.dependencies) !== JSON.stringify(branchPkg.dependencies) ||
      JSON.stringify(mainPkg.devDependencies) !== JSON.stringify(branchPkg.devDependencies);

    if (depsChanged) {
      log(`dependencies differ from main — running pnpm install`);
      execSync(`cd "${buildDir}" && pnpm install --frozen-lockfile 2>&1 || pnpm install 2>&1`, {
        timeout: 120000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, NODE_ENV: 'development' }
      });
      log(`pnpm install complete`);
    } else {
      fs.symlinkSync(path.join(REPO_DIR, 'node_modules'), nmLink);
      log(`symlinked node_modules (deps unchanged)`);
    }

    // 3. Copy .env.local and remove AUTH_URL so NextAuth infers origin from Host header
    const envSrc = path.join(REPO_DIR, '.env.local');
    if (fs.existsSync(envSrc)) {
      let envContent = fs.readFileSync(envSrc, 'utf8');
      envContent = envContent.replace(/^AUTH_URL=.*\n?/m, '');
      fs.writeFileSync(path.join(buildDir, '.env.local'), envContent);
    }

    // 4. Patch next.config.mjs with basePath + skip eslint (preview branches may lack fixes)
    const basePath = `/build/${jobId}`;
    const configPath = path.join(buildDir, 'next.config.mjs');
    let config = fs.readFileSync(configPath, 'utf8');
    config = config.replace(
      'const nextConfig = {',
      `const nextConfig = {\n  basePath: '${basePath}',\n  eslint: { ignoreDuringBuilds: true },`
    );
    fs.writeFileSync(configPath, config);
    log(`patched next.config.mjs with basePath: ${basePath}`);

    // 4b. Patch middleware to use basePath-aware redirects
    const middlewarePath = path.join(buildDir, 'src', 'middleware.js');
    if (fs.existsSync(middlewarePath)) {
      let mw = fs.readFileSync(middlewarePath, 'utf8');
      mw = mw.replace(
        /NextResponse\.redirect\(new URL\((['"`])(\/[^'"`]*)\1,\s*req\.url\)\)/g,
        (match, quote, urlPath) => {
          return `NextResponse.redirect(new URL(${quote}${basePath}${urlPath}${quote}, req.url))`;
        }
      );
      fs.writeFileSync(middlewarePath, mw);
      log(`patched middleware redirects with basePath`);
    }

    // 5. Build (skip eslint/typecheck for preview speed, ensure exit code propagates)
    log(`starting build (timeout: ${BUILD_TIMEOUT/1000}s)...`);
    execSync(
      `cd "${buildDir}" && bash -c 'set -o pipefail && npx next build 2>&1 | tee -a "${logFile}"'`,
      { timeout: BUILD_TIMEOUT, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, NODE_ENV: 'production' } }
    );
    log(`build complete`);

    // 6. Ensure port is free — reassign if occupied
    if (registry.isPortInUse(port)) {
      const newPort = registry.nextAvailablePort();
      log(`port ${port} busy, reassigned to ${newPort}`);
      port = newPort;
      registry.setPort(jobId, port);
    }

    const out = fs.openSync(logFile, 'a');
    const err = fs.openSync(logFile, 'a');
    const localNextBin = path.join(buildDir, 'node_modules', '.bin', 'next');
    const nextBin = fs.existsSync(localNextBin) ? localNextBin : path.join(REPO_DIR, 'node_modules', '.bin', 'next');
    const child = spawn(
      nextBin,
      ['start', '-H', '127.0.0.1', '-p', String(port)],
      {
        cwd: buildDir,
        env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
        detached: true,
        stdio: ['ignore', out, err]
      }
    );
    child.unref();
    const pid = child.pid;
    log(`preview server started (pid: ${pid}, port: ${port})`);

    // 7. Health check
    const healthy = waitForReady(port, jobId);
    if (!healthy) {
      try { process.kill(pid, 'SIGTERM'); } catch {}
      throw new Error('Preview server failed health check (15s timeout)');
    }

    // 8. Update registry and nginx
    registry.setLive(jobId, pid);
    registry.regenerateNginxRoutes();
    log(`preview live at /build/${jobId}/`);

    return { port, pid };

  } catch (err) {
    log(`build failed: ${err.message}`);
    registry.setFailed(jobId, err.message);
    // Cleanup worktree on failure
    try { execSync(`cd ${REPO_DIR} && git worktree remove "${buildDir}" --force 2>/dev/null`, { timeout: 15000 }); } catch {}
    try { fs.rmSync(buildDir, { recursive: true, force: true }); } catch {}

    // Re-queue to worker agent with build failure logs
    try {
      const buildLog = fs.existsSync(logFile)
        ? fs.readFileSync(logFile, 'utf8').split('\n').slice(-40).join('\n')
        : err.message;
      const fixTask = `[BUILD FIX] The build failed for branch "${build.branch}". Fix the build errors and push again.\n\nBuild error log (last 40 lines):\n\`\`\`\n${buildLog}\n\`\`\``;
      queue.push(build.taskId, fixTask);
      log(`re-queued job for build fix (taskId: ${build.taskId})`);
    } catch (qErr) {
      log(`failed to re-queue: ${qErr.message}`);
    }

    throw err;
  }
}

function waitForReady(port, jobId, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const result = execSync(
        `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:${port}/build/${jobId}/ 2>/dev/null`,
        { timeout: 3000 }
      ).toString().trim();
      const code = parseInt(result);
      if (code > 0 && code < 500) {
        log(`health check passed (HTTP ${code})`);
        return true;
      }
    } catch {}
    execSync('sleep 1');
  }
  log(`health check failed after ${timeoutMs/1000}s`);
  return false;
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

if (require.main === module) {
  const [,, jobId, branch] = process.argv;
  if (!jobId || !branch) {
    console.log('Usage: node zin-build-preview.js <jobId> <branch>');
    process.exit(1);
  }

  // If not already registered, register it (for manual testing)
  let build = registry.getByJobId(jobId);
  if (!build) {
    build = registry.register(jobId, 'manual-test', `manual test: ${branch}`, branch);
  }

  try {
    const result = buildAndServe(jobId, branch);
    console.log(`Preview live: http://localhost/build/${jobId}/  (port: ${result.port}, pid: ${result.pid})`);
  } catch (e) {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { buildAndServe };
