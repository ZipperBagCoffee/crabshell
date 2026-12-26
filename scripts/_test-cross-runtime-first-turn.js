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
const { STORAGE_ROOT } = require('./constants');
const { hasCurrentRulesBlock } = require('./core/rules-text');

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

// The project's own files: the plugin's storage folder is left out.
function snapshotTree(root) {
  const snapshot = {};
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(current, entry.name);
      const relative = path.relative(root, absolute).replace(/\\/g, '/');
      if (relative === STORAGE_ROOT) continue;
      if (entry.isDirectory()) visit(absolute);
      else snapshot[relative] = fs.readFileSync(absolute).toString('base64');
    }
  }
  visit(root);
  return snapshot;
}

function runRaw(entry, payload, env = {}) {
  const result = spawnSync(process.execPath, [entry], {
    cwd: payload.cwd,
    env: { ...process.env, ...env },
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  assert.strictEqual(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function run(entry, payload, env) {
  const out = runRaw(entry, payload, env);
  assert.ok(out, `no output from ${entry}`);
  return JSON.parse(out);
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

  test('a prompt changes no file of the project on either host', () => {
    assert.deepStrictEqual(afterClaude, before);
    assert.deepStrictEqual(afterCodex, before);
  });

  test('divergent-source mutation is detected by semantic comparison', () => {
    const mutated = JSON.parse(JSON.stringify(codexOutput));
    mutated.hookSpecificOutput.additionalContext = mutated.hookSpecificOutput.additionalContext.replace('## Project Root Anchor', '## Divergent Anchor');
    assert.throws(() => validateContextOutput(mutated), /project root anchor/);
  });

  test('a request for work gets the same context as a question and changes no project file either (D242)', () => {
    const executionPayload = { ...payload, prompt: '이 변경 적용해서 수정해줘 apply and fix it now', session_id: 'exec-fixture' };
    const claudeExec = run(claudeEntry, executionPayload, { CLAUDE_PROJECT_DIR: projectRoot });
    const codexExec = run(codexEntry, { ...executionPayload, session_id: 'codexrun-exec-fixture' });
    assert.deepStrictEqual(claudeExec, claudeOutput);
    assert.deepStrictEqual(codexExec, codexOutput);
    assert.deepStrictEqual(snapshotTree(projectRoot), before);
  });

  test('a shell command that writes a project file brings the rules too; a rejected patch and a failed call do not (D242)', () => {
    const cases = [
      ['claude', 'CLAUDE.md', { tool_name: 'Bash', tool_input: { command: 'echo x > src/a.js' }, tool_response: { stdout: '', stderr: '', interrupted: false } }, true],
      ['claude', 'CLAUDE.md', { tool_name: 'Bash', tool_input: { command: 'cat src/a.js' }, tool_response: { stdout: 'x', stderr: '', interrupted: false } }, false],
      ['codex', 'AGENTS.md', { tool_name: 'Bash', tool_input: { command: 'echo x > src/a.js' }, tool_response: '' }, true],
      ['codex', 'AGENTS.md', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src/a.js\n@@\n-y\n+z\n*** End Patch' }, tool_response: 'apply_patch verification failed: no match' }, false],
    ];
    cases.forEach(([host, fileName, call, made], index) => {
      const root = path.join(tempRoot, `shell project ${index}`);
      fs.mkdirSync(path.join(root, '.git'), { recursive: true });
      runRaw(path.join(__dirname, 'adapters', host, 'post-tool-use.js'), { ...payload, cwd: root, session_id: `shell-project-${index}`, hook_event_name: 'PostToolUse', ...call }, { CLAUDE_PROJECT_DIR: root });
      assert.strictEqual(hasCurrentRulesBlock(root, [fileName]), made, JSON.stringify(call));
    });
  });

  test('a project Claude reads through AGENTS.md gets no CLAUDE.md, which would hide or repeat it (D242)', () => {
    const { RULES } = require('./core/rules-text');
    const cases = [
      [{ 'AGENTS.md': '# Own rules\n' }, dir => !fs.existsSync(path.join(dir, 'CLAUDE.md')) && hasCurrentRulesBlock(dir, ['AGENTS.md'])],
      [{ 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md\n' }, dir => fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8') === '@AGENTS.md\n'],
    ];
    cases.forEach(([files, holds], index) => {
      const root = path.join(tempRoot, `agents project ${index}`);
      fs.mkdirSync(path.join(root, '.git'), { recursive: true });
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text);
      const file = path.join(root, 'app.js').replace(/\\/g, '/');
      fs.writeFileSync(file, 'x');
      runRaw(path.join(__dirname, 'adapters', 'claude', 'post-tool-use.js'), { ...payload, cwd: root, session_id: `agents-project-${index}`, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, tool_response: { filePath: file } }, { CLAUDE_PROJECT_DIR: root });
      assert.ok(holds(root), Object.keys(files).join('+'));
    });
  });

  test('the instruction file gets the rules after the first change of a project file, not at a prompt or a Crabshell document (D242)', () => {
    const hosts = [
      { fileName: 'CLAUDE.md', promptEntry: claudeEntry, toolEntry: path.join(__dirname, 'adapters', 'claude', 'post-tool-use.js'),
        write: (file, content) => ({ tool_name: 'Write', tool_input: { file_path: file, content }, tool_response: { filePath: file } }) },
      { fileName: 'AGENTS.md', promptEntry: codexEntry, toolEntry: path.join(__dirname, 'adapters', 'codex', 'post-tool-use.js'),
        write: (file, content) => ({ tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Add File: ${file}\n+${content}\n*** End Patch` }, tool_response: 'Success.' }) },
    ];
    for (const { fileName, promptEntry, toolEntry, write } of hosts) {
      const root = path.join(tempRoot, `new project ${fileName}`);
      fs.mkdirSync(path.join(root, '.git'), { recursive: true });
      const env = { CLAUDE_PROJECT_DIR: root };
      const base = { ...payload, cwd: root, session_id: `new-project-${fileName}` };
      const change = file => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'text\n');
        runRaw(toolEntry, { ...base, hook_event_name: 'PostToolUse', ...write(file.replace(/\\/g, '/'), 'text') }, env);
      };
      runRaw(promptEntry, { ...base, prompt: 'Create src/app.js now.' }, env);
      change(path.join(root, '.crabshell', 'knowledge', 'K001-note.md'));
      assert.strictEqual(fs.existsSync(path.join(root, fileName)), false, `${fileName} before a project file changed`);
      change(path.join(root, 'src', 'app.js'));
      assert.strictEqual(hasCurrentRulesBlock(root, [fileName]), true, `${fileName} after a project file changed`);
      assert.deepStrictEqual(fs.readdirSync(root).filter(name => name.endsWith('.md')), [fileName]);
    }
  });

  test('test executes source entries from this repository', () => {
    assert.ok(claudeEntry.startsWith(repoRoot));
    assert.ok(codexEntry.startsWith(repoRoot));
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
