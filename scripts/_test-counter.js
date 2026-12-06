// _test-counter.js — Comprehensive tests for counter.js
// Covers: exports, getCounter, setCounter, getConfig, parseArg,
//         cleanupDuplicateL1, dedupeL1, compress, subprocess (check/reset/final),
//         phase advancement, edge cases, locking
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');
const counterPath = path.join(__dirname, 'counter.js');
const nodePath = process.execPath.replace(/\\/g, '/');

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
    env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir, HOOK_DATA: JSON.stringify(hookData) },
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
  const fns = ['getCounter', 'setCounter', 'getConfig', 'cleanupDuplicateL1', 'parseArg', 'compress'];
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
// 5. cleanupDuplicateL1
// ============================================================
test('cleanupDuplicateL1: removes smaller duplicate from same session', function() {
  const tmpDir = makeTempDir('cleanup-l1');
  ensureDir(tmpDir);
  const ts = '2026-01-01T00:00:00.000Z';
  const smallContent = JSON.stringify({ ts: ts, role: 'user', content: 'hi' });
  const bigContent = JSON.stringify({ ts: ts, role: 'user', content: 'hi' }) + '\n' +
    JSON.stringify({ ts: ts, role: 'assistant', content: 'hello there, how are you doing today?' });
  const smallFile = path.join(tmpDir, '2026-01-01_0000_abc12345.l1.jsonl');
  const bigFile = path.join(tmpDir, '2026-01-01_0010_abc12345.l1.jsonl');
  fs.writeFileSync(smallFile, smallContent);
  fs.writeFileSync(bigFile, bigContent);
  mod.cleanupDuplicateL1(bigFile);
  assert(!fs.existsSync(smallFile), 'smaller file should be deleted');
  assert(fs.existsSync(bigFile), 'larger file should remain');
  cleanupDir(tmpDir);
});

test('cleanupDuplicateL1: keeps files from different sessions', function() {
  const tmpDir = makeTempDir('cleanup-l1-diff');
  ensureDir(tmpDir);
  const file1 = path.join(tmpDir, '2026-01-01_0000.l1.jsonl');
  const file2 = path.join(tmpDir, '2026-01-02_0000.l1.jsonl');
  fs.writeFileSync(file1, JSON.stringify({ ts: '2026-01-01T00:00:00Z', role: 'user', content: 'a' }));
  fs.writeFileSync(file2, JSON.stringify({ ts: '2026-01-02T00:00:00Z', role: 'user', content: 'b' }));
  mod.cleanupDuplicateL1(file2);
  assert(fs.existsSync(file1), 'different-session file should remain');
  assert(fs.existsSync(file2), 'new file should remain');
  cleanupDir(tmpDir);
});

test('cleanupDuplicateL1: no crash on empty sessions dir', function() {
  const tmpDir = makeTempDir('cleanup-l1-empty');
  ensureDir(tmpDir);
  const content = JSON.stringify({ ts: '2026-01-01T00:00:00Z', role: 'user', content: 'a' });
  const file = path.join(tmpDir, 'only.l1.jsonl');
  fs.writeFileSync(file, content);
  mod.cleanupDuplicateL1(file);
  assert(fs.existsSync(file), 'only file should remain');
  cleanupDir(tmpDir);
});

test('cleanupDuplicateL1: new file with invalid JSON first line is no-op', function() {
  const tmpDir = makeTempDir('cleanup-l1-invalid');
  ensureDir(tmpDir);
  const badFile = path.join(tmpDir, 'bad.l1.jsonl');
  fs.writeFileSync(badFile, 'not json');
  mod.cleanupDuplicateL1(badFile);
  assert(fs.existsSync(badFile), 'file should remain');
  cleanupDir(tmpDir);
});

test('cleanupDuplicateL1: existing file with invalid JSON is skipped', function() {
  const tmpDir = makeTempDir('cleanup-l1-badexisting');
  ensureDir(tmpDir);
  const ts = '2026-01-01T00:00:00Z';
  const badFile = path.join(tmpDir, 'bad.l1.jsonl');
  fs.writeFileSync(badFile, 'garbage data here');
  const goodFile = path.join(tmpDir, 'good.l1.jsonl');
  fs.writeFileSync(goodFile, JSON.stringify({ ts, role: 'user', content: 'hello world extended text' }));
  mod.cleanupDuplicateL1(goodFile);
  assert(fs.existsSync(badFile), 'bad file should remain (skipped)');
  assert(fs.existsSync(goodFile), 'good file should remain');
  cleanupDir(tmpDir);
});

test('cleanupDuplicateL1: does not delete larger file from same session', function() {
  const tmpDir = makeTempDir('cleanup-l1-larger');
  ensureDir(tmpDir);
  const ts = '2026-01-01T00:00:00Z';
  const largerExisting = path.join(tmpDir, 'existing.l1.jsonl');
  fs.writeFileSync(largerExisting, JSON.stringify({ ts, role: 'user', content: 'large' }) + '\n' +
    JSON.stringify({ ts, role: 'assistant', content: 'very large content here to make this file bigger' }));
  const smallerNew = path.join(tmpDir, 'new.l1.jsonl');
  fs.writeFileSync(smallerNew, JSON.stringify({ ts, role: 'user', content: 'sm' }));
  mod.cleanupDuplicateL1(smallerNew);
  assert(fs.existsSync(largerExisting), 'larger existing file should remain');
  assert(fs.existsSync(smallerNew), 'new file should remain');
  cleanupDir(tmpDir);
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
// 7. compress
// ============================================================
test('compress: archives files older than 30 days', function() {
  const tmpDir = makeTempDir('compress-test');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const oldDate = new Date();
    oldDate.setDate(oldDate.getDate() - 60);
    const pad = n => String(n).padStart(2, '0');
    const oldName = `${oldDate.getFullYear()}-${pad(oldDate.getMonth()+1)}-${pad(oldDate.getDate())}_session.md`;
    fs.writeFileSync(path.join(sessDir, oldName), '# Old session\nSome content');
    mod.compress();
    assert(!fs.existsSync(path.join(sessDir, oldName)), 'old file should be archived');
    assert(fs.existsSync(path.join(sessDir, 'archive')), 'archive dir should be created');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('compress: keeps recent files', function() {
  const tmpDir = makeTempDir('compress-recent');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const recentName = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_session.md`;
    fs.writeFileSync(path.join(sessDir, recentName), '# Recent session');
    mod.compress();
    assert(fs.existsSync(path.join(sessDir, recentName)), 'recent file should remain');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('compress: ignores week- and archive- prefixed files', function() {
  const tmpDir = makeTempDir('compress-ignore');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    fs.writeFileSync(path.join(sessDir, 'week-2025-01.md'), '# Week summary');
    fs.writeFileSync(path.join(sessDir, 'archive-note.md'), '# Archive');
    mod.compress();
    assert(fs.existsSync(path.join(sessDir, 'week-2025-01.md')), 'week file should remain');
    assert(fs.existsSync(path.join(sessDir, 'archive-note.md')), 'archive file should remain');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('compress: empty sessions dir no crash', function() {
  const tmpDir = makeTempDir('compress-empty');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    mod.compress();
    assert(true, 'no crash');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('compress: archives 30+ day .l1.jsonl and .raw.jsonl files while keeping recent ones', function() {
  const tmpDir = makeTempDir('compress-jsonl');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const oldL1 = '2020-02-10_0100_111111111111.l1.jsonl';
    const oldRaw = '20200215_020000_222222222222.raw.jsonl';
    const recentL1 = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_0100_333333333333.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, oldL1), '{"ts":"2020-02-10T01:00:00Z","role":"user","text":"old l1"}\n');
    fs.writeFileSync(path.join(sessDir, oldRaw), '{"type":"user","text":"old raw"}\n');
    fs.writeFileSync(path.join(sessDir, recentL1), '{"ts":"2026-12-05T01:00:00Z","role":"user","text":"recent l1"}\n');

    mod.compress();

    assert(!fs.existsSync(path.join(sessDir, oldL1)), 'old l1 archived');
    assert(!fs.existsSync(path.join(sessDir, oldRaw)), 'old raw archived');
    assert(fs.existsSync(path.join(sessDir, recentL1)), 'recent l1 preserved');
    assert(fs.existsSync(path.join(sessDir, 'archive', '2020-02.l1.jsonl')), 'l1 archive created');
    assert(fs.existsSync(path.join(sessDir, 'archive', '2020-02.raw.jsonl')), 'raw archive created');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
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
// 11. Subprocess: check — Skill phase advancement
// ============================================================
// D119 cycle 8: a document skill call advances the workflow only when its
// arguments name the workflow's discussion or plan (tool_input.args).
test('SUBPROCESS check: Skill planning naming the workflow plan advances to ticketing', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'planning', cycle: 1, totalCycles: 3,
      discussion: 'D001', planId: 'P001', lastUpdatedAt: new Date().toISOString()
    }));
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'planning', args: 'P001' }, session_id: 'testreg1' });
    const state = JSON.parse(fs.readFileSync(path.join(memDir, 'regressing-state.json'), 'utf8'));
    assertEqual(state.phase, 'ticketing', 'phase');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: Skill discussing advances to planning', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'discussing', cycle: 1, totalCycles: 3,
      discussion: 'D001', lastUpdatedAt: new Date().toISOString()
    }));
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'crabshell:discussing' }, session_id: 'testreg2' });
    const state = JSON.parse(fs.readFileSync(path.join(memDir, 'regressing-state.json'), 'utf8'));
    assertEqual(state.phase, 'planning', 'phase');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: Skill ticketing advances to execution', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'ticketing', cycle: 1, totalCycles: 3,
      discussion: 'D001', planId: 'P001', lastUpdatedAt: new Date().toISOString()
    }));
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'ticketing', args: 'D001 "T1 — work"' }, session_id: 'testreg3' });
    const state = JSON.parse(fs.readFileSync(path.join(memDir, 'regressing-state.json'), 'utf8'));
    assertEqual(state.phase, 'execution', 'phase');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: non-matching Skill does not advance', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'planning', cycle: 1, totalCycles: 3,
      discussion: 'D001', lastUpdatedAt: new Date().toISOString()
    }));
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'ticketing' }, session_id: 'testreg4' });
    const state = JSON.parse(fs.readFileSync(path.join(memDir, 'regressing-state.json'), 'utf8'));
    assertEqual(state.phase, 'planning', 'phase not changed');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: Skill without regressing-state no crash', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'planning' }, session_id: 'testreg5' });
    const data = { counter: readSessionCounter(memDir, 'testreg5') };
    assertEqual(data.counter, 1, 'counter increments');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: non-Skill tool ignored for phase', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'planning', cycle: 1, totalCycles: 3,
      discussion: 'D001', lastUpdatedAt: new Date().toISOString()
    }));
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'testreg6' });
    const state = JSON.parse(fs.readFileSync(path.join(memDir, 'regressing-state.json'), 'utf8'));
    assertEqual(state.phase, 'planning', 'phase unchanged');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS check: inactive regressing not advanced', function() {
  const { tmpDir, memDir } = setupProject();
  try {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify({
      active: false, phase: 'planning', cycle: 1, totalCycles: 3,
      discussion: 'D001', lastUpdatedAt: new Date().toISOString()
    }));
    runCheck(tmpDir, { tool_name: 'Skill', tool_input: { skill: 'planning' }, session_id: 'testreg7' });
    const state = JSON.parse(fs.readFileSync(path.join(memDir, 'regressing-state.json'), 'utf8'));
    assertEqual(state.phase, 'planning', 'inactive not advanced');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 12. Edge cases
// ============================================================
test('EDGE: missing .crabshell/memory/ directory created by check', function() {
  const tmpDir = makeTempDir('edge-nodir');
  try {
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

test('SESSION_START: load-memory.js delegates to the read-only memory core', function() {
  const src = fs.readFileSync(path.join(__dirname, 'load-memory.js'), 'utf8');
  assert(src.includes('buildMemoryContext'), 'load-memory.js should use the shared memory core');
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
// 16. pruneOldL1
// ============================================================
test('pruneOldL1: deletes files older than 30 days', function() {
  const tmpDir = makeTempDir('prune-old');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Create old file (60 days ago)
    const oldDate = new Date();
    oldDate.setDate(oldDate.getDate() - 60);
    const pad = n => String(n).padStart(2, '0');
    const oldName = `${oldDate.getFullYear()}-${pad(oldDate.getMonth()+1)}-${pad(oldDate.getDate())}_0000_abc12345.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, oldName), JSON.stringify({ ts: '2025-01-01T00:00:00Z', role: 'user', content: 'old' }));

    // Create recent file (today)
    const now = new Date();
    const recentName = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_0000_def67890.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, recentName), JSON.stringify({ ts: now.toISOString(), role: 'user', content: 'recent' }));

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 1, 'should prune 1 file');
    assert(!fs.existsSync(path.join(sessDir, oldName)), 'old file should be deleted');
    assert(fs.existsSync(path.join(sessDir, recentName)), 'recent file should remain');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('pruneOldL1: preserves files within 30 days', function() {
  const tmpDir = makeTempDir('prune-edge');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Use 25 days ago (safely within window, avoids midnight boundary ambiguity)
    const recentDate = new Date();
    recentDate.setDate(recentDate.getDate() - 25);
    const pad = n => String(n).padStart(2, '0');
    const recentName = `${recentDate.getFullYear()}-${pad(recentDate.getMonth()+1)}-${pad(recentDate.getDate())}_0000_abc12345.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, recentName), JSON.stringify({ ts: recentDate.toISOString(), role: 'user', content: 'recent' }));

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'should not prune 25-day-old file');
    assert(fs.existsSync(path.join(sessDir, recentName)), 'recent file should remain');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('pruneOldL1: handles YYYYMMDD timestamp format', function() {
  const tmpDir = makeTempDir('prune-yyyymmdd');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Old file with YYYYMMDD_HHMMSS format
    const oldName = '20250101_120000_abc12345.l1.jsonl';
    fs.writeFileSync(path.join(sessDir, oldName), JSON.stringify({ ts: '2025-01-01T12:00:00Z', role: 'user', content: 'old' }));

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 1, 'should prune YYYYMMDD format file');
    assert(!fs.existsSync(path.join(sessDir, oldName)), 'old file should be deleted');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('pruneOldL1: no sessions dir returns 0', function() {
  const tmpDir = makeTempDir('prune-nodir');
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'returns 0');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('pruneOldL1: ignores non-l1 files', function() {
  const tmpDir = makeTempDir('prune-nonl1');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Old raw file (not L1)
    const rawName = '20250101_120000_abc12345.raw.jsonl';
    fs.writeFileSync(path.join(sessDir, rawName), 'raw data');

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'should not prune non-l1 files');
    assert(fs.existsSync(path.join(sessDir, rawName)), 'raw file should remain');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('pruneOldL1: invalid date filename skipped', function() {
  const tmpDir = makeTempDir('prune-baddate');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const badName = 'not-a-date_xyz.l1.jsonl';
    fs.writeFileSync(path.join(sessDir, badName), JSON.stringify({ ts: 'x', role: 'user', content: 'x' }));

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'invalid date files skipped');
    assert(fs.existsSync(path.join(sessDir, badName)), 'file should remain');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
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
// 18. Export: pruneOldL1
// ============================================================
test('EXPORT: pruneOldL1 is exported', function() {
  assert(typeof mod.pruneOldL1 === 'function', 'pruneOldL1 should be exported as function');
});

// ============================================================
// 19. L1 PRUNING EDGE CASES
// ============================================================
test('PRUNE EDGE: empty sessions directory returns 0', function() {
  const tmpDir = makeTempDir('prune-empty');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'empty dir returns 0');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('PRUNE EDGE: no .l1.jsonl files (only .raw.jsonl and .md)', function() {
  const tmpDir = makeTempDir('prune-nonl1only');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    fs.writeFileSync(path.join(sessDir, '20250101_120000.raw.jsonl'), 'raw data');
    fs.writeFileSync(path.join(sessDir, '2025-01-01_session.md'), '# Session');
    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'no l1 files means 0 pruned');
    assert(fs.existsSync(path.join(sessDir, '20250101_120000.raw.jsonl')), 'raw file untouched');
    assert(fs.existsSync(path.join(sessDir, '2025-01-01_session.md')), 'md file untouched');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('PRUNE EDGE: unparseable date in filename skipped gracefully', function() {
  const tmpDir = makeTempDir('prune-badname');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    fs.writeFileSync(path.join(sessDir, 'garbage-name-here.l1.jsonl'), '{}');
    fs.writeFileSync(path.join(sessDir, 'XXXX-YY-ZZ_abc.l1.jsonl'), '{}');
    fs.writeFileSync(path.join(sessDir, '.l1.jsonl'), '{}');
    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'unparseable dates skipped');
    assert(fs.existsSync(path.join(sessDir, 'garbage-name-here.l1.jsonl')), 'file remains');
    assert(fs.existsSync(path.join(sessDir, 'XXXX-YY-ZZ_abc.l1.jsonl')), 'file remains');
    assert(fs.existsSync(path.join(sessDir, '.l1.jsonl')), 'file remains');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('PRUNE EDGE: exactly 30 calendar days ago boundary keeps file', function() {
  const tmpDir = makeTempDir('prune-boundary');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Use local date 30 days ago to match pruneOldL1's local-time Date constructor
    const now = new Date();
    const edge = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
    const pad = n => String(n).padStart(2, '0');
    const name = `${edge.getFullYear()}-${pad(edge.getMonth()+1)}-${pad(edge.getDate())}_1200_session1.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, name), '{}');

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 0, 'exactly 30 days NOT deleted');
    assert(fs.existsSync(path.join(sessDir, name)), 'boundary file preserved');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('PRUNE EDGE: 31 calendar days ago IS deleted', function() {
  const tmpDir = makeTempDir('prune-31day');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const now = new Date();
    const old = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 31);
    const pad = n => String(n).padStart(2, '0');
    const name = `${old.getFullYear()}-${pad(old.getMonth()+1)}-${pad(old.getDate())}_1200_session1.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, name), '{}');

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 1, '31 days old IS deleted');
    assert(!fs.existsSync(path.join(sessDir, name)), 'old file removed');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('PRUNE EDGE: permission error on delete fails gracefully', function() {
  const tmpDir = makeTempDir('prune-perm');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const oldName = '20240101_120000_abc12345.l1.jsonl';
    const filePath = path.join(sessDir, oldName);
    fs.writeFileSync(filePath, '{}');
    try { fs.chmodSync(filePath, 0o444); } catch (e) { /* skip if chmod not supported */ }

    // Should not throw regardless of whether delete succeeds
    const pruned = mod.pruneOldL1();
    assert(typeof pruned === 'number', 'returns number without crash');

    try { fs.chmodSync(filePath, 0o666); } catch (e) {}
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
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
// 21. INTEGRATION: pruning + offset + pipeline
// ============================================================

test('INTEGRATION: pruneOldL1 in final() does NOT delete just-created L1', function() {
  // Concern 1: pruneOldL1 runs after L1 creation in final(). The L1 created
  // has today's date, so pruning (>30 days) must never touch it.
  const tmpDir = makeTempDir('int-prune-safe');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Simulate: a "just created" L1 file with today's date
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const todayName = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_1200_abc12345.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, todayName), JSON.stringify({ ts: now.toISOString(), role: 'user', text: 'hi' }));

    // Also create an old file that SHOULD be pruned
    const old = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 45);
    const oldName = `${old.getFullYear()}-${pad(old.getMonth()+1)}-${pad(old.getDate())}_1200_def67890.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, oldName), JSON.stringify({ ts: old.toISOString(), role: 'user', text: 'old' }));

    const pruned = mod.pruneOldL1();
    assertEqual(pruned, 1, 'only old file pruned');
    assert(fs.existsSync(path.join(sessDir, todayName)), 'today file preserved');
    assert(!fs.existsSync(path.join(sessDir, oldName)), 'old file deleted');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('INTEGRATION: search.js still works after pruning reduces file set', function() {
  // Concern 2: searchL1Sessions reads L1 files. After pruning removes old files,
  // search should still return results from remaining files.
  const { searchL1Sessions, createMatcher } = require(path.join(__dirname, 'search.js'));
  const tmpDir = makeTempDir('int-search-prune');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    // Create 2 L1 files: one recent, one old
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const recentName = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_0900_aaa11111.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, recentName),
      JSON.stringify({ ts: now.toISOString(), role: 'user', text: 'searchable-term-xyz' }));

    const old = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 60);
    const oldName = `${old.getFullYear()}-${pad(old.getMonth()+1)}-${pad(old.getDate())}_0900_bbb22222.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, oldName),
      JSON.stringify({ ts: old.toISOString(), role: 'user', text: 'searchable-term-xyz in old file' }));

    // Before pruning: both files searchable
    const beforeResults = searchL1Sessions(tmpDir, createMatcher('searchable-term-xyz'));
    assertEqual(beforeResults.length, 2, 'before prune: 2 matches');

    // Prune old files
    mod.pruneOldL1();

    // After pruning: only recent file searchable
    const afterResults = searchL1Sessions(tmpDir, createMatcher('searchable-term-xyz'));
    assertEqual(afterResults.length, 1, 'after prune: 1 match');
    assert(afterResults[0].file.includes('aaa11111'), 'remaining match is from recent file');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

test('INTEGRATION: extractDelta reads L1 unaffected by pruning order', function() {
  // Concern 3: In final(), pruning runs BEFORE delta extraction.
  // Delta selects the newest L1. Pruning only removes >30-day files.
  // So delta should find the just-created L1.
  const { extractDelta } = require(path.join(__dirname, 'extract-delta.js'));
  const tmpDir = makeTempDir('int-delta-prune');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  ensureDir(sessDir);
  ensureDir(memDir);
  fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
    version: 1, current: 'logbook.md', rotatedFiles: [], stats: {}
  }));
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    // Create recent L1 with content
    const recentName = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_0900_ses12345.l1.jsonl`;
    fs.writeFileSync(path.join(sessDir, recentName),
      JSON.stringify({ ts: now.toISOString(), role: 'user', text: 'delta content here' }));

    // Prune first (as final() now does)
    mod.pruneOldL1();

    // Delta extraction should still find the recent L1
    const result = extractDelta('ses12345');
    assertEqual(result.success, true, 'delta extraction succeeds after pruning');
    assert(result.entryCount > 0, 'delta has entries');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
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

test('pruneOldL1: keep spares the ending session\'s own old L1', function() {
  const tmpDir = makeTempDir('prune-keep');
  const sessDir = path.join(tmpDir, '.crabshell', 'memory', 'sessions');
  ensureDir(sessDir);
  const old = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
  const stamp = `${old.getFullYear()}-${String(old.getMonth() + 1).padStart(2, '0')}-${String(old.getDate()).padStart(2, '0')}_1200`;
  const own = `${stamp}_ownsess1.l1.jsonl`;
  const other = `${stamp}_othersess.l1.jsonl`;
  fs.writeFileSync(path.join(sessDir, own), '{}\n');
  fs.writeFileSync(path.join(sessDir, other), '{}\n');
  const origEnv = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = tmpDir;
  try {
    assertEqual(mod.pruneOldL1({ keep: own }), 1, 'only the other old L1 is pruned');
    assert(fs.existsSync(path.join(sessDir, own)), 'own L1 kept');
    assert(!fs.existsSync(path.join(sessDir, other)), 'other old L1 pruned');
  } finally {
    process.env.CLAUDE_PROJECT_DIR = origEnv;
    cleanupDir(tmpDir);
  }
});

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

test('INTEGRATION: pruneOldL1 is called before extractDelta in final()', function() {
  // Verify ordering: L1 creation → prune → delta
  const src = fs.readFileSync(counterPath, 'utf8');
  const finalStart = src.indexOf('async function final()');
  const finalEnd = src.indexOf('function reset()');
  const finalBody = src.slice(finalStart, finalEnd);

  const l1CreatePos = finalBody.indexOf('updateL1(idx)');
  const prunePos = finalBody.indexOf('pruneOldL1({');
  const deltaPos = finalBody.indexOf('extractDelta(sessionId8)');

  assert(l1CreatePos !== -1, 'L1 creation found');
  assert(prunePos !== -1, 'pruneOldL1 found');
  assert(deltaPos !== -1, 'extractDelta found');
  assert(l1CreatePos < prunePos, 'L1 creation before prune');
  assert(prunePos < deltaPos, 'prune before delta');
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

// D194_T001: cleanupDuplicateL1 runs only when the save creates this session's L1; appending
// to the session's own L1 skips the scan of every L1 file. Twins: the same smaller duplicate
// (an L1 with the same first line) is removed on create and kept on append.
function cleanupBranchProject() {
  const { tmpDir, memDir, sessDir } = setupProject();
  fs.writeFileSync(path.join(memDir, 'config.json'), JSON.stringify({ saveInterval: 1 }));
  const transcript = path.join(tmpDir, 'transcript.jsonl');
  const first = '2026-01-01T00:00:01.000Z';
  fs.writeFileSync(transcript, [
    JSON.stringify({ type: 'user', timestamp: first, message: { role: 'user', content: 'generic first prompt' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'generic reply' }] } }),
  ].join('\n') + '\n');
  // A smaller L1 of the same session start (same first-line ts), under a legacy name.
  const duplicate = path.join(sessDir, '20250101_000000.l1.jsonl');
  fs.writeFileSync(duplicate, JSON.stringify({ ts: first, role: 'user', text: 'x' }));
  return { tmpDir, sessDir, transcript, first, duplicate };
}

test('L1 CLEANUP: a save that creates the session L1 removes a smaller duplicate', function() {
  const { tmpDir, sessDir, transcript, duplicate } = cleanupBranchProject();
  const key = sessionKey('test1234abcd');
  try {
    runCheck(tmpDir, { tool_name: 'Read', session_id: 'test1234abcd', transcript_path: transcript });
    const own = fs.readdirSync(sessDir).filter(f => f.endsWith(`_${key}.l1.jsonl`));
    assertEqual(own.length, 1, 'session L1 created');
    assert(!fs.existsSync(duplicate), 'duplicate removed on create');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('L1 CLEANUP: a save that appends to the session L1 leaves other L1 files alone', function() {
  const { tmpDir, sessDir, transcript, first, duplicate } = cleanupBranchProject();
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
