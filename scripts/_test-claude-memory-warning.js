'use strict';

// D207 AC3: execution-lifecycle no longer creates or writes to Claude Code's
// built-in auto memory MEMORY.md.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lifecycle = require('./core/execution-lifecycle');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-no-memory-warning-'));
try {
  const configDir = path.join(root, 'claude-config');
  const projectDir = path.join(root, 'project one');
  fs.mkdirSync(projectDir, { recursive: true });
  const memoryPath = path.join(configDir, 'projects', projectDir.replace(/[^a-zA-Z0-9-]/g, '-'), 'memory', 'MEMORY.md');

  test('AC3: execution-lifecycle exports no MEMORY_MD_WARNING or ensureClaudeMemoryWarning', () => {
    assert.strictEqual(lifecycle.MEMORY_MD_WARNING, undefined);
    assert.strictEqual(lifecycle.ensureClaudeMemoryWarning, undefined);
  });

  test('AC3: runExecutionLifecycle leaves existing Claude auto memory MEMORY.md untouched', () => {
    fs.mkdirSync(path.dirname(memoryPath), { recursive: true });
    const original = '- [Topic](topic.md) — untouched note\n';
    fs.writeFileSync(memoryPath, original);
    const saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = configDir;
    try {
      const res = lifecycle.runExecutionLifecycle(projectDir, { session_id: 'ac3-session' }, { host: 'claude', pluginDataDir: path.join(root, 'pdata') });
      assert.strictEqual(res.ran, true);
      assert.strictEqual(fs.readFileSync(memoryPath, 'utf8'), original);
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
    }
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
