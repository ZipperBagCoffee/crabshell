'use strict';
/**
 * Fail-open regressions retained after D110 legacy orchestration retirement.
 *
 * 2 cases (case 1, the retired verifier state, was removed with that state):
 *  2) utils.js load failure remains fail-open for every retained hook module.
 *  3) lock-contention instrumentation failure preserves lock semantics; the
 *     instrumentation writes only on real contention (D194_T001).
 *
 * Spawn-based per case, sandbox CLAUDE_PROJECT_DIR. No case mutates the live
 * repository: Case 2 removes utils.js from a temporary copy of scripts/.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SCRIPTS_DIR = __dirname;
const NODE = process.execPath;

let passed = 0;
let failed = 0;
const tmpDirs = [];

function ok(name, cond, detail) {
  if (cond) { console.log('PASS: ' + name); passed++; }
  else { console.log('FAIL: ' + name + (detail ? ' -- ' + detail : '')); failed++; }
}

function makeSandbox(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p136t002-failopen-' + prefix + '-'));
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
  tmpDirs.push(dir);
  return dir;
}

// ---------- Case 2 — utils.js load failure → all hooks fail-open via inline check ----------
//
// D106 IA-10 (P142_T002 AC-7): remove utils.js so any hook that does
// `require('./utils')` throws MODULE_NOT_FOUND. With CRABSHELL_BACKGROUND=1 set,
// every hook MUST fail-open (exit 0) because the inline
// `process.env.CRABSHELL_BACKGROUND === '1'` early-exit runs BEFORE the utils.js
// require statement (F1 mitigation invariant).
//
// D119 P177_T001: the hooks run from a temporary copy of scripts/, so the live
// directory is never renamed (the old in-place rename briefly broke the live
// plugin for any hook firing during the test).
(function() {
  const copyRoot = makeSandbox('c2-scripts');
  const copyScripts = path.join(copyRoot, 'scripts');
  fs.cpSync(SCRIPTS_DIR, copyScripts, {
    recursive: true,
    filter: src => {
      const name = path.basename(src);
      return !(name.startsWith('_test-') || name === 'fixtures' || name.endsWith('.bak'));
    },
  });
  const copiedUtils = path.join(copyScripts, 'utils.js');

  // Retained hook-capable modules (every script in scripts/ that contains the inline
  // CRABSHELL_BACKGROUND === '1' early-exit, excluding utils.js itself).
  // deferral-guard.js removed (P152_T001 AC-4 — file deleted).
  const HOOK_FILES = [
    'adapters/claude/post-tool-use.js',
    'adapters/claude/pre-tool-use.js',
    'counter.js',
    'doc-watchdog.js',
    'docs-guard.js',
    'inject-rules.js',
    'load-memory.js',
    'log-guard.js',
    'path-guard.js',
    'regressing-guard.js',
    'skill-tracker.js',
    'subagent-context.js'
  ];

  {
    if (!fs.existsSync(copiedUtils)) {
      ok('2 utils.js load fail → retained hooks fail-open', false,
         'precondition: copied utils.js missing — cannot remove');
      return;
    }
    fs.unlinkSync(copiedUtils);

    const env = Object.assign({}, process.env, { CRABSHELL_BACKGROUND: '1', CLAUDE_PROJECT_DIR: copyRoot });

    const failures = [];
    for (const hookName of HOOK_FILES) {
      const hookPath = path.join(copyScripts, hookName);
      if (!fs.existsSync(hookPath)) {
        failures.push(hookName + ' (missing)');
        continue;
      }
      const r = spawnSync(NODE, [hookPath], {
        input: '',
        timeout: 5000, encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'], env
      });
      if (r.status !== 0) {
        failures.push(hookName + ' (exit=' + r.status
          + ' stderr=' + JSON.stringify((r.stderr || '').slice(0, 100)) + ')');
      }
    }

    ok('2 utils.js load fail → all retained hook-capable modules fail-open (CRABSHELL_BACKGROUND=1 inline early-exit)',
       failures.length === 0,
       failures.length > 0 ? 'failed=' + failures.join('; ') : 'all ' + HOOK_FILES.length + ' modules exit 0');
  }
})();

// ---------- Case 3 — lock-contention.json unwritable → instrumentation silent skip, lock semantics preserved ----------
//
// D107 cycle 5 F-4 (P147 AC-6 + RA1 R-1 fail-open invariant): make
// .crabshell/memory/lock-contention.json a DIRECTORY (not a file) so the
// instrumentation `writeJson` call inside `_recordContention` throws on
// rename-to-directory (EISDIR / EPERM on Win32). The instrumentation MUST
// silently swallow the error and the lock acquire/release MUST proceed
// normally with correct boolean return semantics:
//   - first acquireIndexLock → true (lock created)
//   - second acquireIndexLock → false (lock held)
//   - releaseIndexLock → no throw
//   - third acquireIndexLock after release → true (lock available again)
//
// In-process L1 — direct execution of the lock module (core/file-lock.js) exports, no spawn needed.
(function() {
  // Use a fresh sandbox; require the lock module fresh against a clean temp dir.
  const sb = makeSandbox('c3');
  const memoryDir = path.join(sb, '.crabshell', 'memory');
  // POISON: make lock-contention.json a directory so writeJson temp+rename fails.
  fs.mkdirSync(path.join(memoryDir, 'lock-contention.json'));

  // Require the lock module with cleared cache so it picks up no stale module state.
  const lockModulePath = path.join(SCRIPTS_DIR, 'core', 'file-lock.js');
  delete require.cache[lockModulePath];
  const { acquireIndexLock, releaseIndexLock } = require(lockModulePath);

  let r1, r2, r3;
  let releaseThrew = false;
  try {
    r1 = acquireIndexLock(memoryDir);
    r2 = acquireIndexLock(memoryDir);
    try { releaseIndexLock(memoryDir); } catch (e) { releaseThrew = true; }
    r3 = acquireIndexLock(memoryDir);
    try { releaseIndexLock(memoryDir); } catch {}
  } catch (e) {
    // Any throw out of acquire/release violates fail-open invariant.
    ok('3 lock-contention.json as directory → instrumentation silent skip + lock semantics preserved',
       false, 'unexpected throw: ' + (e && e.message));
    return;
  }

  const condition = r1 === true && r2 === false && !releaseThrew && r3 === true;
  ok('3 lock-contention.json as directory → instrumentation silent skip + lock semantics preserved',
     condition,
     'r1=' + r1 + ' r2=' + r2 + ' releaseThrew=' + releaseThrew + ' r3=' + r3);
})();

// Case 3, recording: an uncontended acquire and release write no lock-contention.json; forced
// contention writes it as before — a skip while another holder has the lock, and an acquire
// that had to take over a stale lock (contended) with its release.
(function() {
  const sb = makeSandbox('c3-record');
  const memoryDir = path.join(sb, '.crabshell', 'memory');
  const contentionFile = path.join(memoryDir, 'lock-contention.json');
  const lockModulePath = path.join(SCRIPTS_DIR, 'core', 'file-lock.js');
  delete require.cache[lockModulePath];
  const { acquireIndexLock, releaseIndexLock } = require(lockModulePath);
  const { INDEX_LOCK_FILE } = require(path.join(SCRIPTS_DIR, 'constants.js'));
  const read = () => JSON.parse(fs.readFileSync(contentionFile, 'utf8'))[INDEX_LOCK_FILE];

  const quietAcquired = acquireIndexLock(memoryDir);
  releaseIndexLock(memoryDir);
  ok('3 uncontended acquire and release write no lock-contention.json',
     quietAcquired === true && !fs.existsSync(contentionFile),
     'acquired=' + quietAcquired + ' fileExists=' + fs.existsSync(contentionFile));

  const held = acquireIndexLock(memoryDir);
  const skipped = acquireIndexLock(memoryDir, 50);
  releaseIndexLock(memoryDir);
  let afterSkip = null;
  try { afterSkip = read(); } catch {}
  ok('3 a skip while another holder has the lock is recorded',
     held === true && skipped === false && afterSkip && afterSkip.skipCount === 1
       && !afterSkip.acquireCount && !afterSkip.releaseCount,
     'held=' + held + ' skipped=' + skipped + ' record=' + JSON.stringify(afterSkip));

  // A stale lock (older than the stale threshold) left by another holder: taking it over is
  // a contended acquire, recorded with its release.
  const lockPath = path.join(memoryDir, INDEX_LOCK_FILE);
  fs.writeFileSync(lockPath, '1:stale-holder');
  const old = new Date(Date.now() - 10 * 60 * 1000);
  fs.utimesSync(lockPath, old, old);
  const tookOver = acquireIndexLock(memoryDir);
  releaseIndexLock(memoryDir);
  let afterTakeover = null;
  try { afterTakeover = read(); } catch {}
  ok('3 a contended acquire and its release are recorded',
     tookOver === true && afterTakeover && afterTakeover.acquireCount === 1 && afterTakeover.contendedCount === 1
       && afterTakeover.releaseCount === 1 && afterTakeover.skipCount === 1,
     'tookOver=' + tookOver + ' record=' + JSON.stringify(afterTakeover));

  const quietAgain = acquireIndexLock(memoryDir);
  const before = fs.readFileSync(contentionFile, 'utf8');
  releaseIndexLock(memoryDir);
  ok('3 a later uncontended use leaves the record unchanged',
     quietAgain === true && fs.readFileSync(contentionFile, 'utf8') === before,
     'acquired=' + quietAgain);
})();

// Cleanup
for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }

console.log('\nResults: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
process.exit(failed > 0 ? 1 : 0);
