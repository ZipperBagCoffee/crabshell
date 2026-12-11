'use strict';
// D220_T003: the memory save runs in a detached worker that hooks start, so the model's turn
// pays nothing. Nothing in prepare, summarize and finalize needs the main model: the worker
// prepares the delta (core/delta-transaction), runs one claude -p summarizer per part with
// the delta-summarizer agent's own prompt and model, joins the parts in order and finalizes;
// then pending archive summaries the same way with memory-summarizer. It takes a lock (pid,
// start time, heartbeat) so one worker runs per project, and records a failure (time, reason)
// per kind in a state file. The model is told only when the worker failed or stalled
// (core/memory-notice); the memory-delta and memory-rotate skills stay the fallback.
// Fail-open: the CLI always exits 0.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { MEMORY_DIR, INDEX_FILE, SUMMARY_SUFFIX } = require('./constants');
const { getStorageRoot, readJsonOrDefault, writeJson } = require('./utils');

const LOCK_FILE = 'memory-worker.lock';
const STATE_FILE = 'memory-worker.json';
// One summarizer call's limit, and the age after which an unfinished request or job counts as
// stalled: the longest single command Claude Code's Bash tool allows (600000 ms), the bound a
// summarizer run by the model would have had. A parameter (--timeout-ms) overrides it.
const DEFAULT_TIMEOUT_MS = 600000;
// How long a step waits for the memory index or rotation lock another process holds: core/
// file-lock LOCK_STALE_MS (60 s); a hold older than that is taken over, so waiting longer gains nothing.
const BUSY_WAIT_MS = 60000;
const BUSY_RETRY_MS = 250;
const STDERR_TAIL = 2000;
// The agents' prompts tell them to Read a file; here the content is the message itself.
const INPUT_NOTE = '## Input in this run\nThis run has no tools: the content you would read from the file is the whole user message. Treat it as that file\'s content and apply every rule above to it.';
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const AGENTS_DIR = path.join(PLUGIN_ROOT, 'claude-agents');

const memoryDirOf = projectDir => path.join(getStorageRoot(projectDir), MEMORY_DIR);
const lockPath = dir => path.join(dir, LOCK_FILE);
const statePath = dir => path.join(dir, STATE_FILE);
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const timeOf = value => { const ms = Date.parse(value || ''); return Number.isFinite(ms) ? ms : 0; };
const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? value : fallback);

// ---- state and lock --------------------------------------------------------------------

function readState(dir) {
  const state = readJsonOrDefault(statePath(dir), {});
  return state && typeof state === 'object' && !Array.isArray(state) ? state : {};
}

function updateState(dir, change) {
  try { writeJson(statePath(dir), change(readState(dir))); } catch (_) {}
}

function recordFailure(dir, kind, reason, extra = {}) {
  updateState(dir, state => ({ ...state, failures: { ...(state.failures || {}), [kind]: { at: iso(), reason: String(reason).slice(0, 500), ...extra } } }));
}

function clearFailure(dir, kind) {
  updateState(dir, state => {
    if (!state.failures || !state.failures[kind]) return state;
    const failures = { ...state.failures };
    delete failures[kind];
    return { ...state, failures, [kind + 'SavedAt']: iso() };
  });
}

function readLock(dir) {
  try { return JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')); } catch (_) { return null; }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// Live: its process exists and its heartbeat is younger than its timeout.
function lockLive(lock, now = Date.now()) {
  if (!lock || typeof lock !== 'object') return false;
  const beat = timeOf(lock.heartbeatAt) || timeOf(lock.startedAt);
  if (!beat || now - beat > positive(lock.timeoutMs, DEFAULT_TIMEOUT_MS)) return false;
  return pidAlive(lock.pid);
}

function workerStatus(dir, now = Date.now()) {
  const lock = readLock(dir);
  return { live: lockLive(lock, now), lock, state: readState(dir) };
}

// Takes the lock, or returns null while a live worker holds it. A dead or stalled holder's
// lock is moved aside by one rename (only one taker can win it) before the new one is made.
function takeLock(dir, timeoutMs) {
  const mine = { pid: process.pid, token: crypto.randomUUID(), startedAt: iso(), heartbeatAt: iso(), timeoutMs };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockPath(dir), JSON.stringify(mine), { flag: 'wx' });
      return mine;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (lockLive(readLock(dir))) return null;
      const aside = lockPath(dir) + '.' + mine.token + '.stale';
      try { fs.renameSync(lockPath(dir), aside); fs.rmSync(aside, { force: true }); } catch (_) { return null; }
    }
  }
  return null;
}

function heartbeat(dir, mine) {
  try {
    const current = readLock(dir);
    if (!current || current.token !== mine.token) return;
    fs.writeFileSync(lockPath(dir), JSON.stringify({ ...mine, heartbeatAt: iso() }));
  } catch (_) {}
}

function releaseLock(dir, mine) {
  try { const current = readLock(dir); if (current && current.token === mine.token) fs.rmSync(lockPath(dir), { force: true }); } catch (_) {}
}

// ---- when the model must do it (core/memory-notice) -------------------------------------

// True when no live worker holds the lock and the worker failed at this kind after the
// latest start request, or a request, the prepared job or a pending archive outlived the
// worker timeout unfinished. Unknown (an error) reads as true: the save is never skipped.
function needsModel(dir, kind, index = {}, now = Date.now()) {
  try {
    const { live, state } = workerStatus(dir, now);
    if (live) return false;
    const timeoutMs = positive(state.timeoutMs, DEFAULT_TIMEOUT_MS);
    const requested = timeOf(state.requestedAt);
    const failure = state.failures && state.failures[kind];
    if (failure && timeOf(failure.at) >= requested) return true;
    if (requested && now - requested > timeoutMs && timeOf(state.finishedAt) < requested) return true;
    if (kind === 'delta') {
      const job = index.deltaJob;
      if (job && job.status !== 'complete' && timeOf(job.preparedAt) && now - timeOf(job.preparedAt) > timeoutMs) return true;
    }
    if (kind === 'rotate') {
      return (index.rotatedFiles || []).some(entry => entry && !entry.summaryGenerated
        && timeOf(entry.rotatedAt) && now - timeOf(entry.rotatedAt) > timeoutMs);
    }
    return false;
  } catch (_) { return true; }
}

// ---- start (hooks) ----------------------------------------------------------------------

// Starts a detached worker when memory work is pending and no live worker holds the lock.
// Called by counter.js (PostToolUse save, SessionEnd) and load-memory.js (SessionStart).
function startMemoryWorker(projectDir, { index, claudeBin, timeoutMs, spawnImpl = spawn } = {}) {
  const dir = memoryDirOf(projectDir);
  let pending = [];
  try {
    if (!fs.existsSync(dir)) return { started: false, reason: 'no memory folder' };
    const current = index || readJsonOrDefault(path.join(dir, INDEX_FILE), {}) || {};
    pending = require('./core/memory-notice').pendingMemoryWork(projectDir, current).map(item => item.name);
    if (!pending.length) return { started: false, reason: 'nothing pending' };
    if (lockLive(readLock(dir))) return { started: false, reason: 'worker running' };
    const args = [__filename, '--project-dir=' + projectDir];
    if (claudeBin) args.push('--claude-bin=' + claudeBin);
    if (timeoutMs) args.push('--timeout-ms=' + timeoutMs);
    updateState(dir, state => ({ ...state, requestedAt: iso(), requestedBy: process.pid }));
    const child = spawnImpl(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.tmpdir() });
    if (child && typeof child.on === 'function') child.on('error', error => recordFailure(dir, pending[0], 'worker start: ' + error.message));
    if (child && typeof child.unref === 'function') child.unref();
    return { started: true, pid: child && child.pid, pending };
  } catch (error) {
    try { for (const kind of pending.length ? pending : ['delta']) recordFailure(dir, kind, 'worker start: ' + error.message); } catch (_) {}
    return { started: false, reason: error.message };
  }
}

// ---- summarizer calls -------------------------------------------------------------------

// An agent file's frontmatter model and its body (the system prompt).
function readAgent(name) {
  const text = fs.readFileSync(path.join(AGENTS_DIR, name + '.md'), 'utf8').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const front = match ? match[1] : '';
  const model = (/^model:\s*(\S+)\s*$/m.exec(front) || [])[1] || null;
  return { model, body: (match ? text.slice(match[0].length) : text).trim() };
}

// The claude binary as codex-doctor.js resolves it (parameter, CLAUDE_BIN, the platform's
// name); a .js file runs through this node (test doubles).
function claudeCommand(claudeBin) {
  const bin = claudeBin || process.env.CLAUDE_BIN || (process.platform === 'win32' ? 'claude.exe' : 'claude');
  return /\.js$/i.test(bin) ? { command: process.execPath, prefix: [bin] } : { command: bin, prefix: [] };
}

function summarizerArgs(agent) {
  return ['-p', '--safe-mode', '--tools', '', ...(agent.model ? ['--model', agent.model] : []),
    '--no-session-persistence', '--system-prompt', agent.body + '\n\n' + INPUT_NOTE];
}

function summarize(agentName, input, options) {
  const { sessionEnv, killTree } = require('./core/experiment-session');
  const agent = readAgent(agentName);
  const { command, prefix } = claudeCommand(options.claudeBin);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-summarizer-'));
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    let timer = null;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { fs.rmSync(cwd, { recursive: true, force: true }); } catch (_) {}
      resolve(result);
    };
    let child;
    try {
      child = spawn(command, [...prefix, ...summarizerArgs(agent)], { cwd, env: sessionEnv(process.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      finish({ ok: false, reason: 'claude start: ' + error.message });
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      try { killTree(child); } catch (error) { finish({ ok: false, reason: agentName + ' timed out; kill failed: ' + error.message }); }
    }, options.timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-STDERR_TAIL); });
    child.on('error', error => finish({ ok: false, reason: 'claude start: ' + error.message }));
    child.on('close', code => {
      const text = stdout.trim();
      if (timedOut) finish({ ok: false, reason: agentName + ' timed out after ' + options.timeoutMs + ' ms' });
      else if (code !== 0) finish({ ok: false, reason: agentName + ' exit ' + code + ': ' + stderr.trim().slice(-300) });
      else if (!text) finish({ ok: false, reason: agentName + ' returned nothing' });
      else if (/^ERROR:/.test(text)) finish({ ok: false, reason: agentName + ' answered ' + text.slice(0, 200) });
      else finish({ ok: true, text });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// ---- the work ---------------------------------------------------------------------------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// Runs a memory step, retrying while another process holds the index or rotation lock.
async function whenFree(step) {
  const end = Date.now() + BUSY_WAIT_MS;
  for (;;) {
    try { return step(); } catch (error) {
      if (!/busy/i.test(error.message) || Date.now() >= end) throw error;
      await sleep(BUSY_RETRY_MS);
    }
  }
}

async function saveDelta(projectDir, dir, options) {
  const { prepareDelta, finalizeDelta } = require('./core/delta-transaction');
  let job;
  try {
    job = await whenFree(() => prepareDelta(projectDir));
    if (!job || job.pending === false) return { pending: false };
    const lines = fs.readFileSync(job.inputFile, 'utf8').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const parts = [];
    for (const part of job.parts) {
      const last = part.offset + part.limit - 1;
      const text = lines.slice(part.offset - 1, last).join('\n');
      const header = 'Lines ' + part.offset + ' through ' + last + ' of the prepared session memory input:\n\n';
      const result = await options.summarize('delta-summarizer', header + text, options);
      if (!result.ok) throw new Error(result.reason);
      parts.push(result.text);
    }
    fs.writeFileSync(job.summaryFile, parts.join('\n') + '\n');
    const finalized = await whenFree(() => finalizeDelta(projectDir, job.jobId, job.summaryFile));
    clearFailure(dir, 'delta');
    return { saved: true, jobId: job.jobId, parts: parts.length, newInputPending: Boolean(finalized.newInputPending) };
  } catch (error) {
    recordFailure(dir, 'delta', error.message, job && job.jobId ? { jobId: job.jobId } : {});
    return { saved: false, error: error.message };
  }
}

// The summary JSON a memory-summarizer returned: an object with its overall summary.
function parseArchiveSummary(text) {
  const fenced = /^\s*\x60{3}(?:json)?\s*\n([\s\S]*?)\n\s*\x60{3}\s*$/i.exec(text);
  const value = JSON.parse(fenced ? fenced[1] : text);
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.overallSummary !== 'string') {
    throw new Error('memory-summarizer JSON has no overallSummary');
  }
  return value;
}

async function summarizeArchives(projectDir, dir, options) {
  const { withMemoryIndex, readMemoryIndex, regularFile } = require('./core/memory-lock');
  const pending = (readMemoryIndex(dir).rotatedFiles || []).filter(entry => entry && !entry.summaryGenerated);
  if (!pending.length) return { pending: 0 };
  const written = [];
  const errors = [];
  for (const entry of pending) {
    try {
      const name = String(entry.file || '');
      if (!name || path.basename(name) !== name) throw new Error('archive name is not a file in the memory folder: ' + name);
      const archive = path.join(dir, name);
      regularFile(archive);
      const result = await options.summarize('memory-summarizer', fs.readFileSync(archive, 'utf8'), options);
      if (!result.ok) throw new Error(result.reason);
      const summary = parseArchiveSummary(result.text);
      const target = path.join(dir, path.basename(entry.summary || name.replace(/\.md$/, SUMMARY_SUFFIX)));
      regularFile(target);
      if (fs.existsSync(target)) fs.copyFileSync(target, target + '.bak');
      writeJson(target, summary);
      written.push(name);
    } catch (error) { errors.push((entry && entry.file) + ': ' + error.message); }
  }
  if (written.length) {
    try {
      await whenFree(() => withMemoryIndex(projectDir, directory => {
        const indexFile = path.join(directory, INDEX_FILE);
        const index = readMemoryIndex(directory);
        for (const entry of index.rotatedFiles || []) if (entry && written.includes(entry.file)) entry.summaryGenerated = true;
        writeJson(indexFile, index);
      }));
    } catch (error) { errors.push('index: ' + error.message); }
  }
  if (errors.length) recordFailure(dir, 'rotate', errors.join('; '));
  else clearFailure(dir, 'rotate');
  return { pending: pending.length, written: written.length, errors };
}

// One run: the lock, the delta, the archives. Resolves { ran:false } while another live
// worker holds the lock. options: claudeBin, timeoutMs, summarize (a test seam).
async function runWorker(projectDir, options = {}) {
  const timeoutMs = positive(Number(options.timeoutMs), DEFAULT_TIMEOUT_MS);
  const settings = { ...options, timeoutMs, summarize: options.summarize || summarize };
  const { memoryDirectory } = require('./core/memory-lock');
  const dir = memoryDirectory(projectDir);
  const mine = takeLock(dir, timeoutMs);
  if (!mine) return { ran: false, reason: 'another worker holds the lock' };
  // The heartbeat keeps the lock live while calls run; a worker that stops beating goes stale.
  const beat = setInterval(() => heartbeat(dir, mine), Math.max(1000, Math.floor(timeoutMs / 4)));
  if (typeof beat.unref === 'function') beat.unref();
  updateState(dir, state => ({ ...state, startedAt: mine.startedAt, pid: process.pid, timeoutMs }));
  try {
    const delta = await saveDelta(projectDir, dir, settings);
    let rotate;
    try { rotate = await summarizeArchives(projectDir, dir, settings); }
    catch (error) { recordFailure(dir, 'rotate', error.message); rotate = { error: error.message }; }
    return { ran: true, delta, rotate };
  } finally {
    clearInterval(beat);
    updateState(dir, state => ({ ...state, finishedAt: iso() }));
    releaseLock(dir, mine);
  }
}

function parseArgs(argv) {
  const value = name => { const arg = argv.find(item => item.startsWith(name + '=')); return arg ? arg.slice(name.length + 1) : undefined; };
  return { projectDir: value('--project-dir'), claudeBin: value('--claude-bin'), timeoutMs: Number(value('--timeout-ms')) || undefined };
}

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv.slice(2));
    const projectDir = path.resolve(args.projectDir || require('./utils').getProjectDir());
    try { await runWorker(projectDir, args); }
    catch (error) { try { recordFailure(memoryDirOf(projectDir), 'delta', 'worker: ' + error.message); } catch (_) {} }
  })().catch(() => {}).finally(() => { process.exitCode = 0; });
}

module.exports = {
  DEFAULT_TIMEOUT_MS, LOCK_FILE, STATE_FILE,
  claudeCommand, needsModel, readAgent, recordFailure, runWorker, startMemoryWorker, summarizerArgs, workerStatus,
};
