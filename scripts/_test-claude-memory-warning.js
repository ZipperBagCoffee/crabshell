'use strict';

// D192: SessionStart annotates an existing Claude auto memory MEMORY.md and never creates one;
// a block that is exactly an earlier Crabshell text is replaced, any other block is left alone.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  LEGACY_MEMORY_MD_WARNINGS,
  MEMORY_MD_WARNING,
  ensureClaudeMemoryWarning,
} = require('./core/execution-lifecycle');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-memory-warning-'));
try {
  const configDir = path.join(root, 'claude-config');
  const projectDir = path.join(root, 'project one');
  const memoryPath = path.join(configDir, 'projects', projectDir.replace(/[^a-zA-Z0-9-]/g, '-'), 'memory', 'MEMORY.md');
  const run = () => ensureClaudeMemoryWarning(projectDir, { claudeConfigDir: configDir });
  const put = text => { fs.mkdirSync(path.dirname(memoryPath), { recursive: true }); fs.writeFileSync(memoryPath, text); };
  const read = () => fs.readFileSync(memoryPath, 'utf8');
  const legacy = LEGACY_MEMORY_MD_WARNINGS[0];
  const userLines = '- [Topic](topic.md) — a note the user keeps\n';

  test('no MEMORY.md: nothing is created', () => {
    const result = run();
    assert.strictEqual(result.changed, false);
    assert.strictEqual(result.memoryPath, null);
    assert.strictEqual(fs.existsSync(path.join(configDir, 'projects')), false);
  });

  test('MEMORY.md without the block: the block goes on top, the rest stays', () => {
    put(userLines);
    assert.strictEqual(run().changed, true);
    assert.strictEqual(read(), `${MEMORY_MD_WARNING}\n\n${userLines}`);
  });

  test('the current block: the file is not rewritten', () => {
    const before = read();
    assert.strictEqual(run().changed, false);
    assert.strictEqual(read(), before);
  });

  test('an earlier Crabshell block: replaced, every other byte kept', () => {
    put(`${legacy}\n\n${userLines}`);
    assert.strictEqual(run().changed, true);
    assert.strictEqual(read(), `${MEMORY_MD_WARNING}\n\n${userLines}`);
  });

  test('an earlier block with CRLF line endings: replaced in CRLF', () => {
    const crlf = s => s.split('\n').join('\r\n');
    put(crlf(`${legacy}\n\n${userLines}`));
    assert.strictEqual(run().changed, true);
    assert.strictEqual(read(), crlf(`${MEMORY_MD_WARNING}\n\n${userLines}`));
  });

  test('an earlier block followed directly by a user line: the user line stays', () => {
    put(`${legacy}\n- my own line under the block\n`);
    run();
    assert.strictEqual(read(), `${MEMORY_MD_WARNING}\n- my own line under the block\n`);
  });

  test('a block the user edited: left as it is', () => {
    const edited = legacy.replace('Do NOT confuse', 'Never confuse');
    put(`${edited}\n${userLines}`);
    assert.strictEqual(run().changed, false);
    assert.strictEqual(read(), `${edited}\n${userLines}`);
  });

  test('no temporary file is left beside MEMORY.md', () => {
    const left = fs.readdirSync(path.dirname(memoryPath)).filter(name => name.endsWith('.tmp'));
    assert.deepStrictEqual(left, []);
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
