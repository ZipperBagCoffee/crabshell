'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  buildFirstTurnContext,
  validateContextOutput,
} = require('./core/first-turn-context');
const { classifyUserIntent } = require('./inject-rules');
const { STORAGE_ROOT, MEMORY_DIR, SESSION_STATE_DIR } = require('./constants');
const SESSION_STATE = [STORAGE_ROOT, MEMORY_DIR, SESSION_STATE_DIR].join('/');

const repoRoot = path.resolve(__dirname, '..');
const claudeEntry = path.join(__dirname, 'inject-rules.js');
const codexEntry = path.join(__dirname, 'adapters', 'codex', 'user-prompt-submit.js');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell cross runtime '));
const projectRoot = path.join(tempRoot, 'consumer project with spaces');
const nestedCwd = path.join(projectRoot, 'src', 'nested');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function snapshotTree(root) {
  const snapshot = {};
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(current, entry.name);
      const relative = path.relative(root, absolute).replace(/\\/g, '/');
      if (relative === SESSION_STATE) continue;
      if (entry.isDirectory()) visit(absolute);
      else snapshot[relative] = fs.readFileSync(absolute).toString('base64');
    }
  }
  visit(root);
  return snapshot;
}

function run(entry, payload, env = {}) {
  const result = spawnSync(process.execPath, [entry], {
    cwd: nestedCwd,
    env: { ...process.env, ...env },
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  });
  assert.strictEqual(result.status, 0, result.stderr);
  assert.ok(result.stdout.trim(), `no output from ${entry}`);
  return JSON.parse(result.stdout.trim());
}

try {
  fs.mkdirSync(path.join(projectRoot, '.git'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '.crabshell', 'memory'), { recursive: true });
  fs.mkdirSync(nestedCwd, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'CLAUDE.md'), '# Consumer instructions\nQUESTION_SAFETY_SENTINEL\n');
  fs.writeFileSync(path.join(projectRoot, '.crabshell', 'project.md'), '# Consumer project\nPROJECT_CONCEPT_SENTINEL\n');
  fs.writeFileSync(path.join(projectRoot, '.crabshell', 'memory', 'memory-index.json'), JSON.stringify({
    version: 1,
    current: 'logbook.md',
  }, null, 2));
  fs.writeFileSync(path.join(projectRoot, '.crabshell', 'memory', 'regressing-state.json'), JSON.stringify({
    active: true,
    phase: 'execution',
    cycle: 9,
    totalCycles: 9,
    discussion: 'OLD_TASK_MUST_NOT_RESUME',
  }, null, 2));

  const prompt = 'What does “apply this change” mean?';
  const payload = {
    session_id: 'cross-runtime-fixture',
    transcript_path: null,
    cwd: nestedCwd,
    hook_event_name: 'UserPromptSubmit',
    model: 'fixture-model',
    turn_id: 'fixture-turn',
    permission_mode: 'default',
    prompt,
  };
  const before = snapshotTree(projectRoot);
  const claudeOutput = run(claudeEntry, payload, { CLAUDE_PROJECT_DIR: projectRoot });
  const afterClaude = snapshotTree(projectRoot);
  const codexOutput = run(codexEntry, { ...payload, session_id: 'codexrun-cross-runtime-fixture' });
  const afterCodex = snapshotTree(projectRoot);

  test('question containing an execution word is classified as a question', () => {
    assert.strictEqual(classifyUserIntent(prompt), 'question');
  });

  test('Claude and Codex emit valid native UserPromptSubmit output', () => {
    assert.strictEqual(validateContextOutput(claudeOutput), true);
    assert.strictEqual(validateContextOutput(codexOutput), true);
  });

  test('both hosts emit identical per-turn anchors without repeating behavioral rules or Codex Delegation', () => {
    const expectedAnchor = buildFirstTurnContext(projectRoot);
    assert.ok(claudeOutput.hookSpecificOutput.additionalContext.includes(expectedAnchor));
    assert.ok(!claudeOutput.hookSpecificOutput.additionalContext.includes('## Rules Quick-Check'));
    assert.ok(!claudeOutput.hookSpecificOutput.additionalContext.includes('## Crabshell Turn Contract'));
    assert.ok(!claudeOutput.hookSpecificOutput.additionalContext.includes('## Codex Delegation'));
    assert.strictEqual(
      codexOutput.hookSpecificOutput.additionalContext,
      claudeOutput.hookSpecificOutput.additionalContext
    );
  });

  test('question context omits prior-work continuation', () => {
    const context = claudeOutput.hookSpecificOutput.additionalContext;
    assert.ok(!context.includes('OLD_TASK_MUST_NOT_RESUME'));
    assert.ok(!context.includes('Regressing active'));
  });

  test('Claude question hook makes no fixture file change', () => {
    assert.deepStrictEqual(afterClaude, before);
  });

  test('Codex question hook makes no fixture file change', () => {
    assert.deepStrictEqual(afterCodex, before);
  });

  test('divergent-source mutation is detected by semantic comparison', () => {
    const mutated = JSON.parse(JSON.stringify(codexOutput));
    mutated.hookSpecificOutput.additionalContext = mutated.hookSpecificOutput.additionalContext.replace('## Project Root Anchor', '## Divergent Anchor');
    assert.throws(() => validateContextOutput(mutated), /project root anchor/);
  });

  test('execution turn injects active workflow state without behavioral rule copy or Codex Delegation', () => {
    const executionPayload = { ...payload, prompt: '이 변경 적용해서 수정해줘 apply and fix it now', session_id: 'exec-fixture' };
    const claudeExec = run(claudeEntry, executionPayload, { CLAUDE_PROJECT_DIR: projectRoot });
    const codexExec = run(codexEntry, { ...executionPayload, session_id: 'codexrun-exec-fixture' });
    assert.ok(claudeExec.hookSpecificOutput.additionalContext.includes('## Active Crabshell Workflow'));
    assert.ok(!claudeExec.hookSpecificOutput.additionalContext.includes('## Codex Delegation'));
    assert.ok(!claudeExec.hookSpecificOutput.additionalContext.includes('## Rules Quick-Check'));
    assert.ok(!codexExec.hookSpecificOutput.additionalContext.includes('## Codex Delegation'));
  });

  test('test executes source entries from this repository', () => {
    assert.ok(claudeEntry.startsWith(repoRoot));
    assert.ok(codexEntry.startsWith(repoRoot));
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
