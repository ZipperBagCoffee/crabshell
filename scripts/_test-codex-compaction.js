'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateSessionStartOutput } = require('./core/memory-context');
const { validatePostCompactEffects } = require('./core/post-compact-effects');

const sessionAdapter = path.join(__dirname, 'adapters', 'codex', 'session-start.js');
const postAdapter = path.join(__dirname, 'adapters', 'codex', 'post-compact.js');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell codex compact '));
const projectRoot = path.join(tempRoot, 'project with spaces');
const storageRoot = path.join(projectRoot, '.crabshell');
const memoryDir = path.join(storageRoot, 'memory');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function hash(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function snapshot(root) {
  const result = {};
  function visit(current, relative = '') {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(current, entry.name);
      const childRelative = path.join(relative, entry.name);
      result[childRelative] = entry.isDirectory() ? '<directory>' : hash(child);
      if (entry.isDirectory()) visit(child, childRelative);
    }
  }
  visit(root);
  return result;
}

function changedPaths(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => before[key] !== after[key])
    .sort();
}

function payload(eventName, trigger = 'auto') {
  return {
    session_id: 'compact-fixture',
    transcript_path: null,
    cwd: projectRoot,
    hook_event_name: eventName,
    ...(eventName === 'SessionStart' ? { source: 'compact' } : { trigger }),
    model: 'fixture-model',
  };
}

function run(script, eventName, trigger) {
  return spawnSync(process.execPath, [script], {
    cwd: projectRoot,
    input: JSON.stringify(payload(eventName, trigger)),
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  });
}

function contextFrom(result) {
  assert.strictEqual(result.status, 0, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout.trim());
  assert.strictEqual(validateSessionStartOutput(output), true);
  return output.hookSpecificOutput.additionalContext;
}

try {
  fs.mkdirSync(path.join(projectRoot, '.git'), { recursive: true });
  fs.mkdirSync(memoryDir, { recursive: true });
  fs.writeFileSync(path.join(storageRoot, 'project.md'), 'COMPACTION_PROJECT_MARKER\n');
  fs.writeFileSync(path.join(memoryDir, 'logbook.md'), 'COMPACTION_MEMORY_MARKER\n');
  fs.writeFileSync(path.join(memoryDir, 'memory-index.json'), JSON.stringify({
    rotatedFiles: [],
  }, null, 2));
  for (const [dir, id, title] of [
    ['discussion', 'D111', 'COMPACTION_DISCUSSION_MARKER'],
    ['plan', 'P161', 'COMPACTION_PLAN_MARKER'],
    ['ticket', 'P161_T001', 'COMPACTION_TICKET_MARKER'],
    ['investigation', 'I081', 'COMPACTION_INVESTIGATION_MARKER'],
  ]) {
    fs.mkdirSync(path.join(storageRoot, dir), { recursive: true });
    fs.writeFileSync(path.join(storageRoot, dir, 'INDEX.md'), `| ID | Title | Status |\n|---|---|---|\n| ${id} | ${title} | open |\n`);
  }
  fs.writeFileSync(path.join(projectRoot, 'sentinel.txt'), 'UNCHANGED\n');

  const logPaths = new Set([
    path.join('.crabshell', 'memory', 'lock-contention.json'),
    path.join('.crabshell', 'memory', 'logs'),
    path.join('.crabshell', 'memory', 'logs', 'compaction.log'),
  ]);
  const isSessionMarker = item => item.startsWith(path.join('.crabshell', 'memory', 'session-state'));
  // D248: Codex takes no text from PreCompact or PostCompact and marks a hook that prints one as failed.
  test('the SessionStart after a compaction returns the recovery context first, every time, and writes only the session\'s own record (D241)', () => {
    run(sessionAdapter, 'SessionStart'); // makes the storage files once
    const before = snapshot(projectRoot);
    run(postAdapter, 'PostCompact', 'auto');
    const context = contextFrom(run(sessionAdapter, 'SessionStart'));
    assert.ok(context.startsWith('## Crabshell Compaction Recovery Context'));
    for (const marker of [
      'COMPACTION_PROJECT_MARKER',
      'COMPACTION_MEMORY_MARKER',
      'COMPACTION_DISCUSSION_MARKER',
      'COMPACTION_PLAN_MARKER',
      'COMPACTION_TICKET_MARKER',
      'COMPACTION_INVESTIGATION_MARKER',
      'D111',
      'P161_T001',
    ]) assert.match(context, new RegExp(marker));
    assert.deepStrictEqual(changedPaths(before, snapshot(projectRoot)).filter(item => !isSessionMarker(item) && !logPaths.has(item)), []);
  });

  // D169: PostCompact no longer writes memory-index.json, so it is not an allowed change.
  test('Codex PostCompact logs the compaction and prints nothing', () => {
    const before = snapshot(projectRoot);
    const result = run(postAdapter, 'PostCompact', 'auto');
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(result.stdout, '');
    const logPath = path.join(memoryDir, 'logs', 'compaction.log');
    assert.match(fs.readFileSync(logPath, 'utf8'), /PostCompact hook fired/);
    assert.strictEqual(fs.readFileSync(path.join(projectRoot, 'sentinel.txt'), 'utf8'), 'UNCHANGED\n');
    assert.deepStrictEqual(changedPaths(before, snapshot(projectRoot)).filter(item => !logPaths.has(item) && !isSessionMarker(item)), []);
  });

  test('wrong events fail open without producing a native contract', () => {
    const result = run(postAdapter, 'PreCompact', 'manual');
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(result.stdout, '');
  });

  // Contract change (D120 T4): PostCompact no longer resets the retired pressure display state.
  test('missing log mutation is rejected', () => {
    assert.throws(() => validatePostCompactEffects({ compactionLogged: false }), /log/);
    assert.strictEqual(validatePostCompactEffects({ compactionLogged: true }), true);
  });

  test('unrelated project mutation is distinguished from allowed PostCompact paths', () => {
    const before = snapshot(projectRoot);
    fs.writeFileSync(path.join(projectRoot, 'sentinel.txt'), 'MUTATED\n');
    const unexpected = changedPaths(before, snapshot(projectRoot));
    assert.deepStrictEqual(unexpected, ['sentinel.txt']);
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
