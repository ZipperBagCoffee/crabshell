// _test-counter.js — Comprehensive tests for counter.js
// Covers: exports, getCounter, setCounter, getConfig, parseArg,
//         archiving of old session logs (compress, SessionEnd), subprocess (check/reset/final),
//         edge cases, locking
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync, spawnSync } = require('child_process');
const counterPath = path.join(__dirname, 'counter.js');
const nodePath = process.execPath.replace(/\\/g, '/');
// A summarizer that fails at once, so the background save a hook starts never calls the real one.
const NO_CLAUDE = path.join(os.tmpdir(), 'crabshell-test-no-claude.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); console.log('PASS: ' + name); passed++; }
  catch (e) { console.log('FAIL: ' + name + ' --- ' + e.message); failed++; }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error((label || '') + ' expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

function assertIncludes(text, substr, label) {
  if (typeof text !== 'string' || !text.includes(substr)) {
    throw new Error((label || '') + ' expected to include ' + JSON.stringify(substr) + ' in ' + JSON.stringify(String(text).substring(0, 200)));
  }
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix + '-'));
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function cleanupDir(dirPath) {
  try { fs.rmSync(dirPath, { recursive: true, force: true }); } catch (e) {}
}

// Helper: run counter.js check with HOOK_DATA env var (avoids stdin piping issues)
function runCheck(tmpDir, hookData) {
  return execSync(`"${nodePath}" "${counterPath}" check --project-dir="${tmpDir}"`, {
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir, CLAUDE_BIN: NO_CLAUDE, HOOK_DATA: JSON.stringify(hookData) },
    stdio: ['pipe', 'pipe', 'pipe']
  });
}

// Helper: set up a minimal temp project with counter and index
function setupProject() {
  const tmpDir = makeTempDir('tc');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  const sessDir = path.join(memDir, 'sessions');
  ensureDir(memDir);
  ensureDir(sessDir);
  fs.writeFileSync(path.join(memDir, 'counter.json'), JSON.stringify({ counter: 0 }));
  fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
    version: 1, current: 'logbook.md', rotatedFiles: [], stats: { totalRotations: 0 }
  }));
  return { tmpDir, memDir, sessDir };
}

// D119 P177_T002 / D209 B10: a hook payload with a session id counts in that session's own
// counter (memory/session-state/<sessionKey>/counter.json); counter.json is the
// legacy project-wide counter for payloads without a session id.
const { sessionKey } = require('./core/session-state');
function sessionCounterPath(memDir, sessionId) {
  return path.join(memDir, 'session-state', sessionKey(sessionId), 'counter.json');
}
function writeSessionCounter(memDir, sessionId, value) {
  ensureDir(path.dirname(sessionCounterPath(memDir, sessionId)));
  fs.writeFileSync(sessionCounterPath(memDir, sessionId), JSON.stringify({ counter: value }));
}
function readSessionCounter(memDir, sessionId) {
  return JSON.parse(fs.readFileSync(sessionCounterPath(memDir, sessionId), 'utf8')).counter;
}

// Load module exports
const mod = require(counterPath);

// ============================================================
// 1. Export checks
// ============================================================
test('EXPORT: all functions present', function() {
  const fns = ['getCounter', 'setCounter', 'getConfig', 'parseArg', 'compress'];
  for (const fn of fns) {
    assert(typeof mod[fn] === 'function', fn + ' not exported as function');
  }
  assert(typeof mod.DEFAULT_INTERVAL === 'number' && mod.DEFAULT_INTERVAL > 0, 'DEFAULT_INTERVAL exported');
  assert(Array.isArray(mod.DEFAULT_SAVE_COUNT_SKIP_TOOLS), 'DEFAULT_SAVE_COUNT_SKIP_TOOLS exported');
});

test('EXPORT: module.exports does not include internal functions', function() {
  const keys = Object.keys(mod);
  // check is exported since P178_T003: the Claude PostToolUse dispatcher calls it in-process.
  assert(typeof mod.check === 'function', 'check is exported for the PostToolUse dispatcher');
  assert(!keys.includes('final'), 'final should not be exported');
  assert(!keys.includes('reset'), 'reset should not be exported');
  assert(!keys.includes('readStdin'), 'readStdin should not be exported');
});

// ============================================================
// 2. getCounter / setCounter
// ============================================================
test('getCounter: returns 0 when no counter file', function() {
  const tmpDir = makeTempDir('counter-get');
  ensureDir(path.join(tmpDir, '.crabshell', 'memory'));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    assertEqual(mod.getCounter(), 0, 'default counter');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('getCounter: returns value from existing file', function() {
  const tmpDir = makeTempDir('counter-existing');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'counter.json'), JSON.stringify({ counter: 99 }));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    assertEqual(mod.getCounter(), 99, 'existing counter');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('setCounter: writes and getCounter reads back', function() {
  const tmpDir = makeTempDir('counter-set');
  ensureDir(path.join(tmpDir, '.crabshell', 'memory'));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    mod.setCounter(42);
    assertEqual(mod.getCounter(), 42, 'counter after set');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('setCounter: overwrites previous value', function() {
  const tmpDir = makeTempDir('counter-overwrite');
  ensureDir(path.join(tmpDir, '.crabshell', 'memory'));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    mod.setCounter(10);
    mod.setCounter(20);
    assertEqual(mod.getCounter(), 20, 'overwritten counter');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('setCounter: creates counter.json with correct format', function() {
  const tmpDir = makeTempDir('counter-format');
  ensureDir(path.join(tmpDir, '.crabshell', 'memory'));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    mod.setCounter(7);
    const counterFile = path.join(tmpDir, '.crabshell', 'memory', 'counter.json');
    assert(fs.existsSync(counterFile), 'counter.json should exist');
    const data = JSON.parse(fs.readFileSync(counterFile, 'utf8'));
    assertEqual(data.counter, 7, 'counter field');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('getCounter: corrupted counter.json returns 0', function() {
  const tmpDir = makeTempDir('counter-corrupt');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'counter.json'), '{not valid json!!!');
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    assertEqual(mod.getCounter(), 0, 'corrupted returns 0');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('getCounter: counter.json with counter=0 returns 0', function() {
  const tmpDir = makeTempDir('counter-zero');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'counter.json'), JSON.stringify({ counter: 0 }));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    assertEqual(mod.getCounter(), 0, 'zero counter');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('getCounter: counter.json missing counter field returns 0', function() {
  const tmpDir = makeTempDir('counter-nofield');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'counter.json'), JSON.stringify({ other: 'stuff' }));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    assertEqual(mod.getCounter(), 0, 'missing field returns 0');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 3. getConfig
// ============================================================
test('getConfig: returns defaults when no config file', function() {
  const tmpDir = makeTempDir('config-default');
  ensureDir(path.join(tmpDir, '.crabshell', 'memory'));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const config = mod.getConfig();
    assertEqual(config.saveInterval, 30, 'default saveInterval');
    assertEqual(config.keepRaw, false, 'default keepRaw');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('getConfig: reads project-level config', function() {
  const tmpDir = makeTempDir('config-project');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'config.json'), JSON.stringify({ saveInterval: 45, keepRaw: true }));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const config = mod.getConfig();
    assertEqual(config.saveInterval, 45, 'project saveInterval');
    assertEqual(config.keepRaw, true, 'project keepRaw');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('getConfig: corrupted config.json falls back to global defaults', function() {
  const tmpDir = makeTempDir('config-corrupt');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'config.json'), 'BROKEN JSON');
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const config = mod.getConfig();
    assert(config !== null && config !== undefined, 'should return config object');
    assert(typeof config.saveInterval === 'number', 'should have numeric saveInterval');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 4. parseArg
// ============================================================
test('parseArg: extracts --key=value', function() {
  assertEqual(mod.parseArg(['--context=5', '--deep'], 'context'), '5');
});

test('parseArg: returns null when key not found', function() {
  assertEqual(mod.parseArg(['--deep', '--regex'], 'context'), null);
});

test('parseArg: handles empty args', function() {
  assertEqual(mod.parseArg([], 'key'), null);
});

test('parseArg: value with equals sign in value', function() {
  assertEqual(mod.parseArg(['--filter=a=b'], 'filter'), 'a=b');
});

test('parseArg: empty value after equals', function() {
  assertEqual(mod.parseArg(['--key='], 'key'), '');
});

test('parseArg: multiple args, selects correct key', function() {
  assertEqual(mod.parseArg(['--limit=20', '--context=5', '--deep'], 'limit'), '20');
});

test('parseArg: first match wins', function() {
  assertEqual(mod.parseArg(['--x=first', '--x=second'], 'x'), 'first');
});

// ============================================================
// 6. saveCountSkipTools (D209 W1/F7)
// ============================================================
test('saveCountSkipTools: skips Poll by default and counts it when set to []', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    const sid = 'skip-tools-test-0001';
    for (const tool of ['Poll', 'Poll', 'REPL', 'Read']) {
      runCheck(tmpDir, { tool_name: tool, session_id: sid });
    }
    assertEqual(readSessionCounter(memDir, sid), 2, 'default skips Poll');

    const sid2 = 'skip-tools-test-0002';
    fs.writeFileSync(path.join(memDir, 'config.json'), JSON.stringify({ saveCountSkipTools: [] }));
    for (const tool of ['Poll', 'Poll', 'REPL', 'Read']) {
      runCheck(tmpDir, { tool_name: tool, session_id: sid2 });
    }
    assertEqual(readSessionCounter(memDir, sid2), 4, 'empty saveCountSkipTools counts Poll');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 7. Old session logs move to sessions/archive/ (D242): nothing is deleted
// ============================================================
const OLD_LOG = '2020-02-10_0100_111111111111.l1.jsonl';
const RESUMED_LOG = '2020-02-10_0200_222222222222.l1.jsonl';
const logText = name => JSON.stringify({ ts: '2020-02-10T01:00:00Z', role: 'user', text: 'said in ' + name }) + '\n';
function writeLog(sessDir, name, days, text = logText(name)) {
  fs.writeFileSync(path.join(sessDir, name), text);
  const at = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  fs.utimesSync(path.join(sessDir, name), at, at);
}
function runCompress(tmpDir) {
  return execSync(`"${nodePath}" "${counterPath}" compress --project-dir="${tmpDir}"`, { encoding: 'utf8', timeout: 30000 });
}

test('compress: a session log not written for 30 days moves unchanged to sessions/archive/; the last write decides, not the name', function() {
  const { tmpDir, sessDir } = setupProject();
  try {
    writeLog(sessDir, OLD_LOG, 31);
    writeLog(sessDir, '20200215_020000_333333333333.raw.jsonl', 60);
    writeLog(sessDir, RESUMED_LOG, 29);
    const out = runCompress(tmpDir);
    for (const name of [OLD_LOG, '20200215_020000_333333333333.raw.jsonl']) {
      assert(!fs.existsSync(path.join(sessDir, name)), name + ' moved');
      assertEqual(fs.readFileSync(path.join(sessDir, 'archive', name), 'utf8'), logText(name), name + ' unchanged');
      assertIncludes(out, 'Archived: ' + name, 'named in the output');
    }
    assertEqual(fs.readFileSync(path.join(sessDir, RESUMED_LOG), 'utf8'), logText(RESUMED_LOG), 'a log written 29 days ago stays');
    const again = runCompress(tmpDir);
    assert(!again.includes('Archived:'), 'nothing left to move: ' + again);
    assertEqual(fs.readdirSync(path.join(sessDir, 'archive')).length, 2, 'the archive stays as it is');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('compress: a log whose name the archive already has stays, and neither file is lost', function() {
  const { tmpDir, sessDir } = setupProject();
  try {
    ensureDir(path.join(sessDir, 'archive'));
    fs.writeFileSync(path.join(sessDir, 'archive', OLD_LOG), 'archived before\n');
    writeLog(sessDir, OLD_LOG, 60);
    runCompress(tmpDir);
    assertEqual(fs.readFileSync(path.join(sessDir, 'archive', OLD_LOG), 'utf8'), 'archived before\n', 'archived file');
    assertEqual(fs.readFileSync(path.join(sessDir, OLD_LOG), 'utf8'), logText(OLD_LOG), 'newer file');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('compress: an empty or missing sessions folder is fine', function() {
  const { tmpDir, sessDir } = setupProject();
  try {
    assertIncludes(runCompress(tmpDir), 'Archiving complete', 'empty folder');
    fs.rmSync(sessDir, { recursive: true });
    const out = runCompress(tmpDir);
    assert(out.includes('Archiving complete') && !/error/i.test(out), 'missing folder: ' + out);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 8. Subprocess: reset
// ============================================================
test('SUBPROCESS reset: counter.json becomes 0', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'counter.json'), JSON.stringify({ counter: 15 }));
    const out = execSync(`"${nodePath}" "${counterPath}" reset --project-dir="${tmpDir}"`, {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir }
    });
    assertIncludes(out, 'Counter reset', 'reset output');
    const data = JSON.parse(fs.readFileSync(path.join(memDir, 'counter.json'), 'utf8'));
    assertEqual(data.counter, 0, 'counter after reset');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 9. Subprocess: check — counter increment
// ============================================================
test('SUBPROCESS check: counter increments', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    const data = { counter: readSessionCounter(memDir, 'test1234abcd') };
    assertEqual(data.counter, 1, 'counter after 1 check');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: multiple increments accumulate', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    for (let i = 0; i < 3; i++) {
      runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    }
    const data = { counter: readSessionCounter(memDir, 'test1234abcd') };
    assertEqual(data.counter, 3, 'counter after 3 checks');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: at interval counter resets to 0', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    writeSessionCounter(memDir, 'test1234abcd', 28);
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    assertEqual(readSessionCounter(memDir, 'test1234abcd'), 29, 'counter does not reset at 29th call');
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    assertEqual(readSessionCounter(memDir, 'test1234abcd'), 0, 'counter resets at 30th call (default interval)');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: payload with agent_id does not increment counter', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    writeSessionCounter(memDir, 'test1234abcd', 5);
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd', agent_id: 'agent-worker-1' });
    assertEqual(readSessionCounter(memDir, 'test1234abcd'), 5, 'subagent call leaves counter unchanged');
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    assertEqual(readSessionCounter(memDir, 'test1234abcd'), 6, 'main session call still increments counter');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: custom interval from config', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'config.json'), JSON.stringify({ saveInterval: 3 }));
    writeSessionCounter(memDir, 'test1234abcd', 2);
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    const data = { counter: readSessionCounter(memDir, 'test1234abcd') };
    assertEqual(data.counter, 0, 'counter resets at custom interval');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: counter below interval does not reset', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    writeSessionCounter(memDir, 'test1234abcd', 5);
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd' });
    const data = { counter: readSessionCounter(memDir, 'test1234abcd') };
    assertEqual(data.counter, 6, 'counter should be 6');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 10. Subprocess: check — TaskCreate
// ============================================================
// D169: TaskCreate counts like any other tool call; below the save interval it leaves
// memory-index.json as it was.
test('SUBPROCESS check: TaskCreate counts like any tool and leaves the index alone', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    const indexPath = path.join(memDir, 'memory-index.json');
    const indexBefore = fs.readFileSync(indexPath, 'utf8');
    runCheck(tmpDir, { tool_name: 'TaskCreate', session_id: 'test5678efgh' });
    const data = { counter: readSessionCounter(memDir, 'test5678efgh') };
    assertEqual(data.counter, 1, 'counter increments');
    assertEqual(fs.readFileSync(indexPath, 'utf8'), indexBefore, 'memory-index.json unchanged');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 11. Subprocess: check — Skill calls
// ============================================================
test('SUBPROCESS check: Skill increments the counter', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'planning' }, session_id: 'testreg5' });
    const data = { counter: readSessionCounter(memDir, 'testreg5') };
    assertEqual(data.counter, 1, 'counter increments');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 12. Edge cases
// ============================================================
test('EDGE: a project without .crabshell gets no folder from a tool call (D238)', function() {
  const tmpDir = makeTempDir('edge-nofolder');
  try {
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'edgetest0' });
    assertEqual(fs.readdirSync(tmpDir).length, 0, 'nothing created');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('EDGE: missing .crabshell/memory/ directory created by check', function() {
  const tmpDir = makeTempDir('edge-nodir');
  try {
    ensureDir(path.join(tmpDir, '.crabshell'));
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'edgetest1' });
    const counterFile = sessionCounterPath(path.join(tmpDir, '.crabshell', 'memory'), 'edgetest1');
    assert(fs.existsSync(counterFile), 'counter.json created');
    const data = JSON.parse(fs.readFileSync(counterFile, 'utf8'));
    assertEqual(data.counter, 1, 'counter=1');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('EDGE: corrupted counter.json recovered by check', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    ensureDir(path.dirname(sessionCounterPath(memDir, 'edgetest2'))); fs.writeFileSync(sessionCounterPath(memDir, 'edgetest2'), 'NOT JSON!!!');
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'edgetest2' });
    const data = { counter: readSessionCounter(memDir, 'edgetest2') };
    assertEqual(data.counter, 1, 'recovered');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('EDGE: corrupted memory-index.json TaskCreate no crash', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), '{broken json}');
    runCheck(tmpDir, { tool_name: 'TaskCreate', session_id: 'edgetest3' });
    const data = { counter: readSessionCounter(memDir, 'edgetest3') };
    assertEqual(data.counter, 1, 'counter increments');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('EDGE: empty hookData still increments counter', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    execSync(`"${nodePath}" "${counterPath}" check --project-dir="${tmpDir}"`, {
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir, HOOK_DATA: '{}' },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const data = JSON.parse(fs.readFileSync(path.join(memDir, 'counter.json'), 'utf8'));
    assertEqual(data.counter, 1, 'counter increments');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('EDGE: hookData with no session_id works', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    runCheck(tmpDir, { tool_name: 'Read' });
    const data = JSON.parse(fs.readFileSync(path.join(memDir, 'counter.json'), 'utf8'));
    assertEqual(data.counter, 1, 'counter increments');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('EDGE: hookData with empty string session_id works', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    runCheck(tmpDir, { tool_name: 'Read', session_id: '' });
    const data = JSON.parse(fs.readFileSync(path.join(memDir, 'counter.json'), 'utf8'));
    assertEqual(data.counter, 1, 'counter increments');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 13. Subprocess: usage/help
// ============================================================
test('SUBPROCESS: no command shows usage', function() {
  const out = execSync(`"${nodePath}" "${counterPath}"`, { encoding: 'utf8' });
  assertIncludes(out, 'Usage: counter.js', 'usage');
  assertIncludes(out, 'check', 'check');
  assertIncludes(out, 'final', 'final');
  assertIncludes(out, 'reset', 'reset');
  assertIncludes(out, 'compress', 'compress');
  assertIncludes(out, 'search-memory', 'search-memory');
});

test('SUBPROCESS: reset outputs confirmation', function() {
  const { tmpDir } = setupProject();
  try {
    const out = execSync(`"${nodePath}" "${counterPath}" reset --project-dir="${tmpDir}"`, {
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir }
    });
    assertIncludes(out, 'Counter reset', 'reset confirmation');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 14. Locking structural checks
// ============================================================
// D119 P180: index writes go through core/memory-lock tryWithMemoryIndex, which
// acquires and always releases the index lock (skips when another process holds it).
test('LOCK: counter.js holds the index lock through tryWithMemoryIndex', function() {
  const src = fs.readFileSync(counterPath, 'utf8');
  assert(src.includes('tryWithMemoryIndex('), 'counter.js should use tryWithMemoryIndex');
  assert(!/\b(acquireIndexLock|releaseIndexLock)\(/.test(src), 'counter.js should not acquire or release the lock by hand');
});

test('LOCK: no raw fs.writeFileSync for memory-index in check()', function() {
  const src = fs.readFileSync(counterPath, 'utf8');
  const checkStart = src.indexOf('async function check(');
  const checkEnd = src.indexOf('async function final()');
  const checkBody = src.slice(checkStart, checkEnd);
  assert(!checkBody.includes('fs.writeFileSync(idxPath'), 'no raw writeFileSync for idxPath');
});

test('LOCK: inject-rules.js stays read-only on memory-index.json (no lock or writeJson)', function() {
  const src = fs.readFileSync(path.join(__dirname, 'inject-rules.js'), 'utf8');
  assert(!src.includes('writeJson('), 'inject-rules.js should not write memory-index.json');
  assert(!/\b(acquireIndexLock|releaseIndexLock)\(/.test(src), 'inject-rules.js should not acquire or release the lock by hand');
});

test('SESSION_START: load-memory.js makes a missing storage folder (D240) and otherwise delegates to the read-only memory core', function() {
  const src = fs.readFileSync(path.join(__dirname, 'load-memory.js'), 'utf8');
  assert(src.includes('buildMemoryContext'), 'load-memory.js should use the shared memory core');
  assert(src.includes("require('./init').ensureStorage("), 'load-memory.js should make a missing storage folder');
  for (const forbidden of ['writeJson', 'writeFileSync', 'appendFileSync', 'ensureMemoryStructure', 'acquireIndexLock']) {
    assert(!src.includes(forbidden), `automatic load must not call ${forbidden}`);
  }
});

test('LOCK: INDEX_LOCK_FILE constant exists', function() {
  const constants = require(path.join(__dirname, 'constants.js'));
  assert(typeof constants.INDEX_LOCK_FILE === 'string', 'INDEX_LOCK_FILE should be string');
});

test('LOCK: INDEX_LOCK_FILE differs from LOCK_FILE', function() {
  const constants = require(path.join(__dirname, 'constants.js'));
  assert(constants.INDEX_LOCK_FILE !== constants.LOCK_FILE,
    'INDEX_LOCK_FILE must differ from LOCK_FILE');
});

// ============================================================
// 15. Module structure
// ============================================================
test('MODULE: require.main === module guard exists', function() {
  const src = fs.readFileSync(counterPath, 'utf8');
  assert(src.includes('if (require.main === module)'), 'guard exists');
});

test('MODULE: switch block inside main guard', function() {
  const src = fs.readFileSync(counterPath, 'utf8');
  const guard = src.indexOf('if (require.main === module)');
  const switchBlock = src.indexOf("switch (command)");
  assert(guard !== -1, 'guard exists');
  assert(switchBlock > guard, 'switch after guard');
});

test('MODULE: module.exports guard exists', function() {
  const src = fs.readFileSync(counterPath, 'utf8');
  assert(src.includes('if (require.main !== module)'), 'export guard');
  assert(src.includes('module.exports'), 'module.exports');
});

// ============================================================
// 17. refineRawSync offset mode
// ============================================================
test('OFFSET: refineRawSync full read (no offset) returns number', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-full');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const lines = [
      JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'hello' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:01:00Z', message: { content: [{ type: 'text', text: 'hi there' }] } })
    ];
    fs.writeFileSync(inputPath, lines.join('\n'));

    const result = refineRawSync(inputPath, outputPath);
    assert(typeof result === 'number', 'full read returns number, got: ' + typeof result);
    assertEqual(result, 2, 'should process 2 lines');
    assert(fs.existsSync(outputPath), 'output file created');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET: refineRawSync with offset=0 returns object with newOffset (first run)', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-zero');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const lines = [
      JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'hello' } })
    ];
    fs.writeFileSync(inputPath, lines.join('\n'));

    const result = refineRawSync(inputPath, outputPath, 0);
    assert(typeof result === 'object', 'offset=0 returns object, got: ' + typeof result);
    assertEqual(result.lineCount, 1, 'should process 1 line');
    assert(result.newOffset > 0, 'newOffset should be > 0');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET: refineRawSync with positive offset returns object with newOffset', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-pos');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'first' } });
    const line2 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:01:00Z', message: { content: 'second' } });
    fs.writeFileSync(inputPath, line1 + '\n' + line2);

    // First full read
    const fullResult = refineRawSync(inputPath, outputPath);
    const fullOutput = fs.readFileSync(outputPath, 'utf8');

    // Now add line3 and read from offset
    const line3 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:02:00Z', message: { content: 'third' } });
    const offset = Buffer.byteLength(line1 + '\n' + line2);
    fs.writeFileSync(inputPath, line1 + '\n' + line2 + '\n' + line3);

    const result = refineRawSync(inputPath, outputPath, offset);
    assert(typeof result === 'object', 'positive offset returns object');
    assert(typeof result.lineCount === 'number', 'has lineCount');
    assert(typeof result.newOffset === 'number', 'has newOffset');
    assertEqual(result.lineCount, 1, 'should process 1 new line');

    // Output should contain both old and new data
    const finalOutput = fs.readFileSync(outputPath, 'utf8');
    const outputLines = finalOutput.split(/\r?\n/).filter(l => l.trim());
    assertEqual(outputLines.length, 3, 'output should have 3 lines total');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET: refineRawSync offset beyond file size resets to 0 (truncated/rotated)', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-beyond');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'only' } });
    fs.writeFileSync(inputPath, line1);

    const result = refineRawSync(inputPath, outputPath, 99999);
    assert(typeof result === 'object', 'returns object');
    assertEqual(result.lineCount, 1, 'resets to 0 and processes full file');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 20. OFFSET EDGE CASES
// ============================================================
test('OFFSET EDGE: empty transcript file returns 0 lines', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-empty');
  const inputPath = path.join(tmpDir, 'empty.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    fs.writeFileSync(inputPath, '');
    const result = refineRawSync(inputPath, outputPath, 0);
    assert(typeof result === 'object', 'returns object');
    assertEqual(result.lineCount, 0, 'empty file = 0 lines');
    assertEqual(result.newOffset, 0, 'offset stays at 0');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: no offset (undefined) processes full file, returns number', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-undef');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    fs.writeFileSync(inputPath, JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'test' } }));
    const result = refineRawSync(inputPath, outputPath);
    assert(typeof result === 'number', 'undefined offset returns number');
    assertEqual(result, 1, '1 line processed');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: offset in middle of JSON line skips to next line', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-mid');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'first' } });
    const line2 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:01:00Z', message: { content: 'second' } });
    fs.writeFileSync(inputPath, line1 + '\n' + line2);

    const midOffset = Math.floor(Buffer.byteLength(line1) / 2);
    const result = refineRawSync(inputPath, outputPath, midOffset);
    assertEqual(result.lineCount, 1, 'only second line processed');

    const output = fs.readFileSync(outputPath, 'utf8');
    assert(output.includes('second'), 'output contains second line content');
    assert(!output.includes('first'), 'output does NOT contain first line');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: transcript has no newlines (single giant line) with offset > 0', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-noeol');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const singleLine = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'no newlines here' } });
    fs.writeFileSync(inputPath, singleLine);

    const result = refineRawSync(inputPath, outputPath, 5);
    assertEqual(result.lineCount, 0, 'single partial line skipped');
    assertEqual(result.newOffset, Buffer.byteLength(singleLine), 'newOffset = file size');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: offset at exact end of file returns 0 lines', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-atend');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'done' } });
    fs.writeFileSync(inputPath, line1);
    const fileSize = fs.statSync(inputPath).size;

    const result = refineRawSync(inputPath, outputPath, fileSize);
    assertEqual(result.lineCount, 0, 'nothing after end');
    assertEqual(result.newOffset, fileSize, 'offset unchanged');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: incremental append to existing L1 file', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-append');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'first' } });
    const line2 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:01:00Z', message: { content: 'second' } });

    fs.writeFileSync(inputPath, line1);
    const r1 = refineRawSync(inputPath, outputPath, 0);

    fs.appendFileSync(inputPath, '\n' + line2);

    const r2 = refineRawSync(inputPath, outputPath, r1.newOffset);
    assertEqual(r2.lineCount, 1, 'second run processes 1 new line');

    const output = fs.readFileSync(outputPath, 'utf8');
    const outputLines = output.split(/\r?\n/).filter(l => l.trim());
    assertEqual(outputLines.length, 2, 'total 2 lines in output');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: file truncated smaller than previous offset resets to 0', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-truncated');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'big content here' } });
    const line2 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:01:00Z', message: { content: 'more content' } });
    fs.writeFileSync(inputPath, line1 + '\n' + line2);
    const bigSize = fs.statSync(inputPath).size;

    const smallLine = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:02:00Z', message: { content: 'new' } });
    fs.writeFileSync(inputPath, smallLine);

    const result = refineRawSync(inputPath, outputPath, bigSize);
    assertEqual(result.lineCount, 1, 'processes full file after reset');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('OFFSET EDGE: offset=0 on first run processes all content', function() {
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('offset-firstrun');
  const inputPath = path.join(tmpDir, 'transcript.jsonl');
  const outputPath = path.join(tmpDir, 'output.l1.jsonl');
  try {
    const line1 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'a' } });
    const line2 = JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:01:00Z', message: { content: [{ type: 'text', text: 'b' }] } });
    const line3 = JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:02:00Z', message: { content: 'c' } });
    fs.writeFileSync(inputPath, line1 + '\n' + line2 + '\n' + line3);

    const result = refineRawSync(inputPath, outputPath, 0);
    assertEqual(result.lineCount, 3, 'all 3 lines processed on first run');
    assert(result.newOffset > 0, 'newOffset set to file size');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 21. INTEGRATION: archiving + offset + pipeline
// ============================================================
test('SessionEnd: other sessions\' old logs move to the archive, the ending session keeps its own old log and saves its new text', function() {
  const { tmpDir, memDir, sessDir } = setupProject();
  const sid = 'endsession-0001-4000-8000-000000000001';
  const own = `2020-01-01_0000_${sessionKey(sid)}.l1.jsonl`;
  try {
    writeLog(sessDir, OLD_LOG, 31);
    writeLog(sessDir, RESUMED_LOG, 2);
    writeLog(sessDir, own, 45);
    const transcript = path.join(tmpDir, 'transcript.jsonl');
    fs.writeFileSync(transcript, [
      JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: 'resumed after a long time' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'generic reply' }] } }),
    ].join('\n') + '\n');
    const result = spawnSync(process.execPath, [counterPath, 'final', `--project-dir=${tmpDir}`], {
      input: JSON.stringify({ hook_event_name: 'SessionEnd', session_id: sid, transcript_path: transcript, cwd: tmpDir, reason: 'other' }),
      encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir, CLAUDE_BIN: NO_CLAUDE },
    });
    assertEqual(result.status, 0, 'exit code');
    assertEqual(fs.readFileSync(path.join(sessDir, 'archive', OLD_LOG), 'utf8'), logText(OLD_LOG), 'old log archived unchanged');
    assert(!fs.existsSync(path.join(sessDir, OLD_LOG)), 'old log left sessions/');
    assert(fs.existsSync(path.join(sessDir, RESUMED_LOG)), 'a log written two days ago stays');
    const ownText = fs.readFileSync(path.join(sessDir, own), 'utf8');
    assert(ownText.includes('said in ' + own) && ownText.includes('resumed after a long time'), 'own log kept and appended: ' + ownText);
    const index = JSON.parse(fs.readFileSync(path.join(memDir, 'memory-index.json'), 'utf8'));
    assert(index.deltaReady || index.deltaJob, 'the new text waits to be summarized: ' + JSON.stringify(index));
  } finally {
    cleanupDir(tmpDir);
  }
});

test('INTEGRATION: offset update inside acquireIndexLock in check()', function() {
  // Concern 4: The offset stored in memory-index.json must be updated
  // inside the lock (acquireIndexLock). Verify structurally that
  // lastL1TranscriptOffset write is inside the locked section.
  const src = fs.readFileSync(counterPath, 'utf8');
  const checkStart = src.indexOf('async function check(');
  const checkEnd = src.indexOf('async function final()');
  const checkBody = src.slice(checkStart, checkEnd);

  // The L1 update (which writes the offset) runs inside the callback that
  // tryWithMemoryIndex runs under the lock
  const lockPos = checkBody.indexOf('tryWithMemoryIndex(memoryDir');
  const offsetWritePos = checkBody.indexOf('updateSessionL1(');
  const unlockPos = checkBody.indexOf('return outcome.ran');
  assert(lockPos !== -1, 'tryWithMemoryIndex in check()');
  assert(offsetWritePos !== -1, 'updateSessionL1 in check()');
  assert(unlockPos !== -1, 'locked callback end in check()');
  assert(lockPos < offsetWritePos, 'lock before offset write');
  assert(offsetWritePos < unlockPos, 'offset write before unlock');
});

// Concern 5 (a complete final L1) is checked by behavior in _test-session-end-intent.js:
// after an interval save, SessionEnd appends only the new part and the session's L1
// equals a full refine of the transcript.

test('INTEGRATION: final() clears offset for fresh next session', function() {
  // final() should delete lastL1TranscriptOffset and lastL1TranscriptMtime
  // so the next session starts from offset 0.
  const src = fs.readFileSync(counterPath, 'utf8');
  const finalStart = src.indexOf('async function final()');
  const finalEnd = src.indexOf('function reset()');
  const finalBody = src.slice(finalStart, finalEnd);

  assert(finalBody.includes('delete idx.lastL1TranscriptOffset'), 'final() clears offset');
  assert(finalBody.includes('delete idx.lastL1TranscriptMtime'), 'final() clears mtime');
});

test('INTEGRATION: check() reuses existing session L1 for offset append', function() {
  // When check() runs multiple times in the same session,
  // it should find the existing L1 by sessionId and append.
  const src = fs.readFileSync(counterPath, 'utf8');
  const checkStart = src.indexOf('async function check(');
  const checkEnd = src.indexOf('async function final()');
  const checkBody = src.slice(checkStart, checkEnd);
  const updateBody = src.slice(src.indexOf('function updateSessionL1('), checkStart);

  // check() updates L1 through updateSessionL1, which looks up the session's existing L1
  assert(checkBody.includes('updateSessionL1('), 'check() uses updateSessionL1');
  assert(updateBody.includes('existingL1') || updateBody.includes('_${sessionId8}'), 'updateSessionL1 looks up existing session L1');
});

test('INTEGRATION: check() starts from offset=0 when no existing L1 for session', function() {
  // For a new session where no L1 exists yet, offset should be 0
  const { refineRawSync } = require(path.join(__dirname, 'refine-raw.js'));
  const tmpDir = makeTempDir('int-new-session');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(sessDir);
  ensureDir(memDir);
  // Set a stale offset from previous session
  fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
    version: 1, current: 'logbook.md', rotatedFiles: [], stats: {},
    lastL1TranscriptOffset: 99999, lastL1TranscriptMtime: 1000
  }));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // No existing L1 for this session → offset should start at 0
    const existingL1 = fs.readdirSync(sessDir)
      .filter(f => f.endsWith('.l1.jsonl') && f.includes('_newsess1'));
    assertEqual(existingL1.length, 0, 'no existing L1 for new session');
    // Verify that the code path would use 0 (structural check)
    // When no existing L1 is found, startOffset = 0 regardless of stored offset
    const src = fs.readFileSync(counterPath, 'utf8');
    assert(src.includes('startOffset = 0;'), 'fallback to offset=0 when no existing L1');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('INTEGRATION: offset cleared in final() lock block', function() {
  // The offset clear must happen inside acquireIndexLock/releaseIndexLock
  const src = fs.readFileSync(counterPath, 'utf8');
  const finalStart = src.indexOf('async function final()');
  const finalEnd = src.indexOf('function reset()');
  const finalBody = src.slice(finalStart, finalEnd);

  // Find the locked section that clears offset
  // D119: the locked callback ends with the longer SessionEnd wait time
  const lockPos = finalBody.indexOf('tryWithMemoryIndex(finalMemoryDir');
  const clearPos = finalBody.indexOf('delete idx.lastL1TranscriptOffset');
  const unlockPos = finalBody.indexOf('{ waitMs: FINAL_LOCK_WAIT_MS })');

  assert(lockPos !== -1, 'lock in final()');
  assert(clearPos !== -1, 'offset clear in final()');
  assert(unlockPos !== -1, 'unlock in final()');
  assert(lockPos < clearPos, 'lock before offset clear');
  assert(clearPos < unlockPos, 'offset clear before unlock');
});

// A save writes this session's own L1 and removes no other: here one with the same first line, under
// a legacy name (D242: the duplicate cleanup that deleted it is gone).
function duplicateProject() {
  const { tmpDir, memDir, sessDir } = setupProject();
  fs.writeFileSync(path.join(memDir, 'config.json'), JSON.stringify({ saveInterval: 1 }));
  const transcript = path.join(tmpDir, 'transcript.jsonl');
  const first = '2026-01-01T00:00:01.000Z';
  fs.writeFileSync(transcript, [
    JSON.stringify({ type: 'user', timestamp: first, message: { role: 'user', content: 'generic first prompt' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'generic reply' }] } }),
  ].join('\n') + '\n');
  const duplicate = path.join(sessDir, '20250101_000000.l1.jsonl');
  fs.writeFileSync(duplicate, JSON.stringify({ ts: first, role: 'user', text: 'x' }));
  return { tmpDir, sessDir, transcript, first, duplicate };
}

test('SAVE: a save that creates the session L1 leaves other L1 files alone', function() {
  const { tmpDir, sessDir, transcript, duplicate } = duplicateProject();
  const key = sessionKey('test1234abcd');
  try {
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd', transcript_path: transcript });
    const own = fs.readdirSync(sessDir).filter(f => f.endsWith(`_${key}.l1.jsonl`));
    assertEqual(own.length, 1, 'session L1 created');
    assert(fs.existsSync(duplicate), 'the other L1 is kept');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SAVE: a save that appends to the session L1 leaves other L1 files alone', function() {
  const { tmpDir, sessDir, transcript, first, duplicate } = duplicateProject();
  const key = sessionKey('test1234abcd');
  try {
    const own = path.join(sessDir, `2026-01-01_0000_${key}.l1.jsonl`);
    fs.writeFileSync(own, JSON.stringify({ ts: first, role: 'user', text: 'generic first prompt' }));
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd', transcript_path: transcript });
    assert(fs.statSync(own).size > Buffer.byteLength(JSON.stringify({ ts: first, role: 'user', text: 'generic first prompt' })), 'session L1 appended');
    assert(fs.existsSync(duplicate), 'duplicate kept on append');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Summary
// ============================================================
console.log('\n' + '='.repeat(60));
console.log('_test-counter.js: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total');
console.log('='.repeat(60));
process.exit(failed > 0 ? 1 : 0);
