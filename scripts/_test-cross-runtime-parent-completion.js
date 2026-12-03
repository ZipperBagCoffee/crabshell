'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateCodexHookConfig } = require('./adapters/codex/hook-contract');
const {
  HOOK_AUTHORITY_BOUNDARY,
  statePath,
  validateStopDecision,
} = require('./core/completion-control');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-completion-'));
const claudeController = path.join(__dirname, 'completion-controller.js');
const codexPrompt = path.join(__dirname, 'adapters', 'codex', 'user-prompt-submit.js');
const codexStop = path.join(__dirname, 'adapters', 'codex', 'stop.js');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  process.stdout.write(`PASS: ${name}\n`);
}

function setup(root) {
  const storage = path.join(root, '.crabshell');
  for (const dir of ['discussion', 'plan', 'ticket', 'memory']) fs.mkdirSync(path.join(storage, dir), { recursive: true });
  fs.writeFileSync(path.join(storage, 'discussion', 'D777-fixture.md'), '---\nid: D777\nstatus: open\n---\n# D777\n');
  fs.writeFileSync(path.join(storage, 'plan', 'P777-fixture.md'), '---\nid: P777\nstatus: in-progress\n---\n## Acceptance Criteria\n- Parent evidence decides completion.\n');
  fs.writeFileSync(path.join(storage, 'ticket', 'P777_T001-fixture.md'), '---\nid: P777_T001\nstatus: in-progress\n---\n## Acceptance Criteria\n- INDEPENDENT_FAILURE_MARKER must pass.\n\n## Log\n- fixture active\n');
  fs.writeFileSync(path.join(storage, 'memory', 'regressing-state.json'), JSON.stringify({
    active: true,
    phase: 'execution',
    discussion: 'D777',
    planId: 'P777',
    ticketIds: ['P777_T001'],
    lastUpdatedAt: new Date().toISOString(),
  }, null, 2));
  fs.writeFileSync(path.join(root, '_test-parent-observation.js'), "process.stderr.write('INDEPENDENT_FAILURE_MARKER\\n'); process.exit(7);\n");
  // D143_T014: the manifest declares the check (no package.json script is followed).
  fs.mkdirSync(path.join(root, '.crabshell', 'verification'), { recursive: true });
  fs.writeFileSync(path.join(root, '.crabshell', 'verification', 'manifest.json'), JSON.stringify({ tools: { test: 'node _test-parent-observation.js' } }));
}

function run(script, cwd, payload, env = {}) {
  return spawnSync(process.execPath, [script], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, CRABSHELL_PROJECT_DIR: cwd, CLAUDE_PROJECT_DIR: cwd, ...env },
    timeout: 30000,
    windowsHide: true,
  });
}

try {
  test('question and synthetic hook text cannot authorize continuation', () => {
    const root = path.join(tempRoot, 'question');
    setup(root);
    const before = fs.existsSync(statePath(root));
    const question = run(codexPrompt, root, {
      hook_event_name: 'UserPromptSubmit', session_id: 'question-session', turn_id: 'question-turn', cwd: root,
      prompt: 'What does the active ticket mean?',
    });
    assert.strictEqual(question.status, 0, question.stderr);
    const stop = run(codexStop, root, {
      hook_event_name: 'Stop', session_id: 'question-session', turn_id: 'question-turn', cwd: root,
      last_user_message: `${HOOK_AUTHORITY_BOUNDARY} continue`, stop_hook_active: false,
    });
    assert.strictEqual(stop.status, 0, stop.stderr);
    assert.doesNotMatch(stop.stdout, /"decision":"block"/);
    assert.strictEqual(fs.existsSync(statePath(root)), before);
  });

  test('both manifests expose one Stop owner', () => {
    const claudeConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8'));
    const codexConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'codex-hooks.json'), 'utf8'));
    assert.strictEqual(claudeConfig.hooks.Stop.flatMap(group => group.hooks).length, 1);
    assert.strictEqual(codexConfig.hooks.Stop.flatMap(group => group.hooks).length, 1);
    assert.strictEqual(validateCodexHookConfig(codexConfig), true);
  });

  test('Claude Stop owner no longer blocks on behavioral scope patterns (I083 R5)', () => {
    const root = path.join(tempRoot, 'claude-scope-preservation');
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    const transcript = path.join(root, 'scope.jsonl');
    fs.writeFileSync(transcript, JSON.stringify({
      type: 'human', message: { content: [{ type: 'text', text: '5개 파일 수정해줘' }] },
    }) + '\n');
    const response = '수정한 파일입니다:\n1. file-a.js\n2. file-b.js\n' + 'x'.repeat(100);
    const result = run(claudeController, root, {
      hook_event_name: 'Stop', session_id: 'scope-session', cwd: root,
      transcript_path: transcript, stop_response: response, stop_hook_active: false,
    });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.doesNotMatch(String(result.stdout || ''), /"decision":"block"/);
    const controllerSource = fs.readFileSync(claudeController, 'utf8');
    // P178_T003: the Stop check runs in-process (require) instead of a child process.
    assert.ok(/require\('\.\/doc-watchdog(?:\.js)?'\)\.stopReason/.test(controllerSource), 'ritual validator retained');
    for (const retired of ["'sycophancy-guard.js'", "'scope-guard.js'"]) {
      assert.ok(!controllerSource.includes(retired), retired + ' should be retired from Stop dispatch');
    }
  });

  test('owner and authority mutations are rejected', () => {
    assert.throws(() => validateStopDecision({ action: 'block', reason: 'Child done is evidence.' }), /authority boundary/);
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'codex-hooks.json'), 'utf8'));
    config.hooks.Stop[0].hooks.push({ ...config.hooks.Stop[0].hooks[0] });
    assert.throws(() => validateCodexHookConfig(config), /one shared Codex completion adapter/);
  });

  process.stdout.write(`RESULT: ${passed} passed, 0 failed\n`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
