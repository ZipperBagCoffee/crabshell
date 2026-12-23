'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { readProjectConcept } = require('./core/project-memory');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell project memory '));
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS: ${name}`); }
function setup(name) {
  const root = path.join(temp, name);
  fs.mkdirSync(path.join(root, '.crabshell', 'memory'), { recursive: true });
  return root;
}
function run(root, script, args = [], payload = {}) {
  const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
    cwd: root, input: JSON.stringify({ cwd: root, session_id: `memory-fixture-${session}`, ...payload }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, CLAUDE_PLUGIN_DATA: path.join(temp, 'claude-data'), PLUGIN_DATA: path.join(temp, 'codex-data') },
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  assert.strictEqual(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}
let session = 0;
function assertReaders(root, expected) {
  // A new session each time: right after PostCompact restored the context, the same session's
  // SessionStart(compact) does not repeat it (D230).
  session += 1;
  assert.strictEqual(readProjectConcept(root), expected);
  for (const script of ['load-memory.js', 'adapters/codex/session-start.js']) {
    assert.ok(run(root, script, [], { hook_event_name: 'SessionStart', source: 'startup' }).includes(expected), script);
    assert.ok(run(root, script, [], { hook_event_name: 'SessionStart', source: 'compact' }).includes(expected), `${script} recovery`);
  }
  // D119 P180: prompts no longer repeat the description SessionStart already loaded.
  for (const script of ['inject-rules.js', 'adapters/codex/user-prompt-submit.js']) {
    const result = run(root, script, [], { hook_event_name: 'UserPromptSubmit', prompt: 'What is the project?' });
    assert.ok(!result.includes('Project Concept') && !result.includes(expected), script);
  }
  for (const script of ['adapters/codex/pre-compact.js', 'adapters/codex/post-compact.js']) {
    assert.ok(run(root, script, [], { hook_event_name: script.includes('post-compact') ? 'PostCompact' : 'PreCompact' }).includes(expected), script);
  }
  assert.ok(run(root, 'codex-memory.js', ['load', `--project-dir=${root}`]).includes(expected));
}
try {
  test('project.md changes reach both hosts, prompts and compaction through unchanged readers', () => {
    const root = setup('roundtrip');
    const canonical = path.join(root, '.crabshell', 'project.md');
    const descriptions = ['First description in canonical project.md.', 'Different project purpose in updated project.md.'];
    for (const description of descriptions) {
      fs.writeFileSync(canonical, description);
      assertReaders(root, description);
    }
    assert.ok(!fs.existsSync(path.join(root, '.crabshell', 'memory', 'project.md')));
  });
  test('legacy-only description migrates without losing its original bytes', () => {
    const root = setup('legacy');
    const legacy = path.join(root, '.crabshell', 'memory', 'project.md');
    const canonical = path.join(root, '.crabshell', 'project.md');
    const content = 'Preserved legacy project description.';
    fs.writeFileSync(legacy, content);
    assertReaders(root, content);
    assert.strictEqual(fs.readFileSync(canonical, 'utf8'), content);
    assert.strictEqual(fs.readFileSync(legacy, 'utf8'), content);
    const updated = 'Updated canonical after migration.';
    fs.writeFileSync(canonical, updated);
    assertReaders(root, updated);
    assert.strictEqual(fs.readFileSync(legacy, 'utf8'), content);
  });
  test('conflicting canonical and legacy descriptions both survive migration and canonical wins', () => {
    const root = setup('conflict');
    const legacy = path.join(root, '.crabshell', 'memory', 'project.md');
    const canonical = path.join(root, '.crabshell', 'project.md');
    fs.writeFileSync(legacy, 'Legacy conflict must survive.');
    fs.writeFileSync(canonical, 'Canonical content must survive.');
    assertReaders(root, 'Canonical content must survive.');
    fs.writeFileSync(canonical, 'Explicitly requested replacement.');
    assertReaders(root, 'Explicitly requested replacement.');
    assert.strictEqual(fs.readFileSync(legacy, 'utf8'), 'Legacy conflict must survive.');
  });
  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
}
