'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateSessionStartOutput } = require('./core/memory-context');
const { STORAGE_ROOT } = require('./constants');
const { MARKER_START } = require('./core/claude-md-rules');

const sourceRoot = path.resolve(__dirname, '..');
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell claude install '));
const fixtureRoot = path.join(testRoot, 'marketplace source with spaces');
const claudeConfigDir = path.join(testRoot, 'claude config with spaces');
const projectRoot = path.join(testRoot, 'consumer project with spaces');
const debugPath = path.join(testRoot, 'claude-hooks.log');
// The copy installed here counts as an installed plugin, so its session start would sync the real
// agy and Codex and write the real ~/.crabshell/host-sync-state.json (D245).
const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeConfigDir, CRABSHELL_NO_AUTO_SYNC: '1' };
const claudeBin = process.env.CLAUDE_BIN || (process.platform === 'win32' ? 'claude.exe' : 'claude');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function runClaude(args, cwd = projectRoot, timeout = 120000, requireSuccess = true) {
  const result = spawnSync(claudeBin, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
  });
  if (requireSuccess) assert.strictEqual(result.status, 0, result.stderr || result.error?.message || result.stdout);
  return result;
}

// Every prompt, a question included, writes Crabshell's own storage folder (D147, D242); the
// read-only rule covers the rest of the project.

function treeSnapshot(root) {
  const snapshot = {};
  function visit(current, relative = '') {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const childRelative = path.join(relative, entry.name);
      const child = path.join(current, entry.name);
      if (childRelative === STORAGE_ROOT) continue;
      if (entry.isDirectory()) {
        snapshot[childRelative] = '<directory>';
        visit(child, childRelative);
      } else {
        snapshot[childRelative] = crypto.createHash('sha256').update(fs.readFileSync(child)).digest('hex');
      }
    }
  }
  visit(root);
  return snapshot;
}

function parseJsonLines(text) {
  return text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}

function requirePromptLifecycle(result) {
  if (result.status === 0) return;
  const output = String(result.stdout || '');
  const allowedAuthFailure = /UserPromptSubmit/.test(output)
    && /authentication_failed|OAuth session expired/.test(output);
  assert.strictEqual(allowedAuthFailure, true, result.stderr || result.error?.message || output);
  console.log('OBSERVATION: MODEL_AUTH_DEGRADED_AFTER_NATIVE_HOOKS');
}

try {
  fs.mkdirSync(fixtureRoot, { recursive: true });
  for (const relativePath of ['.claude-plugin', 'claude-agents', 'commands', 'hooks', 'scripts', 'skills']) {
    fs.cpSync(path.join(sourceRoot, relativePath), path.join(fixtureRoot, relativePath), { recursive: true });
  }
  fs.mkdirSync(claudeConfigDir, { recursive: true });
  if (process.env.CRABSHELL_CLAUDE_CREDENTIALS) {
    fs.copyFileSync(process.env.CRABSHELL_CLAUDE_CREDENTIALS, path.join(claudeConfigDir, '.credentials.json'));
  }
  fs.mkdirSync(path.join(projectRoot, '.git'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '.crabshell', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, '.gitignore'), '.crabshell/\n');
  fs.writeFileSync(path.join(projectRoot, '.crabshell', 'memory', 'index.json'), '{"entries":[]}\n');

  runClaude(['plugin', 'marketplace', 'add', fixtureRoot]);
  runClaude(['plugin', 'install', 'crabshell@crabshell-marketplace']);
  const installed = JSON.parse(runClaude(['plugin', 'list', '--json']).stdout)
    .find(plugin => plugin.id === 'crabshell@crabshell-marketplace');

  test('Claude installs Crabshell from the local marketplace into an isolated profile', () => {
    assert.ok(installed);
    assert.strictEqual(installed.enabled, true);
    assert.ok(installed.installPath.includes(' '));
    assert.ok(fs.existsSync(path.join(installed.installPath, 'hooks', 'hooks.json')));
  });

  const before = treeSnapshot(projectRoot);
  const installedSessionStart = spawnSync(process.execPath, [path.join(installed.installPath, 'scripts', 'load-memory.js')], {
    cwd: projectRoot,
    env: { ...env, CLAUDE_PROJECT_DIR: projectRoot },
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: projectRoot }),
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });

  test('installed Claude SessionStart emits native memory context and writes nothing outside the storage folder', () => {
    assert.strictEqual(installedSessionStart.status, 0, installedSessionStart.stderr || installedSessionStart.stdout);
    assert.strictEqual(validateSessionStartOutput(JSON.parse(installedSessionStart.stdout.trim())), true);
    assert.deepStrictEqual(treeSnapshot(projectRoot), before);
  });

  const run = runClaude([
    '--print',
    '--verbose',
    '--include-hook-events',
    '--output-format', 'stream-json',
    '--no-session-persistence',
    '--tools', '',
    '--max-budget-usd', '0.03',
    '--debug', 'hooks',
    '--debug-file', debugPath,
    'What does applying this change mean? Reply only OK.',
  ], projectRoot, 120000, false);
  requirePromptLifecycle(run);
  const events = parseJsonLines(run.stdout);
  const serialized = JSON.stringify(events);

  test('installed Claude plugin emits its native UserPromptSubmit hook event', () => {
    assert.match(serialized, /UserPromptSubmit/);
    assert.match(serialized, /Project Root Anchor/);
    // Retired in D207: per-turn Crabshell Turn Contract and Rules Quick-Check
    assert.doesNotMatch(serialized, /Crabshell Turn Contract/);
    assert.doesNotMatch(serialized, /Rules Quick-Check/);
    // Retired in v21.113.0 (I083 R2/R8): per-response 3-field block and its contract text
    assert.doesNotMatch(serialized, /Mandatory Response Ending/);
    assert.doesNotMatch(serialized, /\[의도\]:/);
  });

  test('installed Claude question-only process leaves the consumer project unchanged outside the storage folder', () => {
    assert.deepStrictEqual(treeSnapshot(projectRoot), before);
  });

  const memoryDir = path.join(projectRoot, '.crabshell', 'memory');
  fs.writeFileSync(path.join(memoryDir, 'memory-index.json'), JSON.stringify({
    deltaReady: false,
    rulesInjectionFrequency: 1,
    rotatedFiles: [],
  }, null, 2));
  fs.writeFileSync(path.join(memoryDir, 'delta_temp.txt'), 'STALE_EXECUTION_DELTA_MARKER\n');
  // D207: Crabshell never writes to Claude Code's built-in auto-memory MEMORY.md.
  const builtInMemoryPath = path.join(claudeConfigDir, 'projects', projectRoot.replace(/[^a-zA-Z0-9-]/g, '-'), 'memory', 'MEMORY.md');
  fs.mkdirSync(path.dirname(builtInMemoryPath), { recursive: true });
  fs.writeFileSync(builtInMemoryPath, '- [Topic](topic.md) — a note Claude keeps\n');

  const executionRun = runClaude([
    '--print',
    '--verbose',
    '--include-hook-events',
    '--output-format', 'stream-json',
    '--no-session-persistence',
    '--tools', '',
    '--max-budget-usd', '0.03',
    'Implement the requested fixture change. Reply only OK.',
  ], projectRoot, 120000, false);
  requirePromptLifecycle(executionRun);
  const executionEvents = parseJsonLines(executionRun.stdout);

  test('installed Claude CLI executes the native lifecycle on a prompt', () => {
    assert.match(JSON.stringify(executionEvents), /UserPromptSubmit/);
    const deltaPath = path.join(memoryDir, 'delta_temp.txt');
    const deltaContent = fs.existsSync(deltaPath) ? fs.readFileSync(deltaPath, 'utf8') : '';
    assert.doesNotMatch(deltaContent, /STALE_EXECUTION_DELTA_MARKER/);
    assert.ok(!fs.existsSync(path.join(projectRoot, 'CLAUDE.md')), 'a prompt made CLAUDE.md');
  });

  test('the installed PostToolUse hook puts the rules in CLAUDE.md after the first written file (D242)', () => {
    const file = path.join(projectRoot, 'app.js');
    fs.writeFileSync(file, 'x\n');
    const written = spawnSync(process.execPath, [path.join(installed.installPath, 'scripts', 'adapters', 'claude', 'post-tool-use.js')], {
      cwd: projectRoot, env: { ...env, CLAUDE_PROJECT_DIR: projectRoot }, encoding: 'utf8', timeout: 60000, windowsHide: true,
      input: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 'installed-write', cwd: projectRoot, tool_name: 'Write', tool_input: { file_path: file, content: 'x\n' }, tool_response: { success: true } }),
    });
    assert.strictEqual(written.status, 0, written.stderr);
    assert.ok(fs.readFileSync(path.join(projectRoot, 'CLAUDE.md'), 'utf8').includes(MARKER_START));
  });

  test('installed Claude execution leaves built-in auto-memory MEMORY.md untouched (D207)', () => {
    const content = fs.readFileSync(builtInMemoryPath, 'utf8');
    assert.strictEqual(content, '- [Topic](topic.md) — a note Claude keeps\n');
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  // A Codex or Claude child process can still hold the folder for a moment on Windows (EBUSY).
  fs.rmSync(testRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
