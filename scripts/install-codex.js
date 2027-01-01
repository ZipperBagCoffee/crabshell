#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const {
  readValidJsonObject,
  readPluginVersion,
  compareSemver,
  withSyncRunLock,
  buildCodexOpts,
  listInstalledCodexPlugins,
  isCrabshellSkillLink,
  retireSkillLinks,
  readLinkTargetVersion,
  syncCodex,
} = require('./core/host-sync');

function parseArgs(argv) {
  const args = { dryRun: false, home: os.homedir(), force: false, sandbox: null, bridgeOnly: false, codexBin: null };
  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--force') args.force = true;
    else if (arg === '--bridge-only') args.bridgeOnly = true;
    else if (arg.startsWith('--home=')) args.home = path.resolve(arg.slice('--home='.length));
    else if (arg.startsWith('--plugin-root=')) args.pluginRoot = path.resolve(arg.slice('--plugin-root='.length));
    else if (arg.startsWith('--sandbox=')) args.sandbox = arg.slice('--sandbox='.length);
    else if (arg.startsWith('--codex=')) args.codexBin = arg.slice('--codex='.length).trim();
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return args;
}

function usage() {
  console.log(`Usage: node scripts/install-codex.js [--dry-run] [--force] [--bridge-only] [--home=<path>] [--plugin-root=<path>] [--sandbox=<mode>]

Links this Claude-installed Crabshell checkout into Codex and refreshes an installed
native Codex marketplace copy (crabshell@crabshell-repo) so Codex hooks stay in sync:
- ~/.agents/plugins/plugins/crabshell -> <plugin-root>
- ~/.agents/plugins/marketplace.json local crabshell entry
- ~/.codex/skills/<skill> -> <plugin-root>/codex-skills/<skill>
- ~/.codex/config.toml sandbox_mode: set to workspace-write when missing, so codex exec
  started without --sandbox can write; --sandbox=<mode> sets it even when present
- ~/.codex/config.toml tool_output_token_limit: added when the file does not name it, so a long
  result reaches the model whole
- native Codex plugin refresh (marketplace upgrade + remove/add) unless --bridge-only

When automatic host sync is off, run this installer after each update to refresh skills and remove retired links.
Use --dry-run to print actions without writing.`);
}

function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

function sameTarget(a, b) {
  const ra = real(a);
  const rb = real(b);
  return Boolean(ra && rb && ra === rb);
}

function ensureDir(dir, dryRun) {
  if (fs.existsSync(dir)) return;
  console.log(`create dir: ${normalizePath(dir)}`);
  if (!dryRun) fs.mkdirSync(dir, { recursive: true });
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function removeLink(linkPath, dryRun) {
  console.log(`replace link: ${normalizePath(linkPath)}`);
  if (!dryRun) fs.rmSync(linkPath, { force: true, recursive: false });
}

function moveAside(linkPath, dryRun) {
  const backup = `${linkPath}.${stamp()}.bak`;
  console.log(`move existing path aside: ${normalizePath(linkPath)} -> ${normalizePath(backup)}`);
  if (!dryRun) fs.renameSync(linkPath, backup);
  return backup;
}

function linkDir(target, linkPath, dryRun, force) {
  if (!fs.existsSync(target)) {
    throw new Error(`Target does not exist: ${normalizePath(target)}`);
  }

  // lstat, not existsSync: existsSync follows the link and reports a link to a
  // deleted plugin version as missing, so it was never replaced (EEXIST).
  let stat = null;
  try { stat = fs.lstatSync(linkPath); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  let prevTarget = null;
  let movedBackup = null;
  if (stat) {
    if (sameTarget(linkPath, target)) {
      console.log(`ok link: ${normalizePath(linkPath)} -> ${normalizePath(target)}`);
      return { changed: false, prevTarget: null, backupPath: null };
    }
    if (!stat.isSymbolicLink() && !force) {
      throw new Error(`Refusing to replace non-symlink path: ${normalizePath(linkPath)}. Re-run with --force if this is intentional.`);
    }
    if (stat.isSymbolicLink()) {
      if (!dryRun) prevTarget = fs.readlinkSync(linkPath);
      removeLink(linkPath, dryRun);
    } else {
      movedBackup = moveAside(linkPath, dryRun);
    }
  }

  console.log(`link: ${normalizePath(linkPath)} -> ${normalizePath(target)}`);
  if (!dryRun) {
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    try {
      fs.symlinkSync(target, linkPath, type);
    } catch (err) {
      if (prevTarget !== null) {
        try { fs.symlinkSync(prevTarget, linkPath, type); } catch {}
      } else if (movedBackup && fs.existsSync(movedBackup)) {
        try { fs.renameSync(movedBackup, linkPath); } catch {}
      }
      throw err;
    }
  }
  return { changed: true, prevTarget, backupPath: movedBackup };
}

function backupFile(file) {
  if (!fs.existsSync(file)) return null;
  const backup = `${file}.${stamp()}.bak`;
  fs.copyFileSync(file, backup);
  return backup;
}

function readMarketplace(file) {
  if (!fs.existsSync(file)) {
    return {
      name: 'local-marketplace',
      interface: { displayName: 'Local Marketplace' },
      plugins: []
    };
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function upsertMarketplace(file, dryRun) {
  const marketplace = readMarketplace(file);
  if (!marketplace.name) marketplace.name = 'local-marketplace';
  if (!marketplace.interface) marketplace.interface = { displayName: 'Local Marketplace' };
  if (!marketplace.interface.displayName) marketplace.interface.displayName = 'Local Marketplace';
  if (!Array.isArray(marketplace.plugins)) marketplace.plugins = [];

  const entry = {
    name: 'crabshell',
    source: {
      source: 'local',
      path: './plugins/crabshell'
    },
    policy: {
      installation: 'AVAILABLE',
      authentication: 'ON_INSTALL'
    },
    category: 'Productivity'
  };

  const idx = marketplace.plugins.findIndex(p => p && p.name === 'crabshell');
  if (idx === -1) marketplace.plugins.push(entry);
  else marketplace.plugins[idx] = entry;

  const text = `${JSON.stringify(marketplace, null, 2)}\n`;
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (current === text) {
    console.log(`ok marketplace: ${normalizePath(file)}`);
    return;
  }

  console.log(`${current ? 'update' : 'create'} marketplace: ${normalizePath(file)}`);
  if (!dryRun) {
    const backup = backupFile(file);
    if (backup) console.log(`backup: ${normalizePath(backup)}`);
    fs.writeFileSync(file, text, 'utf8');
  }
}

function ensureCodexSandbox(home, mode, dryRun) {
  const { DEFAULT_MODE, ensureSandboxMode } = require('./core/codex-sandbox');
  const file = path.join(home, '.codex', 'config.toml');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const result = ensureSandboxMode(before, mode || DEFAULT_MODE, { override: Boolean(mode) });
  if (!result.changed) {
    console.log(`sandbox_mode: kept "${result.previous}" in ${normalizePath(file)}`);
    return;
  }
  console.log(`sandbox_mode: ${result.previous ? `"${result.previous}" -> ` : ''}"${mode || DEFAULT_MODE}" in ${normalizePath(file)}`);
  if (dryRun) return;
  ensureDir(path.dirname(file), false);
  const backup = backupFile(file);
  if (backup) console.log(`backup: ${normalizePath(backup)}`);
  fs.writeFileSync(file, result.text, 'utf8');
}

function checkBridgeDowngrade(bridgeLink, sourceVersion, force) {
  if (force || !sourceVersion) return;
  const existingVer = readLinkTargetVersion(bridgeLink, 0);
  if (!existingVer) return;
  const cmp = compareSemver(existingVer, sourceVersion);
  if (cmp !== null && cmp > 0) {
    throw new Error(`Refusing to downgrade Codex bridge link from v${existingVer} to v${sourceVersion}. Re-run with --force to override.`);
  }
}

function checkSkillsDowngrade(home, sourceVersion, force) {
  if (force || !sourceVersion) return;
  const destRoot = path.join(home, '.codex', 'skills');
  if (!fs.existsSync(destRoot)) return;
  for (const entry of fs.readdirSync(destRoot, { withFileTypes: true })) {
    const full = path.join(destRoot, entry.name);
    let st = null;
    try { st = fs.lstatSync(full); } catch { continue; }
    if (!st.isSymbolicLink() || !isCrabshellSkillLink(full)) continue;
    const existingVer = readLinkTargetVersion(full, 2);
    const cmp = existingVer ? compareSemver(existingVer, sourceVersion) : null;
    if (cmp !== null && cmp > 0) {
      throw new Error(`Refusing to downgrade Codex skill link (${entry.name}) from v${existingVer} to v${sourceVersion}. Re-run with --force to override.`);
    }
  }
}

function formatNativeStatus(native) {
  return `native codex plugin: ${native.status}${native.pluginId ? ` (${native.pluginId})` : ''}${native.to ? ` -> ${native.to}` : ''}${native.reason ? ` — ${native.reason}` : ''}`;
}

function installSkills(pluginRoot, home, dryRun, force) {
  const skillsRoot = path.join(pluginRoot, 'codex-skills');
  if (!fs.existsSync(skillsRoot)) {
    throw new Error(`codex-skills directory does not exist: ${normalizePath(skillsRoot)}`);
  }

  const destRoot = path.join(home, '.codex', 'skills');
  ensureDir(destRoot, dryRun);
  for (const item of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const destLink = path.join(destRoot, item.name);
    let st = null;
    try { st = fs.lstatSync(destLink); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (st && st.isSymbolicLink() && !isCrabshellSkillLink(destLink) && !force) {
      console.log(`skip third-party skill link: ${normalizePath(destLink)} (re-run with --force to replace)`);
      continue;
    }
    linkDir(path.join(skillsRoot, item.name), destLink, dryRun, force);
  }
  for (const name of retireSkillLinks(pluginRoot, destRoot, 'codex-skills', dryRun)) {
    console.log(`remove retired skill link: ${normalizePath(path.join(destRoot, name))}`);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }

  console.error('[crabshell] Legacy/development Codex bridge; native marketplace installation is the default.');

  const pluginRoot = path.resolve(args.pluginRoot || process.env.CLAUDE_PLUGIN_ROOT || path.join(__dirname, '..'));
  const codexManifest = path.join(pluginRoot, '.codex-plugin', 'plugin.json');
  const manifestCheck = readValidJsonObject(codexManifest);
  if (!manifestCheck.ok) {
    throw new Error(`Not a Codex-compatible Crabshell plugin root: ${normalizePath(pluginRoot)} (${manifestCheck.reason})`);
  }
  const sourceVersion = (typeof manifestCheck.data.version === 'string' && manifestCheck.data.version.trim())
    ? manifestCheck.data.version.trim()
    : readPluginVersion(pluginRoot);

  const agentsRoot = path.join(args.home, '.agents', 'plugins');
  const localPluginsRoot = path.join(agentsRoot, 'plugins');
  const crabshellLink = path.join(localPluginsRoot, 'crabshell');
  const marketplaceFile = path.join(agentsRoot, 'marketplace.json');

  console.log(`plugin root: ${normalizePath(pluginRoot)}`);
  console.log(`home: ${args.home}`);
  if (args.dryRun) console.log('mode: dry-run');

  const runInstall = () => {
    let native = null;
    let deferLocalNative = false;

    if (!args.bridgeOnly) {
      const codexOpts = buildCodexOpts({ home: args.home, codexBin: args.codexBin });
      const listed = listInstalledCodexPlugins(codexOpts);
      if (listed.cliMissing) {
        native = { status: 'cli-missing' };
      } else if (!listed.ok) {
        const reason = (listed.res && (listed.res.stderr || (listed.res.error && listed.res.error.message) || listed.res.stdout)) || 'codex plugin list --json failed';
        throw new Error(`native Codex plugin check failed: ${String(reason).replace(/\s+/g, ' ').trim()}`);
      } else if (listed.installed) {
        const installed = listed.installed;
        const isLocal = installed.sourceType === 'local' || installed.marketplace === 'local-marketplace';
        if (!args.force && installed.version && sourceVersion) {
          const cmp = compareSemver(installed.version, sourceVersion);
          if (cmp !== null && cmp > 0) {
            console.log(formatNativeStatus({
              status: 'skipped-newer',
              pluginId: installed.id,
              reason: `installed v${installed.version} is newer than source v${sourceVersion}`,
            }));
            return;
          }
        }
        checkBridgeDowngrade(crabshellLink, sourceVersion, args.force);
        checkSkillsDowngrade(args.home, sourceVersion, args.force);
        if (!isLocal) {
          native = syncCodex({
            pluginRoot,
            home: args.home,
            dryRun: args.dryRun,
            force: args.force,
            codexBin: args.codexBin,
            skipLinks: true,
          });
          console.log(formatNativeStatus(native));
          if (native.status === 'skipped-newer') return;
          if (native.status === 'error') {
            throw new Error(`native Codex plugin refresh failed: ${native.reason || 'unknown error'}`);
          }
        } else {
          deferLocalNative = true;
        }
      } else {
        native = { status: 'not-installed' };
      }
    }

    if (!deferLocalNative) {
      checkBridgeDowngrade(crabshellLink, sourceVersion, args.force);
      checkSkillsDowngrade(args.home, sourceVersion, args.force);
    }

    let priorBridge = { kind: 'missing', target: null, backupPath: null };
    let hadAgentsRoot = false;
    let hadLocalPluginsRoot = false;
    if (deferLocalNative && !args.dryRun) {
      hadAgentsRoot = fs.existsSync(agentsRoot);
      hadLocalPluginsRoot = fs.existsSync(localPluginsRoot);
      try {
        const st = fs.lstatSync(crabshellLink);
        if (st.isSymbolicLink()) {
          priorBridge = { kind: 'symlink', target: fs.readlinkSync(crabshellLink), backupPath: null };
        } else {
          priorBridge = { kind: 'other', target: null, backupPath: null };
        }
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }

    ensureDir(localPluginsRoot, args.dryRun);
    const linkOutcome = linkDir(pluginRoot, crabshellLink, args.dryRun, args.force);
    if (deferLocalNative && !args.dryRun && priorBridge.kind === 'other' && linkOutcome && linkOutcome.backupPath) {
      priorBridge.backupPath = linkOutcome.backupPath;
    }

    const rollbackBridge = () => {
      if (args.dryRun || !linkOutcome || !linkOutcome.changed) return;
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      try {
        let st = null;
        try { st = fs.lstatSync(crabshellLink); } catch (e) { if (e.code !== 'ENOENT') return; }
        if (st && st.isSymbolicLink()) {
          fs.rmSync(crabshellLink, { force: true, recursive: false });
        } else if (st) {
          return;
        }
        if (priorBridge.kind === 'symlink' && priorBridge.target) {
          fs.symlinkSync(priorBridge.target, crabshellLink, linkType);
        } else if (priorBridge.kind === 'other' && priorBridge.backupPath && fs.existsSync(priorBridge.backupPath)) {
          fs.renameSync(priorBridge.backupPath, crabshellLink);
        } else if (priorBridge.kind === 'missing') {
          if (!hadLocalPluginsRoot) { try { fs.rmdirSync(localPluginsRoot); } catch {} }
          if (!hadAgentsRoot) { try { fs.rmdirSync(agentsRoot); } catch {} }
        }
      } catch {}
    };

    if (deferLocalNative) {
      native = syncCodex({
        pluginRoot,
        home: args.home,
        dryRun: args.dryRun,
        force: args.force,
        codexBin: args.codexBin,
        skipLinks: true,
      });
      console.log(formatNativeStatus(native));
      if (native.status === 'skipped-newer') {
        rollbackBridge();
        return;
      }
      if (native.status === 'error') {
        rollbackBridge();
        throw new Error(`native Codex plugin refresh failed: ${native.reason || 'unknown error'}`);
      }
    }

    upsertMarketplace(marketplaceFile, args.dryRun);
    installSkills(pluginRoot, args.home, args.dryRun, args.force);
    ensureCodexSandbox(args.home, args.sandbox, args.dryRun);
    const { describeOutputLimit, ensureOutputLimit } = require('./core/codex-output-limit');
    const limit = describeOutputLimit(ensureOutputLimit(path.join(args.home, '.codex'), { dryRun: args.dryRun }));
    if (limit) console.log(limit);

    if (!deferLocalNative && !args.bridgeOnly && native && (native.status === 'not-installed' || native.status === 'cli-missing')) {
      console.log(formatNativeStatus(native));
    }

    console.log('Done. Restart Codex to pick up the Crabshell plugin and skills.');
  };

  const lockResult = args.dryRun ? runInstall() : withSyncRunLock(args.home, runInstall);
  if (lockResult && lockResult.skipped) {
    throw new Error(`Codex host sync lock is busy (${lockResult.reason || 'lock-busy'}); try again shortly.`);
  }
}

try {
  main();
} catch (err) {
  console.error(`install-codex: ERROR: ${err.message}`);
  process.exit(1);
}
