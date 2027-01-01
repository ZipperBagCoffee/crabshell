#!/usr/bin/env node
'use strict';

// D227: Cross-host plugin sync CLI and detached SessionStart background worker.
// Upgrades installed agy and Codex Crabshell copies (hooks + skills) to match the
// active plugin version, and manages ~/.crabshell/config.json autoSyncHosts.

const os = require('os');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { describeOutputLimit } = require('./core/codex-output-limit');
const {
  CODEX_APPROVAL_NOTE,
  DEFAULT_PLUGIN_ROOT,
  globalConfigPath,
  hostSyncStatePath,
  readAutoSyncConfig,
  setAutoSyncEnabled,
  readSyncState,
  readPluginVersion,
  isInstalledPluginCache,
  shouldAutoSync,
  runHostSync,
} = require('./core/host-sync');

function parseArgs(argv = process.argv.slice(2)) {
  const args = {
    status: false,
    enable: false,
    disable: false,
    dryRun: false,
    force: false,
    installMissing: false,
    background: false,
    allowDev: false,
    json: false,
    help: false,
    home: os.homedir(),
    pluginRoot: DEFAULT_PLUGIN_ROOT,
    sourceHost: '',
    agyBin: null,
    codexBin: null,
    codexHome: null,
  };
  for (const arg of argv) {
    if (arg === '--status') args.status = true;
    else if (arg === '--enable') args.enable = true;
    else if (arg === '--disable') args.disable = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--force') args.force = true;
    else if (arg === '--install-missing') args.installMissing = true;
    else if (arg === '--background') args.background = true;
    else if (arg === '--allow-dev') args.allowDev = true;
    else if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg.startsWith('--home=')) args.home = path.resolve(arg.slice('--home='.length));
    else if (arg.startsWith('--plugin-root=')) args.pluginRoot = path.resolve(arg.slice('--plugin-root='.length));
    else if (arg.startsWith('--source-host=')) args.sourceHost = arg.slice('--source-host='.length).trim();
    else if (arg.startsWith('--agy=')) args.agyBin = arg.slice('--agy='.length).trim();
    else if (arg.startsWith('--codex=')) args.codexBin = arg.slice('--codex='.length).trim();
    else if (arg.startsWith('--codex-home=')) args.codexHome = path.resolve(arg.slice('--codex-home='.length));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (args.enable && args.disable) throw new Error('Cannot combine --enable and --disable.');
  if (args.status && (args.enable || args.disable)) throw new Error('Cannot combine --status with --enable or --disable.');
  if (args.background && (args.status || args.enable || args.disable)) throw new Error('Cannot combine --background with --status, --enable, or --disable.');
  return args;
}

function usage() {
  console.log(`Usage: node scripts/sync-hosts.js [options]

Upgrades installed agy and Codex Crabshell copies (hooks + skills) to match this
plugin version, and configures automatic SessionStart background syncing.

Options:
  --status              Show autoSyncHosts setting, plugin version, and last sync result
  --enable              Enable automatic background host sync in ~/.crabshell/config.json
  --disable             Disable automatic background host sync
  --dry-run             Print planned host updates without changing files or plugins
  --force               Re-sync even when hosts already match the current version
  --install-missing     Also install into hosts where Crabshell is not yet installed
  --home=<path>         Override user home directory (testing)
  --plugin-root=<path>  Override source plugin root
  --source-host=<name>  Originating host (claude|codex|agy)
  --agy=<path>          Override agy CLI executable
  --codex=<path>        Override codex CLI executable
  --codex-home=<path>   Override CODEX_HOME
  --json                Print JSON output`);
}

function printHumanStatus(info) {
  console.log(`Auto-sync: ${info.autoSyncHosts ? 'enabled' : 'disabled'} (${normalizePath(String(info.configPath))})`);
  console.log(`Plugin version: ${info.version || 'unknown'} (${normalizePath(String(info.pluginRoot))}${info.installed ? '' : ', not an installed plugin: no automatic sync'})`);
  const last = info.state || {};
  if (!last.lastAttemptVersion) {
    console.log('Last sync: none recorded yet');
    return;
  }
  console.log(`Last sync: v${last.lastAttemptVersion} (${last.status || 'unknown'}) at ${last.at || 'unknown'}`);
  for (const host of ['agy', 'codex']) {
    const r = last.results && last.results[host];
    if (!r) continue;
    const detail = r.reason ? ` — ${r.reason}` : r.to ? ` (${r.from ? `${r.from} -> ` : ''}${r.to})` : r.version ? ` (${r.version})` : '';
    console.log(`- ${host}: ${r.status}${detail}`);
  }
}

function printHumanRun(record) {
  if (record.skipped) {
    console.log(`Host sync skipped: ${record.reason}`);
    return;
  }
  console.log(`Host sync v${record.lastAttemptVersion}: ${record.status}`);
  for (const host of ['agy', 'codex']) {
    const r = record.results && record.results[host];
    if (!r) continue;
    const detail = r.reason ? ` — ${r.reason}` : r.to ? ` (${r.from ? `${r.from} -> ` : ''}${r.to})` : r.version ? ` (${r.version})` : '';
    console.log(`- ${host}: ${r.status}${detail}`);
  }
  const limit = describeOutputLimit(record.codexOutputLimit);
  if (limit) console.log(`- codex setting ${limit}`);
  if (record.results && record.results.codex && record.results.codex.status === 'updated') console.log(CODEX_APPROVAL_NOTE);
}

function runMain(args) {
  if (args.help) { usage(); return; }

  if (args.enable || args.disable) {
    if (args.dryRun) {
      const cur = readAutoSyncConfig(args.home);
      const configPath = globalConfigPath(args.home);
      const preview = { dryRun: true, wouldSet: args.enable, current: cur.autoSyncHosts, configPath };
      if (args.json) console.log(JSON.stringify(preview, null, 2));
      else console.log(`Dry-run: would ${args.enable ? 'enable' : 'disable'} auto-sync in ${normalizePath(String(configPath))} (current: ${cur.autoSyncHosts ? 'enabled' : 'disabled'})`);
      return;
    }
    const updated = setAutoSyncEnabled(args.enable, args.home);
    if (args.json) console.log(JSON.stringify(updated, null, 2));
    else console.log(`Auto-sync ${updated.autoSyncHosts ? 'enabled' : 'disabled'} in ${normalizePath(String(updated.configPath))}`);
    return;
  }

  if (args.status) {
    const info = {
      autoSyncHosts: readAutoSyncConfig(args.home).autoSyncHosts,
      configPath: globalConfigPath(args.home),
      statePath: hostSyncStatePath(args.home),
      version: readPluginVersion(args.pluginRoot),
      pluginRoot: args.pluginRoot,
      installed: isInstalledPluginCache(args.pluginRoot, { home: args.home }),
      state: readSyncState(args.home),
    };
    if (args.json) console.log(JSON.stringify(info, null, 2));
    else printHumanStatus(info);
    return;
  }

  if (args.background) {
    const decision = shouldAutoSync({
      pluginRoot: args.pluginRoot,
      home: args.home,
      allowDev: args.allowDev,
      force: args.force,
      host: args.sourceHost,
      fromBackgroundWorker: true,
    });
    if (!decision.run) return;
  }

  const record = runHostSync({
    pluginRoot: args.pluginRoot,
    home: args.home,
    sourceHost: args.sourceHost,
    dryRun: args.dryRun,
    force: args.force,
    allowDev: args.allowDev,
    installMissing: args.installMissing,
    background: args.background,
    agyBin: args.agyBin,
    codexBin: args.codexBin,
    codexHome: args.codexHome,
  });

  if (!args.background) {
    if (args.json) console.log(JSON.stringify(record, null, 2));
    else printHumanRun(record);
    if (record.status === 'error' || record.status === 'partial') process.exitCode = 1;
  }
}

function main(argv = process.argv.slice(2)) {
  runMain(parseArgs(argv));
}

if (require.main === module) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[crabshell] sync-hosts: ${err.message}`);
    process.exit(1);
  }
  try {
    runMain(args);
  } catch (err) {
    console.error(`[crabshell] sync-hosts: ${err.message}`);
    if (!args.background) process.exit(1);
  }
}

module.exports = { parseArgs, main };
