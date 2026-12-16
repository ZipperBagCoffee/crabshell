'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateSessionStartOutput } = require('./core/memory-context');
const { validateContextOutput } = require('./core/first-turn-context');
const { syncClaudeMdRules } = require('./core/rules-text');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell workflow restart '));
const projectRoot = path.join(tempRoot, 'restart project');
const claudeSession = path.join(__dirname, 'load-memory.js');
const codexSession = path.join(__dirname, 'adapters', 'codex', 'session-start.js');
const claudePrompt = path.join(__dirname, 'inject-rules.js');
const codexPrompt = path.join(__dirname, 'adapters', 'codex', 'user-prompt-submit.js');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function snapshot(root) {
  const result = {};
  function visit(current, relative = '') {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(current, entry.name);
      const childRelative = path.join(relative, entry.name);
      result[childRelative] = entry.isDirectory()
        ? '<directory>'
        : crypto.createHash('sha256').update(fs.readFileSync(child)).digest('hex');
      if (entry.isDirectory()) visit(child, childRelative);
    }
  }
  visit(root);
  return result;
}

function setup(root, options = {}) {
  const storage = path.join(root, '.crabshell');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const directory of ['memory', 'discussion', 'plan', 'ticket', 'worklog']) {
    fs.mkdirSync(path.join(storage, directory), { recursive: true });
  }
  fs.writeFileSync(path.join(storage, 'project.md'), 'WORKFLOW_RESTART_PROJECT_MARKER\n');
  fs.writeFileSync(path.join(storage, 'discussion', 'D888-fixture.md'), '## Intent\nWORKFLOW_DISCUSSION_MARKER\n\n## Discussion Log\n### [2026-01-01 10:00] Cycle 1 plan\nLegacy work\n');
  fs.writeFileSync(path.join(storage, 'plan', 'P888-fixture.md'), [
    '---', 'status: in-progress', '---', '', '## Acceptance Criteria', '- PLAN_UNMET_OUTCOME_MARKER',
  ].join('\n'));
  fs.writeFileSync(path.join(storage, 'ticket', 'P888_T001-fixture.md'), [
    '---', `status: ${options.ticketStatus || 'in-progress'}`, '---', '', '## Acceptance Criteria', '- TICKET_UNMET_OUTCOME_MARKER',
  ].join('\n'));
  fs.writeFileSync(path.join(storage, 'worklog', 'W888-fixture.md'), [
    '---', 'id: W888', `status: ${options.worklogStatus || 'in-progress'}`, '---', '',
    '## Task Contract (internal)', '- original_request: WORKLOG_TASK_MARKER', '',
    '## Verification', '| WORKLOG_UNMET_VERIFICATION_MARKER | pending |',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'sentinel.txt'), 'UNCHANGED\n');
  return storage;
}

function run(script, root, payload, env = {}) {
  return spawnSync(process.execPath, [script], {
    cwd: root,
    env: { ...process.env, ...env },
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  });
}

function output(result, validator) {
  assert.strictEqual(result.status, 0, result.stderr || result.stdout);
  const parsed = JSON.parse(result.stdout.trim());
  assert.strictEqual(validator(parsed), true);
  return parsed.hookSpecificOutput.additionalContext;
}

try {
  setup(projectRoot);
  syncClaudeMdRules(projectRoot);
  syncClaudeMdRules(projectRoot, { fileName: 'AGENTS.md' });
  const sessionPayload = { hook_event_name: 'SessionStart', source: 'startup', session_id: 'restart-session', cwd: projectRoot };
  const before = snapshot(projectRoot);
  const claudeFirst = output(run(claudeSession, projectRoot, sessionPayload, { CLAUDE_PROJECT_DIR: projectRoot }), validateSessionStartOutput);
  const codexFirst = output(run(codexSession, projectRoot, sessionPayload), validateSessionStartOutput);
  const claudeRestart = output(run(claudeSession, projectRoot, { ...sessionPayload, session_id: 'restart-session-2', source: 'resume' }, { CLAUDE_PROJECT_DIR: projectRoot }), validateSessionStartOutput);
  test('startup recovers project memory on both hosts, resume respects the reduced context', () => {
    for (const ctx of [claudeFirst, codexFirst]) assert.match(ctx, /WORKFLOW_RESTART_PROJECT_MARKER/);
    for (const ctx of [claudeFirst, codexFirst, claudeRestart]) {
      assert.doesNotMatch(ctx, /Active Crabshell Workflow|Tickets Need Status Update|UNMET_OUTCOME_MARKER/);
    }
  });
  test('session startup leaves old documents readable and unchanged', () => {
    const after = snapshot(projectRoot);
    for (const file of Object.keys(before).filter(file => /888.*\.md$/.test(file))) {
      assert.strictEqual(after[file], before[file], file);
    }
  });

  const claudeExecution = output(run(claudePrompt, projectRoot, {
    hook_event_name: 'UserPromptSubmit', prompt: 'Implement the new export feature.', session_id: 'claude-execution', cwd: projectRoot,
  }, {
    CLAUDE_PROJECT_DIR: projectRoot,
    CLAUDE_PLUGIN_DATA: path.join(tempRoot, 'claude data'),
    CLAUDE_CONFIG_DIR: path.join(tempRoot, 'claude config'),
  }), validateContextOutput);
  const codexExecution = output(run(codexPrompt, projectRoot, {
    hook_event_name: 'UserPromptSubmit', prompt: 'Implement the new export feature.', session_id: 'codex-execution', cwd: projectRoot,
  }, { PLUGIN_DATA: path.join(tempRoot, 'codex data') }), validateContextOutput);

  test('both execution prompts supply runtime anchors without reviving an old plan', () => {
    for (const ctx of [claudeExecution, codexExecution]) {
      assert.match(ctx, /Project Root Anchor/);
      assert.doesNotMatch(ctx, /Active Crabshell Workflow|Tickets Need Status Update|UNMET_OUTCOME_MARKER/);
    }
  });

  test('sentinel-write mutation is detected independently', () => {
    const mutationBefore = snapshot(projectRoot);
    fs.writeFileSync(path.join(projectRoot, 'sentinel.txt'), 'MUTATED\n');
    assert.notDeepStrictEqual(snapshot(projectRoot), mutationBefore);
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
