'use strict';

// The Stop hook of each host: one owner in each manifest, and a Stop is never blocked (D242),
// whatever the user wrote and whatever documents are open. A Codex interrupt does nothing by
// itself: the changes of that turn wait for the next Stop.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateCodexHookConfig } = require('./adapters/codex/hook-contract');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-completion-'));
const HOSTS = {
  claude: { prompt: path.join(__dirname, 'inject-rules.js'), stop: path.join(__dirname, 'completion-controller.js') },
  codex: { prompt: path.join(__dirname, 'adapters', 'codex', 'user-prompt-submit.js'), stop: path.join(__dirname, 'adapters', 'codex', 'stop.js') },
};
const codexPostTool = path.join(__dirname, 'adapters', 'codex', 'post-tool-use.js');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  process.stdout.write(`PASS: ${name}\n`);
}

function setup(root) {
  const storage = path.join(root, '.crabshell');
  for (const dir of ['discussion', 'ticket', 'memory']) fs.mkdirSync(path.join(storage, dir), { recursive: true });
  fs.writeFileSync(path.join(storage, 'discussion', 'D777-fixture.md'), '---\nid: D777\nstatus: open\n---\n# D777\n');
  fs.writeFileSync(path.join(storage, 'ticket', 'D777_T001-fixture.md'), '---\nid: D777_T001\nstatus: in-progress\n---\n## Acceptance Criteria\n- The fixture works.\n\n## Log\n- fixture active\n');
}

function run(script, cwd, payload) {
  const result = spawnSync(process.execPath, [script], {
    cwd,
    input: JSON.stringify({ cwd, ...payload }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd },
    timeout: 30000,
    windowsHide: true,
  });
  assert.strictEqual(result.status, 0, result.stderr);
  return result.stdout.trim();
}

try {
  test('both manifests expose one Stop owner, and a second Codex one is rejected', () => {
    const claudeConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8'));
    const codexConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'codex-hooks.json'), 'utf8'));
    assert.strictEqual(claudeConfig.hooks.Stop.flatMap(group => group.hooks).length, 1);
    assert.strictEqual(codexConfig.hooks.Stop.flatMap(group => group.hooks).length, 1);
    assert.strictEqual(validateCodexHookConfig(codexConfig), true);
    codexConfig.hooks.Stop[0].hooks.push({ ...codexConfig.hooks.Stop[0].hooks[0] });
    assert.throws(() => validateCodexHookConfig(codexConfig), /one shared Codex completion adapter/);
  });

  for (const [host, scripts] of Object.entries(HOSTS)) {
    test(`${host}: with a ticket in progress, a Stop is not blocked after a request, a question or a stop word`, () => {
      const root = path.join(tempRoot, `stop-${host}`);
      setup(root);
      for (const [index, prompt] of ['Implement the active ticket.', '이거 왜 이래?', '멈춰'].entries()) {
        const turn = { session_id: `stop-session-${host}`, turn_id: `turn-${index}`, prompt_id: `turn-${index}` };
        run(scripts.prompt, root, { ...turn, hook_event_name: 'UserPromptSubmit', prompt });
        const out = run(scripts.stop, root, { ...turn, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Half of it is done.' });
        const answer = out ? JSON.parse(out) : {};
        assert.deepStrictEqual([answer.decision, answer.continue], [undefined, undefined], `${prompt}: ${out}`);
      }
    });
  }

  test('Codex: an interrupt stores nothing, and the next Stop stores the change the interrupted turn made', () => {
    const root = path.join(tempRoot, 'interrupt');
    setup(root);
    fs.writeFileSync(path.join(root, 'a.txt'), 'hello\n');
    const turn = { session_id: 'interrupt-session', turn_id: 'turn-1' };
    const changes = path.join(root, '.crabshell', 'progress', 'changes.jsonl');
    run(codexPostTool, root, { ...turn, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_response: 'Success.',
      tool_input: { command: '*** Begin Patch\n*** Add File: a.txt\n+hello\n*** End Patch' } });
    assert.strictEqual(run(HOSTS.codex.stop, root, { ...turn, hook_event_name: 'Interrupt' }), '');
    assert.strictEqual(fs.existsSync(changes), false);
    assert.strictEqual(run(HOSTS.codex.stop, root, { ...turn, turn_id: 'turn-2', hook_event_name: 'Stop' }), '');
    const stored = fs.readFileSync(changes, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.deepStrictEqual(stored.map(change => change.source), ['a.txt']);
  });

  process.stdout.write(`RESULT: ${passed} passed, 0 failed\n`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
