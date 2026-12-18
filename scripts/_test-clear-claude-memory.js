'use strict';

// Tests for scripts/clear-claude-memory.js and skills/clear-claude-memory/SKILL.md (D207 AC9, AC10).
// Uses temporary CLAUDE_CONFIG_DIR inside os.tmpdir(); never touches real home folder.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'clear-claude-memory.js');
const SKILL_FILE = path.join(__dirname, '..', 'skills', 'clear-claude-memory', 'SKILL.md');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL: ${name}: ${error.message}`);
  }
}

function runScript(args, configDir) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
  });
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-clear-memory-'));
try {
  test('AC9: SKILL.md declares disable-model-invocation: true', () => {
    const text = fs.readFileSync(SKILL_FILE, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    assert.ok(fm, 'missing frontmatter');
    assert.match(fm[1], /^disable-model-invocation:\s*true\s*$/m);
  });

  test('AC9 & AC10: Stage 1 lists without moving; Stage 2 moves only projects/*/memory/ to backup and leaves siblings & <config>/memory/ intact; second run prints 없음 and exits 0', () => {
    const cfg = path.join(tempRoot, 'cfg-main');
    fs.mkdirSync(path.join(cfg, 'projects', 'a', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(cfg, 'projects', 'b', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(cfg, 'memory'), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'projects', 'a', 'memory', 'x.md'), 'memory a\n');
    fs.writeFileSync(path.join(cfg, 'projects', 'a', 's.jsonl'), '{"session":1}\n');
    fs.writeFileSync(path.join(cfg, 'projects', 'b', 'memory', 'y.md'), 'memory b\n');
    fs.writeFileSync(path.join(cfg, 'memory', 'old.md'), 'legacy memory-keeper\n');

    // Stage 1: list only
    const stage1 = runScript([], cfg);
    assert.strictEqual(stage1.status, 0, stage1.stderr);
    assert.ok(stage1.stdout.includes(path.join(cfg, 'projects', 'a', 'memory').replace(/\\/g, '/')));
    assert.ok(stage1.stdout.includes(path.join(cfg, 'projects', 'b', 'memory').replace(/\\/g, '/')));
    assert.strictEqual(fs.existsSync(path.join(cfg, 'projects', 'a', 'memory', 'x.md')), true);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'projects', 'b', 'memory', 'y.md')), true);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'crabshell-backup')), false);

    // Stage 2: confirm move
    const stage2 = runScript(['확인'], cfg);
    assert.strictEqual(stage2.status, 0, stage2.stderr);

    // Moved out of projects/*/memory
    assert.strictEqual(fs.existsSync(path.join(cfg, 'projects', 'a', 'memory')), false);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'projects', 'b', 'memory')), false);

    // Preserved in crabshell-backup/<timestamp>/memory/<projectFolder>/
    const stamps = fs.readdirSync(path.join(cfg, 'crabshell-backup'));
    assert.strictEqual(stamps.length, 1);
    const bmem = path.join(cfg, 'crabshell-backup', stamps[0], 'memory');
    assert.strictEqual(fs.readFileSync(path.join(bmem, 'a', 'x.md'), 'utf8'), 'memory a\n');
    assert.strictEqual(fs.readFileSync(path.join(bmem, 'b', 'y.md'), 'utf8'), 'memory b\n');

    // Siblings and <config>/memory/ untouched
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'projects', 'a', 's.jsonl'), 'utf8'), '{"session":1}\n');
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'memory', 'old.md'), 'utf8'), 'legacy memory-keeper\n');

    // AC10: second run prints 없음 and exits 0 without creating another backup
    const second = runScript(['확인'], cfg);
    assert.strictEqual(second.status, 0, second.stderr);
    assert.ok(second.stdout.includes('없음'), second.stdout);
    assert.strictEqual(fs.readdirSync(path.join(cfg, 'crabshell-backup')).length, 1);
  });

  test('AC10: empty config dir with no memory folders prints 없음 and exits 0', () => {
    const cfg = path.join(tempRoot, 'cfg-empty');
    fs.mkdirSync(cfg, { recursive: true });
    const res = runScript([], cfg);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('없음'), res.stdout);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'crabshell-backup')), false);
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
