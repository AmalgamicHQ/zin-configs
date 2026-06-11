const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const app = express();
const PORT = 8770;
const LOGS_DIR = '/home/admin/.openclaw/workspace/logs';
const QUEUE_FILE = '/home/admin/.openclaw/workspace/logs/zin-queue.jsonl';
const SCRIPTS_DIR = '/home/admin/.openclaw/workspace/scripts';
const registry = require(path.join(SCRIPTS_DIR, 'zin-registry.js'));

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));
fs.mkdirSync(LOGS_DIR, { recursive: true });

// --- Notion tasks (parsed cleanly) ---
app.get('/api/notion-tasks', (req, res) => {
  try {
    const envFile = '/home/admin/.openclaw/workspace/.env.notion';
    const envVars = fs.existsSync(envFile)
      ? Object.fromEntries(fs.readFileSync(envFile,'utf8').split('\n')
          .filter(l => l.includes('='))
          .map(l => { const i = l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()]; }))
      : {};
    const raw = execSync(
      'bash /home/admin/.openclaw/workspace/scripts/notion-card-tasks.sh 2>/dev/null',
      { timeout: 10000, env: { ...process.env, ...envVars } }
    ).toString();
    const m = raw.match(/JSON:\s*(\[.*\])/s);
    const tasks = m ? JSON.parse(m[1]) : [];
    res.json({ tasks, fetchedAt: new Date().toISOString() });
  } catch(e) {
    res.json({ tasks: [], error: e.message, fetchedAt: new Date().toISOString() });
  }
});

// --- Queue ---
app.get('/api/queue', (req, res) => {
  try {
    const lines = fs.existsSync(QUEUE_FILE)
      ? fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean) : [];
    res.json(lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
  } catch { res.json([]); }
});

// --- Queue SSE ---
app.get('/api/queue/stream', (req, res) => {
  res.setHeader('Content-Type','text/event-stream');
  res.setHeader('Cache-Control','no-cache');
  res.setHeader('Connection','keep-alive');
  res.flushHeaders();
  const send = () => {
    try {
      const lines = fs.existsSync(QUEUE_FILE)
        ? fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean) : [];
      const jobs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      res.write(`data: ${JSON.stringify(jobs)}\n\n`);
    } catch {}
  };
  send();
  const iv = setInterval(send, 2000);
  req.on('close', () => clearInterval(iv));
});

// --- List log files ---
app.get('/api/logs', (req, res) => {
  try {
    const files = fs.readdirSync(LOGS_DIR)
      .filter(f => f.endsWith('.log'))
      .map(f => {
        const stat = fs.statSync(path.join(LOGS_DIR, f));
        return { name: f, size: stat.size, mtime: stat.mtime };
      }).sort((a,b) => b.mtime - a.mtime);
    res.json(files);
  } catch { res.json([]); }
});

// --- Stream log file (SSE) ---
app.get('/api/logs/:name/stream', (req, res) => {
  const file = path.join(LOGS_DIR, path.basename(req.params.name));
  if (!file.startsWith(LOGS_DIR)) return res.status(403).end();
  res.setHeader('Content-Type','text/event-stream');
  res.setHeader('Cache-Control','no-cache');
  res.setHeader('Connection','keep-alive');
  res.flushHeaders();
  try {
    const content = fs.existsSync(file) ? fs.readFileSync(file,'utf8') : '';
    content.trim().split('\n').filter(Boolean).slice(-80)
      .forEach(line => res.write(`data: ${JSON.stringify(line)}\n\n`));
  } catch {}
  let lastSize = fs.existsSync(file) ? fs.statSync(file).size : 0;
  const iv = setInterval(() => {
    try {
      if (!fs.existsSync(file)) return;
      const stat = fs.statSync(file);
      if (stat.size > lastSize) {
        const stream = fs.createReadStream(file, { start: lastSize });
        let buf = '';
        stream.on('data', c => buf += c.toString());
        stream.on('end', () => {
          buf.split('\n').filter(Boolean).forEach(line => res.write(`data: ${JSON.stringify(line)}\n\n`));
          lastSize = stat.size;
        });
      }
    } catch {}
  }, 500);
  req.on('close', () => clearInterval(iv));
});

// --- Worker session stream (agent thinking) ---
app.get('/api/worker-session/stream', (req, res) => {
  res.setHeader('Content-Type','text/event-stream');
  res.setHeader('Cache-Control','no-cache');
  res.setHeader('Connection','keep-alive');
  res.flushHeaders();

  const SESSIONS_FILE = '/home/admin/.openclaw/agents/main/sessions/sessions.json';

  function getLatestWorkerSession() {
    try {
      const idx = JSON.parse(fs.readFileSync(SESSIONS_FILE,'utf8'));
      const entries = Object.entries(idx).filter(([k, v]) =>
        k.includes('zin-worker') && v.sessionFile
      );
      if (!entries.length) return null;
      entries.sort((a,b) => (b[1].updatedAt||0) - (a[1].updatedAt||0));
      return entries[0][1].sessionFile || null;
    } catch { return null; }
  }

  function parseMessages(file) {
    if (!file || !fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file,'utf8').split('\n').filter(Boolean);
    const msgs = [];
    for (const l of lines) {
      try {
        const d = JSON.parse(l);
        if (d.type === 'message' && d.message) {
          const role = d.message.role;
          const content = d.message.content;
          let text = '';
          let toolCalls = [];
          if (Array.isArray(content)) {
            text = content.filter(c=>c.type==='text').map(c=>c.text).join('');
            toolCalls = content.filter(c=>c.type==='tool_use').map(c=>({ name: c.name, input: c.input }));
          } else if (typeof content === 'string') { text = content; }
          if ((text && text !== 'NO_REPLY') || toolCalls.length) {
            msgs.push({ role, text, toolCalls, ts: d.timestamp, id: d.id });
          }
        }
      } catch {}
    }
    return msgs;
  }

  let lastFile = null;
  let lastSize = 0;

  // Send initial messages
  const initFile = getLatestWorkerSession();
  if (initFile) {
    lastFile = initFile;
    lastSize = fs.existsSync(initFile) ? fs.statSync(initFile).size : 0;
    const msgs = parseMessages(initFile);
    res.write(`data: ${JSON.stringify({ type: 'init', messages: msgs.slice(-50) })}\n\n`);
  } else {
    res.write(`data: ${JSON.stringify({ type: 'init', messages: [] })}\n\n`);
  }

  const iv = setInterval(() => {
    try {
      const file = getLatestWorkerSession();
      if (!file) return;
      // New session started
      if (file !== lastFile) {
        lastFile = file;
        lastSize = 0;
        const msgs = parseMessages(file);
        res.write(`data: ${JSON.stringify({ type: 'init', messages: msgs.slice(-50) })}\n\n`);
        lastSize = fs.existsSync(file) ? fs.statSync(file).size : 0;
        return;
      }
      if (!fs.existsSync(file)) return;
      const stat = fs.statSync(file);
      if (stat.size <= lastSize) return;
      const buf = Buffer.alloc(stat.size - lastSize);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, buf, 0, buf.length, lastSize);
      fs.closeSync(fd);
      lastSize = stat.size;
      buf.toString().split('\n').filter(Boolean).forEach(l => {
        try {
          const d = JSON.parse(l);
          if (d.type === 'message' && d.message) {
            const role = d.message.role;
            const content = d.message.content;
            let text = '', toolCalls = [];
            if (Array.isArray(content)) {
              text = content.filter(c=>c.type==='text').map(c=>c.text).join('');
              toolCalls = content.filter(c=>c.type==='tool_use').map(c=>({ name: c.name, input: c.input }));
            } else if (typeof content === 'string') text = content;
            if ((text && text !== 'NO_REPLY') || toolCalls.length) {
              res.write(`data: ${JSON.stringify({ type: 'msg', role, text, toolCalls, ts: d.timestamp })}\n\n`);
            }
          }
        } catch {}
      });
    } catch {}
  }, 1000);
  req.on('close', () => clearInterval(iv));
});

// ─── Builds (registry) ───────────────────────────────────────────────────────
app.get('/api/builds', (req, res) => {
  try {
    const reg = registry.readRegistry();
    res.json(reg.builds || []);
  } catch(e) { res.json([]); }
});

app.post('/api/builds/:jobId/stop', (req, res) => {
  const { jobId } = req.params;
  try {
    registry.stop(jobId);
    registry.regenerateNginxRoutes();
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/builds/:jobId/remove', (req, res) => {
  const { jobId } = req.params;
  try {
    registry.remove(jobId);
    registry.regenerateNginxRoutes();
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/builds/:jobId/approve', (req, res) => {
  const { jobId } = req.params;
  try {
    registry.setApproved(jobId);
    registry.regenerateNginxRoutes();
    res.json({ ok: true, message: 'Build approved and cleaned up' });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/builds/:jobId/restart', (req, res) => {
  const { jobId } = req.params;
  try {
    const build = registry.restart(jobId);
    setTimeout(() => registry.regenerateNginxRoutes(), 3000);
    res.json({ ok: true, pid: build.pid, port: build.port });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/builds/trigger', (req, res) => {
  const { branch } = req.body;
  if (!branch || !branch.trim()) return res.status(400).json({ ok: false, error: 'branch required' });
  const safeBranch = branch.trim().replace(/[^a-zA-Z0-9\/_\-\.]/g, '');
  if (!safeBranch) return res.status(400).json({ ok: false, error: 'invalid branch name' });

  try {
    execSync(`cd /home/admin/.openclaw/workspace/amalgamic-card-app && git fetch origin ${safeBranch} 2>&1`, { timeout: 15000 });
  } catch(e) {
    return res.status(400).json({ ok: false, error: `Branch not found: ${safeBranch}` });
  }

  try {
    const jobId = 'manual-' + Date.now().toString(36);
    const buildEntry = registry.register(jobId, 'manual', `manual build: ${safeBranch}`, safeBranch);

    const child = spawn('node', [
      path.join(SCRIPTS_DIR, 'zin-build-preview.js'), jobId, safeBranch
    ], {
      cwd: '/home/admin/.openclaw/workspace',
      detached: true,
      stdio: ['ignore',
        fs.openSync(path.join(LOGS_DIR, `zin-preview-${jobId}.log`), 'a'),
        fs.openSync(path.join(LOGS_DIR, `zin-preview-${jobId}.log`), 'a')
      ]
    });
    child.unref();

    res.json({ ok: true, jobId, port: buildEntry.port });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ─── Queue control ───────────────────────────────────────────────────────────
app.post('/api/queue/enqueue', (req, res) => {
  const { text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'text required' });
  try {
    const out = execSync(
      `node ${SCRIPTS_DIR}/zin-queue.js push manual-${Date.now().toString(36)} ${JSON.stringify(text.trim())}`,
      { timeout: 5000 }
    ).toString().trim();
    res.json({ ok: true, output: out });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/queue/retry/:jobId', (req, res) => {
  const safeId = String(req.params.jobId).replace(/[^a-f0-9\-]/gi, '');
  if (!safeId) return res.status(400).json({ error: 'invalid id' });
  try {
    const out = execSync(
      `node ${SCRIPTS_DIR}/zin-queue.js reset-task ${safeId} 2>&1`,
      { timeout: 5000 }
    ).toString().trim();
    res.json({ ok: true, output: out });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/queue/cancel/:jobId', (req, res) => {
  const safeId = String(req.params.jobId).replace(/[^a-f0-9\-]/gi, '');
  if (!safeId) return res.status(400).json({ error: 'invalid id' });
  try {
    const out = execSync(
      `node ${SCRIPTS_DIR}/zin-queue.js cancel-task ${safeId} 2>&1`,
      { timeout: 5000 }
    ).toString().trim();
    res.json({ ok: true, output: out });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ─── Services ────────────────────────────────────────────────────────────────
const MONITORED_SERVICES = ['nextjs-live.service', 'zin-dashboard.service', 'zin-worker.service', 'zin-poller.timer', 'zin-autorestart.timer'];

app.get('/api/services', (req, res) => {
  try {
    const services = MONITORED_SERVICES.map(name => {
      let status = 'inactive', uptime = null, enabled = false;
      try {
        status = execSync(`systemctl is-active ${name} 2>/dev/null`, { timeout: 3000 }).toString().trim();
      } catch(e) { status = (e.stdout||'').toString().trim() || 'inactive'; }
      try {
        enabled = execSync(`systemctl is-enabled ${name} 2>/dev/null`, { timeout: 3000 }).toString().trim() === 'enabled';
      } catch { enabled = false; }
      try {
        const propOut = execSync(`systemctl show ${name} --property=ActiveEnterTimestamp 2>/dev/null`, { timeout: 3000 }).toString().trim();
        const m = propOut.match(/=(.+)/);
        if (m && m[1] && m[1] !== '') uptime = new Date(m[1]).getTime();
      } catch {}
      return { name, status, enabled, uptime };
    });
    res.json(services);
  } catch(e) { res.json([]); }
});

app.post('/api/services/:name/start', (req, res) => {
  const name = req.params.name;
  if (!MONITORED_SERVICES.includes(name)) return res.status(400).json({ error: 'unknown service' });
  try {
    execSync(`sudo systemctl start ${name}`, { timeout: 10000 });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/services/:name/stop', (req, res) => {
  const name = req.params.name;
  if (!MONITORED_SERVICES.includes(name)) return res.status(400).json({ error: 'unknown service' });
  try {
    execSync(`sudo systemctl stop ${name}`, { timeout: 10000 });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.post('/api/services/:name/restart', (req, res) => {
  const name = req.params.name;
  if (!MONITORED_SERVICES.includes(name)) return res.status(400).json({ error: 'unknown service' });
  try {
    execSync(`sudo systemctl restart ${name}`, { timeout: 15000 });
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/services/:name/logs', (req, res) => {
  const name = req.params.name;
  if (!MONITORED_SERVICES.includes(name)) return res.status(400).json({ error: 'unknown service' });
  try {
    const logs = execSync(`sudo journalctl -u ${name} --no-pager -n 50 --output=short-iso 2>/dev/null`, { timeout: 5000 }).toString();
    res.json({ logs: logs.trim().split('\n') });
  } catch(e) { res.json({ logs: [`Error fetching logs: ${e.message}`] }); }
});

// ─── Deploy ──────────────────────────────────────────────────────────────────
let deployInProgress = false;
const APP_DIR = '/home/admin/.openclaw/workspace/amalgamic-card-app';

app.get('/api/deploy/status', (req, res) => {
  let branch = '--', commit = '--', commitMsg = '', serviceActive = false, uptime = null, phase = null, lastLine = '';
  try {
    branch = execSync(`cd ${APP_DIR} && git rev-parse --abbrev-ref HEAD 2>/dev/null`, { timeout: 3000 }).toString().trim();
    commit = execSync(`cd ${APP_DIR} && git rev-parse --short HEAD 2>/dev/null`, { timeout: 3000 }).toString().trim();
    commitMsg = execSync(`cd ${APP_DIR} && git log -1 --format=%s 2>/dev/null`, { timeout: 3000 }).toString().trim();
  } catch {}
  try {
    serviceActive = execSync('systemctl is-active nextjs-live.service 2>/dev/null', { timeout: 3000 }).toString().trim() === 'active';
    const propOut = execSync('systemctl show nextjs-live.service --property=ActiveEnterTimestamp 2>/dev/null', { timeout: 3000 }).toString().trim();
    const m = propOut.match(/=(.+)/);
    if (m && m[1]) uptime = new Date(m[1]).getTime();
  } catch {}
  if (deployInProgress) {
    const logFile = path.join(LOGS_DIR, 'zin-deploy-manual.log');
    try {
      if (fs.existsSync(logFile)) {
        const content = fs.readFileSync(logFile, 'utf8');
        const lines = content.trim().split('\n');
        const phases = lines.filter(l => l.startsWith('@@PHASE:')).map(l => l.replace('@@PHASE:', ''));
        phase = phases.length ? phases[phases.length - 1].toLowerCase() : 'starting';
        const visibleLines = lines.filter(l => !l.startsWith('@@PHASE:'));
        lastLine = visibleLines.length ? visibleLines[visibleLines.length - 1] : '';
      }
    } catch {}
  }
  res.json({ inProgress: deployInProgress, branch, commit, commitMsg, serviceActive, uptime, phase, lastLine });
});

app.get('/api/deploy/log/stream', (req, res) => {
  const logFile = path.join(LOGS_DIR, 'zin-deploy-manual.log');
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  let lastSize = 0;
  if (fs.existsSync(logFile)) {
    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split('\n').filter(l => l && !l.startsWith('@@PHASE:'));
    lines.forEach(l => res.write(`data: ${JSON.stringify(l)}\n\n`));
    lastSize = fs.statSync(logFile).size;
  }
  const iv = setInterval(() => {
    try {
      if (!fs.existsSync(logFile)) return;
      const stat = fs.statSync(logFile);
      if (stat.size > lastSize) {
        const buf = Buffer.alloc(stat.size - lastSize);
        const fd = fs.openSync(logFile, 'r');
        fs.readSync(fd, buf, 0, buf.length, lastSize);
        fs.closeSync(fd);
        lastSize = stat.size;
        buf.toString().split('\n').filter(l => l && !l.startsWith('@@PHASE:')).forEach(l => {
          res.write(`data: ${JSON.stringify(l)}\n\n`);
        });
      }
      if (!deployInProgress) {
        res.write(`data: ${JSON.stringify('@@END')}\n\n`);
        clearInterval(iv);
        res.end();
      }
    } catch {}
  }, 500);
  req.on('close', () => clearInterval(iv));
});

app.get('/api/deploy/branches', (req, res) => {
  try {
    execSync(`cd ${APP_DIR} && git fetch --prune origin 2>&1`, { timeout: 30000 });
    const raw = execSync(`cd ${APP_DIR} && git branch -r --sort=-committerdate`, { timeout: 5000 }).toString();
    const branches = raw.split('\n')
      .map(l => l.trim())
      .filter(l => l && !l.includes('->'))
      .map(l => l.replace('origin/', ''));
    res.json({ branches });
  } catch(e) { res.status(500).json({ branches: [], error: e.message }); }
});

app.post('/api/deploy/production', (req, res) => {
  if (deployInProgress) return res.status(409).json({ ok: false, error: 'Deploy already in progress' });
  const { branch } = req.body || {};
  deployInProgress = true;
  res.json({ ok: true, message: 'Deploy started', branch: branch || 'current' });
  const logFile = path.join(LOGS_DIR, 'zin-deploy-manual.log');
  const env = { ...process.env, LOG_FILE: logFile };
  if (branch) env.DEPLOY_BRANCH = branch;
  const child = spawn('bash', [path.join(SCRIPTS_DIR, 'zin-deploy.sh')], {
    env,
    cwd: APP_DIR
  });
  child.on('close', () => { deployInProgress = false; });
  child.on('error', () => { deployInProgress = false; });
});

// ─── Queue Metrics (Feature 1, 10) ──────────────────────────────────────────
app.get('/api/queue/metrics', (req, res) => {
  try {
    const lines = fs.existsSync(QUEUE_FILE)
      ? fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean) : [];
    const jobs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const completed = jobs.filter(j => (j.status === 'done' || j.status === 'failed') && j.startedAt && j.doneAt);
    const metrics = completed.map(j => ({
      jobId: j.jobId,
      waitTime: j.startedAt - j.enqueuedAt,
      execTime: j.doneAt - j.startedAt,
      totalTime: j.doneAt - j.enqueuedAt,
      status: j.status
    }));
    const waits = metrics.map(m => m.waitTime).sort((a,b) => a-b);
    const execs = metrics.map(m => m.execTime).sort((a,b) => a-b);
    const totals = metrics.map(m => m.totalTime).sort((a,b) => a-b);
    const median = arr => arr.length ? arr[Math.floor(arr.length/2)] : 0;
    const avg = arr => arr.length ? Math.round(arr.reduce((s,v) => s+v, 0) / arr.length) : 0;
    const todayStart = new Date(); todayStart.setUTCHours(0,0,0,0);
    const todayJobs = metrics.filter(m => {
      const j = completed.find(c => c.jobId === m.jobId);
      return j && j.doneAt >= todayStart.getTime();
    });
    const staleJobs = jobs.filter(j => j.status === 'running' && j.startedAt && (Date.now() - j.startedAt > 600000))
      .map(j => ({ jobId: j.jobId, taskId: j.taskId, runningFor: Date.now() - j.startedAt, taskText: j.taskText }));
    res.json({
      jobs: metrics,
      aggregates: {
        avgWait: avg(waits), medianWait: median(waits),
        avgExec: avg(execs), medianExec: median(execs),
        avgTotal: avg(totals), medianTotal: median(totals),
        todayAvgExec: avg(todayJobs.map(m => m.execTime)),
        todayAvgTotal: avg(todayJobs.map(m => m.totalTime))
      },
      staleJobs
    });
  } catch(e) { res.json({ jobs: [], aggregates: {}, staleJobs: [] }); }
});

// ─── Queue Timeline (Feature 3) ─────────────────────────────────────────────
app.get('/api/queue/timeline', (req, res) => {
  try {
    const lines = fs.existsSync(QUEUE_FILE)
      ? fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean) : [];
    const jobs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setUTCDate(d.getUTCDate() - i); d.setUTCHours(0,0,0,0);
      const next = new Date(d); next.setUTCDate(next.getUTCDate() + 1);
      const dayJobs = jobs.filter(j => {
        const ts = j.doneAt || j.enqueuedAt;
        return ts && ts >= d.getTime() && ts < next.getTime();
      });
      days.push({
        date: d.toISOString().slice(0,10),
        done: dayJobs.filter(j => j.status === 'done').length,
        failed: dayJobs.filter(j => j.status === 'failed').length,
        cancelled: dayJobs.filter(j => j.status === 'cancelled').length
      });
    }
    res.json({ days });
  } catch(e) { res.json({ days: [] }); }
});

// ─── Queue Build Status (Feature 4) ─────────────────────────────────────────
app.get('/api/queue/build-status', (req, res) => {
  try {
    const reg = registry.readRegistry();
    const map = {};
    for (const b of (reg.builds || [])) {
      map[b.jobId] = { buildStatus: b.status, port: b.port, prUrl: b.prUrl || null };
    }
    res.json(map);
  } catch(e) { res.json({}); }
});

// ─── Build Progress (Feature 6) ─────────────────────────────────────────────
app.get('/api/builds/:jobId/progress', (req, res) => {
  const { jobId } = req.params;
  try {
    const reg = registry.readRegistry();
    const build = (reg.builds || []).find(b => b.jobId === jobId);
    if (!build) return res.json({ phase: 'unknown', percent: 0 });
    const logFile = path.join(LOGS_DIR, `zin-preview-${jobId}.log`);
    let phase = 'building', phaseName = 'Compiling';
    if (fs.existsSync(logFile)) {
      const stat = fs.statSync(logFile);
      const readSize = Math.min(stat.size, 2048);
      const buf = Buffer.alloc(readSize);
      const fd = fs.openSync(logFile, 'r');
      fs.readSync(fd, buf, 0, readSize, Math.max(0, stat.size - readSize));
      fs.closeSync(fd);
      const tail = buf.toString();
      if (/Ready in|started server/i.test(tail)) { phase = 'live'; phaseName = 'Live'; }
      else if (/Compiled successfully|compiled client/i.test(tail)) { phase = 'healthcheck'; phaseName = 'Health Check'; }
      else if (/next build|Creating an optimized/i.test(tail)) { phase = 'building'; phaseName = 'Compiling'; }
      else if (/worktree add|cloning/i.test(tail)) { phase = 'worktree'; phaseName = 'Worktree'; }
    }
    const elapsed = build.startedAt ? Date.now() - build.startedAt : 0;
    const phasePercent = { worktree: 10, building: 50, healthcheck: 85, live: 100, unknown: 0 };
    res.json({ jobId, phase, phaseName, elapsed, percent: phasePercent[phase] || 30 });
  } catch(e) { res.json({ phase: 'unknown', percent: 0 }); }
});

// ─── Health Impact (Feature 9) ───────────────────────────────────────────────
app.get('/api/health/impact', (req, res) => {
  try {
    const lines = fs.existsSync(QUEUE_FILE)
      ? fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean) : [];
    const jobs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const queued = jobs.filter(j => j.status === 'queued').length;
    const reg = registry.readRegistry();
    const liveBuilds = (reg.builds || []).filter(b => b.status === 'live').length;
    const warnings = [];
    const checkService = (name) => {
      try { return execSync(`systemctl is-active ${name} 2>/dev/null`, { timeout: 3000 }).toString().trim() === 'active'; }
      catch { return false; }
    };
    if (!checkService('zin-worker.service') && queued > 0) {
      warnings.push({ severity: 'critical', service: 'zin-worker.service', message: `${queued} queued job${queued>1?'s':''} stalled — worker is down`, affectedJobs: queued });
    }
    if (!checkService('zin-poller.timer')) {
      warnings.push({ severity: 'warning', service: 'zin-poller.timer', message: 'No new tasks will be detected — poller is down' });
    }
    if (!checkService('zin-autorestart.timer') && liveBuilds > 0) {
      warnings.push({ severity: 'warning', service: 'zin-autorestart.timer', message: `Build recovery disabled — ${liveBuilds} live build${liveBuilds>1?'s':''} unmonitored` });
    }
    res.json({ warnings });
  } catch(e) { res.json({ warnings: [] }); }
});


// ─── Quick Stats (Feature 12) ────────────────────────────────────────────────
app.get('/api/quick-stats', (req, res) => {
  try {
    const lines = fs.existsSync(QUEUE_FILE)
      ? fs.readFileSync(QUEUE_FILE,'utf8').split('\n').filter(Boolean) : [];
    const jobs = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const activeJobs = jobs.filter(j => j.status === 'running' || j.status === 'queued').length;
    const todayStart = new Date(); todayStart.setUTCHours(0,0,0,0);
    const todayCompleted = jobs.filter(j => j.status === 'done' && j.doneAt >= todayStart.getTime());
    const avgJobTimeToday = todayCompleted.length
      ? Math.round(todayCompleted.reduce((s,j) => s + (j.doneAt - j.enqueuedAt), 0) / todayCompleted.length) : 0;
    const reg = registry.readRegistry();
    const buildsAlive = (reg.builds || []).filter(b => b.status === 'live').length;
    let lastDeployTime = null;
    const deployLog = path.join(LOGS_DIR, 'zin-deploy-manual.log');
    if (fs.existsSync(deployLog)) {
      try { lastDeployTime = fs.statSync(deployLog).mtime.toISOString(); } catch {}
    }
    res.json({ activeJobs, avgJobTimeToday, buildsAlive, lastDeployTime, queueDepth: jobs.length, todayCompleted: todayCompleted.length });
  } catch(e) { res.json({ activeJobs: 0, avgJobTimeToday: 0, buildsAlive: 0, lastDeployTime: null, queueDepth: 0, todayCompleted: 0 }); }
});

app.listen(PORT, '127.0.0.1', () => console.log(`Dashboard running on ${PORT}`));

// --- Git status + service health ---
app.get('/api/git-status', (req, res) => {
  try {
    const branch = execSync('cd /home/admin/.openclaw/workspace/amalgamic-card-app && git rev-parse --abbrev-ref HEAD 2>/dev/null', { timeout: 5000 }).toString().trim();
    const services = [
      { name: 'nextjs-live', ok: false },
      { name: 'zin-dashboard', ok: false },
      { name: 'zin-poller.timer', ok: false },
    ];
    services.forEach(s => {
      try {
        const out = execSync(`systemctl is-active ${s.name} 2>/dev/null`, { timeout: 3000 }).toString().trim();
        s.ok = out === 'active';
      } catch { s.ok = false; }
    });
    res.json({ branch, services });
  } catch(e) { res.json({ branch: '--', services: [] }); }
});

// --- Kill job/task ---
app.post('/api/queue/kill', (req, res) => {
  const { id } = req.body;
  if (!id) return res.status(400).json({ error: 'id required' });
  // Sanitize — only allow hex chars and hyphens (jobId or taskId format)
  const safeId = String(id).replace(/[^a-f0-9\-]/gi, '');
  if (!safeId) return res.status(400).json({ error: 'invalid id' });
  try {
    const out = execSync(
      `node /home/admin/.openclaw/workspace/scripts/zin-queue.js kill ${safeId} 2>&1`,
      { timeout: 10000 }
    ).toString().trim();
    res.json({ ok: true, output: out });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// --- Build health check (live check if process is actually responding) ---
app.get('/api/builds/health', (req, res) => {
  try {
    const reg = registry.readRegistry();
    const health = {};
    for (const build of reg.builds) {
      if (build.status === 'live') {
        let alive = false, responding = false;
        try { process.kill(build.pid, 0); alive = true; } catch {}
        if (alive) {
          try {
            const code = execSync(
              `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:${build.port}/build/${build.jobId} 2>/dev/null`,
              { timeout: 3000 }
            ).toString().trim();
            responding = parseInt(code) > 0 && parseInt(code) < 500;
          } catch {}
        }
        health[build.jobId] = { alive, responding, pid: build.pid, port: build.port };
      } else if (build.status === 'stopped' || build.status === 'failed') {
        health[build.jobId] = { alive: false, responding: false, pid: build.pid, port: build.port };
      }
    }
    res.json(health);
  } catch(e) { res.json({}); }
});

// --- Build events log (last N lines from autorestart log) ---
app.get('/api/builds/events', (req, res) => {
  try {
    const logFile = path.join(LOGS_DIR, 'zin-autorestart.log');
    if (!fs.existsSync(logFile)) return res.json([]);
    const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).slice(-100);
    const events = lines.filter(l =>
      l.includes('DETECTED DEAD') || l.includes('restarted') || l.includes('failed to restart') || l.includes('last log')
    ).filter(l => !l.includes('done: restarted 0'));
    const structured = events.slice(-30).map(raw => {
      const tsMatch = raw.match(/\[([^\]]+)\]/);
      const ts = tsMatch ? tsMatch[1] : null;
      let type = 'info', jobId = null, port = null, pid = null, newPid = null;
      const deadMatch = raw.match(/DETECTED DEAD:\s*(\w+)\s*\(port:(\d+),\s*pid was:(\d+)\)/);
      if (deadMatch) { type = 'dead'; jobId = deadMatch[1]; port = +deadMatch[2]; pid = +deadMatch[3]; }
      const restartMatch = raw.match(/restarted\s+(\w+)\s*\(pid:\s*(\d+),\s*port:\s*(\d+)\)/);
      if (restartMatch) { type = 'restarted'; jobId = restartMatch[1]; newPid = +restartMatch[2]; port = +restartMatch[3]; }
      const failMatch = raw.match(/failed to restart\s+(\w+)/);
      if (failMatch) { type = 'failed_restart'; jobId = failMatch[1]; }
      return { ts, type, jobId, port, pid, newPid, raw };
    });
    res.json(structured);
  } catch(e) { res.json([]); }
});

// --- Git worktrees ---
app.get('/api/worktrees', (req, res) => {
  try {
    const REPO = '/home/admin/.openclaw/workspace/amalgamic-card-app';
    const raw = execSync(`cd ${REPO} && git worktree list --porcelain 2>/dev/null`, { timeout: 5000 }).toString();
    const worktrees = [];
    let current = {};
    for (const line of raw.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current.path) worktrees.push(current);
        current = { path: line.slice(9) };
      } else if (line.startsWith('HEAD ')) {
        current.head = line.slice(5);
      } else if (line.startsWith('branch ')) {
        current.branch = line.slice(7).replace('refs/heads/', '');
      } else if (line === 'bare') {
        current.bare = true;
      } else if (line === 'detached') {
        current.detached = true;
      }
    }
    if (current.path) worktrees.push(current);
    res.json(worktrees);
  } catch(e) { res.json([]); }
});

// --- Poller state (debounce timers) ---
app.get('/api/poller-state', (req, res) => {
  try {
    const state = JSON.parse(fs.readFileSync('/tmp/zin-poller.state.json', 'utf8'));
    const now = Date.now();
    const DEBOUNCE_MS = 5000;
    const result = Object.entries(state.tasks || {}).map(([id, t]) => ({
      id,
      text: t.text,
      hash: t.hash,
      firstSeenAt: t.firstSeenAt,
      age: now - t.firstSeenAt,
      remaining: Math.max(0, DEBOUNCE_MS - (now - t.firstSeenAt)),
      ready: (now - t.firstSeenAt) >= DEBOUNCE_MS
    }));
    res.json(result);
  } catch { res.json([]); }
});
