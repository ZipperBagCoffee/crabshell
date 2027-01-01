'use strict';

// D227: Cross-host plugin auto-upgrade core (Claude Code <-> Codex / agy).
// When global config (~/.crabshell/config.json) has autoSyncHosts: true, the first
// SessionStart of a newly installed plugin version (a copy of the folder elsewhere does not count)
// launches scripts/sync-hosts.js in a detached background process to upgrade other
// installed hosts (agy hooks + skills, Codex native marketplace hooks + skills and
// any existing install-codex junctions) once per version, then shows a one-line
// summary on the next startup. Never modifies ~/.claude/plugins/cache/.
// Where Codex has this Crabshell it also gives Codex's config.toml a tool output limit when none is set (H044).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { STORAGE_ROOT } = require('../constants');
const { readJsonOrDefault, writeJson } = require('../utils');
const { withStateLock } = require('./state-lock');
const { HOST_SYNC_STALE_MS } = require('./limits');
const { runCodex } = require('./codex-app-server');
const { claudeConfigDir } = require('./claude-config-dir');
const { describeOutputLimit, ensureOutputLimit } = require('./codex-output-limit');

const PLUGIN_NAME = 'crabshell';
const DEFAULT_PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const PLUGIN_MANIFEST_REL_PATHS = [
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.antigravity-plugin/plugin.json',
];
const GLOBAL_CONFIG_FILE = 'config.json';
const SYNC_STATE_FILE = 'host-sync-state.json';
const SYNC_LOCK_FILE = 'host-sync.running.lock';
// Hosts this sync took the plugin out of and has not seen installed again: { agy: { version, at } }.
const REMOVED_HOSTS_FILE = 'host-sync-removed.json';
const CLI_TIMEOUT_MS = 45000;
// Codex binds a hook's approval to the plugin's contents, so every new version needs it again
// (openai/codex PR 54619). Until then `codex exec` only prints "hook: ... Failed".
const CODEX_APPROVAL_NOTE = 'Codex runs the hooks of a new Crabshell version only after you approve them: start a new Codex session and review them in /hooks.';

function globalDir(home = os.homedir()) {
  return path.join(path.resolve(home), STORAGE_ROOT);
}

function globalConfigPath(home = os.homedir()) {
  return path.join(globalDir(home), GLOBAL_CONFIG_FILE);
}

function hostSyncStatePath(home = os.homedir()) {
  return path.join(globalDir(home), SYNC_STATE_FILE);
}

function hostSyncLockPath(home = os.homedir()) {
  return path.join(globalDir(home), SYNC_LOCK_FILE);
}

// D247: a run can be cut off between uninstall and install; without this note the next run would take
// the missing plugin for one the user never installed. No home given (a direct call): nothing is kept.
function removedHosts(home) {
  const noted = home ? readJsonOrDefault(path.join(globalDir(home), REMOVED_HOSTS_FILE), null) : null;
  return noted && typeof noted === 'object' && !Array.isArray(noted) ? noted : {};
}

function writeRemovedHosts(home, hosts) {
  const file = path.join(globalDir(home), REMOVED_HOSTS_FILE);
  if (Object.keys(hosts).length) writeJson(file, hosts);
  else fs.rmSync(file, { force: true });
}

function noteRemoved(home, host, version) {
  if (home) writeRemovedHosts(home, { ...removedHosts(home), [host]: { version: version || null, at: new Date().toISOString() } });
}

function clearRemoved(home, host) {
  const { [host]: noted, ...rest } = removedHosts(home);
  if (noted) writeRemovedHosts(home, rest);
}

function readAutoSyncConfig(home = os.homedir()) {
  const cfg = readJsonOrDefault(globalConfigPath(home), null);
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return { autoSyncHosts: false };
  }
  return { autoSyncHosts: cfg.autoSyncHosts === true };
}

function setAutoSyncEnabled(enabled, home = os.homedir()) {
  const file = globalConfigPath(home);
  const value = Boolean(enabled);
  withStateLock(file, () => {
    const current = readJsonOrDefault(file, {});
    const base = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
    writeJson(file, { ...base, autoSyncHosts: value });
  });
  return { autoSyncHosts: value, configPath: file };
}

function readSyncState(home = os.homedir()) {
  const state = readJsonOrDefault(hostSyncStatePath(home), null);
  return state && typeof state === 'object' && !Array.isArray(state) ? state : {};
}

function writeSyncState(next, home = os.homedir()) {
  const file = hostSyncStatePath(home);
  withStateLock(file, () => {
    writeJson(file, next);
  });
  return next;
}

function readPluginVersion(pluginRoot = DEFAULT_PLUGIN_ROOT) {
  for (const relPath of PLUGIN_MANIFEST_REL_PATHS) {
    const file = path.join(pluginRoot, ...relPath.split('/'));
    const parsed = readJsonOrDefault(file, null);
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  }
  return '';
}

function checkPluginManifestConsistency(pluginRoot) {
  const found = [];
  for (const relPath of PLUGIN_MANIFEST_REL_PATHS) {
    const fullPath = path.join(pluginRoot, ...relPath.split('/'));
    if (!fs.existsSync(fullPath)) continue;
    const check = readValidJsonObject(fullPath);
    if (!check.ok) {
      return { ok: false, reason: oneLine(`inconsistent plugin manifests: invalid ${relPath} (${check.reason})`, 300) };
    }
    const ver = typeof check.data.version === 'string' ? check.data.version.trim() : '';
    if (!ver) {
      return { ok: false, reason: `inconsistent plugin manifests: ${relPath} missing non-empty string version` };
    }
    found.push({ relPath, version: ver });
  }
  if (found.length === 0) {
    return { ok: true, version: '', manifests: found };
  }
  const first = found[0];
  for (let i = 1; i < found.length; i++) {
    if (found[i].version !== first.version) {
      const summary = found.map(m => `${m.relPath}=v${m.version}`).join(', ');
      return { ok: false, reason: oneLine(`inconsistent plugin manifests: ${summary}`, 300) };
    }
  }
  return { ok: true, version: first.version, manifests: found };
}

function oneLine(text, maxLen = 0) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return maxLen > 0 ? clean.slice(0, maxLen) : clean;
}

function normPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function resolveCanonical(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch { return abs; }
}

function relIsDescendant(candNorm, parentNorm) {
  const rel = path.relative(parentNorm, candNorm);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function isDescendantPath(candidate, parent) {
  if (!candidate || !parent) return false;
  if (relIsDescendant(normPath(candidate), normPath(parent))) return true;
  return relIsDescendant(normPath(resolveCanonical(candidate)), normPath(resolveCanonical(parent)));
}

function isSameOrSubpath(a, b) {
  if (!a || !b) return false;
  const canonA = normPath(resolveCanonical(a));
  const canonB = normPath(resolveCanonical(b));
  const rel = path.relative(canonB, canonA);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function parseSemver(value) {
  if (typeof value !== 'string') return null;
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(value.trim());
  if (!m) return null;
  const pre = m[4] ? m[4].split('.') : [];
  if (pre.some(part => part === '')) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre,
  };
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1;
    if (i >= pb.pre.length) return 1;
    const ia = pa.pre[i];
    const ib = pb.pre[i];
    if (ia === ib) continue;
    const numA = /^\d+$/.test(ia);
    const numB = /^\d+$/.test(ib);
    if (numA && numB) return Number(ia) < Number(ib) ? -1 : 1;
    if (numA) return -1;
    if (numB) return 1;
    return ia < ib ? -1 : 1;
  }
  return 0;
}

function readValidJsonObject(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    const label = path.basename(file);
    return {
      ok: false,
      reason: err.code === 'ENOENT' ? `missing ${label}` : `cannot read ${label}: ${oneLine(err.message, 160)}`,
    };
  }
  let data;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    return { ok: false, reason: `invalid JSON in ${path.basename(file)}: ${oneLine(err.message, 160)}` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, reason: `${path.basename(file)} must be a JSON object` };
  }
  return { ok: true, data };
}

// Installed: the folder is where a host keeps its plugins. A copy elsewhere is not, whatever files
// came with it.
function isInstalledPluginCache(pluginRoot = DEFAULT_PLUGIN_ROOT, { home = os.homedir(), env = process.env } = {}) {
  try {
    const resolved = path.resolve(pluginRoot || DEFAULT_PLUGIN_ROOT);
    const resolvedHome = path.resolve(home || os.homedir());
    const cacheRoots = [
      path.join(resolvedHome, '.codex', 'plugins', 'cache'),
      env && env.CODEX_HOME ? path.join(path.resolve(env.CODEX_HOME), 'plugins', 'cache') : null,
      path.join(resolvedHome, '.claude', 'plugins', 'cache'),
      path.join(path.resolve(claudeConfigDir(env)), 'plugins', 'cache'),
      path.join(resolvedHome, '.gemini', 'config', 'plugins'),
    ].filter(Boolean);
    return cacheRoots.some(rootDir => isDescendantPath(resolved, rootDir));
  } catch {
    return false;
  }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (err) { return err.code === 'EPERM'; }
}

function lockActive(lock, now = Date.now(), staleMs = HOST_SYNC_STALE_MS) {
  if (!lock || typeof lock !== 'object') return false;
  if (pidAlive(lock.pid)) return true;
  return false;
}

// Exclusive non-blocking run lock for background sync (only one sync runs per user home).
function withSyncRunLock(home, action, options = {}) {
  const lockFile = hostSyncLockPath(home);
  const staleMs = Number(options.staleMs) > 0 ? Number(options.staleMs) : HOST_SYNC_STALE_MS;
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const mine = { pid: process.pid, token: crypto.randomUUID(), startedAt: new Date().toISOString() };
  let taken = false;
  try {
    fs.writeFileSync(lockFile, JSON.stringify(mine), { flag: 'wx' });
    taken = true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    try {
      const takeover = withStateLock(`${lockFile}.takeover`, () => {
        let stat;
        try {
          stat = fs.statSync(lockFile);
        } catch (statErr) {
          if (statErr.code === 'ENOENT') {
            try {
              fs.writeFileSync(lockFile, JSON.stringify(mine), { flag: 'wx' });
              return { taken: true };
            } catch (writeErr) {
              if (writeErr.code === 'EEXIST') return { taken: false, reason: 'lock-busy' };
              throw writeErr;
            }
          }
          throw statErr;
        }
        const existing = readJsonOrDefault(lockFile, null);
        if (existing && lockActive(existing, Date.now(), staleMs)) {
          return { taken: false, reason: 'lock-busy' };
        }
        if (!existing && Date.now() - stat.mtimeMs < staleMs) {
          return { taken: false, reason: 'lock-busy' };
        }
        fs.rmSync(lockFile, { force: true });
        try {
          fs.writeFileSync(lockFile, JSON.stringify(mine), { flag: 'wx' });
          return { taken: true };
        } catch (writeErr) {
          if (writeErr.code === 'EEXIST') return { taken: false, reason: 'lock-busy' };
          throw writeErr;
        }
      });
      if (!takeover.taken) return { skipped: true, reason: takeover.reason || 'lock-busy' };
      taken = true;
    } catch (takeoverErr) {
      if (/State file is busy/i.test(takeoverErr.message)) {
        return { skipped: true, reason: 'lock-busy' };
      }
      throw takeoverErr;
    }
  }
  if (!taken) return { skipped: true, reason: 'lock-busy' };
  try {
    return action();
  } finally {
    try {
      const current = readJsonOrDefault(lockFile, null);
      if (current && current.token === mine.token) fs.rmSync(lockFile, { force: true });
    } catch {}
  }
}

function shouldAutoSync(options = {}) {
  const env = options.env || process.env;
  if (env.CRABSHELL_NO_AUTO_SYNC === '1') {
    return { run: false, reason: 'env-suppressed' };
  }
  if (!options.fromBackgroundWorker && env.CRABSHELL_BACKGROUND === '1') {
    return { run: false, reason: 'env-suppressed' };
  }
  const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
  const version = options.version || readPluginVersion(pluginRoot);
  if (!version) return { run: false, reason: 'no-version' };
  const home = path.resolve(options.home || os.homedir());
  if (!options.allowDev && !isInstalledPluginCache(pluginRoot, { home, env })) {
    return { run: false, reason: 'not-installed' };
  }
  const cfg = readAutoSyncConfig(home);
  if (!cfg.autoSyncHosts) return { run: false, reason: 'disabled' };
  const state = readSyncState(home);
  if (!options.force && state.lastAttemptVersion) {
    const verCmp = compareSemver(state.lastAttemptVersion, version);
    if (verCmp !== null && verCmp > 0) {
      return { run: false, reason: 'older-version' };
    }
  }
  // A host taken out after the last finished run means the run that did it was cut off (D247).
  const cutOff = Object.values(removedHosts(home)).some(r => r && !(Date.parse(r.at) <= Date.parse(state.at)));
  if (!options.force && !cutOff && state.lastAttemptVersion === version) {
    const attemptedRoots = Array.isArray(state.attemptedRoots)
      ? state.attemptedRoots
      : (state.lastAttemptRoot ? [state.lastAttemptRoot] : []);
    if (attemptedRoots.some(r => normPath(r) === normPath(pluginRoot))) {
      return { run: false, reason: 'already-synced' };
    }
    const targets = ['agy', 'codex'].filter(h => h !== options.host);
    const prevResults = state.results && typeof state.results === 'object' ? state.results : {};
    // Another copy's skipped or failed host is not synced yet, so this copy still tries once (D245).
    const settled = r => Boolean(r && r.status) && r.status !== 'skipped-source' && r.status !== 'error';
    if (targets.length > 0 && targets.every(h => settled(prevResults[h]))) {
      return { run: false, reason: 'already-synced' };
    }
  }
  if (!options.skipLockCheck) {
    const existingLock = readJsonOrDefault(hostSyncLockPath(home), null);
    if (lockActive(existingLock)) return { run: false, reason: 'lock-busy' };
  }
  return { run: true, version, pluginRoot, home };
}

function formatSyncNotice(state) {
  if (!state || !state.noticePending || !state.lastAttemptVersion) return '';
  const results = (state.noticeResults && typeof state.noticeResults === 'object' && !Array.isArray(state.noticeResults))
    ? state.noticeResults
    : (state.results || {});
  const parts = [];
  for (const host of ['agy', 'codex']) {
    const r = results[host];
    if (!r || r.status === 'skipped-source' || r.status === 'not-installed' || r.status === 'cli-missing' || r.status === 'skipped-newer') continue;
    if (r.status === 'updated') parts.push(`${host}=updated(${oneLine(r.to || state.lastAttemptVersion, 40)})`);
    else if (r.status === 'up-to-date') parts.push(`${host}=up-to-date`);
    else if (r.status === 'error') parts.push(`${host}=failed(${oneLine(r.reason || 'error', 80)})`);
  }
  const limit = state.codexOutputLimit && state.codexOutputLimit.status === 'added'
    ? describeOutputLimit(state.codexOutputLimit)
    : '';
  if (parts.length === 0) return limit ? oneLine(`[CRABSHELL] ${limit}`) : '';
  // 'up-to-date' too: Codex upgrades the plugin by itself, and the approval is gone then as well.
  const trustHint = results.codex && ['updated', 'up-to-date'].includes(results.codex.status)
    ? ` ${CODEX_APPROVAL_NOTE}`
    : '';
  return oneLine(`[CRABSHELL] Auto-synced hosts for v${state.lastAttemptVersion}: ${parts.join(', ')}.${trustHint}${limit ? ` ${limit}` : ''}`);
}

// Consumes any one-time completion/failure notice from the previous background sync.
// Skipped for a folder that is not an installed plugin unless an explicit home is passed (keeps repo tests isolated).
function consumeHostSyncNotice(options = {}) {
  try {
    const env = options.env || process.env;
    if (env.CRABSHELL_BACKGROUND === '1' || env.CRABSHELL_NO_AUTO_SYNC === '1') return '';
    const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
    const home = options.home || os.homedir();
    if (!options.home && !options.allowDev && !isInstalledPluginCache(pluginRoot, { home, env })) return '';
    const file = hostSyncStatePath(home);
    if (!fs.existsSync(file)) return '';
    return withStateLock(file, () => {
      const state = readJsonOrDefault(file, null);
      if (!state || typeof state !== 'object' || Array.isArray(state) || !state.noticePending) return '';
      const line = formatSyncNotice(state);
      writeJson(file, { ...state, noticePending: false, noticeResults: null });
      return line;
    });
  } catch {
    return '';
  }
}

// D247: Codex on Windows (seen with 0.180.0) takes a hook for unfinished while a process it spawned is
// alive, a detached one too: it waits until the hook's timeout, reports the hook as failed and kills
// that process. One started through Start-Process is left alone. The file and its arguments go through
// the environment, so no path is read as PowerShell. The hook's process stays until PowerShell ends (no
// unref): Node on Windows ends a child that is not detached together with itself, and a detached
// PowerShell, without a console, started nothing.
function spawnOutsideCodexHook(execPath, args, env) {
  const powershell = env.SystemRoot
    ? path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  return spawn(powershell, [
    '-NoProfile', '-NonInteractive', '-Command',
    'Start-Process -WindowStyle Hidden -FilePath $env:CRABSHELL_SYNC_FILE -ArgumentList $env:CRABSHELL_SYNC_ARGS',
  ], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...env, CRABSHELL_SYNC_FILE: execPath, CRABSHELL_SYNC_ARGS: args.map(arg => `"${arg}"`).join(' ') },
  });
}

function maybeStartHostSync(options = {}) {
  try {
    const decision = shouldAutoSync(options);
    if (!decision.run) return { started: false, reason: decision.reason };
    const workerScript = path.join(decision.pluginRoot, 'scripts', 'sync-hosts.js');
    if (!fs.existsSync(workerScript)) return { started: false, reason: 'worker-missing' };
    const args = [
      workerScript,
      '--background',
      `--plugin-root=${decision.pluginRoot}`,
      `--home=${decision.home}`,
    ];
    if (options.host) args.push(`--source-host=${options.host}`);
    if (options.allowDev) args.push('--allow-dev');
    const execPath = options.execPath || process.execPath;
    const env = { ...(options.env || process.env), CRABSHELL_BACKGROUND: '1' };
    const fromCodexHook = process.platform === 'win32' && options.host === 'codex';
    const child = fromCodexHook
      ? spawnOutsideCodexHook(execPath, args, env)
      : spawn(execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, env });
    child.on('error', () => {});
    if (!fromCodexHook) child.unref();
    return { started: true, version: decision.version, pid: child.pid };
  } catch (err) {
    return { started: false, reason: oneLine(err.message, 200) };
  }
}

// ---- agy sync ----

function resolveAgyInvocation(args, explicitBin, env = process.env) {
  const candidate = explicitBin || env.AGY_BIN;
  if (candidate) {
    return candidate.toLowerCase().endsWith('.js')
      ? { command: process.execPath, args: [candidate, ...args] }
      : { command: candidate, args };
  }
  const probe = spawnSync('agy', ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (!probe.error && probe.status === 0) return { command: 'agy', args };
  if (process.platform === 'win32' && env.LOCALAPPDATA) {
    const exe = path.join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(exe)) return { command: exe, args };
  }
  const local = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(local)) return { command: local, args };
  return null;
}

function execAgy(args, options = {}) {
  const inv = resolveAgyInvocation(args, options.agyBin, options.env);
  if (!inv) return { missing: true, status: null, stdout: '', stderr: '' };
  const res = spawnSync(inv.command, inv.args, {
    env: options.env || process.env,
    encoding: 'utf8',
    timeout: options.timeout || CLI_TIMEOUT_MS,
    windowsHide: true,
  });
  return { missing: false, ...res };
}

function backupAgyDir(currentPath) {
  if (!currentPath || !fs.existsSync(currentPath)) return null;
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-agy-bak-'));
  const backupCopy = path.join(tempBase, PLUGIN_NAME);
  try {
    fs.cpSync(currentPath, backupCopy, { recursive: true });
    return { tempBase, backupCopy };
  } catch (err) {
    try { fs.rmSync(tempBase, { recursive: true, force: true }); } catch {}
    throw err;
  }
}

function cleanupAgyBackup(backup) {
  if (!backup || !backup.tempBase) return;
  try { fs.rmSync(backup.tempBase, { recursive: true, force: true }); } catch {}
}

function restoreAgyInstall(backup, execFn, { needUninstall = false, expectedVersion = '' } = {}) {
  if (!backup || !backup.backupCopy || !fs.existsSync(backup.backupCopy)) {
    return { restored: false, detail: 'no backup available' };
  }
  const runInstallOnce = () => {
    try {
      return { res: execFn(['plugin', 'install', backup.backupCopy]), threw: null };
    } catch (err) {
      return { res: null, threw: err };
    }
  };
  if (needUninstall) {
    try { execFn(['plugin', 'uninstall', PLUGIN_NAME]); } catch {}
  }
  let attempt = runInstallOnce();
  const failedAttempt = a => a.threw || !a.res || a.res.error || a.res.status !== 0;
  if (failedAttempt(attempt) && !needUninstall) {
    try { execFn(['plugin', 'uninstall', PLUGIN_NAME]); } catch {}
    attempt = runInstallOnce();
  }
  if (attempt.threw) {
    return { restored: false, detail: oneLine(attempt.threw.message || 'restore install threw', 160) };
  }
  const res = attempt.res;
  if (!res || res.error || res.status !== 0) {
    const msg = res
      ? oneLine(res.stderr || res.stdout || (res.error && res.error.message) || 'restore install failed', 160)
      : 'restore install failed';
    return { restored: false, detail: msg };
  }

  let verifyRes;
  try {
    verifyRes = execFn(['plugin', 'list', '--json']);
  } catch (err) {
    return { restored: false, detail: oneLine(`restore verify list threw: ${err.message}`, 160) };
  }
  if (!verifyRes || verifyRes.error || verifyRes.status !== 0) {
    const msg = verifyRes
      ? oneLine(verifyRes.stderr || verifyRes.stdout || (verifyRes.error && verifyRes.error.message) || 'restore verify list failed', 160)
      : 'restore verify list failed';
    return { restored: false, detail: `restore verify list failed: ${msg}` };
  }
  let entries;
  try {
    entries = JSON.parse(verifyRes.stdout || '');
  } catch (err) {
    return { restored: false, detail: oneLine(`invalid restore verify json: ${err.message}`, 160) };
  }
  if (!Array.isArray(entries)) {
    return { restored: false, detail: 'restore verify list did not return a JSON array' };
  }
  const restored = entries.find(p => p && p.name === PLUGIN_NAME);
  if (!restored) {
    return { restored: false, detail: 'crabshell not listed after restore install' };
  }

  const backupManifest = readValidJsonObject(path.join(backup.backupCopy, '.antigravity-plugin', 'plugin.json'));
  const backupVer = (backupManifest.ok && typeof backupManifest.data.version === 'string' && backupManifest.data.version.trim())
    ? backupManifest.data.version.trim()
    : '';
  const expectedVer = backupVer || (typeof expectedVersion === 'string' ? expectedVersion.trim() : '');
  if (expectedVer && restored.version !== expectedVer) {
    return {
      restored: false,
      detail: oneLine(`restored agy version (${restored.version || 'unknown'}) does not match expected (${expectedVer})`, 160),
    };
  }

  const backupHooks = path.join(backup.backupCopy, 'hooks.json');
  if (fs.existsSync(backupHooks)) {
    let hooksOk = false;
    try {
      const restoredHooks = restored.path && path.join(restored.path, 'hooks.json');
      hooksOk = Boolean(restoredHooks && fs.existsSync(restoredHooks)
        && fs.readFileSync(restoredHooks, 'utf8') === fs.readFileSync(backupHooks, 'utf8'));
    } catch {
      hooksOk = false;
    }
    if (!hooksOk) {
      return { restored: false, detail: 'restored agy hooks.json missing or differs from backup' };
    }
  }

  return { restored: true, detail: 'previous agy install restored' };
}

function syncAgy(options = {}) {
  const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
  const manifest = path.join(pluginRoot, '.antigravity-plugin', 'plugin.json');
  const hooksFile = path.join(pluginRoot, 'hooks.json');
  const manifestCheck = readValidJsonObject(manifest);
  if (!manifestCheck.ok) {
    return { status: 'error', reason: oneLine(`invalid .antigravity-plugin/plugin.json: ${manifestCheck.reason}`, 300) };
  }
  if (typeof manifestCheck.data.version !== 'string' || !manifestCheck.data.version.trim()) {
    return { status: 'error', reason: 'invalid .antigravity-plugin/plugin.json: missing non-empty string version' };
  }
  const hooksCheck = readValidJsonObject(hooksFile);
  if (!hooksCheck.ok) {
    return { status: 'error', reason: oneLine(`invalid hooks.json: ${hooksCheck.reason}`, 300) };
  }
  const agyManifestVersion = manifestCheck.data.version.trim();
  const requestedVersion = typeof options.version === 'string' ? options.version.trim() : '';
  if (requestedVersion && requestedVersion !== agyManifestVersion) {
    return {
      status: 'error',
      reason: `agy manifest version (${agyManifestVersion}) differs from requested version (${requestedVersion})`,
    };
  }
  const consistency = checkPluginManifestConsistency(pluginRoot);
  if (!consistency.ok) {
    return { status: 'error', reason: consistency.reason };
  }
  const targetVersion = agyManifestVersion;

  const listed = execAgy(['plugin', 'list', '--json'], options);
  if (listed.missing) return { status: 'cli-missing' };
  if (listed.error || listed.status !== 0) {
    return { status: 'error', reason: oneLine(listed.stderr || listed.stdout || (listed.error && listed.error.message) || 'agy plugin list failed', 300) };
  }
  let entries;
  try { entries = JSON.parse(listed.stdout || '[]'); }
  catch (err) { return { status: 'error', reason: oneLine(`invalid agy list json: ${err.message}`, 300) }; }
  const current = Array.isArray(entries) ? entries.find(p => p && p.name === PLUGIN_NAME) : null;
  const removed = removedHosts(options.home).agy;
  if (!current && !options.installMissing && !removed) return { status: 'not-installed' };
  const from = current ? current.version : (removed && removed.version) || null;

  if (current && current.version && !options.force) {
    const cmp = compareSemver(current.version, targetVersion);
    if (cmp !== null && cmp > 0) {
      return {
        status: 'skipped-newer',
        version: current.version,
        reason: `installed v${current.version} is newer than source v${targetVersion}`,
      };
    }
  }

  let hooksMatch = false;
  try {
    if (current && current.path) {
      const curHooks = path.join(current.path, 'hooks.json');
      if (fs.existsSync(curHooks)) {
        hooksMatch = fs.readFileSync(curHooks, 'utf8') === fs.readFileSync(hooksFile, 'utf8');
      }
    }
  } catch {
    hooksMatch = false;
  }
  if (current && current.version === targetVersion && hooksMatch && !options.force) {
    if (!options.dryRun) clearRemoved(options.home, 'agy');
    return { status: 'up-to-date', version: current.version };
  }
  if (current && current.path && isSameOrSubpath(pluginRoot, current.path)) {
    return {
      status: 'error',
      reason: 'cannot reinstall agy from its own installed directory (uninstall would delete source)',
    };
  }
  if (options.dryRun) {
    return { status: 'would-update', from, to: targetVersion };
  }

  let backup = null;
  if (current && current.path && fs.existsSync(current.path)) {
    try {
      backup = backupAgyDir(current.path);
    } catch (err) {
      return {
        status: 'error',
        reason: oneLine(`agy backup failed before uninstall (existing install kept): ${err.message}`, 300),
      };
    }
  }
  const execFn = cliArgs => execAgy(cliArgs, options);
  const rollbackNote = (needUninstall) => {
    if (!backup) return '';
    const rb = restoreAgyInstall(backup, execFn, {
      needUninstall,
      expectedVersion: current && current.version ? current.version : '',
    });
    if (rb.restored) clearRemoved(options.home, 'agy');
    return rb.restored
      ? '; rollback succeeded (previous agy install restored)'
      : `; rollback failed (${rb.detail})`;
  };

  try {
    if (current) {
      noteRemoved(options.home, 'agy', current.version);
      const rm = execAgy(['plugin', 'uninstall', PLUGIN_NAME], options);
      if (rm.error || rm.status !== 0) {
        return { status: 'error', reason: oneLine(`agy uninstall failed: ${rm.stderr || rm.stdout || (rm.error && rm.error.message) || 'uninstall failed'}`, 300) };
      }
    }
    const add = execAgy(['plugin', 'install', pluginRoot], options);
    if (add.error || add.status !== 0) {
      const rbNote = rollbackNote(false);
      const errDetail = oneLine(add.stderr || add.stdout || (add.error && add.error.message) || 'install failed', 180);
      return { status: 'error', reason: oneLine(`agy install failed: ${errDetail}${rbNote}`, 360) };
    }
    const verify = execAgy(['plugin', 'list', '--json'], options);
    if (verify.error || verify.status !== 0) {
      const rbNote = rollbackNote(true);
      return { status: 'error', reason: oneLine(`agy verify list failed after install${rbNote}`, 300) };
    }
    let afterEntries;
    try { afterEntries = JSON.parse(verify.stdout || '[]'); }
    catch {
      const rbNote = rollbackNote(true);
      return { status: 'error', reason: oneLine(`invalid agy verify json${rbNote}`, 300) };
    }
    const after = Array.isArray(afterEntries) ? afterEntries.find(p => p && p.name === PLUGIN_NAME) : null;
    if (!after) {
      const rbNote = rollbackNote(false);
      return { status: 'error', reason: oneLine(`crabshell missing after agy install${rbNote}`, 300) };
    }
    if (after.version !== targetVersion) {
      const rbNote = rollbackNote(true);
      return {
        status: 'error',
        from: current ? current.version : null,
        to: after.version || null,
        reason: oneLine(`installed agy version (${after.version || 'unknown'}) does not match target (${targetVersion})${rbNote}`, 300),
      };
    }
    let verifiedHooks = false;
    try {
      const afterHooks = after.path && path.join(after.path, 'hooks.json');
      verifiedHooks = Boolean(afterHooks && fs.existsSync(afterHooks)
        && fs.readFileSync(afterHooks, 'utf8') === fs.readFileSync(hooksFile, 'utf8'));
    } catch {
      verifiedHooks = false;
    }
    if (!verifiedHooks) {
      const rbNote = rollbackNote(true);
      return { status: 'error', reason: oneLine(`installed agy hooks.json differs from source${rbNote}`, 300) };
    }
    retireSkillLinks(pluginRoot, path.join(after.path, 'skills'), 'skills');
    clearRemoved(options.home, 'agy');
    return { status: 'updated', from, to: after.version };
  } finally {
    cleanupAgyBackup(backup);
  }
}

// ---- Codex sync ----

function parseInstalledCodexPlugin(listOutput, expectedMarketplace = '') {
  const raw = String(listOutput || '').trim();
  const expected = typeof expectedMarketplace === 'string' ? expectedMarketplace.trim() : '';
  const filterByMarketplace = list => (expected ? list.filter(x => x.marketplace === expected) : list);
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.installed) ? parsed.installed : []);
      const matches = filterByMarketplace(list
        .filter(item => item && item.name === PLUGIN_NAME && item.installed !== false)
        .map(item => ({
          id: item.pluginId || `${item.name}@${item.marketplaceName || 'crabshell-repo'}`,
          marketplace: item.marketplaceName || String(item.pluginId || '').split('@')[1] || 'crabshell-repo',
          version: item.version || '',
          sourceType: item.marketplaceSource && item.marketplaceSource.sourceType ? item.marketplaceSource.sourceType : '',
          sourcePath: (item.source && typeof item.source.path === 'string' ? item.source.path : '') || '',
        })));
      return selectPreferredCodexPlugin(matches);
    } catch {}
  }
  const lines = raw.split(/\r?\n/);
  const matches = [];
  for (const line of lines) {
    const m = /^\s*(crabshell@([^\s]+))\s+installed\b(?:[^\r\n]*?\b(\d+\.\d+\.\d+))?/i.exec(line);
    if (m) matches.push({ id: m[1], marketplace: m[2], version: m[3] || '', sourceType: m[2] === 'local-marketplace' ? 'local' : 'git', sourcePath: '' });
  }
  const filtered = filterByMarketplace(matches);
  // Prefer native git/crabshell-repo over local-marketplace when both appear.
  return filtered.find(x => x.marketplace !== 'local-marketplace') || filtered[0] || null;
}

function cliErrorText(res) {
  if (!res || typeof res !== 'object') return '';
  return `${res.stderr || ''}\n${res.stdout || ''}`;
}

function isUnsupportedCliFlagError(res, flag) {
  if (!res || res.error || res.status === 0 || res.status === null || res.status === undefined) return false;
  const text = cliErrorText(res);
  if (!text.trim()) return false;
  const matchesUnsupported = /\b(?:unexpected argument|unrecognized (?:option|flag|argument)|unknown (?:flag|option|argument)|unsupported (?:flag|option|argument)|(?:flag|option|argument)\s+unsupported|flag provided but not defined|not recognized)\b|--[a-z0-9-]+\s+unsupported\b/i.test(text);
  if (!matchesUnsupported) return false;
  if (flag) {
    const mentionedFlags = text.match(/--[a-z0-9-]+/gi);
    if (mentionedFlags && mentionedFlags.length > 0) {
      return mentionedFlags.some(f => f.toLowerCase() === String(flag).toLowerCase());
    }
  }
  return true;
}

function isUnsupportedMarketplaceListError(res) {
  if (!res || res.error || res.status === 0 || res.status === null || res.status === undefined) return false;
  const text = cliErrorText(res);
  if (!text.trim()) return false;
  return /\b(?:unrecognized (?:subcommand|command)|unknown (?:subcommand|command)|invalid (?:subcommand|command)|no such (?:subcommand|command)|unexpected argument|not recognized|unsupported (?:subcommand|command|flag|option)|(?:marketplace|list|subcommand|command)\s+unsupported)\b/i.test(text);
}

function parseMarketplaceNames(stdout) {
  const raw = String(stdout || '').trim();
  if (!raw) return null;
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed.marketplaces) ? parsed.marketplaces : null);
      if (!list) return null;
      const names = [];
      for (const item of list) {
        const name = typeof item === 'string'
          ? item.trim()
          : (item && typeof (item.name || item.marketplaceName) === 'string' ? (item.name || item.marketplaceName).trim() : '');
        if (name && !names.includes(name)) names.push(name);
      }
      return names;
    } catch {
      return null;
    }
  }
  const lines = raw.split(/\r?\n/);
  let sawHeader = false;
  const names = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^MARKETPLACE(?:\s+|$)/i.test(trimmed)) {
      sawHeader = true;
      continue;
    }
    if (!sawHeader) continue;
    if (/^[-=]+$/.test(trimmed)) continue;
    const token = trimmed.split(/\s+/)[0];
    if (token && !names.includes(token)) names.push(token);
  }
  return sawHeader ? names : null;
}

function selectPreferredCodexPlugin(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return null;
  return matches.find(x => x.sourceType === 'git')
    || matches.find(x => x.marketplace !== 'local-marketplace')
    || matches[0]
    || null;
}

function buildCodexOpts(options = {}) {
  const home = path.resolve(options.home || os.homedir());
  const codexHome = options.codexHome ? path.resolve(options.codexHome) : path.join(home, '.codex');
  const env = { ...(options.env || process.env), CODEX_HOME: codexHome };
  return { home, codexHome, env, codexBin: options.codexBin, timeout: options.timeout || CLI_TIMEOUT_MS };
}

// Scoped query avoids bare `codex plugin list --json` hitting remote `openai-curated` (~45s ETIMEDOUT).
// Falls back to `codex plugin list --json` ONLY when `marketplace list` or `--marketplace` is unsupported.
function listInstalledCodexPlugins(codexOpts, options = {}) {
  if (options.marketplace) {
    const scoped = runCodex(['plugin', 'list', '--marketplace', options.marketplace, '--json'], codexOpts);
    if (scoped.error && scoped.error.code === 'ENOENT') return { ok: false, cliMissing: true, res: scoped };
    if (!scoped.error && scoped.status === 0) {
      return { ok: true, cliMissing: false, installed: parseInstalledCodexPlugin(scoped.stdout, options.marketplace), res: scoped };
    }
    if (!isUnsupportedCliFlagError(scoped, '--marketplace')) {
      return { ok: false, cliMissing: false, res: scoped };
    }
    const fallback = runCodex(['plugin', 'list', '--json'], codexOpts);
    if (fallback.error && fallback.error.code === 'ENOENT') return { ok: false, cliMissing: true, res: fallback };
    if (fallback.error || fallback.status !== 0) return { ok: false, cliMissing: false, res: fallback };
    return { ok: true, cliMissing: false, installed: parseInstalledCodexPlugin(fallback.stdout, options.marketplace), res: fallback };
  }

  const mktRes = runCodex(['plugin', 'marketplace', 'list'], codexOpts);
  if (mktRes.error && mktRes.error.code === 'ENOENT') return { ok: false, cliMissing: true, res: mktRes };
  if (mktRes.error || mktRes.status !== 0) {
    if (!isUnsupportedMarketplaceListError(mktRes)) {
      return { ok: false, cliMissing: false, res: mktRes };
    }
  } else {
    const allNames = parseMarketplaceNames(mktRes.stdout);
    if (allNames !== null) {
      const nonOpenAi = allNames.filter(name => !/^openai-/i.test(name));
      if (nonOpenAi.length === 0) {
        return { ok: true, cliMissing: false, installed: null, res: mktRes };
      }
      const ordered = [
        ...nonOpenAi.filter(n => n === 'crabshell-repo'),
        ...nonOpenAi.filter(n => n !== 'crabshell-repo' && n !== 'local-marketplace'),
        ...nonOpenAi.filter(n => n === 'local-marketplace'),
      ];
      const matches = [];
      let anySucceeded = false;
      let firstFailedRes = null;
      let sawUnsupportedFlag = false;
      for (const name of ordered) {
        const res = runCodex(['plugin', 'list', '--marketplace', name, '--json'], codexOpts);
        if (res.error && res.error.code === 'ENOENT') return { ok: false, cliMissing: true, res };
        if (res.error || res.status !== 0) {
          if (!firstFailedRes) firstFailedRes = res;
          if (isUnsupportedCliFlagError(res, '--marketplace')) sawUnsupportedFlag = true;
          continue;
        }
        anySucceeded = true;
        const entry = parseInstalledCodexPlugin(res.stdout, name);
        if (entry) matches.push(entry);
      }
      if (anySucceeded) {
        const selected = selectPreferredCodexPlugin(matches);
        if (selected) return { ok: true, cliMissing: false, installed: selected };
        if (firstFailedRes) return { ok: false, cliMissing: false, res: firstFailedRes };
        return { ok: true, cliMissing: false, installed: null };
      }
      if (!sawUnsupportedFlag) {
        return { ok: false, cliMissing: false, res: firstFailedRes };
      }
    }
  }

  const listed = runCodex(['plugin', 'list', '--json'], codexOpts);
  if (listed.error && listed.error.code === 'ENOENT') return { ok: false, cliMissing: true, res: listed };
  if (listed.error || listed.status !== 0) return { ok: false, cliMissing: false, res: listed };
  return { ok: true, cliMissing: false, installed: parseInstalledCodexPlugin(listed.stdout), res: listed };
}

function shortErr(res, fallback, maxLen = 300) {
  const text = (res && (res.stderr || (res.error && res.error.message) || res.stdout)) || fallback;
  return oneLine(text, maxLen);
}

function isCrabshellPluginRootPath(candidateRoot) {
  const base = path.basename(candidateRoot);
  if (/^(?:crabshell|memory-keeper-plugin)$/i.test(base)) return true;
  const parentBase = path.basename(path.dirname(candidateRoot));
  const isVersionDir = Boolean(parseSemver(base)) || /^[0-9a-f]{7,40}$/i.test(base) || /^local$/i.test(base);
  if (isVersionDir && /^crabshell$/i.test(parentBase)) return true;
  return false;
}

// Keep a name here only while upgrades from a version that installed it are supported.
const RETIRED_SKILLS = ['regressing'];

// Only unlink the exact old skill in a verified plugin. A plausible folder name
// alone is insufficient for deletion, even for a broken link or a forced update.
function retireSkillLinks(pluginRoot, destination, folder, dryRun = false) {
  const removed = [];
  for (const name of RETIRED_SKILLS) {
    if (fs.existsSync(path.join(pluginRoot, folder, name))) continue;
    const link = path.join(destination, name);
    if (!isCrabshellSkillLink(link, { requireManifest: true, folder })) continue;
    if (!dryRun) fs.unlinkSync(link);
    removed.push(name);
  }
  return removed;
}

function isCrabshellSkillLink(linkPath, { requireManifest = false, folder } = {}) {
  let rawTarget;
  try {
    rawTarget = fs.readlinkSync(linkPath);
  } catch {
    return false;
  }
  const resolved = path.resolve(path.dirname(linkPath), rawTarget);
  if (folder && (path.basename(path.dirname(resolved)) !== folder || path.basename(resolved) !== path.basename(linkPath))) return false;
  const candidateRoot = path.resolve(resolved, '..', '..');
  let sawManifest = false;
  for (const relPath of PLUGIN_MANIFEST_REL_PATHS) {
    const manifestPath = path.join(candidateRoot, ...relPath.split('/'));
    if (!fs.existsSync(manifestPath)) continue;
    sawManifest = true;
    const manifest = readJsonOrDefault(manifestPath, null);
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || manifest.name !== PLUGIN_NAME) {
      return false;
    }
  }
  if (sawManifest || requireManifest) return sawManifest;
  if (!/^codex-skills$/i.test(path.basename(path.dirname(resolved)))) return false;
  return isCrabshellPluginRootPath(candidateRoot);
}

function readLinkTargetVersion(linkPath, levelsUp = 0) {
  try {
    const st = fs.lstatSync(linkPath);
    if (!st.isSymbolicLink()) return '';
    const rawTarget = fs.readlinkSync(linkPath);
    const resolved = path.resolve(path.dirname(linkPath), rawTarget);
    if (!fs.existsSync(resolved)) return '';
    let rootDir = resolved;
    for (let i = 0; i < levelsUp; i++) rootDir = path.resolve(rootDir, '..');
    return readPluginVersion(rootDir);
  } catch {
    return '';
  }
}

function safeReplaceJunction(target, linkPath, dryRun) {
  let stat = null;
  try { stat = fs.lstatSync(linkPath); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  if (stat && !stat.isSymbolicLink()) return false;
  let prevTarget = null;
  if (stat) {
    let realTarget = null;
    let realLink = null;
    try { realTarget = fs.realpathSync(target); } catch {}
    try { realLink = fs.realpathSync(linkPath); } catch {}
    if (realTarget && realLink && normPath(realTarget) === normPath(realLink)) return false;
    if (!dryRun) {
      prevTarget = fs.readlinkSync(linkPath);
      fs.rmSync(linkPath, { force: true, recursive: false });
    }
  }
  if (!dryRun) {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    try {
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      fs.symlinkSync(target, linkPath, linkType);
    } catch (err) {
      if (prevTarget !== null) {
        try { fs.symlinkSync(prevTarget, linkPath, linkType); } catch {}
      }
      throw err;
    }
  }
  return true;
}

// Refresh existing install-codex junctions (~/.agents/plugins/plugins/crabshell and
// ~/.codex/skills/*) only when the user already has those links (never overwrites non-links
// or unrelated third-party skill symlinks).
function refreshExistingCodexLinks(pluginRoot, home, dryRun, options = {}) {
  const force = Boolean(options.force);
  const skipBridge = Boolean(options.skipBridge);
  const targetVersion = options.targetVersion || readPluginVersion(pluginRoot);
  const updated = [];
  if (!skipBridge) {
    const bridgeLink = path.join(home, '.agents', 'plugins', 'plugins', PLUGIN_NAME);
    try {
      const st = fs.lstatSync(bridgeLink);
      if (st.isSymbolicLink()) {
        const existingVer = readLinkTargetVersion(bridgeLink, 0);
        const bridgeCmp = (!force && targetVersion && existingVer) ? compareSemver(existingVer, targetVersion) : null;
        const newerBridge = bridgeCmp !== null && bridgeCmp > 0;
        if (!newerBridge && safeReplaceJunction(pluginRoot, bridgeLink, dryRun)) {
          updated.push('local-marketplace-link');
        }
      }
    } catch {}
  }

  const skillsSource = path.join(pluginRoot, 'codex-skills');
  const skillsDest = path.join(home, '.codex', 'skills');
  if (fs.existsSync(skillsSource) && fs.existsSync(skillsDest)) {
    let hasCrabshellSkillLink = false;
    let existingNewerSkills = false;
    for (const entry of fs.readdirSync(skillsDest, { withFileTypes: true })) {
      const full = path.join(skillsDest, entry.name);
      try {
        const st = fs.lstatSync(full);
        if (!st.isSymbolicLink()) continue;
        if (!isCrabshellSkillLink(full)) continue;
        hasCrabshellSkillLink = true;
        if (!force && targetVersion) {
          const existingVer = readLinkTargetVersion(full, 2);
          const cmp = existingVer ? compareSemver(existingVer, targetVersion) : null;
          if (cmp !== null && cmp > 0) existingNewerSkills = true;
        }
      } catch {}
    }
    if (hasCrabshellSkillLink && !existingNewerSkills) {
      for (const item of fs.readdirSync(skillsSource, { withFileTypes: true })) {
        if (!item.isDirectory()) continue;
        const destLink = path.join(skillsDest, item.name);
        try {
          const st = fs.lstatSync(destLink);
          if (!st.isSymbolicLink() || !isCrabshellSkillLink(destLink)) continue;
        } catch (err) {
          if (err.code !== 'ENOENT') continue;
        }
        if (safeReplaceJunction(path.join(skillsSource, item.name), destLink, dryRun)) {
          updated.push(`skill:${item.name}`);
        }
      for (const name of retireSkillLinks(pluginRoot, skillsDest, 'codex-skills', dryRun)) {
        updated.push(`removed-skill:${name}`);
      }
    }
    }
  }
  return updated;
}

function syncCodex(options = {}) {
  const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
  const consistency = checkPluginManifestConsistency(pluginRoot);
  if (!consistency.ok) {
    return { status: 'error', reason: consistency.reason };
  }
  const codexManifestPath = path.join(pluginRoot, '.codex-plugin', 'plugin.json');
  let codexManifestVersion = '';
  if (fs.existsSync(codexManifestPath)) {
    const cm = readValidJsonObject(codexManifestPath);
    if (!cm.ok || typeof cm.data.version !== 'string' || !cm.data.version.trim()) {
      return {
        status: 'error',
        reason: oneLine(`invalid .codex-plugin/plugin.json: ${cm.ok ? 'missing non-empty string version' : cm.reason}`, 300),
      };
    }
    codexManifestVersion = cm.data.version.trim();
  }
  const manifestVersion = codexManifestVersion || consistency.version;
  const requestedVersion = typeof options.version === 'string' ? options.version.trim() : '';
  if (requestedVersion && manifestVersion && requestedVersion !== manifestVersion) {
    return {
      status: 'error',
      reason: `codex manifest version (${manifestVersion}) differs from requested version (${requestedVersion})`,
    };
  }
  const targetVersion = requestedVersion || manifestVersion;
  const { home, codexHome, env, codexBin, timeout } = buildCodexOpts(options);
  const codexOpts = { env, codexBin, timeout };

  const listed = listInstalledCodexPlugins(codexOpts);
  if (listed.cliMissing) return { status: 'cli-missing' };
  if (!listed.ok) {
    return { status: 'error', reason: shortErr(listed.res, 'codex plugin list --json failed') };
  }

  const installed = listed.installed;
  if (installed && installed.version && !options.force) {
    const cmp = compareSemver(installed.version, targetVersion);
    if (cmp !== null && cmp > 0) {
      return {
        status: 'skipped-newer',
        pluginId: installed.id,
        version: installed.version,
        reason: `installed v${installed.version} is newer than source v${targetVersion}`,
      };
    }
  }

  // Dry-run link plan first; never mutate junctions before native upgrade + verification succeed
  // (except local-marketplace bridge link, which must point at pluginRoot before remove+add and rolls back on failure).
  const linkOpts = { force: options.force, targetVersion };
  const plannedLinks = options.skipLinks ? [] : refreshExistingCodexLinks(pluginRoot, home, true, linkOpts);

  const removed = removedHosts(options.home).codex;
  if (!installed && !options.installMissing && !removed) {
    if (plannedLinks.length > 0) {
      const linksUpdated = options.dryRun
        ? plannedLinks
        : refreshExistingCodexLinks(pluginRoot, home, false, linkOpts);
      return { status: options.dryRun ? 'would-update' : 'updated', mode: 'links-only', to: targetVersion, linksUpdated };
    }
    if (!options.force && targetVersion) {
      const bridgeLink = path.join(home, '.agents', 'plugins', 'plugins', PLUGIN_NAME);
      const bridgeVer = readLinkTargetVersion(bridgeLink, 0);
      const bridgeCmp = bridgeVer ? compareSemver(bridgeVer, targetVersion) : null;
      if (bridgeCmp !== null && bridgeCmp > 0) {
        return {
          status: 'skipped-newer',
          mode: 'links-only',
          version: bridgeVer,
          reason: `installed v${bridgeVer} is newer than source v${targetVersion}`,
        };
      }
    }
    return { status: 'not-installed' };
  }

  const pluginId = installed ? installed.id : `${PLUGIN_NAME}@crabshell-repo`;
  const marketplace = installed ? installed.marketplace : 'crabshell-repo';
  const isLocal = installed ? (installed.sourceType === 'local' || marketplace === 'local-marketplace') : false;
  const cacheBase = path.join(codexHome, 'plugins', 'cache', marketplace, PLUGIN_NAME);
  let extraCacheVersions = [];
  try {
    if (fs.existsSync(cacheBase)) {
      extraCacheVersions = fs.readdirSync(cacheBase).filter(name => name !== targetVersion);
    }
  } catch {}
  const alreadyLatest = Boolean(
    installed && installed.version === targetVersion && extraCacheVersions.length === 0 && !options.force
  );
  // A plugin added from the marketplace does not read the links: only they are refreshed, since
  // removing and adding the same version could end the user's hook approval for nothing (D247).
  if (alreadyLatest && (!isLocal || plannedLinks.length === 0)) {
    if (!options.dryRun) clearRemoved(options.home, 'codex');
    const linksUpdated = options.dryRun || plannedLinks.length === 0
      ? plannedLinks
      : refreshExistingCodexLinks(pluginRoot, home, false, linkOpts);
    return { status: 'up-to-date', pluginId, version: installed.version, linksUpdated };
  }

  const from = installed ? installed.version : (removed && removed.version) || null;
  if (options.dryRun) {
    return { status: 'would-update', pluginId, from, to: targetVersion, linksUpdated: plannedLinks };
  }

  // For remote Git marketplaces, upgrade + manifest validation MUST succeed before removing the working install.
  if (!isLocal) {
    const upg = runCodex(['plugin', 'marketplace', 'upgrade', marketplace], codexOpts);
    if (upg.error || upg.status !== 0) {
      return {
        status: 'error',
        pluginId,
        reason: `codex marketplace upgrade failed (existing install kept): ${shortErr(upg, 'upgrade failed')}`,
      };
    }
    if (installed && installed.sourcePath) {
      const mktManifestPath = path.join(installed.sourcePath, '.codex-plugin', 'plugin.json');
      const mktCheck = readValidJsonObject(mktManifestPath);
      if (!mktCheck.ok) {
        return {
          status: 'error',
          pluginId,
          from: installed.version,
          to: installed.version,
          reason: oneLine(`codex marketplace manifest invalid (${mktCheck.reason}); existing install kept`, 300),
        };
      }
      if (mktCheck.data.name !== PLUGIN_NAME) {
        return {
          status: 'error',
          pluginId,
          from: installed.version,
          to: installed.version,
          reason: oneLine(`codex marketplace manifest name mismatch (${mktCheck.data.name || 'missing'}); existing install kept`, 300),
        };
      }
      const mktVer = typeof mktCheck.data.version === 'string' ? mktCheck.data.version.trim() : '';
      if (!mktVer) {
        return {
          status: 'error',
          pluginId,
          from: installed.version,
          to: installed.version,
          reason: 'codex marketplace manifest missing non-empty string version; existing install kept',
        };
      }
      const mktCmp = compareSemver(mktVer, targetVersion);
      if (mktCmp === null) {
        return {
          status: 'error',
          pluginId,
          from: installed.version,
          to: installed.version,
          reason: oneLine(`codex marketplace manifest version (${mktVer}) is not valid semver for target v${targetVersion}; existing install kept`, 300),
        };
      }
      if (mktCmp < 0) {
        return {
          status: 'error',
          pluginId,
          from: installed.version,
          to: installed.version,
          reason: `codex marketplace still at v${mktVer} (target v${targetVersion} not published yet)`,
        };
      }
    }
  }

  // For local-marketplace, Codex reads the plugin from ~/.agents/plugins/plugins/crabshell during add.
  // Pre-refresh ONLY that bridge junction and roll it back if remove/add/verify fails.
  const bridgeLink = path.join(home, '.agents', 'plugins', 'plugins', PLUGIN_NAME);
  let prevBridgeTarget = null;
  let bridgePreUpdated = false;
  if (isLocal && !options.skipLinks) {
    let bridgeStat;
    try {
      bridgeStat = fs.lstatSync(bridgeLink);
    } catch (err) {
      return {
        status: 'error',
        pluginId,
        reason: oneLine(`local-marketplace bridge link missing or not a symlink (existing install kept): ${err.message}`, 300),
      };
    }
    if (!bridgeStat.isSymbolicLink()) {
      return {
        status: 'error',
        pluginId,
        reason: oneLine(`local-marketplace bridge link missing or not a symlink (existing install kept): ${bridgeLink}`, 300),
      };
    }
    const existingVer = readLinkTargetVersion(bridgeLink, 0);
    const bridgeCmp = (!options.force && targetVersion && existingVer) ? compareSemver(existingVer, targetVersion) : null;
    const newerBridge = bridgeCmp !== null && bridgeCmp > 0;
    if (!options.force && newerBridge) {
      return {
        status: 'skipped-newer',
        pluginId,
        version: existingVer,
        reason: `local-marketplace bridge link points to v${existingVer} which is newer than source v${targetVersion}`,
      };
    }
    try {
      const savedTarget = fs.readlinkSync(bridgeLink);
      if (safeReplaceJunction(pluginRoot, bridgeLink, false)) {
        prevBridgeTarget = savedTarget;
        bridgePreUpdated = true;
      }
    } catch (err) {
      return {
        status: 'error',
        pluginId,
        reason: oneLine(`local-marketplace bridge pre-refresh failed (existing install kept): ${err.message}`, 300),
      };
    }
  }

  const restoreBridge = () => {
    if (!bridgePreUpdated || !prevBridgeTarget) {
      return { restored: false, detail: 'bridge was not modified' };
    }
    try {
      let st = null;
      try { st = fs.lstatSync(bridgeLink); } catch (err) {
        if (err.code !== 'ENOENT') {
          return { restored: false, detail: oneLine(`lstat failed: ${err.message}`, 160) };
        }
      }
      if (st && st.isSymbolicLink()) fs.rmSync(bridgeLink, { force: true, recursive: false });
      else if (st) return { restored: false, detail: 'bridge path is no longer a symlink' };
      fs.symlinkSync(prevBridgeTarget, bridgeLink, process.platform === 'win32' ? 'junction' : 'dir');
      return { restored: true, detail: 'previous bridge link restored' };
    } catch (err) {
      return { restored: false, detail: oneLine(err.message || 'restore symlink failed', 160) };
    }
  };
  const bridgeRollbackSuffix = () => {
    if (!bridgePreUpdated) return '';
    const rb = restoreBridge();
    return rb.restored
      ? '; bridge rollback succeeded (previous bridge link restored)'
      : `; bridge rollback failed (${rb.detail})`;
  };

  if (installed) {
    // Not for a local marketplace: put back without its entry, it would come from the repository instead.
    if (!isLocal) noteRemoved(options.home, 'codex', installed.version);
    const rm = runCodex(['plugin', 'remove', pluginId], codexOpts);
    if (rm.error || rm.status !== 0) {
      const rbNote = bridgeRollbackSuffix();
      return { status: 'error', pluginId, reason: oneLine(`codex plugin remove failed: ${shortErr(rm, 'remove failed', 200)}${rbNote}`, 360) };
    }
  }

  const add = runCodex(['plugin', 'add', pluginId], codexOpts);
  if (add.error || add.status !== 0) {
    const rbNote = bridgeRollbackSuffix();
    return { status: 'error', pluginId, reason: oneLine(`codex plugin add failed: ${shortErr(add, 'add failed', 200)}${rbNote}`, 360) };
  }

  const verify = listInstalledCodexPlugins(codexOpts, { marketplace });
  if (!verify.ok) {
    const rbNote = bridgeRollbackSuffix();
    return {
      status: 'error',
      pluginId,
      reason: oneLine(`codex verify list failed after add: ${shortErr(verify.res, 'verify list failed', 200)}${rbNote}`, 360),
    };
  }
  const after = verify.installed;
  if (!after || after.id !== pluginId || after.marketplace !== marketplace) {
    const rbNote = bridgeRollbackSuffix();
    return {
      status: 'error',
      pluginId,
      reason: oneLine(
        !after
          ? `crabshell not listed after codex plugin add${rbNote}`
          : `codex listed ${after.id} (marketplace ${after.marketplace}) instead of expected ${pluginId}${rbNote}`,
        360
      ),
    };
  }
  const afterCmp = compareSemver(after.version, targetVersion);
  const versionOk = Boolean(after.version) && (after.version === targetVersion || (afterCmp !== null && afterCmp >= 0));
  if (!versionOk) {
    const rbNote = bridgeRollbackSuffix();
    return {
      status: 'error',
      pluginId: after.id,
      from: installed ? installed.version : null,
      to: after.version || null,
      reason: oneLine(
        (!after.version
          ? 'codex plugin version missing after add'
          : `codex installed v${after.version} instead of target v${targetVersion} (marketplace may not have v${targetVersion} yet)`) + rbNote,
        360
      ),
    };
  }

  const remainingLinks = options.skipLinks
    ? []
    : refreshExistingCodexLinks(pluginRoot, home, false, { ...linkOpts, skipBridge: bridgePreUpdated });
  const linksUpdated = bridgePreUpdated ? ['local-marketplace-link', ...remainingLinks] : remainingLinks;
  clearRemoved(options.home, 'codex');
  return {
    status: 'updated',
    pluginId: after.id,
    from,
    to: after.version,
    linksUpdated,
  };
}

// ---- Orchestrated run ----

function runHostSync(options = {}) {
  const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
  const version = options.version || readPluginVersion(pluginRoot);
  const home = path.resolve(options.home || os.homedir());
  const sourceHost = options.sourceHost || '';

  const execute = () => {
    if (options.background) {
      const recheck = shouldAutoSync({
        pluginRoot,
        version,
        home,
        env: options.env,
        allowDev: options.allowDev,
        force: options.force,
        host: sourceHost,
        fromBackgroundWorker: true,
        skipLockCheck: !options.dryRun,
      });
      if (!recheck.run) {
        return { skipped: true, reason: recheck.reason };
      }
    }

    const results = {};
    if (sourceHost === 'agy' && !options.force) {
      results.agy = { status: 'skipped-source' };
    } else {
      results.agy = syncAgy({ ...options, pluginRoot, version, home });
    }
    if (sourceHost === 'codex' && !options.force) {
      results.codex = { status: 'skipped-source' };
    } else {
      results.codex = syncCodex({ ...options, pluginRoot, version, home });
    }

    // H044: wherever Codex has Crabshell, also when the sync started from Codex or its upgrade failed.
    const inCodex = sourceHost === 'codex' || Boolean(results.codex.pluginId) || results.codex.mode === 'links-only';
    let codexOutputLimit = inCodex
      ? ensureOutputLimit(buildCodexOpts({ ...options, home }).codexHome, { dryRun: options.dryRun })
      : null;

    if (options.dryRun) {
      return {
        lastAttemptVersion: version,
        lastAttemptRoot: pluginRoot,
        attemptedRoots: [pluginRoot],
        sourceHost: sourceHost || 'cli',
        at: new Date().toISOString(),
        status: 'dry-run',
        noticePending: false,
        results,
        codexOutputLimit,
      };
    }

    const thisRunStatuses = Object.values(results).map(r => r && r.status);
    const thisRunHasError = thisRunStatuses.includes('error');
    const thisRunHasUpdated = thisRunStatuses.includes('updated');

    const stateFile = hostSyncStatePath(home);
    return withStateLock(stateFile, () => {
      const prevRaw = readJsonOrDefault(stateFile, null);
      const prev = prevRaw && typeof prevRaw === 'object' && !Array.isArray(prevRaw) ? prevRaw : {};
      const sameVer = prev.lastAttemptVersion === version;
      const prevRoots = sameVer
        ? (Array.isArray(prev.attemptedRoots) ? prev.attemptedRoots : (prev.lastAttemptRoot ? [prev.lastAttemptRoot] : []))
        : [];
      const attemptedRoots = [...prevRoots];
      if (!attemptedRoots.some(r => normPath(r) === normPath(pluginRoot))) {
        attemptedRoots.push(pluginRoot);
      }

      const mergedResults = { ...results };
      if (sameVer && prev.results && typeof prev.results === 'object') {
        for (const host of ['agy', 'codex']) {
          if (
            mergedResults[host] && mergedResults[host].status === 'skipped-source'
            && prev.results[host] && prev.results[host].status && prev.results[host].status !== 'skipped-source'
          ) {
            mergedResults[host] = prev.results[host];
          }
        }
      }

      const mergedStatuses = Object.values(mergedResults).map(r => r && r.status);
      const mergedHasError = mergedStatuses.includes('error');
      const mergedHasUpdated = mergedStatuses.includes('updated');
      const overall = mergedHasError ? (mergedHasUpdated ? 'partial' : 'error') : 'ok';

      const limitAdded = Boolean(codexOutputLimit && codexOutputLimit.status === 'added');
      const thisRunNotice = Boolean(options.background && (thisRunHasUpdated || thisRunHasError || limitAdded));
      const keepPrevNotice = Boolean(sameVer && options.background && prev.noticePending);
      // Not shown yet: the next copy's run finds the key there and would replace "added" with "kept".
      if (keepPrevNotice && !limitAdded && prev.codexOutputLimit && prev.codexOutputLimit.status === 'added') {
        codexOutputLimit = prev.codexOutputLimit;
      }
      const noticePending = thisRunNotice || keepPrevNotice;

      let noticeResults = null;
      if (noticePending) {
        noticeResults = { ...results };
        if (keepPrevNotice) {
          const prevNotice = (prev.noticeResults && typeof prev.noticeResults === 'object' && !Array.isArray(prev.noticeResults))
            ? prev.noticeResults
            : (prev.results && typeof prev.results === 'object' ? prev.results : null);
          if (prevNotice) {
            for (const host of ['agy', 'codex']) {
              if (
                noticeResults[host] && noticeResults[host].status === 'skipped-source'
                && prevNotice[host] && prevNotice[host].status && prevNotice[host].status !== 'skipped-source'
              ) {
                noticeResults[host] = prevNotice[host];
              }
            }
          }
        }
      }

      const record = {
        lastAttemptVersion: version,
        lastAttemptRoot: pluginRoot,
        attemptedRoots,
        sourceHost: sourceHost || 'cli',
        at: new Date().toISOString(),
        status: overall,
        noticePending,
        noticeResults,
        results: mergedResults,
        codexOutputLimit,
      };
      writeJson(stateFile, record);
      return record;
    });
  };

  if (options.dryRun) return execute();
  return withSyncRunLock(home, execute, { staleMs: options.staleMs });
}

module.exports = {
  PLUGIN_NAME,
  CODEX_APPROVAL_NOTE,
  DEFAULT_PLUGIN_ROOT,
  PLUGIN_MANIFEST_REL_PATHS,
  globalDir,
  globalConfigPath,
  hostSyncStatePath,
  hostSyncLockPath,
  removedHosts,
  readAutoSyncConfig,
  setAutoSyncEnabled,
  readSyncState,
  writeSyncState,
  readPluginVersion,
  checkPluginManifestConsistency,
  compareSemver,
  readValidJsonObject,
  isSameOrSubpath,
  isInstalledPluginCache,
  withSyncRunLock,
  shouldAutoSync,
  formatSyncNotice,
  consumeHostSyncNotice,
  maybeStartHostSync,
  backupAgyDir,
  cleanupAgyBackup,
  restoreAgyInstall,
  parseMarketplaceNames,
  isUnsupportedCliFlagError,
  isUnsupportedMarketplaceListError,
  buildCodexOpts,
  listInstalledCodexPlugins,
  parseInstalledCodexPlugin,
  isCrabshellSkillLink,
  retireSkillLinks,
  RETIRED_SKILLS,
  readLinkTargetVersion,
  safeReplaceJunction,
  refreshExistingCodexLinks,
  syncAgy,
  syncCodex,
  runHostSync,
};
