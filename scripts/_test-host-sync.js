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

function makeFakePlugin(name, version, { withGit = false } = {}) {
  const dir = path.join(root, `plugin-${name}`);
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
  if (state.failInstall) { console.error(state.failInstall); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); process.exit(1); }
  const src = args[2];
  const manifest = JSON.parse(fs.readFileSync(path.join(src, '.antigravity-plugin', 'plugin.json'), 'utf8'));
  const installedVersion = state.installVersionOverride !== undefined ? state.installVersionOverride : manifest.version;
  const dest = path.join(path.dirname(stateFile), 'agy-installed-' + (installedVersion || 'unknown'));
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(path.join(src, 'hooks.json'), path.join(dest, 'hooks.json'));
  state.installed = { name: 'crabshell', version: installedVersion, path: dest, skills: ['setup-project', 'sync-hosts'] };
}
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
`);
  return bin;
}

function makeMockCodex(name, stateFile) {
  const bin = path.join(root, `mock-codex-${name}.js`);
  write(bin, `'use strict';
const fs = require('fs');
const stateFile = ${JSON.stringify(stateFile)};
const args = process.argv.slice(2);
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { installed: null, latestVersion: '21.225.0', failUpgrade: false, calls: [] };
state.calls.push(args.join(' '));
fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
if (args[0] === 'plugin' && args[1] === 'list') {
  if (state.failList) { console.error(state.failList); process.exit(1); }
  if (args.includes('--json')) {
    const installed = state.installed ? [{
      pluginId: state.installed.id,
      name: 'crabshell',
      marketplaceName: state.installed.id.split('@')[1] || 'crabshell-repo',
      version: state.installed.version,
      installed: true,
      enabled: true,
      marketplaceSource: { sourceType: state.installed.sourceType || 'git' },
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
  state.installed = { id: args[2], version: state.latestVersion };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}
`);
  return bin;
}

// S1: default disabled -> shouldAutoSync false, no writes
{
  const home = path.join(root, 'home-default');
  fs.mkdirSync(home, { recursive: true });
  const plugin = makeFakePlugin('v225', '21.225.0');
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

// S3: .git dev checkout is skipped by shouldAutoSync; installed cache copy is eligible
{
  const home = path.join(root, 'home-dev');
  hs.setAutoSyncEnabled(true, home);
  const devPlugin = makeFakePlugin('dev', '21.225.0', { withGit: true });
  const cachePlugin = makeFakePlugin('cache', '21.225.0', { withGit: false });
  const decDev = hs.shouldAutoSync({ pluginRoot: devPlugin, home, env: {} });
  const decCache = hs.shouldAutoSync({ pluginRoot: cachePlugin, home, env: {} });
  const decBg = hs.shouldAutoSync({ pluginRoot: cachePlugin, home, env: { CRABSHELL_BACKGROUND: '1' } });
  report.check('S3 .git dev checkouts and background env are skipped; installed cache copy triggers',
    !decDev.run && decDev.reason === 'dev-checkout' && decCache.run === true && !decBg.run && decBg.reason === 'env-suppressed',
    JSON.stringify({ decDev, decCache, decBg }));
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
  const plugin225 = makeFakePlugin('s6-225', '21.225.0');
  const plugin226 = makeFakePlugin('s6-226', '21.226.0');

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

// H1: Installed plugin caches (Codex / Claude / agy / marker files) with .git are NOT dev checkouts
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

  const envCustom = { CODEX_HOME: customCodexHome, CLAUDE_CONFIG_DIR: customClaudeDir };
  const statusCli = spawnSync(process.execPath, [SYNC_SCRIPT, '--status', '--json', `--home=${home}`, `--plugin-root=${codexCache}`], { encoding: 'utf8' });
  const parsedStatus = statusCli.status === 0 ? JSON.parse(statusCli.stdout) : null;

  const ok = !hs.isDevCheckout(codexCache, { home, env: {} })
    && !hs.isDevCheckout(claudeCache, { home, env: {} })
    && !hs.isDevCheckout(agyCache, { home, env: {} })
    && !hs.isDevCheckout(customCodexCache, { home, env: envCustom })
    && !hs.isDevCheckout(customClaudeCache, { home, env: envCustom })
    && !hs.isDevCheckout(markerOnly, { home, env: {} })
    && !hs.isDevCheckout(inUseOnly, { home, env: {} })
    && hs.isDevCheckout(realDev, { home, env: {} })
    && hs.shouldAutoSync({ pluginRoot: codexCache, home, env: {} }).run === true
    && hs.shouldAutoSync({ pluginRoot: realDev, home, env: {} }).reason === 'dev-checkout'
    && parsedStatus && parsedStatus.devCheckout === false;
  report.check('H1 installed plugin caches with .git are not classified as dev checkouts', ok, JSON.stringify({ parsedStatus }));
}

// H2a: Semver direction prevents downgrades (syncAgy, syncCodex native & bridge-link, shouldAutoSync)
{
  const home = path.join(root, 'home-h2a');
  hs.setAutoSyncEnabled(true, home);
  const plugin225 = makeFakePlugin('h2a-225', '21.225.0');
  const plugin226 = makeFakePlugin('h2a-226', '21.226.0');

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
  const agyRoot = makeFakePlugin('h2b-agy', '21.225.0');
  const codexRoot = makeFakePlugin('h2b-codex', '21.225.0');
  const claudeRoot = makeFakePlugin('h2b-claude', '21.225.0');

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

  // (c) --background exits silently with 0 and writes no state when disabled OR on dev checkout
  const bgDisabledHome = path.join(root, 'home-m5-bg-dis');
  const bgAgyFile = path.join(root, 'agy-m5-bg.json');
  const bgAgyBin = makeMockAgy('m5-bg', bgAgyFile);
  const bgCodexBin = makeMockCodex('m5-bg', path.join(root, 'codex-m5-bg.json'));
  const bgDis = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', `--home=${bgDisabledHome}`, `--plugin-root=${plugin}`, `--agy=${bgAgyBin}`, `--codex=${bgCodexBin}`,
  ], { encoding: 'utf8', env: { ...process.env, CRABSHELL_BACKGROUND: '1' } });

  const bgDevHome = path.join(root, 'home-m5-bg-dev');
  hs.setAutoSyncEnabled(true, bgDevHome);
  const bgDev = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', `--home=${bgDevHome}`, `--plugin-root=${devPlugin}`, `--agy=${bgAgyBin}`, `--codex=${bgCodexBin}`,
  ], { encoding: 'utf8', env: { ...process.env, CRABSHELL_BACKGROUND: '1' } });

  // Enabled + installed cache copy + CRABSHELL_BACKGROUND=1 DOES execute
  const bgOkHome = path.join(root, 'home-m5-bg-ok');
  hs.setAutoSyncEnabled(true, bgOkHome);
  const bgOk = spawnSync(process.execPath, [
    SYNC_SCRIPT, '--background', `--home=${bgOkHome}`, `--plugin-root=${plugin}`, `--agy=${bgAgyBin}`, `--codex=${bgCodexBin}`,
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

// M7: Detached spawn async ENOENT error is swallowed without uncaught exception
{
  const home = path.join(root, 'home-m7');
  hs.setAutoSyncEnabled(true, home);
  const plugin = makeFakePlugin('m7-225', '21.225.0');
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
  const run = spawnSync(process.execPath, [driver], { encoding: 'utf8', timeout: 5000 });
  report.check('M7 maybeStartHostSync attaches spawn error listener so async ENOENT never crashes host',
    run.status === 0 && !run.stderr.includes('Unhandled'),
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

report.finish();
