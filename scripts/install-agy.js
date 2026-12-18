#!/usr/bin/env node
'use strict';
// Installs this Claude-installed Crabshell copy into Antigravity CLI (agy) with its agy hooks.
// "agy plugin import claude" converts the Claude hook file instead, so the agy hooks never run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { spawnSync } = require('child_process');
const {
  readValidJsonObject,
  isSameOrSubpath,
  compareSemver,
  backupAgyDir,
  restoreAgyInstall,
  cleanupAgyBackup,
  retireSkillLinks,
} = require('./core/host-sync');

const PLUGIN_NAME = 'crabshell';

function parseArgs(argv) {
  const args = { dryRun: false, force: false };
  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--force') args.force = true;
    else if (arg.startsWith('--plugin-root=')) args.pluginRoot = path.resolve(arg.slice('--plugin-root='.length));
    else if (arg.startsWith('--agy=')) args.agy = arg.slice('--agy='.length);
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

function usage() {
  console.log(`Usage: node scripts/install-agy.js [--dry-run] [--force] [--plugin-root=<path>] [--agy=<agy executable>]

Installs this Crabshell copy into Antigravity CLI (agy): removes an installed crabshell
(for example one brought in by "agy plugin import claude"), runs "agy plugin install <plugin root>",
then checks that agy lists crabshell with the matching version and agy hook file of this copy.
When automatic host sync is off, run this installer after each update to refresh skills and remove retired links.`);
}

function findAgy(explicit) {
  if (explicit) return explicit;
  const probe = spawnSync('agy', ['--version'], { encoding: 'utf8' });
  if (!probe.error) return 'agy';
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const exe = path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(exe)) return exe;
  }
  const local = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(local)) return local;
  throw new Error('agy not found on PATH. Install Antigravity CLI or pass --agy=<path>.');
}

function spawnAgy(agy, args) {
  return agy.toLowerCase().endsWith('.js')
    ? spawnSync(process.execPath, [agy, ...args], { encoding: 'utf8', windowsHide: true })
    : spawnSync(agy, args, { encoding: 'utf8', windowsHide: true });
}

function run(agy, args, dryRun) {
  console.log(`$ agy ${args.join(' ')}`);
  if (dryRun) return '';
  const res = spawnAgy(agy, args);
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`agy ${args.join(' ')} failed (exit ${res.status}): ${(res.stderr || res.stdout || '').trim()}`);
  return res.stdout || '';
}

function installedEntry(agy) {
  const res = spawnAgy(agy, ['plugin', 'list', '--json']);
  if (res.error || res.status !== 0) throw new Error('agy plugin list --json failed');
  const list = JSON.parse(res.stdout || '[]');
  return Array.isArray(list) ? list.find(p => p && p.name === PLUGIN_NAME) : null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return usage();

  const pluginRoot = path.resolve(args.pluginRoot || process.env.CLAUDE_PLUGIN_ROOT || path.join(__dirname, '..'));
  const manifest = path.join(pluginRoot, '.antigravity-plugin', 'plugin.json');
  const hooksFile = path.join(pluginRoot, 'hooks.json');
  const manifestCheck = readValidJsonObject(manifest);
  if (!manifestCheck.ok || typeof manifestCheck.data.version !== 'string' || !manifestCheck.data.version.trim()) {
    throw new Error(`Invalid .antigravity-plugin/plugin.json in ${normalizePath(pluginRoot)}: ${manifestCheck.ok ? 'missing non-empty string version' : manifestCheck.reason}`);
  }
  const targetVersion = manifestCheck.data.version.trim();
  const hooksCheck = readValidJsonObject(hooksFile);
  if (!hooksCheck.ok) {
    throw new Error(`Invalid hooks.json in ${normalizePath(pluginRoot)}: ${hooksCheck.reason}`);
  }
  const agy = findAgy(args.agy);
  console.log(`plugin root: ${normalizePath(pluginRoot)}`);

  const before = args.dryRun ? null : installedEntry(agy);
  if (before && before.path && isSameOrSubpath(pluginRoot, before.path)) {
    throw new Error('cannot reinstall agy from its own installed directory (uninstall would delete source)');
  }
  if (before && before.version && !args.force) {
    const cmp = compareSemver(before.version, targetVersion);
    if (cmp !== null && cmp > 0) {
      throw new Error(`Refusing to downgrade agy crabshell from v${before.version} to v${targetVersion}. Re-run with --force to override.`);
    }
  }
  if (args.dryRun) {
    run(agy, ['plugin', 'uninstall', PLUGIN_NAME], true);
    run(agy, ['plugin', 'install', pluginRoot], true);
    return;
  }

  const backup = (before && before.path && fs.existsSync(before.path)) ? backupAgyDir(before.path) : null;
  const execFn = cliArgs => spawnAgy(agy, cliArgs);
  const failWithRollback = (msg, needUninstall) => {
    if (!backup) throw new Error(msg);
    const rb = restoreAgyInstall(backup, execFn, {
      needUninstall,
      expectedVersion: before && before.version ? before.version : '',
    });
    const suffix = rb.restored
      ? 'rollback succeeded (previous agy install restored)'
      : `rollback failed (${rb.detail})`;
    throw new Error(`${msg}; ${suffix}`);
  };

  try {
    if (before) run(agy, ['plugin', 'uninstall', PLUGIN_NAME], false);
    try {
      run(agy, ['plugin', 'install', pluginRoot], false);
    } catch (installErr) {
      failWithRollback(installErr.message, false);
    }

    let after;
    try {
      after = installedEntry(agy);
    } catch (listErr) {
      failWithRollback(`agy verification failed after install: ${listErr.message}`, true);
    }
    if (!after) failWithRollback('agy does not list crabshell after install.', false);
    if (after.version !== targetVersion) {
      failWithRollback(`Installed crabshell version (${after.version || 'unknown'}) does not match expected v${targetVersion}.`, true);
    }
    const installedHooks = after.path && path.join(after.path, 'hooks.json');
    let same = false;
    let hooksReadErr = '';
    try {
      same = Boolean(installedHooks && fs.existsSync(installedHooks)
        && fs.readFileSync(installedHooks, 'utf8') === fs.readFileSync(hooksFile, 'utf8'));
    } catch (err) {
      same = false;
      hooksReadErr = err && err.message ? ` (${err.message})` : '';
    }
    if (!same) {
      failWithRollback(`Installed crabshell at ${normalizePath(String(after.path))} does not carry this copy's agy hooks.json${hooksReadErr}.`, true);
    }
    retireSkillLinks(pluginRoot, path.join(after.path, 'skills'), 'skills');
    const skills = Array.isArray(after.skills) ? after.skills.length : 0;
    console.log(`installed: crabshell ${after.version} in agy (${skills} skills, agy hooks) at ${normalizePath(String(after.path))}`);
    console.log('Start a new agy session to use it. Run this again after each Crabshell update.');
  } finally {
    cleanupAgyBackup(backup);
  }
}

try {
  main();
} catch (e) {
  console.error(`[crabshell] install-agy: ${e.message}`);
  process.exit(1);
}
