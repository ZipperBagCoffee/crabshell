'use strict';

// D227: Cross-host plugin auto-upgrade core (Claude Code <-> Codex / agy).
// When global config (~/.crabshell/config.json) has autoSyncHosts: true, the first
// SessionStart of a newly installed plugin version (excluding .git dev checkouts)
// launches scripts/sync-hosts.js in a detached background process to upgrade other
// installed hosts (agy hooks + skills, Codex native marketplace hooks + skills and
// any existing install-codex junctions) once per version, then shows a one-line
// summary on the next startup. Never modifies ~/.claude/plugins/cache/.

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

const PLUGIN_NAME = 'crabshell';
const DEFAULT_PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const GLOBAL_CONFIG_FILE = 'config.json';
const SYNC_STATE_FILE = 'host-sync-state.json';
const SYNC_LOCK_FILE = 'host-sync.running.lock';
const CLI_TIMEOUT_MS = 45000;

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
  const candidates = [
    path.join(pluginRoot, '.claude-plugin', 'plugin.json'),
    path.join(pluginRoot, '.codex-plugin', 'plugin.json'),
    path.join(pluginRoot, '.antigravity-plugin', 'plugin.json'),
  ];
  for (const file of candidates) {
    const parsed = readJsonOrDefault(file, null);
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  }
  return '';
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

function isInstalledPluginCache(pluginRoot = DEFAULT_PLUGIN_ROOT, { home = os.homedir(), env = process.env } = {}) {
  try {
    const resolved = path.resolve(pluginRoot || DEFAULT_PLUGIN_ROOT);
    if (
      fs.existsSync(path.join(resolved, '.codex-marketplace-install.json'))
      || fs.existsSync(path.join(resolved, '.in_use'))
    ) {
      return true;
    }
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

function isDevCheckout(pluginRoot = DEFAULT_PLUGIN_ROOT, options = {}) {
  try {
    const resolved = path.resolve(pluginRoot || DEFAULT_PLUGIN_ROOT);
    if (!fs.existsSync(path.join(resolved, '.git'))) return false;
    return !isInstalledPluginCache(resolved, options);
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
  if (!options.allowDev && isDevCheckout(pluginRoot, { home, env })) {
    return { run: false, reason: 'dev-checkout' };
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
  if (!options.force && state.lastAttemptVersion === version) {
    const attemptedRoots = Array.isArray(state.attemptedRoots)
      ? state.attemptedRoots
      : (state.lastAttemptRoot ? [state.lastAttemptRoot] : []);
    if (attemptedRoots.some(r => normPath(r) === normPath(pluginRoot))) {
      return { run: false, reason: 'already-synced' };
    }
    const targets = ['agy', 'codex'].filter(h => h !== options.host);
    const prevResults = state.results && typeof state.results === 'object' ? state.results : {};
    if (targets.length > 0 && targets.every(h => prevResults[h] && prevResults[h].status && prevResults[h].status !== 'skipped-source')) {
      return { run: false, reason: 'already-synced' };
    }
  }
  const existingLock = readJsonOrDefault(hostSyncLockPath(home), null);
  if (lockActive(existingLock)) return { run: false, reason: 'lock-busy' };
  return { run: true, version, pluginRoot, home };
}

function formatSyncNotice(state) {
  if (!state || !state.noticePending || !state.lastAttemptVersion) return '';
  const results = state.results || {};
  const parts = [];
  for (const host of ['agy', 'codex']) {
    const r = results[host];
    if (!r || r.status === 'skipped-source' || r.status === 'not-installed' || r.status === 'cli-missing' || r.status === 'skipped-newer') continue;
    if (r.status === 'updated') parts.push(`${host}=updated(${oneLine(r.to || state.lastAttemptVersion, 40)})`);
    else if (r.status === 'up-to-date') parts.push(`${host}=up-to-date`);
    else if (r.status === 'error') parts.push(`${host}=failed(${oneLine(r.reason || 'error', 80)})`);
  }
  if (parts.length === 0) return '';
  const trustHint = results.codex && results.codex.status === 'updated'
    ? ' Start a new Codex session if Codex asks to trust updated hooks.'
    : '';
  return oneLine(`[CRABSHELL] Auto-synced hosts for v${state.lastAttemptVersion}: ${parts.join(', ')}.${trustHint}`);
}

// Consumes any one-time completion/failure notice from the previous background sync.
// Skipped for dev checkouts unless an explicit home is passed (keeps repo tests isolated).
function consumeHostSyncNotice(options = {}) {
  try {
    const env = options.env || process.env;
    if (env.CRABSHELL_BACKGROUND === '1' || env.CRABSHELL_NO_AUTO_SYNC === '1') return '';
    const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
    const home = options.home || os.homedir();
    if (!options.home && !options.allowDev && isDevCheckout(pluginRoot, { home, env })) return '';
    const file = hostSyncStatePath(home);
    if (!fs.existsSync(file)) return '';
    return withStateLock(file, () => {
      const state = readJsonOrDefault(file, null);
      if (!state || typeof state !== 'object' || Array.isArray(state) || !state.noticePending) return '';
      const line = formatSyncNotice(state);
      writeJson(file, { ...state, noticePending: false });
      return line;
    });
  } catch {
    return '';
  }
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
    const child = spawn(execPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...(options.env || process.env), CRABSHELL_BACKGROUND: '1' },
    });
    child.on('error', () => {});
    child.unref();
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
  const targetVersion = options.version || readPluginVersion(pluginRoot) || manifestCheck.data.version.trim();

  const listed = execAgy(['plugin', 'list', '--json'], options);
  if (listed.missing) return { status: 'cli-missing' };
  if (listed.error || listed.status !== 0) {
    return { status: 'error', reason: oneLine(listed.stderr || listed.stdout || (listed.error && listed.error.message) || 'agy plugin list failed', 300) };
  }
  let entries;
  try { entries = JSON.parse(listed.stdout || '[]'); }
  catch (err) { return { status: 'error', reason: oneLine(`invalid agy list json: ${err.message}`, 300) }; }
  const current = Array.isArray(entries) ? entries.find(p => p && p.name === PLUGIN_NAME) : null;
  if (!current && !options.installMissing) return { status: 'not-installed' };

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
    return { status: 'up-to-date', version: current.version };
  }
  if (current && current.path && isSameOrSubpath(pluginRoot, current.path)) {
    return {
      status: 'error',
      reason: 'cannot reinstall agy from its own installed directory (uninstall would delete source)',
    };
  }
  if (options.dryRun) {
    return { status: 'would-update', from: current ? current.version : null, to: targetVersion };
  }

  if (current) {
    const rm = execAgy(['plugin', 'uninstall', PLUGIN_NAME], options);
    if (rm.error || rm.status !== 0) {
      return { status: 'error', reason: oneLine(`agy uninstall failed: ${rm.stderr || rm.stdout || (rm.error && rm.error.message) || 'uninstall failed'}`, 300) };
    }
  }
  const add = execAgy(['plugin', 'install', pluginRoot], options);
  if (add.error || add.status !== 0) {
    return { status: 'error', reason: oneLine(`agy install failed: ${add.stderr || add.stdout || (add.error && add.error.message) || 'install failed'}`, 300) };
  }
  const verify = execAgy(['plugin', 'list', '--json'], options);
  if (verify.error || verify.status !== 0) {
    return { status: 'error', reason: 'agy verify list failed after install' };
  }
  let afterEntries;
  try { afterEntries = JSON.parse(verify.stdout || '[]'); }
  catch { return { status: 'error', reason: 'invalid agy verify json' }; }
  const after = Array.isArray(afterEntries) ? afterEntries.find(p => p && p.name === PLUGIN_NAME) : null;
  if (!after) return { status: 'error', reason: 'crabshell missing after agy install' };
  if (after.version !== targetVersion) {
    return {
      status: 'error',
      from: current ? current.version : null,
      to: after.version || null,
      reason: `installed agy version (${after.version || 'unknown'}) does not match target (${targetVersion})`,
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
  if (!verifiedHooks) return { status: 'error', reason: 'installed agy hooks.json differs from source' };
  return { status: 'updated', from: current ? current.version : null, to: after.version };
}

// ---- Codex sync ----

function parseInstalledCodexPlugin(listOutput) {
  const raw = String(listOutput || '').trim();
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.installed) ? parsed.installed : []);
      const matches = list
        .filter(item => item && item.name === PLUGIN_NAME && item.installed !== false)
        .map(item => ({
          id: item.pluginId || `${item.name}@${item.marketplaceName || 'crabshell-repo'}`,
          marketplace: item.marketplaceName || String(item.pluginId || '').split('@')[1] || 'crabshell-repo',
          version: item.version || '',
          sourceType: item.marketplaceSource && item.marketplaceSource.sourceType ? item.marketplaceSource.sourceType : '',
          sourcePath: (item.source && typeof item.source.path === 'string' ? item.source.path : '') || '',
        }));
      return matches.find(x => x.sourceType === 'git') || matches.find(x => x.marketplace !== 'local-marketplace') || matches[0] || null;
    } catch {}
  }
  const lines = raw.split(/\r?\n/);
  const matches = [];
  for (const line of lines) {
    const m = /^\s*(crabshell@([^\s]+))\s+installed\b(?:[^\r\n]*?\b(\d+\.\d+\.\d+))?/i.exec(line);
    if (m) matches.push({ id: m[1], marketplace: m[2], version: m[3] || '', sourceType: m[2] === 'local-marketplace' ? 'local' : 'git', sourcePath: '' });
  }
  // Prefer native git/crabshell-repo over local-marketplace when both appear.
  return matches.find(x => x.marketplace !== 'local-marketplace') || matches[0] || null;
}

function shortErr(res, fallback) {
  const text = (res && (res.stderr || (res.error && res.error.message) || res.stdout)) || fallback;
  return oneLine(text, 300);
}

function isCrabshellSkillLink(linkPath) {
  let rawTarget;
  try {
    rawTarget = fs.readlinkSync(linkPath);
  } catch {
    return false;
  }
  const resolved = path.resolve(path.dirname(linkPath), rawTarget);
  if (fs.existsSync(resolved)) {
    const candidateRoot = path.resolve(resolved, '..', '..');
    const codexManifest = readJsonOrDefault(path.join(candidateRoot, '.codex-plugin', 'plugin.json'), null);
    if (codexManifest && typeof codexManifest === 'object' && !Array.isArray(codexManifest)) {
      return codexManifest.name === PLUGIN_NAME;
    }
    const claudeManifest = readJsonOrDefault(path.join(candidateRoot, '.claude-plugin', 'plugin.json'), null);
    if (claudeManifest && typeof claudeManifest === 'object' && !Array.isArray(claudeManifest)) {
      return claudeManifest.name === PLUGIN_NAME;
    }
    return /(?:^|[\\/])(?:crabshell[^\\/]*|memory-keeper-plugin)[\\/]/i.test(resolved);
  }
  return /crabshell|codex-skills/i.test(rawTarget);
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
  if (stat) {
    let realTarget = null;
    let realLink = null;
    try { realTarget = fs.realpathSync(target); } catch {}
    try { realLink = fs.realpathSync(linkPath); } catch {}
    if (realTarget && realLink && normPath(realTarget) === normPath(realLink)) return false;
    if (!dryRun) fs.rmSync(linkPath, { force: true, recursive: false });
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  }
  return true;
}

// Refresh existing install-codex junctions (~/.agents/plugins/plugins/crabshell and
// ~/.codex/skills/*) only when the user already has those links (never overwrites non-links
// or unrelated third-party skill symlinks).
function refreshExistingCodexLinks(pluginRoot, home, dryRun, options = {}) {
  const force = Boolean(options.force);
  const targetVersion = options.targetVersion || readPluginVersion(pluginRoot);
  const updated = [];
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
      }
    }
  }
  return updated;
}

function syncCodex(options = {}) {
  const pluginRoot = path.resolve(options.pluginRoot || DEFAULT_PLUGIN_ROOT);
  const targetVersion = options.version || readPluginVersion(pluginRoot);
  const home = path.resolve(options.home || os.homedir());
  const codexHome = options.codexHome ? path.resolve(options.codexHome) : path.join(home, '.codex');
  const env = { ...(options.env || process.env), CODEX_HOME: codexHome };
  const codexOpts = { env, codexBin: options.codexBin, timeout: options.timeout || CLI_TIMEOUT_MS };

  // --json returns only installed plugins (~10 KB) instead of the multi-MB remote catalog.
  const listed = runCodex(['plugin', 'list', '--json'], codexOpts);
  if (listed.error && listed.error.code === 'ENOENT') return { status: 'cli-missing' };
  if (listed.error || listed.status !== 0) {
    return { status: 'error', reason: shortErr(listed, 'codex plugin list --json failed') };
  }

  const installed = parseInstalledCodexPlugin(listed.stdout);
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

  // Dry-run link plan first; never mutate junctions before native upgrade + verification succeed.
  const linkOpts = { force: options.force, targetVersion };
  const plannedLinks = refreshExistingCodexLinks(pluginRoot, home, true, linkOpts);

  if (!installed && !options.installMissing) {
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
    installed && installed.version === targetVersion && extraCacheVersions.length === 0
    && plannedLinks.length === 0 && !options.force
  );
  if (alreadyLatest) {
    return { status: 'up-to-date', pluginId, version: installed.version };
  }

  if (options.dryRun) {
    return { status: 'would-update', pluginId, from: installed ? installed.version : null, to: targetVersion, linksUpdated: plannedLinks };
  }

  // For remote Git marketplaces, upgrade MUST succeed before removing the working install.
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
      const mktManifest = readJsonOrDefault(path.join(installed.sourcePath, '.codex-plugin', 'plugin.json'), null);
      if (mktManifest && mktManifest.name === PLUGIN_NAME && typeof mktManifest.version === 'string') {
        const mktVer = mktManifest.version.trim();
        const mktCmp = compareSemver(mktVer, targetVersion);
        if (mktCmp !== null && mktCmp < 0) {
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
  }

  if (installed) {
    const rm = runCodex(['plugin', 'remove', pluginId], codexOpts);
    if (rm.error || rm.status !== 0) {
      return { status: 'error', pluginId, reason: `codex plugin remove failed: ${shortErr(rm, 'remove failed')}` };
    }
  }

  const add = runCodex(['plugin', 'add', pluginId], codexOpts);
  if (add.error || add.status !== 0) {
    return { status: 'error', pluginId, reason: `codex plugin add failed: ${shortErr(add, 'add failed')}` };
  }

  const verify = runCodex(['plugin', 'list', '--json'], codexOpts);
  const after = verify.status === 0 ? parseInstalledCodexPlugin(verify.stdout) : null;
  if (!after) return { status: 'error', pluginId, reason: 'crabshell not listed after codex plugin add' };
  const afterCmp = compareSemver(after.version, targetVersion);
  const versionOk = Boolean(after.version) && (after.version === targetVersion || (afterCmp !== null && afterCmp >= 0));
  if (!versionOk) {
    return {
      status: 'error',
      pluginId: after.id,
      from: installed ? installed.version : null,
      to: after.version || null,
      reason: !after.version
        ? 'codex plugin version missing after add'
        : `codex installed v${after.version} instead of target v${targetVersion} (marketplace may not have v${targetVersion} yet)`,
    };
  }

  const linksUpdated = refreshExistingCodexLinks(pluginRoot, home, false, linkOpts);
  return {
    status: 'updated',
    pluginId: after.id,
    from: installed ? installed.version : null,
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

  return withSyncRunLock(home, () => {
    const results = {};
    if (sourceHost === 'agy' && !options.force) {
      results.agy = { status: 'skipped-source' };
    } else {
      results.agy = syncAgy({ ...options, pluginRoot, version });
    }
    if (sourceHost === 'codex' && !options.force) {
      results.codex = { status: 'skipped-source' };
    } else {
      results.codex = syncCodex({ ...options, pluginRoot, version, home });
    }

    const statuses = Object.values(results).map(r => r.status);
    const hasError = statuses.includes('error');
    const hasUpdated = statuses.includes('updated');
    const overall = options.dryRun ? 'dry-run' : hasError ? (hasUpdated ? 'partial' : 'error') : 'ok';

    if (options.dryRun) {
      return {
        lastAttemptVersion: version,
        lastAttemptRoot: pluginRoot,
        attemptedRoots: [pluginRoot],
        sourceHost: sourceHost || 'cli',
        at: new Date().toISOString(),
        status: overall,
        noticePending: false,
        results,
      };
    }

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

      const thisRunNotice = Boolean(options.background && (hasUpdated || hasError));
      const noticePending = thisRunNotice || Boolean(sameVer && options.background && prev.noticePending);

      const record = {
        lastAttemptVersion: version,
        lastAttemptRoot: pluginRoot,
        attemptedRoots,
        sourceHost: sourceHost || 'cli',
        at: new Date().toISOString(),
        status: overall,
        noticePending,
        results: mergedResults,
      };
      writeJson(stateFile, record);
      return record;
    });
  }, { staleMs: options.staleMs });
}

module.exports = {
  PLUGIN_NAME,
  DEFAULT_PLUGIN_ROOT,
  globalDir,
  globalConfigPath,
  hostSyncStatePath,
  hostSyncLockPath,
  readAutoSyncConfig,
  setAutoSyncEnabled,
  readSyncState,
  writeSyncState,
  readPluginVersion,
  compareSemver,
  readValidJsonObject,
  isSameOrSubpath,
  isInstalledPluginCache,
  isDevCheckout,
  withSyncRunLock,
  shouldAutoSync,
  formatSyncNotice,
  consumeHostSyncNotice,
  maybeStartHostSync,
  parseInstalledCodexPlugin,
  isCrabshellSkillLink,
  refreshExistingCodexLinks,
  syncAgy,
  syncCodex,
  runHostSync,
};
