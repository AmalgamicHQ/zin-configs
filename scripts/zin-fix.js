#!/usr/bin/env node
/**
 * zin-fix.js — Apply a code fix by spawning an isolated openclaw agent session
 * Uses `openclaw sessions` CLI to create a one-shot session
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const [,, taskText, repoDir, logFile] = process.argv;

// Write task to a temp prompt file and use openclaw run
const prompt = `Make this code change in the Next.js app at ${repoDir}:

TASK: ${taskText}

Steps:
1. Search relevant files in ${repoDir}/src with exec/read
2. Make the minimal change using the edit tool
3. Output ONE line: CHANGED: <file> — <what changed>

Do not run builds, git commands, or install packages. Just edit the file.`;

const tmpPrompt = `/tmp/zin-fix-prompt-${Date.now()}.txt`;
fs.writeFileSync(tmpPrompt, prompt);

const result = spawnSync('openclaw', [
  'run', '--prompt-file', tmpPrompt,
  '--session', 'zin-fix-worker',
  '--timeout', '90'
], {
  timeout: 95000,
  maxBuffer: 5 * 1024 * 1024,
  env: { ...process.env }
});

try { fs.unlinkSync(tmpPrompt); } catch {}

const stdout = (result.stdout || '').toString().trim();
const stderr = (result.stderr || '').toString().trim();

if (logFile && stdout) {
  const ts = new Date().toISOString().replace('T',' ').substring(0,19);
  try { fs.appendFileSync(logFile, `[${ts} UTC] 📝 ${stdout.substring(0,300)}\n`); } catch {}
}

if (result.status !== 0) {
  process.stderr.write(stderr || `exit ${result.status}`);
  process.exit(result.status || 1);
}

process.stdout.write(stdout);
