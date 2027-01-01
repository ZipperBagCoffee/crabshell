'use strict';
// D227_T001: Cross-host plugin auto-upgrade (core/host-sync.js, sync-hosts.js, install-codex.js).
// Runs in isolated temp homes with mock agy and codex Node CLI scripts (zero mutation to real home).
//
// Run: node scripts/_test-host-sync.js

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const hs = require('./core/host-sync');

const root = h.makeWorkRoot('host-sync');
const report = h.createReporter('host-sync');
const SYNC_SCRIPT = path.join(__dirname, 'sync-hosts.js');
const INSTALL_CODEX_SCRIPT = path.join(__dirname, 'install-codex.js');
const INSTALL_AGY_SCRIPT = path.join(__dirname, 'install-agy.js');
const REPO_ROOT = path.resolve(__dirname, '..');

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

// Where each app keeps an installed plugin, below the user's home.
const INSTALLED_AT = {
  claude: version => ['.claude', 'plugins', 'cache', 'crabshell-marketplace', 'crabshell', version],
  codex: version => ['.codex', 'plugins', 'cache', 'crabshell-repo', 'crabshell', version],
  agy: () => ['.gemini', 'config', 'plugins', 'crabshell'],
};

// A plugin folder anywhere (a copy, a checkout), or with `home` the one an app installed there.
function makeFakePlugin(name, version, { withGit = false, home = null, app = 'claude' } = {}) {
  const dir = home ? path.join(home, ...INSTALLED_AT[app](version)) : path.join(root, `plugin-${name}`);
  write(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version }, null, 2));
  write(path.join(dir, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version }, null, 2));
  write(path.join(dir, '.antigravity-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version }, null, 2));
  write(path.join(dir, 'hooks.json'), JSON.stringify({ version, hooks: { SessionStart: [] } }, null, 2));
  write(path.join(dir, 'codex-skills', 'setup-project', 'SKILL.md'), '---\nname: setup-project\n---\n');
  write(path.join(dir, 'codex-skills', 'sync-hosts', 'SKILL.md'), '---\nname: sync-hosts\n---\n');
  if (withGit) fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  return dir;
}

function makeMockAgy(name, stateFile) {
  const bin = path.join(root, `mock-agy-${name}.js`);
  write(bin, `'use strict';
const fs = require('fs'), path = require('path');
const stateFile = ${JSON.stringify(stateFile)};
const args = process.argv.slice(2);
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { installed: null, calls: [] };
state.calls.push(args.join(' '));
if (args[0] === '--version') { console.log('agy 1.0.0'); }
else if (args[0] === 'plugin' && args[1] === 'list') {
  if (state.failList) { console.error(state.failList); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); process.exit(1); }
  console.log(JSON.stringify(state.installed ? [state.installed] : []));
} else if (args[0] === 'plugin' && args[1] === 'uninstall') {
  if (state.failUninstall) { console.error(state.failUninstall); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); process.exit(1); }
  state.installed = null;
} else if (args[0] === 'plugin' && args[1] === 'install') {
  if (state.failInstallPartialOnce) {
    const msg = typeof state.failInstallPartialOnce === 'string' ? state.failInstallPartialOnce : 'partial install failed';
    state.failInstallPartialOnce = false;
    const partialDest = path.join(path.dirname(stateFile), 'agy-partial-' + state.calls.length);
    fs.mkdirSync(partialDest, { recursive: true });
    state.installed = { name: 'crabshell', version: '21.225.0-partial', path: partialDest, skills: [] };
    console.error(msg);
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    process.exit(1);
  }
  if (state.failInstallOnce) {
    const msg = typeof state.failInstallOnce === 'string' ? state.failInstallOnce : 'install failed once';
    state.failInstallOnce = false;
    console.error(msg);
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    process.exit(1);
  }
  if (state.killSyncOnInstallOnce) {
    state.killSyncOnInstallOnce = false;
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    process.kill(process.ppid, 'SIGKILL');
    process.exit(1);
  }
  if (state.failInstall) { console.error(state.failInstall); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); process.exit(1); }
  if (state.rejectInstallIfPresent && state.installed) {
    console.error('plugin crabshell is already installed');
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    process.exit(1);
  }
  const src = args[2];
  const isRestore = src.includes('crabshell-agy-bak-');
  if (isRestore && state.silentNoopRestore) {
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    process.exit(0);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(src, '.antigravity-plugin', 'plugin.json'), 'utf8'));
  let installedVersion = manifest.version;
  if (isRestore && state.restoreVersionOverride !== undefined) {
    installedVersion = state.restoreVersionOverride;
  } else if (state.installVersionOverrideOnce !== undefined) {
    installedVersion = state.installVersionOverrideOnce;
    delete state.installVersionOverrideOnce;
  } else if (state.installVersionOverride !== undefined) {
    installedVersion = state.installVersionOverride;
  }
  const dest = path.join(path.dirname(stateFile), 'agy-installed-' + (installedVersion || 'unknown') + '-' + state.calls.length);
  fs.mkdirSync(path.join(dest, '.antigravity-plugin'), { recursive: true });
  fs.writeFileSync(path.join(dest, '.antigravity-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: installedVersion }, null, 2));
  if (isRestore && state.corruptRestoreHooks) {
    fs.writeFileSync(path.join(dest, 'hooks.json'), JSON.stringify({ corruptedRestore: true }));
  } else if (state.corruptHooksOnce) {
    state.corruptHooksOnce = false;
    fs.writeFileSync(path.join(dest, 'hooks.json'), JSON.stringify({ corrupted: true }));
  } else {
    fs.copyFileSync(path.join(src, 'hooks.json'), path.join(dest, 'hooks.json'));
  }
  if (state.skillLinks) {
    fs.mkdirSync(path.join(dest, 'skills'), { recursive: true });
    for (const [name, target] of Object.entries(state.skillLinks)) {
      fs.symlinkSync(target, path.join(dest, 'skills', name), process.platform === 'win32' ? 'junction' : 'dir');
    }
  }
  state.installed = { name: 'crabshell', version: installedVersion, path: dest, skills: ['setup-project', 'sync-hosts'] };
}
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
`);
  return bin;
}

function makeMockCodex(name, stateFile) {
  const bin = path.join(root, `mock-codex-${name}.js`);
  write(bin, `'use strict';
const fs = require('fs'), path = require('path');
const stateFile = ${JSON.stringify(stateFile)};
const args = process.argv.slice(2);
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { installed: null, latestVersion: '21.225.0', failUpgrade: false, calls: [] };
state.calls.push(args.join(' '));
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'list') {
  if (state.sleepMarketplaceListMs) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, state.sleepMarketplaceListMs); }
  if (state.failMarketplaceList) { console.error(typeof state.failMarketplaceList === 'string' ? state.failMarketplaceList : 'marketplace list unsupported'); process.exit(1); }
  if (Array.isArray(state.marketplaces)) {
    console.log('MARKETPLACE             ROOT');
    for (const m of state.marketplaces) console.log(m + '  C:\\\\mock\\\\' + m);
  }
} else if (args[0] === 'plugin' && args[1] === 'list') {
  if (state.failList) { console.error(state.failList); process.exit(1); }
  const mktIdx = args.indexOf('--marketplace');
  const filterMkt = mktIdx !== -1 ? args[mktIdx + 1] : null;
  if (filterMkt && state.sleepScopedMs) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, state.sleepScopedMs); }
  if (filterMkt && state.failScopedList) { console.error(typeof state.failScopedList === 'string' ? state.failScopedList : 'network error'); process.exit(1); }
  if (filterMkt && state.failMarketplaceListFlag) { console.error(typeof state.failMarketplaceListFlag === 'string' ? state.failMarketplaceListFlag : 'unknown flag --marketplace'); process.exit(1); }
  if (!filterMkt && state.forbidBareList) { console.error('bare plugin list forbidden'); process.exit(1); }
  if (filterMkt && state.forbidOpenAi && /^openai-/i.test(filterMkt)) { console.error('openai marketplace forbidden'); process.exit(1); }
  if (args.includes('--json')) {
    const instMkt = state.installed ? (state.installed.id.split('@')[1] || 'crabshell-repo') : null;
    const include = state.installed && (!filterMkt || instMkt === filterMkt);
    const installed = include ? [{
      pluginId: state.installed.id,
      name: 'crabshell',
      marketplaceName: instMkt,
      version: state.installed.version,
      installed: true,
      enabled: true,
      marketplaceSource: { sourceType: state.installed.sourceType || (instMkt === 'local-marketplace' ? 'local' : 'git') },
      source: state.installed.sourcePath ? { path: state.installed.sourcePath } : undefined,
    }] : [];
    console.log(JSON.stringify({ installed, available: [] }));
  } else if (state.installed) {
    console.log(state.installed.id + '  installed, enabled  ' + state.installed.version + '  C:\\\\mock');
  } else {
    console.log('crabshell@crabshell-repo  not installed  ' + state.latestVersion + '  C:\\\\mock');
  }
} else if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'upgrade') {
  if (state.failUpgrade) { console.error(typeof state.failUpgrade === 'string' ? state.failUpgrade : 'network offline'); process.exit(1); }
} else if (args[0] === 'plugin' && args[1] === 'remove') {
  if (state.failRemove) { console.error(typeof state.failRemove === 'string' ? state.failRemove : 'remove failed'); process.exit(1); }
  state.installed = null;
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
} else if (args[0] === 'plugin' && args[1] === 'add') {
  if (state.failAdd) { console.error(typeof state.failAdd === 'string' ? state.failAdd : 'add failed'); process.exit(1); }
  let version = state.latestVersion;
  if (state.readFromBridge) {
    const manifestPath = path.join(state.readFromBridge, '.codex-plugin', 'plugin.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    version = manifest.version;
  }
  const targetId = state.addSilentWrongMarketplace || args[2];
  const mkt = String(targetId || '').split('@')[1] || 'crabshell-repo';
  state.installed = { id: targetId, version, sourceType: mkt === 'local-marketplace' ? 'local' : 'git' };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}
`);
  return bin;
}

// Upgrade an existing skill installation without touching the real host profiles.
{
  const old = makeFakePlugin('retired', '21.228.0');
  const plugin = makeFakePlugin('current', '21.229.0');
  const [name] = hs.RETIRED_SKILLS;
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  const target = path.join(old, 'codex-skills', name);
  write(path.join(target, 'SKILL.md'), '# old');
  for (const mode of ['manual', 'sync']) {
    const home = path.join(root, 'retired-' + mode);
    const skills = path.join(home, '.codex', 'skills');
    const link = path.join(skills, name);
    fs.mkdirSync(skills, { recursive: true });
    fs.symlinkSync(target, link, type);
    hs.refreshExistingCodexLinks(plugin, home, true);
    const preserved = fs.lstatSync(link).isSymbolicLink();
    if (mode === 'manual') {
      const result = spawnSync(process.execPath, [INSTALL_CODEX_SCRIPT, '--bridge-only', '--home=' + home, '--plugin-root=' + plugin], { encoding: 'utf8' });
      report.check('Codex manual upgrade', result.status === 0, result.stderr);
    } else hs.refreshExistingCodexLinks(plugin, home, false);
    report.check('Codex ' + mode + ' removes retired link only after dry run and retains source and current skills',
      preserved && !fs.lstatSync(link, { throwIfNoEntry: false }) && fs.existsSync(path.join(target, 'SKILL.md')) && fs.existsSync(path.join(skills, 'setup-project')));
    const agyState = path.join(home, 'agy.json');
    const stale = path.join(old, 'skills', name);
    const keep = path.join(plugin, 'skills', 'setup-project');
    write(path.join(stale, 'SKILL.md'), '# old');
    write(path.join(keep, 'SKILL.md'), '# current');
    const oldInstall = path.join(home, 'previous');
    write(path.join(oldInstall, 'hooks.json'), '{}');
    write(agyState, JSON.stringify({ installed: { name: 'crabshell', path: oldInstall, version: '21.228.0' },
      skillLinks: { [name]: stale, 'setup-project': keep }, calls: [] }));
    const agyBin = makeMockAgy('retired-' + mode, agyState);
    const success = mode === 'manual'
      ? spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, '--agy=' + agyBin, '--plugin-root=' + plugin]).status === 0
      : hs.syncAgy({ pluginRoot: plugin, agyBin }).status === 'updated';
    const installed = path.join(JSON.parse(fs.readFileSync(agyState, 'utf8')).installed.path, 'skills');
    report.check('agy ' + mode + ' removes only the retired link', success && !fs.lstatSync(path.join(installed, name), { throwIfNoEntry: false })
      && fs.existsSync(stale) && fs.existsSync(path.join(installed, 'setup-project')));
  }
  const foreign = path.join(root, 'vendor', 'codex-skills', name);
  write(path.join(foreign, 'SKILL.md'), '# foreign');
  write(path.join(root, 'vendor', '.codex-plugin', 'plugin.json'), '{"name":"other"}');
  for (const [kind, source] of [['user', null], ['foreign', foreign], ['other-skill', path.join(old, 'codex-skills', 'setup-project')]]) {
    const dest = path.join(root, 'retired-' + kind);
    const link = path.join(dest, name);
    fs.mkdirSync(dest, { recursive: true });
    if (source) fs.symlinkSync(source, link, type);
    else write(path.join(link, 'SKILL.md'), '# user');
    hs.retireSkillLinks(plugin, dest, 'codex-skills');
    report.check('kept ' + kind, fs.existsSync(path.join(link, 'SKILL.md')));
  }
}

// S1: default disabled -> shouldAutoSync false, no writes
{
  const home = path.join(root, 'home-default');
  fs.mkdirSync(home, { recursive: true });
  const plugin = makeFakePlugin('v225', '21.225.0', { home });
  const dec = hs.shouldAutoSync({ pluginRoot: plugin, home, env: {} });
  report.check('S1 default config leaves auto-sync disabled and writes nothing',
    !dec.run && dec.reason === 'disabled' && !fs.existsSync(hs.globalConfigPath(home)), JSON.stringify(dec));
}

// S2: --enable / --disable preserve existing ~/.crabshell/config.json keys
{
  const home = path.join(root, 'home-toggle');
  write(hs.globalConfigPath(home), JSON.stringify({ bestAnswer: { language: 'Korean' } }, null, 2));
  const en = spawnSync(process.execPath, [SYNC_SCRIPT, '--enable', `--home=${home}`, '--json'], { encoding: 'utf8' });
  const afterEn = JSON.parse(fs.readFileSync(hs.globalConfigPath(home), 'utf8'));
  const dis = spawnSync(process.execPath, [SYNC_SCRIPT, '--disable', `--home=${home}`, '--json'], { encoding: 'utf8' });
  const afterDis = JSON.parse(fs.readFileSync(hs.globalConfigPath(home), 'utf8'));
  report.check('S2 --enable and --disable toggle autoSyncHosts while preserving existing config keys',
    en.status === 0 && dis.status === 0 && afterEn.autoSyncHosts === true && afterEn.bestAnswer.language === 'Korean'
    && afterDis.autoSyncHosts === false && afterDis.bestAnswer.language === 'Korean', JSON.stringify({ afterEn, afterDis }));
}

// S3: only the folder an app installed syncs by itself; a copy elsewhere (D242) and a background run do not
{
  const home = path.join(root, 'home-dev');
  hs.setAutoSyncEnabled(true, home);
  const checkout = makeFakePlugin('dev', '21.225.0', { withGit: true });
  const copied = makeFakePlugin('copy', '21.225.0');
  const installed = makeFakePlugin('cache', '21.225.0', { home });
  const decDev = hs.shouldAutoSync({ pluginRoot: checkout, home, env: {} });
  const decCopy = hs.shouldAutoSync({ pluginRoot: copied, home, env: {} });
  const decCache = hs.shouldAutoSync({ pluginRoot: installed, home, env: {} });
  const decBg = hs.shouldAutoSync({ pluginRoot: installed, home, env: { CRABSHELL_BACKGROUND: '1' } });
  report.check('S3 the installed folder triggers; a checkout, a copied folder and a background env do not',
    !decDev.run && decDev.reason === 'not-installed' && !decCopy.run && decCopy.reason === 'not-installed'
    && decCache.run === true && !decBg.run && decBg.reason === 'env-suppressed',
    JSON.stringify({ decDev, decCopy, decCache, decBg }));
}

// S4: agy old version -> uninstall+install -> updated; rerun -> up-to-date (no uninstall)
{
  const agyStateFile = path.join(root, 'agy-s4.json');
  const oldDest = path.join(root, 'agy-old-224');
  write(path.join(oldDest, 'hooks.json'), JSON.stringify({ version: '21.224.0', hooks: {} }));
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: oldDest }, calls: [] }));
  const agyBin = makeMockAgy('s4', agyStateFile);
  const plugin = makeFakePlugin('agy225', '21.225.0');
  const first = hs.syncAgy({ pluginRoot: plugin, agyBin });
  const second = hs.syncAgy({ pluginRoot: plugin, agyBin });
  const agyState = JSON.parse(fs.readFileSync(agyStateFile, 'utf8'));
  const uninstallCount = agyState.calls.filter(c => c.startsWith('plugin uninstall')).length;
  report.check('S4 agy upgrades old version (uninstall + install) and skips when already up-to-date',
    first.status === 'updated' && first.from === '21.224.0' && first.to === '21.225.0'
    && second.status === 'up-to-date' && uninstallCount === 1, JSON.stringify({ first, second, calls: agyState.calls }));
}

// S5: Codex native upgrade + existing skill junctions; offline upgrade failure NEVER removes existing plugin
{
  const home = path.join(root, 'home-codex-ok');
  const oldPlugin = makeFakePlugin('old224', '21.224.0');
  const newPlugin = makeFakePlugin('new225', '21.225.0');
  const oldSkillLink = path.join(home, '.codex', 'skills', 'setup-project');
  fs.mkdirSync(path.dirname(oldSkillLink), { recursive: true });
  fs.symlinkSync(path.join(oldPlugin, 'codex-skills', 'setup-project'), oldSkillLink, process.platform === 'win32' ? 'junction' : 'dir');
  const codexStateFile = path.join(root, 'codex-s5-ok.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: false, calls: [] }));
  const codexBin = makeMockCodex('s5-ok', codexStateFile);
  const okRes = hs.syncCodex({ pluginRoot: newPlugin, home, codexBin });
  const newSyncSkillLink = path.join(home, '.codex', 'skills', 'sync-hosts');
  const linkedTarget = fs.realpathSync(oldSkillLink);
  const codexState = JSON.parse(fs.readFileSync(codexStateFile, 'utf8'));
  report.check('S5a Codex native plugin upgrades via marketplace upgrade -> remove -> add and refreshes existing skill junctions',
    okRes.status === 'updated' && okRes.to === '21.225.0'
    && linkedTarget === fs.realpathSync(path.join(newPlugin, 'codex-skills', 'setup-project'))
    && fs.existsSync(newSyncSkillLink)
    && codexState.calls.some(c => c.includes('marketplace upgrade crabshell-repo'))
    && codexState.calls.some(c => c.includes('plugin remove crabshell@crabshell-repo'))
    && codexState.calls.some(c => c.includes('plugin add crabshell@crabshell-repo')),
    JSON.stringify({ okRes, calls: codexState.calls }));

  // Offline failure case: upgrade fails -> remove must NOT be called
  const failHome = path.join(root, 'home-codex-fail');
  fs.mkdirSync(failHome, { recursive: true });
  const failStateFile = path.join(root, 'codex-s5-fail.json');
  write(failStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: true, calls: [] }));
  const failBin = makeMockCodex('s5-fail', failStateFile);
  const failRes = hs.syncCodex({ pluginRoot: newPlugin, home: failHome, codexBin: failBin });
  const failState = JSON.parse(fs.readFileSync(failStateFile, 'utf8'));
  report.check('S5b Codex marketplace upgrade failure preserves existing install and never calls remove',
    failRes.status === 'error' && failState.installed && failState.installed.version === '21.224.0'
    && !failState.calls.some(c => c.includes('plugin remove')),
    JSON.stringify({ failRes, calls: failState.calls, installed: failState.installed }));
}

// S6: runHostSync records state, suppresses repeat for same version, triggers on next version, notice consumed once
{
  const home = path.join(root, 'home-full');
  hs.setAutoSyncEnabled(true, home);
  const agyStateFile = path.join(root, 'agy-s6.json');
  const oldDest = path.join(root, 'agy-s6-old');
  write(path.join(oldDest, 'hooks.json'), '{}');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: oldDest }, calls: [] }));
  const codexStateFile = path.join(root, 'codex-s6.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: false, calls: [] }));
  const agyBin = makeMockAgy('s6', agyStateFile);
  const codexBin = makeMockCodex('s6', codexStateFile);
  const plugin225 = makeFakePlugin('s6-225', '21.225.0', { home });
  const plugin226 = makeFakePlugin('s6-226', '21.226.0', { home });

  const rec = hs.runHostSync({ pluginRoot: plugin225, home, sourceHost: 'claude', background: true, agyBin, codexBin });
  const again = hs.shouldAutoSync({ pluginRoot: plugin225, home, env: {} });
  const nextVer = hs.shouldAutoSync({ pluginRoot: plugin226, home, env: {} });
  const note1 = hs.consumeHostSyncNotice({ pluginRoot: plugin225, home, env: {} });
  const note2 = hs.consumeHostSyncNotice({ pluginRoot: plugin225, home, env: {} });
  report.check('S6 runHostSync updates both hosts, suppresses same version, triggers next version, and emits notice once',
    rec.status === 'ok' && rec.results.agy.status === 'updated' && rec.results.codex.status === 'updated'
    && !again.run && again.reason === 'already-synced' && nextVer.run === true
    && note1.includes('v21.225.0') && note1.includes('agy=updated') && note1.includes('codex=updated') && note2 === '',
    JSON.stringify({ rec, again, nextVer, note1, note2 }));
}

// S7: run lock blocks concurrent live holder and recovers dead PID stale lock
{
  const home = path.join(root, 'home-lock');
  const plugin = makeFakePlugin('lock225', '21.225.0');
  const agyBin = makeMockAgy('s7', path.join(root, 'agy-s7.json'));
  const codexBin = makeMockCodex('s7', path.join(root, 'codex-s7.json'));
  write(hs.hostSyncLockPath(home), JSON.stringify({ pid: process.pid, token: 'live', startedAt: new Date().toISOString() }));
  const blocked = hs.runHostSync({ pluginRoot: plugin, home, agyBin, codexBin });
  // Dead PID lock is recovered automatically
  write(hs.hostSyncLockPath(home), JSON.stringify({ pid: 999999, token: 'dead', startedAt: new Date(Date.now() - 600000).toISOString() }));
  const recovered = hs.runHostSync({ pluginRoot: plugin, home, agyBin, codexBin });
  report.check('S7 live lock skips concurrent sync and dead stale lock is recovered cleanly',
    blocked.skipped === true && blocked.reason === 'lock-busy' && !recovered.skipped && recovered.status === 'ok',
    JSON.stringify({ blocked, recovered }));
}

// S8: sync-hosts.js CLI --status --json and --dry-run
{
  const home = path.join(root, 'home-cli');
  hs.setAutoSyncEnabled(true, home);
  const plugin = makeFakePlugin('cli225', '21.225.0');
  const st = spawnSync(process.execPath, [SYNC_SCRIPT, '--status', '--json', `--home=${home}`, `--plugin-root=${plugin}`], { encoding: 'utf8' });
  const parsedSt = st.status === 0 ? JSON.parse(st.stdout) : null;
  const dry = spawnSync(process.execPath, [SYNC_SCRIPT, '--dry-run', '--json', `--home=${home}`, `--plugin-root=${plugin}`, `--agy=${makeMockAgy('s8', path.join(root, 'agy-s8.json'))}`, `--codex=${makeMockCodex('s8', path.join(root, 'codex-s8.json'))}`], { encoding: 'utf8' });
  const parsedDry = dry.status === 0 ? JSON.parse(dry.stdout) : null;
  const bad = spawnSync(process.execPath, [SYNC_SCRIPT, '--unknown-flag-xyz'], { encoding: 'utf8' });
  report.check('S8 sync-hosts CLI --status, --dry-run (no state write) and unknown-flag rejection work',
    parsedSt && parsedSt.autoSyncHosts === true && parsedSt.version === '21.225.0'
    && parsedDry && parsedDry.status === 'dry-run' && !fs.existsSync(hs.hostSyncStatePath(home))
    && bad.status !== 0, JSON.stringify({ parsedSt, parsedDry, badStatus: bad.status }));
}

// H1: a folder counts as installed by where it is (Codex / Claude / agy), not by files that came with it (D242)
{
  const home = path.join(root, 'home-h1');
  hs.setAutoSyncEnabled(true, home);
  const makeAt = (dir, { marker = null } = {}) => {
    write(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.225.0' }));
    write(path.join(dir, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.225.0' }));
    write(path.join(dir, '.antigravity-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.225.0' }));
    write(path.join(dir, 'hooks.json'), JSON.stringify({ hooks: {} }));
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    if (marker) write(path.join(dir, marker), '{}');
    return dir;
  };
  const codexCache = makeAt(path.join(home, '.codex', 'plugins', 'cache', 'crabshell-repo', 'crabshell', '21.225.0'));
  const claudeCache = makeAt(path.join(home, '.claude', 'plugins', 'cache', 'crabshell-marketplace', 'crabshell', '21.225.0'));
  const agyCache = makeAt(path.join(home, '.gemini', 'config', 'plugins', 'crabshell'));
  const customCodexHome = path.join(root, 'custom-codex-home');
  const customCodexCache = makeAt(path.join(customCodexHome, 'plugins', 'cache', 'crabshell-repo', 'crabshell', '21.225.0'));
  const customClaudeDir = path.join(root, 'custom-claude-dir');
  const customClaudeCache = makeAt(path.join(customClaudeDir, 'plugins', 'cache', 'crabshell-marketplace', 'crabshell', '21.225.0'));
  const markerOnly = makeAt(path.join(root, 'marker-codex-install'), { marker: '.codex-marketplace-install.json' });
  const inUseOnly = makeAt(path.join(root, 'marker-in-use'), { marker: '.in_use' });
  const realDev = makeAt(path.join(root, 'real-dev-repo'));
  const copies = [markerOnly, inUseOnly, realDev];

  const envCustom = { CODEX_HOME: customCodexHome, CLAUDE_CONFIG_DIR: customClaudeDir };
  const status = (pluginRoot, ...flags) => spawnSync(process.execPath, [SYNC_SCRIPT, '--status', ...flags, `--home=${home}`, `--plugin-root=${pluginRoot}`], { encoding: 'utf8' });
  const installedStatus = status(codexCache, '--json');
  const copyStatus = status(inUseOnly);
  const starts = copies.map(pluginRoot => hs.maybeStartHostSync({ pluginRoot, home, env: {} }));

  const ok = [codexCache, claudeCache, agyCache].every(dir => hs.isInstalledPluginCache(dir, { home, env: {} }))
    && [customCodexCache, customClaudeCache].every(dir => hs.isInstalledPluginCache(dir, { home, env: envCustom }))
    && copies.every(dir => !hs.isInstalledPluginCache(dir, { home, env: {} }))
    && hs.shouldAutoSync({ pluginRoot: codexCache, home, env: {} }).run === true
    && starts.every(start => start.started === false && start.reason === 'not-installed')
    && installedStatus.status === 0 && JSON.parse(installedStatus.stdout).installed === true
    && copyStatus.status === 0 && /not an installed plugin: no automatic sync/.test(copyStatus.stdout);
  report.check('H1 the plugin folders of the three apps count as installed; a copy with .git, .in_use or a marketplace file does not and starts no sync',
    ok, JSON.stringify({ starts, installed: installedStatus.stdout, copy: copyStatus.stdout }));
}

// H2a: Semver direction prevents downgrades (syncAgy, syncCodex native & bridge-link, shouldAutoSync)
{
  const home = path.join(root, 'home-h2a');
  hs.setAutoSyncEnabled(true, home);
  const plugin225 = makeFakePlugin('h2a-225', '21.225.0', { home });
  const plugin226 = makeFakePlugin('h2a-226', '21.226.0', { home });

  const cmpOk = hs.compareSemver('v21.226.0+build.1', '21.225.0') === 1
    && hs.compareSemver('21.225.0-beta.2', '21.225.0-beta.10') === -1
    && hs.compareSemver('21.225.0-rc.1', '21.225.0') === -1
    && hs.compareSemver('21.225.0', '21.225.0') === 0
    && hs.compareSemver('not-a-version', '21.225.0') === null;

  // agy has newer 21.226.0 -> syncAgy from 21.225.0 skips without uninstall
  const agyStateFile = path.join(root, 'agy-h2a.json');
  const agyDest = path.join(root, 'agy-h2a-226');
  write(path.join(agyDest, 'hooks.json'), '{}');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.226.0', path: agyDest }, calls: [] }));
  const agyBin = makeMockAgy('h2a', agyStateFile);
  const agyRes = hs.syncAgy({ pluginRoot: plugin225, agyBin });
  const agyCalls = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).calls;

  // codex native has newer 21.226.0 -> syncCodex from 21.225.0 skips without upgrade/remove
  const codexStateFile = path.join(root, 'codex-h2a.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.226.0' }, latestVersion: '21.226.0', calls: [] }));
  const codexBin = makeMockCodex('h2a', codexStateFile);
  const codexRes = hs.syncCodex({ pluginRoot: plugin225, home, codexBin });
  const codexCalls = JSON.parse(fs.readFileSync(codexStateFile, 'utf8')).calls;

  // codex links-only bridge points to newer 21.226.0 -> syncCodex from 21.225.0 preserves bridge link
  const linkHome = path.join(root, 'home-h2a-links');
  const bridgeLink = path.join(linkHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(bridgeLink), { recursive: true });
  fs.symlinkSync(plugin226, bridgeLink, process.platform === 'win32' ? 'junction' : 'dir');
  const emptyCodexFile = path.join(root, 'codex-h2a-empty.json');
  write(emptyCodexFile, JSON.stringify({ installed: null, latestVersion: '21.225.0', calls: [] }));
  const linkRes = hs.syncCodex({ pluginRoot: plugin225, home: linkHome, codexBin: makeMockCodex('h2a-empty', emptyCodexFile) });
  const bridgeStill226 = fs.realpathSync(bridgeLink).toLowerCase() === fs.realpathSync(plugin226).toLowerCase();

  // state at 21.226.0 -> shouldAutoSync for 21.225.0 returns older-version
  hs.writeSyncState({ lastAttemptVersion: '21.226.0', lastAttemptRoot: plugin226, attemptedRoots: [plugin226], results: {} }, home);
  const olderDec = hs.shouldAutoSync({ pluginRoot: plugin225, home, env: {} });
  const noticeSkippedNewer = hs.formatSyncNotice({
    noticePending: true,
    lastAttemptVersion: '21.225.0',
    results: { agy: { status: 'skipped-newer' }, codex: { status: 'skipped-newer' } },
  });

  report.check('H2a semver direction blocks downgrades in syncAgy, syncCodex (native + links), and shouldAutoSync',
    cmpOk
    && agyRes.status === 'skipped-newer' && !agyCalls.some(c => c.includes('uninstall'))
    && codexRes.status === 'skipped-newer' && !codexCalls.some(c => c.includes('upgrade') || c.includes('remove'))
    && linkRes.status === 'skipped-newer' && bridgeStill226
    && !olderDec.run && olderDec.reason === 'older-version'
    && noticeSkippedNewer === '',
    JSON.stringify({ cmpOk, agyRes, codexRes, linkRes, bridgeStill226, olderDec, noticeSkippedNewer }));
}

// H2b: Alternating cache roots for the same version converge without ping-pong loops
{
  const home = path.join(root, 'home-h2b');
  hs.setAutoSyncEnabled(true, home);
  const agyRoot = makeFakePlugin('h2b-agy', '21.225.0', { home, app: 'agy' });
  const codexRoot = makeFakePlugin('h2b-codex', '21.225.0', { home, app: 'codex' });
  const claudeRoot = makeFakePlugin('h2b-claude', '21.225.0', { home, app: 'claude' });

  const agyStateFile = path.join(root, 'agy-h2b.json');
  const agyOld = path.join(root, 'agy-h2b-old');
  write(path.join(agyOld, 'hooks.json'), '{}');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: agyOld }, calls: [] }));
  const codexStateFile = path.join(root, 'codex-h2b.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', calls: [] }));
  const agyBin = makeMockAgy('h2b', agyStateFile);
  const codexBin = makeMockCodex('h2b', codexStateFile);

  // 1. agy runs first -> updates codex, skips agy (skipped-source)
  const run1 = hs.runHostSync({ pluginRoot: agyRoot, home, sourceHost: 'agy', background: true, agyBin, codexBin });
  // 2. codex starts -> agy was skipped-source, so codex SHOULD run to sync agy
  const decCodex = hs.shouldAutoSync({ pluginRoot: codexRoot, home, host: 'codex', env: {} });
  const run2 = hs.runHostSync({ pluginRoot: codexRoot, home, sourceHost: 'codex', background: true, agyBin, codexBin });
  const saved = hs.readSyncState(home);
  // 3. Now all hosts have non-skipped-source results -> claude, agy, codex ALL skip as already-synced
  const decClaude = hs.shouldAutoSync({ pluginRoot: claudeRoot, home, host: 'claude', env: {} });
  const decAgyAgain = hs.shouldAutoSync({ pluginRoot: agyRoot, home, host: 'agy', env: {} });
  const decCodexAgain = hs.shouldAutoSync({ pluginRoot: codexRoot, home, host: 'codex', env: {} });

  report.check('H2b alternating cache roots merge attemptedRoots & non-skipped results and stop re-triggering',
    run1.results.codex.status === 'updated' && run1.results.agy.status === 'skipped-source'
    && decCodex.run === true
    && run2.results.agy.status === 'updated' && saved.results.codex.status === 'updated'
    && Array.isArray(saved.attemptedRoots) && saved.attemptedRoots.length === 2
    && !decClaude.run && decClaude.reason === 'already-synced'
    && !decAgyAgain.run && decAgyAgain.reason === 'already-synced'
    && !decCodexAgain.run && decCodexAgain.reason === 'already-synced',
    JSON.stringify({ run1, decCodex, run2, saved, decClaude, decAgyAgain, decCodexAgain }));
}

// H2c: hosts that failed for another installed copy are not synced yet: this copy tries once, then stops (D245)
{
  const home = path.join(root, 'home-h2c');
  hs.setAutoSyncEnabled(true, home);
  const otherRoot = path.join(root, 'h2c-other-profile', 'plugins', 'cache', 'crabshell-marketplace', 'crabshell', '21.225.0');
  const ownRoot = makeFakePlugin('h2c-own', '21.225.0', { home, app: 'claude' });
  const failed = { status: 'error', reason: 'x' };
  const stateWith = (attemptedRoots, results) => hs.writeSyncState({
    lastAttemptVersion: '21.225.0', lastAttemptRoot: otherRoot, attemptedRoots, results,
  }, home);
  const decide = () => hs.shouldAutoSync({ pluginRoot: ownRoot, home, host: 'claude', env: {} });

  stateWith([otherRoot], { agy: failed, codex: failed });
  const bothFailed = decide();
  stateWith([otherRoot], { agy: { status: 'updated' }, codex: failed });
  const oneFailed = decide();
  stateWith([otherRoot], { agy: { status: 'updated' }, codex: { status: 'up-to-date' } });
  const noneFailed = decide();
  stateWith([otherRoot, ownRoot], { agy: failed, codex: failed });
  const ownTried = decide();

  report.check('H2c a failure recorded by another copy does not count as synced; each copy still tries once',
    bothFailed.run === true && oneFailed.run === true
    && !noneFailed.run && noneFailed.reason === 'already-synced'
    && !ownTried.run && ownTried.reason === 'already-synced',
    JSON.stringify({ bothFailed, oneFailed, noneFailed, ownTried }));
}

// H3: Malformed manifest/hooks JSON rejected pre-uninstall, and self-uninstall blocked in syncAgy & install-agy
{
  const agyStateFile = path.join(root, 'agy-h3.json');
  const installedDir = makeFakePlugin('h3-installed', '21.224.0');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: installedDir }, calls: [] }));
  const agyBin = makeMockAgy('h3', agyStateFile);

  const badHooksPlugin = makeFakePlugin('h3-bad-hooks', '21.225.0');
  write(path.join(badHooksPlugin, 'hooks.json'), '{not-json');
  const badManifestPlugin = makeFakePlugin('h3-bad-manifest', '21.225.0');
  write(path.join(badManifestPlugin, '.antigravity-plugin', 'plugin.json'), '{"name":"crabshell"}');

  const resBadHooks = hs.syncAgy({ pluginRoot: badHooksPlugin, agyBin, dryRun: true });
  const resBadManifest = hs.syncAgy({ pluginRoot: badManifestPlugin, agyBin });
  const resSelf = hs.syncAgy({ pluginRoot: installedDir, agyBin, force: true });

  const cliBadHooks = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, `--plugin-root=${badHooksPlugin}`, `--agy=${agyBin}`], { encoding: 'utf8' });
  const cliSelf = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, `--plugin-root=${installedDir}`, `--agy=${agyBin}`], { encoding: 'utf8' });
  const agyCalls = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).calls;
  const uninstalled = agyCalls.some(c => c.includes('uninstall'));

  report.check('H3 malformed JSON and self-uninstall are refused before any agy uninstall in syncAgy and install-agy',
    resBadHooks.status === 'error' && resBadManifest.status === 'error'
    && resSelf.status === 'error' && /own installed directory/i.test(resSelf.reason)
    && cliBadHooks.status !== 0 && cliSelf.status !== 0 && /own installed directory/i.test(cliSelf.stderr)
    && !uninstalled,
    JSON.stringify({ resBadHooks, resBadManifest, resSelf, cliBadHooksStatus: cliBadHooks.status, cliSelfStatus: cliSelf.status, agyCalls }));
}

// H4: Live PID >staleMs never displaced; concurrent notice consumption emits once; install-codex respects lock
{
  const home = path.join(root, 'home-h4');
  const plugin = makeFakePlugin('h4-225', '21.225.0');
  const agyBin = makeMockAgy('h4', path.join(root, 'agy-h4.json'));
  const codexBin = makeMockCodex('h4', path.join(root, 'codex-h4.json'));

  // (a) Live PID lock older than staleMs (2 hours ago) must NOT be displaced
  const oldLiveLock = { pid: process.pid, token: 'live-old-token', startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() };
  write(hs.hostSyncLockPath(home), JSON.stringify(oldLiveLock));
  const liveBlocked = hs.runHostSync({ pluginRoot: plugin, home, agyBin, codexBin, staleMs: 1000 });
  const lockStillIntact = JSON.parse(fs.readFileSync(hs.hostSyncLockPath(home), 'utf8')).token === 'live-old-token';

  // (d) install-codex fails non-zero without printing Done. while live sync lock is held
  const installLocked = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${home}`, `--plugin-root=${plugin}`, `--codex=${codexBin}`,
  ], { encoding: 'utf8' });

  // Clean live lock; verify fresh corrupt lock is treated as busy, old corrupt lock is recovered
  fs.rmSync(hs.hostSyncLockPath(home), { force: true });
  write(hs.hostSyncLockPath(home), '{in-flight');
  const freshCorruptBlocked = hs.withSyncRunLock(home, () => 'ran', { staleMs: 60000 });
  const past = new Date(Date.now() - 120000);
  fs.utimesSync(hs.hostSyncLockPath(home), past, past);
  const oldCorruptRecovered = hs.withSyncRunLock(home, () => 'recovered', { staleMs: 1000 });

  // (c) Concurrent notice consumption across 5 parallel Node processes -> exactly 1 consumes it
  const noticeHome = path.join(root, 'home-h4-notice');
  hs.writeSyncState({
    lastAttemptVersion: '21.225.0',
    lastAttemptRoot: plugin,
    noticePending: true,
    results: { agy: { status: 'updated', to: '21.225.0' }, codex: { status: 'up-to-date' } },
  }, noticeHome);
  const consumerScript = `const hs = require(${JSON.stringify(path.join(__dirname, 'core', 'host-sync.js'))}); console.log(JSON.stringify(hs.consumeHostSyncNotice({ home: ${JSON.stringify(noticeHome)}, pluginRoot: ${JSON.stringify(plugin)}, env: {} })));`;
  const parallelDriver = path.join(root, 'h4-parallel-driver.js');
  write(parallelDriver, `'use strict';
const { spawn } = require('child_process');
const code = ${JSON.stringify(consumerScript)};
Promise.all(Array.from({ length: 5 }, () => new Promise(resolve => {
  const c = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  c.stdout.on('data', d => { out += d; });
  c.on('close', () => { try { resolve(JSON.parse(out.trim())); } catch { resolve(''); } });
}))).then(res => console.log(JSON.stringify(res)));
`);
  const parRes = spawnSync(process.execPath, [parallelDriver], { encoding: 'utf8', timeout: 15000 });
  const notices = parRes.status === 0 ? JSON.parse(parRes.stdout.trim()) : [];
  const nonEmptyCount = notices.filter(Boolean).length;

  report.check('H4 live >staleMs lock stays intact, install-codex honors lock, corrupt lock recovery works, and parallel notice consumption emits once',
    liveBlocked.skipped === true && liveBlocked.reason === 'lock-busy' && lockStillIntact
    && installLocked.status !== 0 && !installLocked.stdout.includes('Done.')
    && freshCorruptBlocked.skipped === true && oldCorruptRecovered === 'recovered'
    && nonEmptyCount === 1,
    JSON.stringify({ liveBlocked, lockStillIntact, installLockedStatus: installLocked.status, freshCorruptBlocked, oldCorruptRecovered, notices }));
}

// H5: Third-party skill junctions are preserved and Codex upgrade failure mutates zero junctions
{
  const home = path.join(root, 'home-h5');
  const oldPlugin = makeFakePlugin('h5-old', '21.224.0');
  const newPlugin = makeFakePlugin('h5-new', '21.225.0');
  const thirdPartyRoot = path.join(root, 'other-vendor');
  write(path.join(thirdPartyRoot, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'third-party-plugin', version: '1.0.0' }));
  write(path.join(thirdPartyRoot, 'codex-skills', 'setup-project', 'SKILL.md'), '---\nname: setup-project\n---\n');

  const skillsDir = path.join(home, '.codex', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  const thirdPartyLink = path.join(skillsDir, 'setup-project');
  const crabshellLink = path.join(skillsDir, 'sync-hosts');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(path.join(thirdPartyRoot, 'codex-skills', 'setup-project'), thirdPartyLink, linkType);
  fs.symlinkSync(path.join(oldPlugin, 'codex-skills', 'sync-hosts'), crabshellLink, linkType);

  // First: failing Codex upgrade must NOT touch crabshellLink OR thirdPartyLink
  const failStateFile = path.join(root, 'codex-h5-fail.json');
  write(failStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: true, calls: [] }));
  const failRes = hs.syncCodex({ pluginRoot: newPlugin, home, codexBin: makeMockCodex('h5-fail', failStateFile) });
  const linkUnchangedOnFail = fs.realpathSync(crabshellLink).toLowerCase() === fs.realpathSync(path.join(oldPlugin, 'codex-skills', 'sync-hosts')).toLowerCase();

  // Second: succeeding Codex upgrade refreshes crabshellLink, leaves thirdPartyLink untouched
  const okStateFile = path.join(root, 'codex-h5-ok.json');
  write(okStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: false, calls: [] }));
  const okRes = hs.syncCodex({ pluginRoot: newPlugin, home, codexBin: makeMockCodex('h5-ok', okStateFile) });
  const thirdPartyPreserved = fs.realpathSync(thirdPartyLink).toLowerCase() === fs.realpathSync(path.join(thirdPartyRoot, 'codex-skills', 'setup-project')).toLowerCase();
  const crabshellUpdated = fs.realpathSync(crabshellLink).toLowerCase() === fs.realpathSync(path.join(newPlugin, 'codex-skills', 'sync-hosts')).toLowerCase();

  report.check('H5 third-party skill junctions are preserved and failing Codex upgrade mutates zero junctions',
    failRes.status === 'error' && linkUnchangedOnFail
    && okRes.status === 'updated' && thirdPartyPreserved && crabshellUpdated
    && !hs.isCrabshellSkillLink(thirdPartyLink) && hs.isCrabshellSkillLink(crabshellLink),
    JSON.stringify({ failRes, linkUnchangedOnFail, okRes, thirdPartyPreserved, crabshellUpdated }));
}

// M1: Post-install version verification catches stale agy/Codex versions and unpublished marketplace pre-remove
{
  const plugin225 = makeFakePlugin('m1-225', '21.225.0');

  // agy returns 21.224.0 after install -> error
  const agyStateFile = path.join(root, 'agy-m1.json');
  const agyOld = path.join(root, 'agy-m1-old');
  write(path.join(agyOld, 'hooks.json'), '{}');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: agyOld }, installVersionOverride: '21.224.0', calls: [] }));
  const agyStale = hs.syncAgy({ pluginRoot: plugin225, agyBin: makeMockAgy('m1', agyStateFile) });

  // Codex pre-remove check: marketplace sourcePath still at 21.224.0 -> stops BEFORE remove
  const homePre = path.join(root, 'home-m1-pre');
  const staleMktDir = makeFakePlugin('m1-stale-mkt', '21.224.0');
  const preStateFile = path.join(root, 'codex-m1-pre.json');
  write(preStateFile, JSON.stringify({
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0', sourcePath: staleMktDir },
    latestVersion: '21.224.0',
    calls: [],
  }));
  const codexPre = hs.syncCodex({ pluginRoot: plugin225, home: homePre, codexBin: makeMockCodex('m1-pre', preStateFile) });
  const preCalls = JSON.parse(fs.readFileSync(preStateFile, 'utf8')).calls;

  // Codex post-add check: add installs stale 21.224.0 -> error, no link mutation
  const homePost = path.join(root, 'home-m1-post');
  const postStateFile = path.join(root, 'codex-m1-post.json');
  write(postStateFile, JSON.stringify({
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' },
    latestVersion: '21.224.0',
    calls: [],
  }));
  const codexPost = hs.syncCodex({ pluginRoot: plugin225, home: homePost, codexBin: makeMockCodex('m1-post', postStateFile) });

  // Codex post-add missing version -> error
  const emptyVerState = path.join(root, 'codex-m1-empty.json');
  write(emptyVerState, JSON.stringify({
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' },
    latestVersion: '',
    calls: [],
  }));
  const codexEmpty = hs.syncCodex({ pluginRoot: plugin225, home: homePost, codexBin: makeMockCodex('m1-empty', emptyVerState) });

  report.check('M1 stale agy and Codex post-install versions (and unpublished marketplace pre-remove) are rejected',
    agyStale.status === 'error' && /does not match target/i.test(agyStale.reason)
    && codexPre.status === 'error' && /not published yet/i.test(codexPre.reason) && !preCalls.some(c => c.includes('plugin remove'))
    && codexPost.status === 'error' && /instead of target/i.test(codexPost.reason)
    && codexEmpty.status === 'error' && /version missing/i.test(codexEmpty.reason),
    JSON.stringify({ agyStale, codexPre, preCalls, codexPost, codexEmpty }));
}

// M5: install-codex fails non-zero on error, --dry-run --enable writes nothing, --background is gated
{
  const plugin = makeFakePlugin('m5-225', '21.225.0');
  const devPlugin = makeFakePlugin('m5-dev', '21.225.0', { withGit: true });

  // (a) install-codex exits non-zero and omits Done. when native codex refresh fails
  const failHome = path.join(root, 'home-m5-install');
  const failState = path.join(root, 'codex-m5-fail.json');
  write(failState, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: true, calls: [] }));
  const installFail = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${failHome}`, `--plugin-root=${plugin}`, `--codex=${makeMockCodex('m5-fail', failState)}`,
  ], { encoding: 'utf8' });

  // (b) --dry-run --enable does not create/write config.json; conflicting flags rejected
  const dryHome = path.join(root, 'home-m5-dry');
  const dryEn = spawnSync(process.execPath, [SYNC_SCRIPT, '--dry-run', '--enable', `--home=${dryHome}`, '--json'], { encoding: 'utf8' });
  const dryEnJson = dryEn.status === 0 ? JSON.parse(dryEn.stdout) : null;
  const badCombo1 = spawnSync(process.execPath, [SYNC_SCRIPT, '--status', '--enable'], { encoding: 'utf8' });
  const badCombo2 = spawnSync(process.execPath, [SYNC_SCRIPT, '--background', '--status'], { encoding: 'utf8' });

  // (c) --background exits silently with 0 and writes no state when disabled OR not run from an installed folder
  const bgDisabledHome = path.join(root, 'home-m5-bg-dis');
  const bgDisabledPlugin = makeFakePlugin('m5-bg-dis', '21.225.0', { home: bgDisabledHome });
  const bgAgyFile = path.join(root, 'agy-m5-bg.json');
  const bgAgyBin = makeMockAgy('m5-bg', bgAgyFile);
  const bgCodexBin = makeMockCodex('m5-bg', path.join(root, 'codex-m5-bg.json'));
  const bgDis = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', `--home=${bgDisabledHome}`, `--plugin-root=${bgDisabledPlugin}`, `--agy=${bgAgyBin}`, `--codex=${bgCodexBin}`,
  ], { encoding: 'utf8', env: { ...process.env, CRABSHELL_BACKGROUND: '1' } });

  const bgDevHome = path.join(root, 'home-m5-bg-dev');
  hs.setAutoSyncEnabled(true, bgDevHome);
  const bgDev = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', `--home=${bgDevHome}`, `--plugin-root=${devPlugin}`, `--agy=${bgAgyBin}`, `--codex=${bgCodexBin}`,
  ], { encoding: 'utf8', env: { ...process.env, CRABSHELL_BACKGROUND: '1' } });

  // Enabled + installed cache copy + CRABSHELL_BACKGROUND=1 DOES execute
  const bgOkHome = path.join(root, 'home-m5-bg-ok');
  hs.setAutoSyncEnabled(true, bgOkHome);
  const bgOkPlugin = makeFakePlugin('m5-bg-ok', '21.225.0', { home: bgOkHome });
  const bgOk = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', `--home=${bgOkHome}`, `--plugin-root=${bgOkPlugin}`, `--agy=${bgAgyBin}`, `--codex=${bgCodexBin}`,
  ], { encoding: 'utf8', env: { ...process.env, CRABSHELL_BACKGROUND: '1' } });

  report.check('M5 install-codex exits non-zero on failure, --dry-run --enable writes nothing, and --background enforces gating',
    installFail.status !== 0 && !installFail.stdout.includes('Done.') && installFail.stderr.includes('install-codex: ERROR:')
    && dryEn.status === 0 && dryEnJson && dryEnJson.dryRun === true && dryEnJson.wouldSet === true && !fs.existsSync(hs.globalConfigPath(dryHome))
    && badCombo1.status !== 0 && badCombo2.status !== 0
    && bgDis.status === 0 && !fs.existsSync(hs.hostSyncStatePath(bgDisabledHome))
    && bgDev.status === 0 && !fs.existsSync(hs.hostSyncStatePath(bgDevHome))
    && bgOk.status === 0 && fs.existsSync(hs.hostSyncStatePath(bgOkHome)),
    JSON.stringify({
      installFailStatus: installFail.status,
      dryEnJson,
      badCombos: [badCombo1.status, badCombo2.status],
      bgDisState: fs.existsSync(hs.hostSyncStatePath(bgDisabledHome)),
      bgDevState: fs.existsSync(hs.hostSyncStatePath(bgDevHome)),
      bgOkState: fs.existsSync(hs.hostSyncStatePath(bgOkHome)),
    }));
}

// M6: Real junction execution of codex-skills/sync-hosts/scripts/sync-hosts.js
{
  const jHome = path.join(root, 'home-m6');
  const junctionDir = path.join(jHome, '.codex', 'skills', 'sync-hosts');
  fs.mkdirSync(path.dirname(junctionDir), { recursive: true });
  fs.symlinkSync(path.join(REPO_ROOT, 'codex-skills', 'sync-hosts'), junctionDir, process.platform === 'win32' ? 'junction' : 'dir');
  const wrapper = path.join(junctionDir, 'scripts', 'sync-hosts.js');
  const res = spawnSync(process.execPath, [wrapper, '--status', '--json', `--home=${jHome}`], { encoding: 'utf8' });
  const parsed = res.status === 0 ? JSON.parse(res.stdout) : null;
  report.check('M6 codex-skills/sync-hosts/scripts/sync-hosts.js runs cleanly through a real junction',
    res.status === 0 && parsed && typeof parsed.version === 'string' && parsed.version.length > 0 && parsed.autoSyncHosts === false,
    JSON.stringify({ status: res.status, stderr: res.stderr, parsed }));
}

// D247: a run killed between agy uninstall and install leaves a note, and the next run puts agy back;
// an agy without the plugin and without a note stays as it is.
{
  const home = path.join(root, 'home-cut');
  hs.setAutoSyncEnabled(true, home);
  const plugin = makeFakePlugin('cut-new', '21.243.1', { home });
  const agyFile = path.join(root, 'agy-cut.json');
  const oldDest = path.join(root, 'agy-cut-old');
  write(path.join(oldDest, 'hooks.json'), '{}');
  write(agyFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.242.1', path: oldDest }, killSyncOnInstallOnce: true, calls: [] }));
  const run = () => spawnSync(process.execPath, [SYNC_SCRIPT, '--background', `--home=${home}`, `--plugin-root=${plugin}`,
    `--agy=${makeMockAgy('cut', agyFile)}`, `--codex=${makeMockCodex('cut', path.join(root, 'codex-cut.json'))}`], { encoding: 'utf8' });
  const readAgy = () => JSON.parse(fs.readFileSync(agyFile, 'utf8'));
  run();
  const cut = { installed: readAgy().installed, note: hs.removedHosts(home), recorded: fs.existsSync(hs.hostSyncStatePath(home)) };
  run();
  const state = hs.readSyncState(home);
  report.check('D247 a run cut off after agy uninstall is finished by the next run',
    cut.installed === null && cut.note.agy && cut.note.agy.version === '21.242.1' && !cut.recorded
    && readAgy().installed && readAgy().installed.version === '21.243.1'
    && state.results.agy.status === 'updated' && state.results.agy.from === '21.242.1' && Object.keys(hs.removedHosts(home)).length === 0,
    JSON.stringify({ cut, now: readAgy(), state, note: hs.removedHosts(home) }));

  // The same version again (--force) cut off: the finished run before it does not count for that host.
  const decide = () => hs.shouldAutoSync({ pluginRoot: plugin, home, env: {} });
  const finished = decide();
  const noteAt = at => write(path.join(hs.globalDir(home), 'host-sync-removed.json'), JSON.stringify({ agy: { version: '21.243.1', at } }));
  noteAt(new Date(Date.parse(state.at) + 1000).toISOString());
  const cutAfter = decide();
  noteAt(new Date(Date.parse(state.at) - 1000).toISOString());
  const failedBefore = decide();
  fs.rmSync(path.join(hs.globalDir(home), 'host-sync-removed.json'));
  report.check('D247 a cut-off reinstall of the same version runs again; a finished run that failed does not repeat every session',
    !finished.run && cutAfter.run && !failedBefore.run && failedBefore.reason === 'already-synced', JSON.stringify({ finished, cutAfter, failedBefore }));

  const byUser = path.join(root, 'agy-by-user.json');
  write(byUser, JSON.stringify({ installed: null, calls: [] }));
  const res = hs.syncAgy({ pluginRoot: plugin, home, agyBin: makeMockAgy('by-user', byUser) });
  report.check('D247 an agy the user took the plugin out of is not given it back',
    res.status === 'not-installed' && !JSON.parse(fs.readFileSync(byUser, 'utf8')).calls.some(c => c.includes('plugin install')), JSON.stringify(res));
}

// D247: Codex already has the version (it upgrades by itself) and only a link is old: the link follows,
// the plugin is not removed and added again.
{
  const home = path.join(root, 'home-links');
  const old = makeFakePlugin('links-old', '21.242.1');
  const plugin = makeFakePlugin('links-new', '21.243.1');
  const link = path.join(home, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(old, link, process.platform === 'win32' ? 'junction' : 'dir');
  const codexFile = path.join(root, 'codex-links.json');
  write(codexFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.243.1' }, latestVersion: '21.243.1', calls: [] }));
  const res = hs.syncCodex({ pluginRoot: plugin, home, codexHome: path.join(home, '.codex'), codexBin: makeMockCodex('links', codexFile) });
  const calls = JSON.parse(fs.readFileSync(codexFile, 'utf8')).calls;
  const note = hs.formatSyncNotice({ noticePending: true, lastAttemptVersion: '21.243.1', results: { agy: { status: 'updated', to: '21.243.1' }, codex: res } });
  report.check('D247 the same Codex version only gets its links refreshed, and the notice asks for the hook approval',
    res.status === 'up-to-date' && res.linksUpdated.includes('local-marketplace-link') && fs.realpathSync(link) === fs.realpathSync(plugin)
    && !calls.some(c => /plugin (remove|add)|marketplace upgrade/.test(c)) && note.includes(hs.CODEX_APPROVAL_NOTE),
    JSON.stringify({ res, calls, note }));
}

// D247: from a Codex hook on Windows the worker starts through Start-Process with its arguments whole.
if (process.platform === 'win32') {
  const home = path.join(root, 'home of codex');
  hs.setAutoSyncEnabled(true, home);
  const plugin = makeFakePlugin('codex-start', '21.243.1', { home, app: 'codex' });
  const out = path.join(root, 'codex-worker.json');
  write(path.join(plugin, 'scripts', 'sync-hosts.js'),
    `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({ args: process.argv.slice(2), bg: process.env.CRABSHELL_BACKGROUND }));`);
  // The hook's own process ends right after the start, as in Codex.
  const hook = path.join(root, 'codex-hook.js');
  write(hook, `const hs = require(${JSON.stringify(path.join(__dirname, 'core', 'host-sync.js'))});
console.log(JSON.stringify(hs.maybeStartHostSync({ pluginRoot: ${JSON.stringify(plugin)}, home: ${JSON.stringify(home)}, host: 'codex', env: { SystemRoot: process.env.SystemRoot } })));`);
  const started = JSON.parse(spawnSync(process.execPath, [hook], { encoding: 'utf8' }).stdout);
  const until = Date.now() + 30000;
  while (!fs.existsSync(out) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  const got = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  report.check('D247 the worker a Codex hook starts gets every argument whole and runs in the background',
    started.started && got && got.bg === '1'
    && JSON.stringify(got.args) === JSON.stringify(['--background', `--plugin-root=${plugin}`, `--home=${home}`, '--source-host=codex']),
    JSON.stringify({ started, got }));
}

// M7: Detached spawn async ENOENT error is swallowed without uncaught exception
{
  const home = path.join(root, 'home-m7');
  hs.setAutoSyncEnabled(true, home);
  const plugin = makeFakePlugin('m7-225', '21.225.0', { home });
  write(path.join(plugin, 'scripts', 'sync-hosts.js'), '');
  const driver = path.join(root, 'm7-driver.js');
  write(driver, `'use strict';
const hs = require(${JSON.stringify(path.join(__dirname, 'core', 'host-sync.js'))});
const res = hs.maybeStartHostSync({
  pluginRoot: ${JSON.stringify(plugin)},
  home: ${JSON.stringify(home)},
  env: {},
  execPath: ${JSON.stringify(path.join(root, 'nonexistent-node-binary-xyz'))},
});
setTimeout(() => { console.log(JSON.stringify(res)); }, 150);
`);
  const run = spawnSync(process.execPath, [driver], { encoding: 'utf8', timeout: 30000 });
  report.check('M7 maybeStartHostSync attaches spawn error listener so async ENOENT never crashes host',
    run.status === 0 && !run.stderr.includes('Unhandled') && JSON.parse(run.stdout).started === true,
    JSON.stringify({ status: run.status, stdout: run.stdout, stderr: run.stderr }));
}

// L1: Multiline error reasons from agy and codex are flattened to a single line
{
  const plugin = makeFakePlugin('l1-225', '21.225.0');
  const home = path.join(root, 'home-l1');
  const agyStateFile = path.join(root, 'agy-l1.json');
  write(agyStateFile, JSON.stringify({ failList: 'agy line 1\n  agy line 2\r\n\tagy line 3', calls: [] }));
  const agyErr = hs.syncAgy({ pluginRoot: plugin, agyBin: makeMockAgy('l1', agyStateFile) });

  const codexStateFile = path.join(root, 'codex-l1.json');
  write(codexStateFile, JSON.stringify({
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' },
    failUpgrade: 'codex line 1\n  codex line 2\r\n\tcodex line 3',
    calls: [],
  }));
  const codexErr = hs.syncCodex({ pluginRoot: plugin, home, codexBin: makeMockCodex('l1', codexStateFile) });
  const notice = hs.formatSyncNotice({
    noticePending: true,
    lastAttemptVersion: '21.225.0',
    results: {
      agy: { status: 'error', reason: 'multi\nline\r\nreason\there' },
      codex: codexErr,
    },
  });
  const singleLine = s => typeof s === 'string' && s.length > 0 && !/[\r\n]/.test(s);
  report.check('L1 multiline error reasons in syncAgy, syncCodex, and formatSyncNotice are sanitized to one line',
    singleLine(agyErr.reason) && singleLine(codexErr.reason) && singleLine(notice)
    && notice.includes('multi line reason here'),
    JSON.stringify({ agyErr, codexErr, notice }));
}

// D228 N1: Background runHostSync rechecks shouldAutoSync inside withSyncRunLock (no duplicate run or state overwrite)
{
  const home = path.join(root, 'home-n1');
  hs.setAutoSyncEnabled(true, home);
  const plugin225 = makeFakePlugin('n1-225', '21.225.0', { home });
  const plugin226 = makeFakePlugin('n1-226', '21.226.0', { home });
  const agyStateFile = path.join(root, 'agy-n1.json');
  const agyOld = makeFakePlugin('n1-agy-old', '21.224.0');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: agyOld }, calls: [] }));
  const codexStateFile = path.join(root, 'codex-n1.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', calls: [] }));
  const agyBin = makeMockAgy('n1', agyStateFile);
  const codexBin = makeMockCodex('n1', codexStateFile);

  const first = hs.runHostSync({ pluginRoot: plugin225, home, sourceHost: 'claude', background: true, agyBin, codexBin });
  const stateAfterFirst = hs.readSyncState(home);
  const agyCallsAfterFirst = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).calls.length;
  const codexCallsAfterFirst = JSON.parse(fs.readFileSync(codexStateFile, 'utf8')).calls.length;

  // Racing second background worker enters runHostSync after lock release -> skipped inside lock with zero CLI calls
  const second = hs.runHostSync({ pluginRoot: plugin225, home, sourceHost: 'claude', background: true, agyBin, codexBin });
  const stateAfterSecond = hs.readSyncState(home);
  const agyCallsAfterSecond = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).calls.length;
  const codexCallsAfterSecond = JSON.parse(fs.readFileSync(codexStateFile, 'utf8')).calls.length;

  // Racing worker for older version after newer version synced -> skipped as older-version
  hs.writeSyncState({ ...stateAfterFirst, lastAttemptVersion: '21.226.0', lastAttemptRoot: plugin226, attemptedRoots: [plugin226] }, home);
  const olderRace = hs.runHostSync({ pluginRoot: plugin225, home, sourceHost: 'claude', background: true, agyBin, codexBin });

  // --background --allow-dev forwards allowDev through lock-internal recheck
  const devHome = path.join(root, 'home-n1-dev');
  hs.setAutoSyncEnabled(true, devHome);
  const devPlugin = makeFakePlugin('n1-dev', '21.225.0', { withGit: true });
  const bgAllowDev = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', '--allow-dev', `--home=${devHome}`, `--plugin-root=${devPlugin}`, `--agy=${agyBin}`, `--codex=${codexBin}`,
  ], { encoding: 'utf8', env: { ...process.env, CRABSHELL_BACKGROUND: '1' } });

  report.check('N1 background runHostSync rechecks eligibility inside lock (blocks racing duplicate/older workers, preserves allowDev)',
    first.status === 'ok'
    && second.skipped === true && second.reason === 'already-synced'
    && agyCallsAfterSecond === agyCallsAfterFirst && codexCallsAfterSecond === codexCallsAfterFirst
    && stateAfterSecond.at === stateAfterFirst.at
    && olderRace.skipped === true && olderRace.reason === 'older-version'
    && bgAllowDev.status === 0 && fs.existsSync(hs.hostSyncStatePath(devHome)),
    JSON.stringify({ first, second, olderRace, agyCallsAfterFirst, agyCallsAfterSecond, bgAllowDevStatus: bgAllowDev.status }));
}

// D228 N2: local-marketplace bridge pre-refresh before remove+add, and rollback on failure
{
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const oldPlugin = makeFakePlugin('n2-old', '21.224.0');
  const newPlugin = makeFakePlugin('n2-new', '21.225.0');

  // (a) Success: local-marketplace bridge updates before add so codex reads v21.225.0, then skills update without double bridge entry
  const homeOk = path.join(root, 'home-n2-ok');
  const bridgeOk = path.join(homeOk, '.agents', 'plugins', 'plugins', 'crabshell');
  const skillOk = path.join(homeOk, '.codex', 'skills', 'sync-hosts');
  fs.mkdirSync(path.dirname(bridgeOk), { recursive: true });
  fs.mkdirSync(path.dirname(skillOk), { recursive: true });
  fs.symlinkSync(oldPlugin, bridgeOk, linkType);
  fs.symlinkSync(path.join(oldPlugin, 'codex-skills', 'sync-hosts'), skillOk, linkType);

  const okStateFile = path.join(root, 'codex-n2-ok.json');
  write(okStateFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    readFromBridge: bridgeOk,
    calls: [],
  }));
  const okRes = hs.syncCodex({ pluginRoot: newPlugin, home: homeOk, codexBin: makeMockCodex('n2-ok', okStateFile) });
  const bridgeUpdated = fs.realpathSync(bridgeOk).toLowerCase() === fs.realpathSync(newPlugin).toLowerCase();
  const skillUpdated = fs.realpathSync(skillOk).toLowerCase() === fs.realpathSync(path.join(newPlugin, 'codex-skills', 'sync-hosts')).toLowerCase();
  const bridgeCount = Array.isArray(okRes.linksUpdated) ? okRes.linksUpdated.filter(x => x === 'local-marketplace-link').length : 0;

  // (b) Failure on add: bridge junction is rolled back to oldPlugin, skill junction untouched
  const homeFailAdd = path.join(root, 'home-n2-fail-add');
  const bridgeFailAdd = path.join(homeFailAdd, '.agents', 'plugins', 'plugins', 'crabshell');
  const skillFailAdd = path.join(homeFailAdd, '.codex', 'skills', 'sync-hosts');
  fs.mkdirSync(path.dirname(bridgeFailAdd), { recursive: true });
  fs.mkdirSync(path.dirname(skillFailAdd), { recursive: true });
  fs.symlinkSync(oldPlugin, bridgeFailAdd, linkType);
  fs.symlinkSync(path.join(oldPlugin, 'codex-skills', 'sync-hosts'), skillFailAdd, linkType);
  const failAddFile = path.join(root, 'codex-n2-fail-add.json');
  write(failAddFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    failAdd: 'simulated local add error',
    calls: [],
  }));
  const failAddRes = hs.syncCodex({ pluginRoot: newPlugin, home: homeFailAdd, codexBin: makeMockCodex('n2-fail-add', failAddFile) });
  const bridgeRestoredOnAdd = fs.realpathSync(bridgeFailAdd).toLowerCase() === fs.realpathSync(oldPlugin).toLowerCase();
  const skillKeptOnAdd = fs.realpathSync(skillFailAdd).toLowerCase() === fs.realpathSync(path.join(oldPlugin, 'codex-skills', 'sync-hosts')).toLowerCase();

  // (c) Failure on post-add version mismatch: bridge junction is rolled back to oldPlugin
  const homeFailVer = path.join(root, 'home-n2-fail-ver');
  const bridgeFailVer = path.join(homeFailVer, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(bridgeFailVer), { recursive: true });
  fs.symlinkSync(oldPlugin, bridgeFailVer, linkType);
  const failVerFile = path.join(root, 'codex-n2-fail-ver.json');
  write(failVerFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    latestVersion: '21.224.0',
    calls: [],
  }));
  const failVerRes = hs.syncCodex({ pluginRoot: newPlugin, home: homeFailVer, codexBin: makeMockCodex('n2-fail-ver', failVerFile) });
  const bridgeRestoredOnVer = fs.realpathSync(bridgeFailVer).toLowerCase() === fs.realpathSync(oldPlugin).toLowerCase();

  report.check('N2 local-marketplace pre-refreshes bridge before add and rolls bridge back on add/verify failure',
    okRes.status === 'updated' && okRes.to === '21.225.0' && bridgeUpdated && skillUpdated && bridgeCount === 1
    && failAddRes.status === 'error' && bridgeRestoredOnAdd && skillKeptOnAdd
    && failVerRes.status === 'error' && bridgeRestoredOnVer,
    JSON.stringify({ okRes, bridgeUpdated, skillUpdated, bridgeCount, failAddRes, bridgeRestoredOnAdd, skillKeptOnAdd, failVerRes, bridgeRestoredOnVer }));
}

// D228 N3: syncAgy uses .antigravity-plugin/plugin.json authoritatively and rejects manifest mismatch pre-uninstall
{
  const mismatchPlugin = makeFakePlugin('n3-mismatch', '21.225.0');
  write(path.join(mismatchPlugin, '.antigravity-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.224.0' }, null, 2));
  const agyStateFile = path.join(root, 'agy-n3.json');
  const agyOld = makeFakePlugin('n3-old', '21.223.0');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.223.0', path: agyOld }, calls: [] }));
  const agyBin = makeMockAgy('n3', agyStateFile);

  const errNoReqVer = hs.syncAgy({ pluginRoot: mismatchPlugin, agyBin });
  const errWithReqVer = hs.syncAgy({ pluginRoot: mismatchPlugin, version: '21.225.0', agyBin });
  const callsAfterMismatch = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).calls;

  // Agy-only plugin root (no .claude-plugin) upgrades cleanly using .antigravity-plugin/plugin.json
  const agyOnlyPlugin = path.join(root, 'plugin-n3-agy-only');
  write(path.join(agyOnlyPlugin, '.antigravity-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.225.0' }, null, 2));
  write(path.join(agyOnlyPlugin, 'hooks.json'), JSON.stringify({ version: '21.225.0', hooks: {} }, null, 2));
  const agyOnlyRes = hs.syncAgy({ pluginRoot: agyOnlyPlugin, agyBin });

  report.check('N3 syncAgy rejects root/requested vs agy manifest mismatch pre-uninstall and uses agy manifest authoritatively',
    errNoReqVer.status === 'error' && /inconsistent plugin manifests/i.test(errNoReqVer.reason)
    && errWithReqVer.status === 'error' && /differs from requested version/i.test(errWithReqVer.reason)
    && callsAfterMismatch.length === 0
    && agyOnlyRes.status === 'updated' && agyOnlyRes.to === '21.225.0',
    JSON.stringify({ errNoReqVer, errWithReqVer, callsAfterMismatch, agyOnlyRes }));
}

// D228 N4: Merged overall status, no re-emitted consumed errors, unconsumed merge, and CLI partial exit 1
{
  const home = path.join(root, 'home-n4');
  hs.setAutoSyncEnabled(true, home);
  const agyRoot = makeFakePlugin('n4-agy-root', '21.225.0', { home, app: 'agy' });
  const codexRoot = makeFakePlugin('n4-codex-root', '21.225.0', { home, app: 'codex' });

  const agyStateFile = path.join(root, 'agy-n4.json');
  const agyOld = makeFakePlugin('n4-agy-old', '21.224.0');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: agyOld }, calls: [] }));
  const codexStateFile = path.join(root, 'codex-n4.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: 'codex offline', calls: [] }));
  const agyBin = makeMockAgy('n4', agyStateFile);
  const codexBin = makeMockCodex('n4', codexStateFile);

  // Run 1 from agy: codex fails -> consume notice 1
  const run1 = hs.runHostSync({ pluginRoot: agyRoot, home, sourceHost: 'agy', background: true, agyBin, codexBin });
  const note1 = hs.consumeHostSyncNotice({ pluginRoot: agyRoot, home, env: {} });
  const afterConsume1 = hs.readSyncState(home);

  // Run 2 from codex: agy updates, codex skipped-source (retains prior error in mergedResults) -> overall MUST be partial, notice2 MUST NOT re-emit codex failure
  const run2 = hs.runHostSync({ pluginRoot: codexRoot, home, sourceHost: 'codex', background: true, agyBin, codexBin });
  const note2 = hs.consumeHostSyncNotice({ pluginRoot: codexRoot, home, env: {} });

  // Unconsumed merge: Run 1 fails codex (not consumed yet), Run 2 updates agy -> single notice carries both
  const homeMerge = path.join(root, 'home-n4-merge');
  hs.setAutoSyncEnabled(true, homeMerge);
  const agyRootMerge = makeFakePlugin('n4m-agy-root', '21.225.0', { home: homeMerge, app: 'agy' });
  const codexRootMerge = makeFakePlugin('n4m-codex-root', '21.225.0', { home: homeMerge, app: 'codex' });
  const agyState2 = path.join(root, 'agy-n4-merge.json');
  write(agyState2, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: agyOld }, calls: [] }));
  hs.runHostSync({ pluginRoot: agyRootMerge, home: homeMerge, sourceHost: 'agy', background: true, agyBin: makeMockAgy('n4m', agyState2), codexBin });
  hs.runHostSync({ pluginRoot: codexRootMerge, home: homeMerge, sourceHost: 'codex', background: true, agyBin: makeMockAgy('n4m2', agyState2), codexBin });
  const mergedNote = hs.consumeHostSyncNotice({ pluginRoot: codexRootMerge, home: homeMerge, env: {} });
  const mergedNote2 = hs.consumeHostSyncNotice({ pluginRoot: codexRootMerge, home: homeMerge, env: {} });

  // Non-background CLI partial -> exit 1
  const homeCli = path.join(root, 'home-n4-cli');
  const agyStateCli = path.join(root, 'agy-n4-cli.json');
  write(agyStateCli, JSON.stringify({ installed: { name: 'crabshell', version: '21.224.0', path: agyOld }, calls: [] }));
  const cliPartial = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--json', `--home=${homeCli}`, `--plugin-root=${agyRoot}`,
    `--agy=${makeMockAgy('n4-cli', agyStateCli)}`, `--codex=${codexBin}`,
  ], { encoding: 'utf8' });
  const parsedPartial = cliPartial.stdout.trim() ? JSON.parse(cliPartial.stdout) : null;

  report.check('N4 merged overall reflects retained error, consumed errors are not re-emitted, and CLI exits 1 on partial',
    run1.status === 'error' && note1.includes('codex=failed') && afterConsume1.noticePending === false && afterConsume1.noticeResults === null
    && run2.status === 'partial' && run2.results.codex.status === 'error' && run2.results.agy.status === 'updated'
    && note2.includes('agy=updated') && !note2.includes('codex=failed')
    && mergedNote.includes('agy=updated') && mergedNote.includes('codex=failed') && mergedNote2 === ''
    && parsedPartial && parsedPartial.status === 'partial' && cliPartial.status === 1,
    JSON.stringify({ run1: run1.status, note1, run2: run2.status, note2, mergedNote, cliPartialStatus: cliPartial.status, parsedPartial }));
}

// D228 N5: --dry-run creates zero directories or files in an empty home
{
  const plugin = makeFakePlugin('n5-225', '21.225.0');
  const agyBin = makeMockAgy('n5', path.join(root, 'agy-n5.json'));
  const codexBin = makeMockCodex('n5', path.join(root, 'codex-n5.json'));

  const emptyHomeApi = path.join(root, 'home-n5-api');
  fs.mkdirSync(emptyHomeApi, { recursive: true });
  const apiRes = hs.runHostSync({ pluginRoot: plugin, home: emptyHomeApi, dryRun: true, agyBin, codexBin });

  const emptyHomeCli = path.join(root, 'home-n5-cli');
  fs.mkdirSync(emptyHomeCli, { recursive: true });
  const cliRes = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--dry-run', '--json', `--home=${emptyHomeCli}`, `--plugin-root=${plugin}`, `--agy=${agyBin}`, `--codex=${codexBin}`,
  ], { encoding: 'utf8' });

  report.check('N5 --dry-run (API and CLI) creates zero files or .crabshell directories in an empty home',
    apiRes.status === 'dry-run' && !fs.existsSync(hs.globalDir(emptyHomeApi)) && fs.readdirSync(emptyHomeApi).length === 0
    && cliRes.status === 0 && !fs.existsSync(hs.globalDir(emptyHomeCli)) && fs.readdirSync(emptyHomeCli).length === 0,
    JSON.stringify({ apiRes: apiRes.status, apiEntries: fs.readdirSync(emptyHomeApi), cliStatus: cliRes.status, cliEntries: fs.readdirSync(emptyHomeCli) }));
}

// D228 H5: Dangling third-party codex-skills symlink is NOT treated as Crabshell and is preserved
{
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const home = path.join(root, 'home-h5-dangling');
  const skillsDir = path.join(home, '.codex', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });

  const thirdPartyTarget = path.join(root, 'other-vendor-dangling', 'codex-skills', 'setup-project');
  const thirdPartyVerTarget = path.join(root, 'other-vendor-ver', '1.0.0', 'codex-skills', 'other-skill');
  const crabshellTarget = path.join(root, 'h5-dangling-crab', 'crabshell', 'codex-skills', 'sync-hosts');
  const crabshellCacheTarget = path.join(root, 'cache', 'crabshell-repo', 'crabshell', '21.224.0', 'codex-skills', 'status');
  const repoTarget = path.join(root, 'memory-keeper-plugin', 'codex-skills', 'progress');
  fs.mkdirSync(thirdPartyTarget, { recursive: true });
  fs.mkdirSync(thirdPartyVerTarget, { recursive: true });
  fs.mkdirSync(crabshellTarget, { recursive: true });
  fs.mkdirSync(crabshellCacheTarget, { recursive: true });
  fs.mkdirSync(repoTarget, { recursive: true });

  const thirdPartyLink = path.join(skillsDir, 'setup-project');
  const thirdPartyVerLink = path.join(skillsDir, 'other-skill');
  const crabshellLink = path.join(skillsDir, 'sync-hosts');
  const crabshellCacheLink = path.join(skillsDir, 'status');
  const repoLink = path.join(skillsDir, 'progress');
  fs.symlinkSync(thirdPartyTarget, thirdPartyLink, linkType);
  fs.symlinkSync(thirdPartyVerTarget, thirdPartyVerLink, linkType);
  fs.symlinkSync(crabshellTarget, crabshellLink, linkType);
  fs.symlinkSync(crabshellCacheTarget, crabshellCacheLink, linkType);
  fs.symlinkSync(repoTarget, repoLink, linkType);

  // Remove targets so all links are dangling
  fs.rmSync(path.join(root, 'other-vendor-dangling'), { recursive: true, force: true });
  fs.rmSync(path.join(root, 'other-vendor-ver'), { recursive: true, force: true });
  fs.rmSync(path.join(root, 'h5-dangling-crab'), { recursive: true, force: true });
  fs.rmSync(path.join(root, 'cache'), { recursive: true, force: true });
  fs.rmSync(path.join(root, 'memory-keeper-plugin'), { recursive: true, force: true });

  const isThird = hs.isCrabshellSkillLink(thirdPartyLink);
  const isThirdVer = hs.isCrabshellSkillLink(thirdPartyVerLink);
  const isCrab = hs.isCrabshellSkillLink(crabshellLink);
  const isCrabCache = hs.isCrabshellSkillLink(crabshellCacheLink);
  const isRepo = hs.isCrabshellSkillLink(repoLink);

  const plugin225 = makeFakePlugin('h5-dangling-225', '21.225.0');
  const rawBefore = fs.readlinkSync(thirdPartyLink);
  hs.refreshExistingCodexLinks(plugin225, home, false, { targetVersion: '21.225.0' });
  const rawAfter = fs.readlinkSync(thirdPartyLink);
  const crabUpdated = fs.realpathSync(crabshellLink).toLowerCase() === fs.realpathSync(path.join(plugin225, 'codex-skills', 'sync-hosts')).toLowerCase();

  report.check('H5 dangling third-party codex-skills symlink is rejected by isCrabshellSkillLink and preserved on refresh',
    isThird === false && isThirdVer === false && isCrab === true && isCrabCache === true && isRepo === true
    && rawBefore === rawAfter && crabUpdated,
    JSON.stringify({ isThird, isThirdVer, isCrab, isCrabCache, isRepo, rawBefore, rawAfter, crabUpdated }));
}

// D228 M1: Missing, malformed, wrong-name, or non-semver Codex marketplace manifest blocks pre-remove
{
  const plugin225 = makeFakePlugin('m1-strict-225', '21.225.0');
  const cases = [
    { name: 'missing', setup: dir => { fs.mkdirSync(dir, { recursive: true }); } },
    { name: 'malformed', setup: dir => { write(path.join(dir, '.codex-plugin', 'plugin.json'), '{bad-json'); } },
    { name: 'wrong-name', setup: dir => { write(path.join(dir, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'other-plugin', version: '21.225.0' })); } },
    { name: 'bad-semver', setup: dir => { write(path.join(dir, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: 'next-nightly' })); } },
  ];
  const outcomes = cases.map(c => {
    const mktDir = path.join(root, `m1-mkt-${c.name}`);
    c.setup(mktDir);
    const stateFile = path.join(root, `codex-m1-${c.name}.json`);
    write(stateFile, JSON.stringify({
      installed: { id: 'crabshell@crabshell-repo', version: '21.224.0', sourcePath: mktDir },
      latestVersion: '21.225.0',
      calls: [],
    }));
    const res = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, `home-m1-${c.name}`), codexBin: makeMockCodex(`m1-${c.name}`, stateFile) });
    const calls = JSON.parse(fs.readFileSync(stateFile, 'utf8')).calls;
    return { name: c.name, status: res.status, reason: res.reason, removed: calls.some(x => x.includes('plugin remove')) };
  });

  report.check('M1 missing, malformed, wrong-name, and non-semver marketplace manifests block before codex plugin remove',
    outcomes.every(o => o.status === 'error' && !o.removed),
    JSON.stringify(outcomes));
}

// D228 R1: Scoped --marketplace <name> --json avoids openai-curated/bare list and falls back for legacy CLIs
{
  const plugin225 = makeFakePlugin('r1-225', '21.225.0');

  // (a) Modern Codex: marketplace list returns crabshell-repo + openai-curated -> only queries --marketplace non-openai
  const scopedFile = path.join(root, 'codex-r1-scoped.json');
  write(scopedFile, JSON.stringify({
    marketplaces: ['local-marketplace', 'openai-bundled', 'crabshell-repo', 'openai-curated'],
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' },
    latestVersion: '21.225.0',
    forbidBareList: true,
    forbidOpenAi: true,
    calls: [],
  }));
  const scopedRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-r1-scoped'), codexBin: makeMockCodex('r1-scoped', scopedFile) });
  const scopedCalls = JSON.parse(fs.readFileSync(scopedFile, 'utf8')).calls;
  const calledCrabshellMkt = scopedCalls.filter(c => c === 'plugin list --marketplace crabshell-repo --json').length >= 2;
  const calledBareList = scopedCalls.some(c => c === 'plugin list --json');
  const calledOpenAi = scopedCalls.some(c => c.includes('openai-'));

  // (b) Only openai-* marketplaces -> returns not-installed without calling bare list or openai-*
  const openAiOnlyFile = path.join(root, 'codex-r1-openai.json');
  write(openAiOnlyFile, JSON.stringify({
    marketplaces: ['openai-bundled', 'openai-curated'],
    installed: null,
    forbidBareList: true,
    forbidOpenAi: true,
    calls: [],
  }));
  const openAiRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-r1-openai'), codexBin: makeMockCodex('r1-openai', openAiOnlyFile) });
  const openAiCalls = JSON.parse(fs.readFileSync(openAiOnlyFile, 'utf8')).calls;

  // (c) Fallback when marketplace list fails AND when --marketplace flag is unsupported
  const fbMktFile = path.join(root, 'codex-r1-fb1.json');
  write(fbMktFile, JSON.stringify({
    failMarketplaceList: true,
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' },
    latestVersion: '21.225.0',
    calls: [],
  }));
  const fbMktRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-r1-fb1'), codexBin: makeMockCodex('r1-fb1', fbMktFile) });

  const fbFlagFile = path.join(root, 'codex-r1-fb2.json');
  write(fbFlagFile, JSON.stringify({
    marketplaces: ['crabshell-repo'],
    failMarketplaceListFlag: true,
    installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' },
    latestVersion: '21.225.0',
    calls: [],
  }));
  const fbFlagRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-r1-fb2'), codexBin: makeMockCodex('r1-fb2', fbFlagFile) });

  report.check('R1 scoped --marketplace query avoids bare list and openai-curated while falling back for older CLIs',
    scopedRes.status === 'updated' && scopedRes.to === '21.225.0' && calledCrabshellMkt && !calledBareList && !calledOpenAi
    && openAiRes.status === 'not-installed' && !openAiCalls.some(c => c.includes('plugin list'))
    && fbMktRes.status === 'updated' && fbFlagRes.status === 'updated',
    JSON.stringify({ scopedRes, scopedCalls, openAiRes, openAiCalls, fbMktRes, fbFlagRes }));
}

// D228 R2: Failed agy install or verification mismatch automatically rolls back to previous working install
{
  const oldInstalled = makeFakePlugin('r2-old-224', '21.224.0');
  const newPlugin = makeFakePlugin('r2-new-225', '21.225.0');

  // (a) syncAgy install failure -> restores 21.224.0
  const syncFailFile = path.join(root, 'agy-r2-sync-fail.json');
  write(syncFailFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    failInstallOnce: 'disk error during install',
    calls: [],
  }));
  const syncFailRes = hs.syncAgy({ pluginRoot: newPlugin, agyBin: makeMockAgy('r2-sf', syncFailFile) });
  const syncFailState = JSON.parse(fs.readFileSync(syncFailFile, 'utf8'));

  // (b) syncAgy post-install version mismatch -> uninstalls bad copy, restores 21.224.0
  const syncVerFile = path.join(root, 'agy-r2-sync-ver.json');
  write(syncVerFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    installVersionOverrideOnce: '21.223.0',
    calls: [],
  }));
  const syncVerRes = hs.syncAgy({ pluginRoot: newPlugin, agyBin: makeMockAgy('r2-sv', syncVerFile) });
  const syncVerState = JSON.parse(fs.readFileSync(syncVerFile, 'utf8'));

  // (c) install-agy.js install failure & hooks mismatch -> exits 1 and restores 21.224.0
  const cliFailFile = path.join(root, 'agy-r2-cli-fail.json');
  write(cliFailFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    failInstallOnce: 'cli install boom',
    calls: [],
  }));
  const cliFail = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, `--plugin-root=${newPlugin}`, `--agy=${makeMockAgy('r2-cf', cliFailFile)}`], { encoding: 'utf8' });
  const cliFailState = JSON.parse(fs.readFileSync(cliFailFile, 'utf8'));

  const cliHooksFile = path.join(root, 'agy-r2-cli-hooks.json');
  write(cliHooksFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    corruptHooksOnce: true,
    calls: [],
  }));
  const cliHooks = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, `--plugin-root=${newPlugin}`, `--agy=${makeMockAgy('r2-ch', cliHooksFile)}`], { encoding: 'utf8' });
  const cliHooksState = JSON.parse(fs.readFileSync(cliHooksFile, 'utf8'));

  report.check('R2 syncAgy and install-agy roll back to the previous working agy install on install/verify failure',
    syncFailRes.status === 'error' && /rollback succeeded/i.test(syncFailRes.reason) && syncFailState.installed && syncFailState.installed.version === '21.224.0'
    && syncVerRes.status === 'error' && /rollback succeeded/i.test(syncVerRes.reason) && syncVerState.installed && syncVerState.installed.version === '21.224.0'
    && cliFail.status !== 0 && /rollback succeeded/i.test(cliFail.stderr) && cliFailState.installed && cliFailState.installed.version === '21.224.0'
    && cliHooks.status !== 0 && /rollback succeeded/i.test(cliHooks.stderr) && cliHooksState.installed && cliHooksState.installed.version === '21.224.0',
    JSON.stringify({ syncFailRes, syncFailInstalled: syncFailState.installed, syncVerRes, syncVerInstalled: syncVerState.installed, cliFailErr: cliFail.stderr, cliHooksErr: cliHooks.stderr }));
}

// D228 H2/H4/H5 (install-codex.js): lock-first zero mutation, remote fail zero mutation, skipped-newer, bridge downgrade guard, third-party skill preservation, local-marketplace
{
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const plugin224 = makeFakePlugin('ic-224', '21.224.0');
  const plugin225 = makeFakePlugin('ic-225', '21.225.0');
  const plugin226 = makeFakePlugin('ic-226', '21.226.0');

  // (a) Lock busy -> exit 1 with ZERO bridge/skills/config mutations
  const lockHome = path.join(root, 'home-ic-lock');
  write(hs.hostSyncLockPath(lockHome), JSON.stringify({ pid: process.pid, token: 'busy', startedAt: new Date().toISOString() }));
  const lockRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${lockHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('ic-lock', path.join(root, 'codex-ic-lock.json'))}`,
  ], { encoding: 'utf8' });
  const lockZeroMut = !fs.existsSync(path.join(lockHome, '.agents')) && !fs.existsSync(path.join(lockHome, '.codex'));

  // (b) Remote native failure -> exit 1 with ZERO bridge/skills/config mutations
  const failHome = path.join(root, 'home-ic-fail');
  fs.mkdirSync(failHome, { recursive: true });
  const failState = path.join(root, 'codex-ic-fail.json');
  write(failState, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.224.0' }, latestVersion: '21.225.0', failUpgrade: true, calls: [] }));
  const failRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${failHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('ic-fail', failState)}`,
  ], { encoding: 'utf8' });
  const failZeroMut = !fs.existsSync(path.join(failHome, '.agents')) && !fs.existsSync(path.join(failHome, '.codex'));

  // (c) Remote native skipped-newer -> does NOT downgrade bridge link or write config.toml
  const newerHome = path.join(root, 'home-ic-newer');
  const newerBridge = path.join(newerHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(newerBridge), { recursive: true });
  fs.symlinkSync(plugin226, newerBridge, linkType);
  const newerState = path.join(root, 'codex-ic-newer.json');
  write(newerState, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.226.0' }, latestVersion: '21.226.0', calls: [] }));
  const newerRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${newerHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('ic-newer', newerState)}`,
  ], { encoding: 'utf8' });
  const newerKept = fs.realpathSync(newerBridge).toLowerCase() === fs.realpathSync(plugin226).toLowerCase()
    && !fs.existsSync(path.join(newerHome, '.codex', 'config.toml'));

  // (d) Bridge-only downgrade refused without --force, allowed with --force
  const dgHome = path.join(root, 'home-ic-dg');
  const dgBridge = path.join(dgHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(dgBridge), { recursive: true });
  fs.symlinkSync(plugin226, dgBridge, linkType);
  const dgRefused = spawnSync(process.execPath, [INSTALL_CODEX_SCRIPT, '--bridge-only', `--home=${dgHome}`, `--plugin-root=${plugin225}`], { encoding: 'utf8' });
  const dgStill226 = fs.realpathSync(dgBridge).toLowerCase() === fs.realpathSync(plugin226).toLowerCase();
  const dgForced = spawnSync(process.execPath, [INSTALL_CODEX_SCRIPT, '--bridge-only', '--force', `--home=${dgHome}`, `--plugin-root=${plugin225}`], { encoding: 'utf8' });
  const dgNow225 = fs.realpathSync(dgBridge).toLowerCase() === fs.realpathSync(plugin225).toLowerCase();

  // (e) Third-party skill symlink is NOT hijacked by install-codex.js without --force
  const tpHome = path.join(root, 'home-ic-tp');
  const tpRoot = path.join(root, 'third-party-ic');
  write(path.join(tpRoot, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'other-vendor', version: '1.0.0' }));
  write(path.join(tpRoot, 'codex-skills', 'setup-project', 'SKILL.md'), '# third party\n');
  const tpSkillLink = path.join(tpHome, '.codex', 'skills', 'setup-project');
  fs.mkdirSync(path.dirname(tpSkillLink), { recursive: true });
  fs.symlinkSync(path.join(tpRoot, 'codex-skills', 'setup-project'), tpSkillLink, linkType);
  const tpRun = spawnSync(process.execPath, [INSTALL_CODEX_SCRIPT, '--bridge-only', `--home=${tpHome}`, `--plugin-root=${plugin225}`], { encoding: 'utf8' });
  const tpPreserved = fs.realpathSync(tpSkillLink).toLowerCase() === fs.realpathSync(path.join(tpRoot, 'codex-skills', 'setup-project')).toLowerCase();
  const tpSyncSkillCreated = fs.existsSync(path.join(tpHome, '.codex', 'skills', 'sync-hosts'));

  // (f) local-marketplace via install-codex: success updates bridge+native; failAdd restores bridge and exits 1
  const locHome = path.join(root, 'home-ic-loc');
  const locBridge = path.join(locHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(locBridge), { recursive: true });
  fs.symlinkSync(plugin224, locBridge, linkType);
  const locState = path.join(root, 'codex-ic-loc.json');
  write(locState, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    readFromBridge: locBridge,
    calls: [],
  }));
  const locRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${locHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('ic-loc', locState)}`,
  ], { encoding: 'utf8' });
  const locAfter = JSON.parse(fs.readFileSync(locState, 'utf8'));

  const locFailHome = path.join(root, 'home-ic-loc-fail');
  const locFailBridge = path.join(locFailHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(locFailBridge), { recursive: true });
  fs.symlinkSync(plugin224, locFailBridge, linkType);
  const locFailState = path.join(root, 'codex-ic-loc-fail.json');
  write(locFailState, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    failAdd: 'local add failed',
    calls: [],
  }));
  const locFailRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${locFailHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('ic-loc-fail', locFailState)}`,
  ], { encoding: 'utf8' });
  const locFailRestored = fs.realpathSync(locFailBridge).toLowerCase() === fs.realpathSync(plugin224).toLowerCase();

  report.check('H2/H4/H5 install-codex enforces lock-first, zero-mutation on remote fail/skipped-newer, bridge downgrade guard, third-party skill preservation, and local-marketplace',
    lockRun.status !== 0 && !lockRun.stdout.includes('Done.') && lockZeroMut
    && failRun.status !== 0 && !failRun.stdout.includes('Done.') && failZeroMut
    && newerRun.status === 0 && newerRun.stdout.includes('skipped-newer') && !newerRun.stdout.includes('Done.') && newerKept
    && dgRefused.status !== 0 && dgStill226 && dgForced.status === 0 && dgNow225
    && tpRun.status === 0 && tpPreserved && tpSyncSkillCreated
    && locRun.status === 0 && locRun.stdout.includes('Done.') && locAfter.installed && locAfter.installed.version === '21.225.0'
    && locFailRun.status !== 0 && !locFailRun.stdout.includes('Done.') && locFailRestored,
    JSON.stringify({
      lockStatus: lockRun.status, lockZeroMut, failStatus: failRun.status, failZeroMut,
      newerStatus: newerRun.status, newerKept, dgRefusedStatus: dgRefused.status, dgStill226, dgForcedStatus: dgForced.status, dgNow225,
      tpRunStatus: tpRun.status, tpPreserved, tpSyncSkillCreated, locRunStatus: locRun.status, locInstalled: locAfter.installed,
      locFailStatus: locFailRun.status, locFailRestored,
    }));
}

// D228 H2/M1 (install-agy.js): downgrade guard, --force override, and post-install version verification
{
  const plugin225 = makeFakePlugin('ia-225', '21.225.0');
  const installed226 = makeFakePlugin('ia-inst-226', '21.226.0');
  const installed224 = makeFakePlugin('ia-inst-224', '21.224.0');

  // (a) Downgrade refused without --force (no uninstall)
  const dgFile = path.join(root, 'agy-ia-dg.json');
  write(dgFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.226.0', path: installed226 }, calls: [] }));
  const dgBin = makeMockAgy('ia-dg', dgFile);
  const dgRefused = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, `--plugin-root=${plugin225}`, `--agy=${dgBin}`], { encoding: 'utf8' });
  const dgCallsBeforeForce = JSON.parse(fs.readFileSync(dgFile, 'utf8')).calls;

  // (b) --force overrides downgrade guard
  const dgForced = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, '--force', `--plugin-root=${plugin225}`, `--agy=${dgBin}`], { encoding: 'utf8' });
  const dgStateAfterForce = JSON.parse(fs.readFileSync(dgFile, 'utf8'));

  // (c) Post-install version mismatch fails non-zero and rolls back to 21.224.0
  const verFile = path.join(root, 'agy-ia-ver.json');
  write(verFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: installed224 },
    installVersionOverrideOnce: '21.223.0',
    calls: [],
  }));
  const verFail = spawnSync(process.execPath, [INSTALL_AGY_SCRIPT, `--plugin-root=${plugin225}`, `--agy=${makeMockAgy('ia-ver', verFile)}`], { encoding: 'utf8' });
  const verState = JSON.parse(fs.readFileSync(verFile, 'utf8'));

  report.check('H2/M1 install-agy refuses downgrades without --force, allows --force, and rejects/rolls back version mismatch',
    dgRefused.status !== 0 && /downgrade/i.test(dgRefused.stderr) && !dgCallsBeforeForce.some(c => c.includes('uninstall'))
    && dgForced.status === 0 && dgStateAfterForce.installed && dgStateAfterForce.installed.version === '21.225.0'
    && verFail.status !== 0 && /does not match expected/i.test(verFail.stderr) && /rollback succeeded/i.test(verFail.stderr)
    && verState.installed && verState.installed.version === '21.224.0',
    JSON.stringify({ dgRefusedErr: dgRefused.stderr, dgCallsBeforeForce, dgForcedStatus: dgForced.status, dgAfter: dgStateAfterForce.installed, verFailErr: verFail.stderr, verInstalled: verState.installed }));
}

// D228 Verify N2: missing/non-symlink/newer/EPERM bridge pre-refresh blocks pre-remove; install-codex deferLocalNative fails with zero skill/marketplace/config mutations
{
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const plugin224 = makeFakePlugin('vn2-224', '21.224.0');
  const plugin225 = makeFakePlugin('vn2-225', '21.225.0');
  const plugin226 = makeFakePlugin('vn2-226', '21.226.0');

  // (a) Missing bridge link -> error before codex plugin remove
  const missHome = path.join(root, 'home-vn2-miss');
  fs.mkdirSync(missHome, { recursive: true });
  const missStateFile = path.join(root, 'codex-vn2-miss.json');
  write(missStateFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    latestVersion: '21.225.0',
    calls: [],
  }));
  const missRes = hs.syncCodex({ pluginRoot: plugin225, home: missHome, codexBin: makeMockCodex('vn2-miss', missStateFile) });
  const missState = JSON.parse(fs.readFileSync(missStateFile, 'utf8'));

  // (b) Non-symlink bridge directory -> error before codex plugin remove
  const dirHome = path.join(root, 'home-vn2-dir');
  const dirBridge = path.join(dirHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(dirBridge, { recursive: true });
  const dirStateFile = path.join(root, 'codex-vn2-dir.json');
  write(dirStateFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    latestVersion: '21.225.0',
    calls: [],
  }));
  const dirRes = hs.syncCodex({ pluginRoot: plugin225, home: dirHome, codexBin: makeMockCodex('vn2-dir', dirStateFile) });
  const dirState = JSON.parse(fs.readFileSync(dirStateFile, 'utf8'));

  // (c) Newer bridge link (21.226.0) -> skipped-newer before codex plugin remove
  const newerHome = path.join(root, 'home-vn2-newer');
  const newerBridge = path.join(newerHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(newerBridge), { recursive: true });
  fs.symlinkSync(plugin226, newerBridge, linkType);
  const newerStateFile = path.join(root, 'codex-vn2-newer.json');
  write(newerStateFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    latestVersion: '21.225.0',
    calls: [],
  }));
  const newerRes = hs.syncCodex({ pluginRoot: plugin225, home: newerHome, codexBin: makeMockCodex('vn2-newer', newerStateFile) });
  const newerState = JSON.parse(fs.readFileSync(newerStateFile, 'utf8'));

  // (d) EPERM on symlinkSync during bridge pre-refresh -> safeReplaceJunction restores prevTarget and syncCodex stops before remove
  const epermHome = path.join(root, 'home-vn2-eperm');
  const epermBridge = path.join(epermHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(epermBridge), { recursive: true });
  fs.symlinkSync(plugin224, epermBridge, linkType);
  const epermStateFile = path.join(root, 'codex-vn2-eperm.json');
  write(epermStateFile, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    latestVersion: '21.225.0',
    calls: [],
  }));
  const origSymlinkSync = fs.symlinkSync;
  let symlinkFailsLeft = 1;
  let epermRes;
  try {
    fs.symlinkSync = (...callArgs) => {
      if (symlinkFailsLeft > 0) {
        symlinkFailsLeft -= 1;
        const err = new Error('EPERM: simulated symlink failure');
        err.code = 'EPERM';
        throw err;
      }
      return origSymlinkSync(...callArgs);
    };
    epermRes = hs.syncCodex({ pluginRoot: plugin225, home: epermHome, codexBin: makeMockCodex('vn2-eperm', epermStateFile) });
  } finally {
    fs.symlinkSync = origSymlinkSync;
  }
  const epermState = JSON.parse(fs.readFileSync(epermStateFile, 'utf8'));
  const epermRestored = fs.realpathSync(epermBridge).toLowerCase() === fs.realpathSync(plugin224).toLowerCase();

  // (e) install-codex deferLocalNative failure: zero marketplace.json / skills / config.toml mutations, and rolls back all bridge prior states
  const icFailHome = path.join(root, 'home-vn2-ic-fail');
  const icFailBridge = path.join(icFailHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(icFailBridge), { recursive: true });
  fs.symlinkSync(plugin224, icFailBridge, linkType);
  const icFailState = path.join(root, 'codex-vn2-ic-fail.json');
  write(icFailState, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    failAdd: 'local add boom',
    calls: [],
  }));
  const icFailRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${icFailHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('vn2-ic-fail', icFailState)}`,
  ], { encoding: 'utf8' });
  const icFailBridgeRestored = fs.realpathSync(icFailBridge).toLowerCase() === fs.realpathSync(plugin224).toLowerCase();
  const icFailZeroOtherMut = !fs.existsSync(path.join(icFailHome, '.agents', 'plugins', 'marketplace.json'))
    && !fs.existsSync(path.join(icFailHome, '.codex', 'skills'))
    && !fs.existsSync(path.join(icFailHome, '.codex', 'config.toml'));

  // (f) install-codex deferLocalNative with non-symlink dir + --force -> restores moved .bak directory on native failure
  const icBakHome = path.join(root, 'home-vn2-ic-bak');
  const icBakBridge = path.join(icBakHome, '.agents', 'plugins', 'plugins', 'crabshell');
  write(path.join(icBakBridge, 'marker.txt'), 'original-dir');
  const icBakState = path.join(root, 'codex-vn2-ic-bak.json');
  write(icBakState, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    failAdd: 'local add boom',
    calls: [],
  }));
  const icBakRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, '--force', `--home=${icBakHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('vn2-ic-bak', icBakState)}`,
  ], { encoding: 'utf8' });
  const icBakRestored = fs.existsSync(path.join(icBakBridge, 'marker.txt'))
    && !fs.lstatSync(icBakBridge).isSymbolicLink()
    && fs.readFileSync(path.join(icBakBridge, 'marker.txt'), 'utf8') === 'original-dir'
    && !fs.existsSync(path.join(icBakHome, '.agents', 'plugins', 'marketplace.json'))
    && !fs.existsSync(path.join(icBakHome, '.codex', 'skills'))
    && !fs.existsSync(path.join(icBakHome, '.codex', 'config.toml'));

  // (g) install-codex deferLocalNative with missing bridge -> removes newly created bridge on native failure
  const icMissHome = path.join(root, 'home-vn2-ic-miss');
  fs.mkdirSync(icMissHome, { recursive: true });
  const icMissState = path.join(root, 'codex-vn2-ic-miss.json');
  write(icMissState, JSON.stringify({
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    failAdd: 'local add boom',
    calls: [],
  }));
  const icMissRun = spawnSync(process.execPath, [
    INSTALL_CODEX_SCRIPT, `--home=${icMissHome}`, `--plugin-root=${plugin225}`, `--codex=${makeMockCodex('vn2-ic-miss', icMissState)}`,
  ], { encoding: 'utf8' });
  const icMissCleaned = !fs.existsSync(path.join(icMissHome, '.agents', 'plugins', 'plugins', 'crabshell'))
    && !fs.existsSync(path.join(icMissHome, '.agents', 'plugins', 'marketplace.json'))
    && !fs.existsSync(path.join(icMissHome, '.codex', 'skills'))
    && !fs.existsSync(path.join(icMissHome, '.codex', 'config.toml'));

  // (h) install-codex linkDir EPERM during symlinkSync -> restores prior symlink target and exits 1
  const icLinkHome = path.join(root, 'home-vn2-ic-eperm');
  const icLinkBridge = path.join(icLinkHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(icLinkBridge), { recursive: true });
  fs.symlinkSync(plugin224, icLinkBridge, linkType);
  const epermPreload = path.join(root, 'vn2-eperm-preload.js');
  write(epermPreload, `'use strict';
const fs = require('fs');
const orig = fs.symlinkSync;
let failOnce = true;
fs.symlinkSync = function(...a) {
  if (failOnce) { failOnce = false; const e = new Error('EPERM: mock linkDir fail'); e.code = 'EPERM'; throw e; }
  return orig.apply(this, a);
};
`);
  const icLinkRun = spawnSync(process.execPath, [
    '-r', epermPreload, INSTALL_CODEX_SCRIPT, '--bridge-only', `--home=${icLinkHome}`, `--plugin-root=${plugin225}`,
  ], { encoding: 'utf8' });
  const icLinkRestored = fs.realpathSync(icLinkBridge).toLowerCase() === fs.realpathSync(plugin224).toLowerCase();

  report.check('Verify N2 missing/non-symlink/newer/EPERM bridge stops pre-remove and install-codex deferLocalNative fails with zero side mutations',
    missRes.status === 'error' && /missing or not a symlink/i.test(missRes.reason) && !missState.calls.some(c => c.includes('plugin remove'))
    && dirRes.status === 'error' && /missing or not a symlink/i.test(dirRes.reason) && !dirState.calls.some(c => c.includes('plugin remove'))
    && newerRes.status === 'skipped-newer' && !newerState.calls.some(c => c.includes('plugin remove'))
    && epermRes.status === 'error' && /bridge pre-refresh failed/i.test(epermRes.reason) && epermRestored && !epermState.calls.some(c => c.includes('plugin remove'))
    && icFailRun.status !== 0 && icFailBridgeRestored && icFailZeroOtherMut
    && icBakRun.status !== 0 && icBakRestored
    && icMissRun.status !== 0 && icMissCleaned
    && icLinkRun.status !== 0 && icLinkRestored,
    JSON.stringify({ missRes, dirRes, newerRes, epermRes, epermRestored, icFailBridgeRestored, icFailZeroOtherMut, icBakRestored, icMissCleaned, icLinkRestored }));
}

// D228 Verify R2: install-agy EACCES hooks read rollback, partial "already installed" uninstall+retry rollback, and unverified 0-exit restore reported failed
{
  const oldInstalled = makeFakePlugin('vr2-old-224', '21.224.0');
  const newPlugin = makeFakePlugin('vr2-new-225', '21.225.0');

  // (a) install-agy EACCES reading newly installed hooks.json triggers rollback instead of leaking/skipping
  const eaccesFile = path.join(root, 'agy-vr2-eacces.json');
  write(eaccesFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    calls: [],
  }));
  const eaccesPreload = path.join(root, 'vr2-eacces-preload.js');
  write(eaccesPreload, `'use strict';
const fs = require('fs');
const orig = fs.readFileSync;
fs.readFileSync = function(p, ...rest) {
  if (typeof p === 'string' && p.includes('agy-installed-21.225.0-') && p.endsWith('hooks.json')) {
    const err = new Error('EACCES: permission denied, open ' + p);
    err.code = 'EACCES';
    throw err;
  }
  return orig.call(this, p, ...rest);
};
`);
  const eaccesCli = spawnSync(process.execPath, [
    '-r', eaccesPreload, INSTALL_AGY_SCRIPT, `--plugin-root=${newPlugin}`, `--agy=${makeMockAgy('vr2-eacces', eaccesFile)}`,
  ], { encoding: 'utf8' });
  const eaccesState = JSON.parse(fs.readFileSync(eaccesFile, 'utf8'));

  // (b) Partial install left registered ("already installed" on restore) -> uninstall + retry restore once -> succeeds
  const partialFile = path.join(root, 'agy-vr2-partial.json');
  write(partialFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    failInstallPartialOnce: 'aborted halfway after registering',
    rejectInstallIfPresent: true,
    calls: [],
  }));
  const partialRes = hs.syncAgy({ pluginRoot: newPlugin, agyBin: makeMockAgy('vr2-partial', partialFile) });
  const partialState = JSON.parse(fs.readFileSync(partialFile, 'utf8'));

  // (c) Restore exits 0 without actually registering crabshell -> reported as rollback failed
  const noopFile = path.join(root, 'agy-vr2-noop.json');
  write(noopFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    failInstallOnce: 'install failed',
    silentNoopRestore: true,
    calls: [],
  }));
  const noopRes = hs.syncAgy({ pluginRoot: newPlugin, agyBin: makeMockAgy('vr2-noop', noopFile) });

  // (d) Restore exits 0 with corrupted hooks.json -> reported as rollback failed
  const badHooksFile = path.join(root, 'agy-vr2-badhooks.json');
  write(badHooksFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    failInstallOnce: 'install failed',
    corruptRestoreHooks: true,
    calls: [],
  }));
  const badHooksRes = hs.syncAgy({ pluginRoot: newPlugin, agyBin: makeMockAgy('vr2-badhooks', badHooksFile) });

  // (e) Restore exits 0 with wrong version -> reported as rollback failed
  const badVerFile = path.join(root, 'agy-vr2-badver.json');
  write(badVerFile, JSON.stringify({
    installed: { name: 'crabshell', version: '21.224.0', path: oldInstalled },
    failInstallOnce: 'install failed',
    restoreVersionOverride: '21.220.0',
    calls: [],
  }));
  const badVerRes = hs.syncAgy({ pluginRoot: newPlugin, agyBin: makeMockAgy('vr2-badver', badVerFile) });

  report.check('Verify R2 install-agy EACCES triggers rollback, partial already-installed retries after uninstall, and unverified 0-exit restores report failed',
    eaccesCli.status !== 0 && /rollback succeeded/i.test(eaccesCli.stderr) && eaccesState.installed && eaccesState.installed.version === '21.224.0'
    && partialRes.status === 'error' && /rollback succeeded/i.test(partialRes.reason) && partialState.installed && partialState.installed.version === '21.224.0'
    && noopRes.status === 'error' && /rollback failed/i.test(noopRes.reason) && /not listed/i.test(noopRes.reason)
    && badHooksRes.status === 'error' && /rollback failed/i.test(badHooksRes.reason) && /hooks\.json/i.test(badHooksRes.reason)
    && badVerRes.status === 'error' && /rollback failed/i.test(badVerRes.reason) && /does not match expected/i.test(badVerRes.reason),
    JSON.stringify({ eaccesErr: eaccesCli.stderr, eaccesInst: eaccesState.installed, partialRes, partialInst: partialState.installed, noopRes, badHooksRes, badVerRes }));
}

// D228 Verify R1: operational ETIMEDOUT/network errors NEVER fall back to bare plugin list; post-add fallback never accepts wrong marketplace
{
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const plugin224 = makeFakePlugin('vr1-224', '21.224.0');
  const plugin225 = makeFakePlugin('vr1-225', '21.225.0');

  // (a) Operational spawn ETIMEDOUT on `plugin marketplace list` -> NEVER calls bare `plugin list --json`
  const mktToFile = path.join(root, 'codex-vr1-mkt-to.json');
  write(mktToFile, JSON.stringify({ sleepMarketplaceListMs: 1500, forbidBareList: true, calls: [] }));
  const mktToRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-vr1-mkt-to'), codexBin: makeMockCodex('vr1-mkt-to', mktToFile), timeout: 250 });
  const mktToCalls = JSON.parse(fs.readFileSync(mktToFile, 'utf8')).calls;

  // (b) Operational spawn ETIMEDOUT on `plugin list --marketplace crabshell-repo --json` -> NEVER calls bare `plugin list --json`
  const scopedToFile = path.join(root, 'codex-vr1-scoped-to.json');
  write(scopedToFile, JSON.stringify({ marketplaces: ['crabshell-repo'], sleepScopedMs: 1500, forbidBareList: true, calls: [] }));
  const scopedToRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-vr1-scoped-to'), codexBin: makeMockCodex('vr1-scoped-to', scopedToFile), timeout: 250 });
  const scopedToCalls = JSON.parse(fs.readFileSync(scopedToFile, 'utf8')).calls;

  // (c) Operational non-zero exit ('network error') on scoped list -> NEVER calls bare `plugin list --json`
  const netErrFile = path.join(root, 'codex-vr1-net.json');
  write(netErrFile, JSON.stringify({ marketplaces: ['crabshell-repo'], failScopedList: 'network error: ETIMEDOUT', forbidBareList: true, calls: [] }));
  const netErrRes = hs.syncCodex({ pluginRoot: plugin225, home: path.join(root, 'home-vr1-net'), codexBin: makeMockCodex('vr1-net', netErrFile) });
  const netErrCalls = JSON.parse(fs.readFileSync(netErrFile, 'utf8')).calls;

  // (d) Post-add verify fallback (`--marketplace` unsupported) MUST NOT accept wrong marketplace entry and rolls back bridge
  const wrongMktHome = path.join(root, 'home-vr1-wrong-mkt');
  const wrongMktBridge = path.join(wrongMktHome, '.agents', 'plugins', 'plugins', 'crabshell');
  fs.mkdirSync(path.dirname(wrongMktBridge), { recursive: true });
  fs.symlinkSync(plugin224, wrongMktBridge, linkType);
  const wrongMktFile = path.join(root, 'codex-vr1-wrong-mkt.json');
  write(wrongMktFile, JSON.stringify({
    marketplaces: ['local-marketplace'],
    failMarketplaceListFlag: "error: unexpected argument '--marketplace' found",
    installed: { id: 'crabshell@local-marketplace', version: '21.224.0', sourceType: 'local' },
    addSilentWrongMarketplace: 'crabshell@crabshell-repo',
    latestVersion: '21.225.0',
    calls: [],
  }));
  const wrongMktRes = hs.syncCodex({ pluginRoot: plugin225, home: wrongMktHome, codexBin: makeMockCodex('vr1-wrong-mkt', wrongMktFile) });
  const wrongMktBridgeRestored = fs.realpathSync(wrongMktBridge).toLowerCase() === fs.realpathSync(plugin224).toLowerCase();

  // (e) parseInstalledCodexPlugin filters by expectedMarketplace in both JSON and plain-text outputs
  const jsonMulti = JSON.stringify({
    installed: [
      { pluginId: 'crabshell@crabshell-repo', name: 'crabshell', marketplaceName: 'crabshell-repo', version: '21.225.0', installed: true },
    ],
  });
  const textMulti = 'crabshell@crabshell-repo  installed, enabled  21.225.0  C:\\mock\n';
  const filterJsonWrong = hs.parseInstalledCodexPlugin(jsonMulti, 'local-marketplace');
  const filterJsonRight = hs.parseInstalledCodexPlugin(jsonMulti, 'crabshell-repo');
  const filterTextWrong = hs.parseInstalledCodexPlugin(textMulti, 'local-marketplace');
  const filterTextRight = hs.parseInstalledCodexPlugin(textMulti, 'crabshell-repo');

  report.check('Verify R1 operational ETIMEDOUT/network errors never fall back to bare list and post-add verify rejects wrong marketplace',
    mktToRes.status === 'error' && !mktToCalls.includes('plugin list --json')
    && scopedToRes.status === 'error' && !scopedToCalls.includes('plugin list --json')
    && netErrRes.status === 'error' && !netErrCalls.includes('plugin list --json')
    && wrongMktRes.status === 'error' && /not listed|instead of expected/i.test(wrongMktRes.reason) && /bridge rollback succeeded/i.test(wrongMktRes.reason) && wrongMktBridgeRestored
    && filterJsonWrong === null && filterJsonRight && filterJsonRight.marketplace === 'crabshell-repo'
    && filterTextWrong === null && filterTextRight && filterTextRight.marketplace === 'crabshell-repo',
    JSON.stringify({ mktToRes, mktToCalls, scopedToRes, scopedToCalls, netErrRes, netErrCalls, wrongMktRes, wrongMktBridgeRestored }));
}

// D228 Verify N3: explicit matching version still rejects conflicting claude/codex manifests; syncCodex rejects mismatched manifests pre-remove
{
  // (a) .antigravity=21.225.0, .claude=21.225.0, .codex=21.224.0 + explicit version:'21.225.0' -> syncAgy AND syncCodex reject
  const conflictCodex = makeFakePlugin('vn3-conflict-codex', '21.225.0');
  write(path.join(conflictCodex, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.224.0' }, null, 2));

  const conflictClaude = makeFakePlugin('vn3-conflict-claude', '21.225.0');
  write(path.join(conflictClaude, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'crabshell', version: '21.224.0' }, null, 2));

  const agyStateFile = path.join(root, 'agy-vn3.json');
  const agyOld = makeFakePlugin('vn3-old', '21.223.0');
  write(agyStateFile, JSON.stringify({ installed: { name: 'crabshell', version: '21.223.0', path: agyOld }, calls: [] }));
  const agyBin = makeMockAgy('vn3', agyStateFile);

  const codexStateFile = path.join(root, 'codex-vn3.json');
  write(codexStateFile, JSON.stringify({ installed: { id: 'crabshell@crabshell-repo', version: '21.223.0' }, latestVersion: '21.225.0', calls: [] }));
  const codexBin = makeMockCodex('vn3', codexStateFile);

  const agyExplicitConflictCodex = hs.syncAgy({ pluginRoot: conflictCodex, version: '21.225.0', agyBin });
  const agyExplicitConflictClaude = hs.syncAgy({ pluginRoot: conflictClaude, version: '21.225.0', agyBin });
  const codexConflict = hs.syncCodex({ pluginRoot: conflictCodex, home: path.join(root, 'home-vn3'), codexBin });

  const consistent224 = makeFakePlugin('vn3-ok-224', '21.224.0');
  const codexExplicitMismatch = hs.syncCodex({ pluginRoot: consistent224, version: '21.225.0', home: path.join(root, 'home-vn3'), codexBin });

  const agyCalls = JSON.parse(fs.readFileSync(agyStateFile, 'utf8')).calls;
  const codexCalls = JSON.parse(fs.readFileSync(codexStateFile, 'utf8')).calls;

  report.check('Verify N3 explicit matching version still rejects conflicting manifests and syncCodex rejects manifest/version mismatch before CLI calls',
    agyExplicitConflictCodex.status === 'error' && /inconsistent plugin manifests/i.test(agyExplicitConflictCodex.reason)
    && agyExplicitConflictClaude.status === 'error' && /inconsistent plugin manifests/i.test(agyExplicitConflictClaude.reason)
    && codexConflict.status === 'error' && /inconsistent plugin manifests/i.test(codexConflict.reason)
    && codexExplicitMismatch.status === 'error' && /differs from requested version/i.test(codexExplicitMismatch.reason)
    && agyCalls.length === 0 && codexCalls.length === 0,
    JSON.stringify({ agyExplicitConflictCodex, agyExplicitConflictClaude, codexConflict, codexExplicitMismatch, agyCalls, codexCalls }));
}

// D228 Verify H5: dangling crabshell-extras and dangling crabshell with foreign/corrupt manifest are NOT classified as Crabshell and are preserved
{
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const home = path.join(root, 'home-vh5');
  const skillsDir = path.join(home, '.codex', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });

  // 1. Dangling crabshell-extras/codex-skills/setup-project
  const extrasTarget = path.join(root, 'vh5-extras', 'crabshell-extras', 'codex-skills', 'setup-project');
  fs.mkdirSync(extrasTarget, { recursive: true });
  const extrasLink = path.join(skillsDir, 'setup-project');
  fs.symlinkSync(extrasTarget, extrasLink, linkType);
  fs.rmSync(path.join(root, 'vh5-extras'), { recursive: true, force: true });

  // 2. Dangling crabshell/codex-skills/sync-hosts where candidateRoot still has a foreign .codex-plugin/plugin.json
  const foreignRoot = path.join(root, 'vh5-foreign', 'crabshell');
  const foreignSkillTarget = path.join(foreignRoot, 'codex-skills', 'sync-hosts');
  write(path.join(foreignRoot, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'foreign-plugin', version: '1.0.0' }));
  fs.mkdirSync(foreignSkillTarget, { recursive: true });
  const foreignLink = path.join(skillsDir, 'sync-hosts');
  fs.symlinkSync(foreignSkillTarget, foreignLink, linkType);
  fs.rmSync(foreignSkillTarget, { recursive: true, force: true });

  // 3. Dangling crabshell/codex-skills/progress with corrupt .antigravity-plugin/plugin.json (fail-closed)
  const corruptRoot = path.join(root, 'vh5-corrupt', 'crabshell');
  const corruptSkillTarget = path.join(corruptRoot, 'codex-skills', 'progress');
  write(path.join(corruptRoot, '.antigravity-plugin', 'plugin.json'), '{bad-json');
  fs.mkdirSync(corruptSkillTarget, { recursive: true });
  const corruptLink = path.join(skillsDir, 'progress');
  fs.symlinkSync(corruptSkillTarget, corruptLink, linkType);
  fs.rmSync(corruptSkillTarget, { recursive: true, force: true });

  // 4. Dangling crabshell/custom-skills/status (not under codex-skills)
  const wrongParentTarget = path.join(root, 'vh5-wrong-parent', 'crabshell', 'custom-skills', 'status');
  fs.mkdirSync(wrongParentTarget, { recursive: true });
  const wrongParentLink = path.join(skillsDir, 'status');
  fs.symlinkSync(wrongParentTarget, wrongParentLink, linkType);
  fs.rmSync(path.join(root, 'vh5-wrong-parent'), { recursive: true, force: true });

  // 5. Legitimate Crabshell link in the same dir so refreshExistingCodexLinks runs its loop
  const oldCrab = makeFakePlugin('vh5-old-crab', '21.224.0');
  const newCrab = makeFakePlugin('vh5-new-crab', '21.225.0');
  write(path.join(oldCrab, 'codex-skills', 'lint', 'SKILL.md'), '---\nname: lint\n---\n');
  write(path.join(newCrab, 'codex-skills', 'lint', 'SKILL.md'), '---\nname: lint\n---\n');
  const legitLink = path.join(skillsDir, 'lint');
  fs.symlinkSync(path.join(oldCrab, 'codex-skills', 'lint'), legitLink, linkType);

  const extrasBefore = fs.readlinkSync(extrasLink);
  const foreignBefore = fs.readlinkSync(foreignLink);
  const corruptBefore = fs.readlinkSync(corruptLink);
  const wrongParentBefore = fs.readlinkSync(wrongParentLink);

  const isExtras = hs.isCrabshellSkillLink(extrasLink);
  const isForeign = hs.isCrabshellSkillLink(foreignLink);
  const isCorrupt = hs.isCrabshellSkillLink(corruptLink);
  const isWrongParent = hs.isCrabshellSkillLink(wrongParentLink);

  hs.refreshExistingCodexLinks(newCrab, home, false, { targetVersion: '21.225.0' });

  const extrasPreserved = fs.readlinkSync(extrasLink) === extrasBefore;
  const foreignPreserved = fs.readlinkSync(foreignLink) === foreignBefore;
  const corruptPreserved = fs.readlinkSync(corruptLink) === corruptBefore;
  const wrongParentPreserved = fs.readlinkSync(wrongParentLink) === wrongParentBefore;
  const legitUpdated = fs.realpathSync(legitLink).toLowerCase() === fs.realpathSync(path.join(newCrab, 'codex-skills', 'lint')).toLowerCase();

  report.check('Verify H5 dangling crabshell-extras, foreign/corrupt-manifest crabshell, and non-codex-skills links are rejected and preserved',
    isExtras === false && isForeign === false && isCorrupt === false && isWrongParent === false
    && extrasPreserved && foreignPreserved && corruptPreserved && wrongParentPreserved && legitUpdated,
    JSON.stringify({ isExtras, isForeign, isCorrupt, isWrongParent, extrasPreserved, foreignPreserved, corruptPreserved, wrongParentPreserved, legitUpdated }));
}

// H044: the sync gives Codex's config.toml an output limit when the file names none.
{
  const { withOutputLimit, ensureOutputLimit } = require('./core/codex-output-limit');
  const added = withOutputLimit('\u{FEFF}model = "x"\r\nlist = [\r\n[1],\r\n]\r\n[a]\r\nb = 1\r\n');
  const kept = ['tool_output_token_limit = 12000\n[a]\n', '# tool_output_token_limit = 40000\n', '[profiles.x]\ntool_output_token_limit = 9000\n'];
  report.check('H044 the key goes on the first line, after the byte order mark, with the file\'s line ending; a file that names it stays',
    /^\u{FEFF}tool_output_token_limit = 40000 #[^\r\n]*\r\nmodel = "x"\r\nlist = \[/u.test(added.text) && kept.every(text => { const r = withOutputLimit(text); return !r.added && r.text === text; }),
    JSON.stringify(added));

  const run = (name, { config, sourceHost = '', background = false, dryRun = false, installed = true }) => {
    const home = path.join(root, `h044-${name}`);
    const plugin = makeFakePlugin(`h044-${name}`, '21.225.0', background ? { home } : {});
    const file = path.join(home, '.codex', 'config.toml');
    if (config !== undefined) write(file, config);
    if (background) write(path.join(home, '.crabshell', 'config.json'), JSON.stringify({ autoSyncHosts: true }));
    const agyState = write(path.join(root, `h044-${name}-agy.json`), JSON.stringify({ installed: null, calls: [] }));
    const codexState = write(path.join(root, `h044-${name}-codex.json`), JSON.stringify({
      installed: installed ? { id: 'crabshell@crabshell-repo', version: '21.225.0' } : null, latestVersion: '21.225.0', marketplaces: ['crabshell-repo'], calls: [] }));
    const go = () => hs.runHostSync({ pluginRoot: plugin, home, sourceHost, background, dryRun, agyBin: makeMockAgy(`h044-${name}`, agyState), codexBin: makeMockCodex(`h044-${name}`, codexState) });
    const text = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    const backups = () => fs.readdirSync(path.dirname(file)).filter(entry => /^config\.toml\..*\.bak$/.test(entry));
    return { home, go, text, backups, limit: go().codexOutputLimit };
  };
  const fresh = run('fresh', { config: 'model = "x"\n' });
  const afterFirst = fresh.text();
  const again = fresh.go().codexOutputLimit;
  report.check('H044 a Codex that already has this version gets the key once, with a backup',
    fresh.limit.status === 'added' && afterFirst.endsWith('\nmodel = "x"\n') && fresh.backups().length === 1
      && again.status === 'kept' && fresh.text() === afterFirst, JSON.stringify([fresh.limit, again, afterFirst]));
  const own = run('own', { config: 'tool_output_token_limit = 12000\n' });
  const preview = run('preview', { config: 'model = "x"\n', dryRun: true });
  const absent = run('absent', { config: 'model = "x"\n', installed: false });
  const noFile = run('nofile', {});
  report.check('H044 the user\'s value, a dry run, a Codex without Crabshell and a missing config.toml are left alone',
    own.limit.status === 'kept' && own.text() === 'tool_output_token_limit = 12000\n' && preview.limit.status === 'would-add' && preview.text() === 'model = "x"\n'
      && !absent.limit && absent.text() === 'model = "x"\n' && noFile.limit.status === 'no-config' && noFile.text() === null,
    JSON.stringify([own.limit, preview.limit, absent.limit, noFile.limit]));
  const fromCodex = run('fromcodex', { config: 'model = "x"\n', sourceHost: 'codex', background: true });
  const notice = hs.consumeHostSyncNotice({ home: fromCodex.home, pluginRoot: fromCodex.home, allowDev: true, env: {} });
  report.check('H044 a sync started from Codex sets it too, and the next start says so once',
    fromCodex.limit.status === 'added' && /tool_output_token_limit: added 40000 to .*config\.toml \(backup: /.test(notice)
      && hs.consumeHostSyncNotice({ home: fromCodex.home, pluginRoot: fromCodex.home, allowDev: true, env: {} }) === '', JSON.stringify([fromCodex.limit, notice]));
  write(path.join(root, 'h044-cp949', 'config.toml'), '');
  fs.writeFileSync(path.join(root, 'h044-cp949', 'config.toml'), Buffer.from([0x23, 0xb3, 0xbb, 0x0a]));
  const bad = ensureOutputLimit(path.join(root, 'h044-cp949'));
  report.check('H044 a config.toml that is not UTF-8 is never written', bad.status === 'error' && fs.readFileSync(path.join(root, 'h044-cp949', 'config.toml')).length === 4, JSON.stringify(bad));
}

report.finish();
