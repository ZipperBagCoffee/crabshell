'use strict';

// Tests for scripts/clean-claude.js and skills/clean-claude/SKILL.md (D207 AC6, AC7).
// Uses temporary CLAUDE_CONFIG_DIR inside os.tmpdir(); never touches real home folder.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { requiredDenyRules } = require('./clean-claude');

const SCRIPT = path.join(__dirname, 'clean-claude.js');
const SKILL_FILE = path.join(__dirname, '..', 'skills', 'clean-claude', 'SKILL.md');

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

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-clean-claude-'));
try {
  test('AC6: SKILL.md declares disable-model-invocation: true', () => {
    const text = fs.readFileSync(SKILL_FILE, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    assert.ok(fm, 'missing frontmatter');
    assert.match(fm[1], /^disable-model-invocation:\s*true\s*$/m);
  });

  test('Stage 1 (--list): reads CLAUDE.md and rules/*.md without modifying anything', () => {
    const cfg = path.join(tempRoot, 'list-cfg');
    fs.mkdirSync(path.join(cfg, 'rules'), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), '# Global\nKeep this line\n');
    fs.writeFileSync(path.join(cfg, 'rules', 'lang.md'), 'Reply in Korean.\n');
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));

    const res = runScript(['--list'], cfg);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('Keep this line'));
    assert.ok(res.stdout.includes('Reply in Korean.'));
    assert.strictEqual(fs.existsSync(path.join(cfg, 'crabshell-backup')), false);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'settings.json.bak')), false);
  });

  test('AC6: --apply backs up originals, writes cleaned CLAUDE.md/rules, saves settings.json.bak, merges settings preserving other keys, leaves auto memory untouched', () => {
    const cfg = path.join(tempRoot, 'apply-cfg');
    fs.mkdirSync(path.join(cfg, 'rules'), { recursive: true });
    fs.mkdirSync(path.join(cfg, 'projects', 'projA', 'memory'), { recursive: true });
    const origClaude = '# Original Global\n<!-- user complaint quote -->\nKeep: Korean replies\n';
    const origRule = '# Old Rule\nRemove noise\n';
    const origSettings = {
      theme: 'dark',
      advisorModel: 'fable',
      permissions: { allow: ['Bash(git status)'], deny: ['Read(~/.secret)'] },
    };
    fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), origClaude);
    fs.writeFileSync(path.join(cfg, 'rules', 'custom.md'), origRule);
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify(origSettings, null, 2));
    fs.writeFileSync(path.join(cfg, 'projects', 'projA', 'memory', 'note.md'), 'auto memory untouched\n');

    const cleanedClaudePath = path.join(tempRoot, 'cleaned-claude.md');
    const cleanedRulePath = path.join(tempRoot, 'cleaned-rule.md');
    fs.writeFileSync(cleanedClaudePath, '# Global\nKeep: Korean replies\n');
    fs.writeFileSync(cleanedRulePath, '# Clean Rule\n');

    const res = runScript(['--apply', cleanedClaudePath, '--rule', `custom.md=${cleanedRulePath}`], cfg);
    assert.strictEqual(res.status, 0, res.stderr);

    // Cleaned files written
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'CLAUDE.md'), 'utf8'), '# Global\nKeep: Korean replies\n');
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'rules', 'custom.md'), 'utf8'), '# Clean Rule\n');

    // Originals backed up under crabshell-backup/<timestamp>/ (including settings.json)
    const backupRoot = path.join(cfg, 'crabshell-backup');
    const stamps = fs.readdirSync(backupRoot).sort();
    assert.strictEqual(stamps.length, 1);
    const bdir = path.join(backupRoot, stamps[0]);
    assert.strictEqual(fs.readFileSync(path.join(bdir, 'CLAUDE.md'), 'utf8'), origClaude);
    assert.strictEqual(fs.readFileSync(path.join(bdir, 'rules', 'custom.md'), 'utf8'), origRule);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(bdir, 'settings.json'), 'utf8')), origSettings);

    // settings.json.bak matches original settings.json
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json.bak'), 'utf8')), origSettings);

    // settings.json merged with existing keys preserved; CLAUDE_CONFIG_DIR uses // absolute form
    const merged = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
    assert.strictEqual(merged.theme, 'dark');
    assert.strictEqual(merged.advisorModel, 'fable');
    assert.strictEqual(merged.autoMemoryEnabled, false);
    assert.deepStrictEqual(merged.permissions.allow, ['Bash(git status)']);
    const expectedDeny = requiredDenyRules(cfg, { CLAUDE_CONFIG_DIR: cfg });
    assert.ok(expectedDeny.every(rule => rule.startsWith('Edit(//')), `expected // absolute deny rules: ${JSON.stringify(expectedDeny)}`);
    assert.deepStrictEqual(merged.permissions.deny, ['Read(~/.secret)', ...expectedDeny]);
    const defaultDeny = requiredDenyRules(cfg, {});
    assert.deepStrictEqual(defaultDeny, ['Edit(~/.claude/CLAUDE.md)', 'Edit(~/.claude/rules/**)']);

    // Auto memory untouched
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'projects', 'projA', 'memory', 'note.md'), 'utf8'), 'auto memory untouched\n');

    // AC7 & D209_T002 F5: running a second time keeps both timestamped backups with original settings in the first,
    // never overwrites settings.json.bak, and does not duplicate deny entries
    const second = runScript(['--apply', cleanedClaudePath], cfg);
    assert.strictEqual(second.status, 0, second.stderr);
    const stampsAfter = fs.readdirSync(backupRoot).sort();
    assert.strictEqual(stampsAfter.length, 2, `expected 2 backup folders, got ${JSON.stringify(stampsAfter)}`);
    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(path.join(backupRoot, stampsAfter[0], 'settings.json'), 'utf8')),
      origSettings,
      'first timestamped backup must retain original settings.json'
    );
    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(path.join(backupRoot, stampsAfter[1], 'settings.json'), 'utf8')),
      merged,
      'second timestamped backup must capture pre-second-run settings.json'
    );
    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json.bak'), 'utf8')),
      origSettings,
      'settings.json.bak must not be overwritten on second run'
    );
    const merged2 = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
    assert.deepStrictEqual(merged2.permissions.deny, ['Read(~/.secret)', ...expectedDeny]);
  });

  test('AC7: missing settings.json writes nothing and exits non-zero with reason', () => {
    const cfg = path.join(tempRoot, 'missing-settings');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), 'original\n');
    const cleaned = path.join(tempRoot, 'c1.md');
    fs.writeFileSync(cleaned, 'new\n');

    const res = runScript(['--apply', cleaned], cfg);
    assert.notStrictEqual(res.status, 0);
    assert.match(res.stderr, /settings\.json not found/i);
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'CLAUDE.md'), 'utf8'), 'original\n');
    assert.strictEqual(fs.existsSync(path.join(cfg, 'crabshell-backup')), false);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'settings.json')), false);
  });

  test('AC7: corrupt JSON in settings.json writes nothing and exits non-zero with reason', () => {
    const cfg = path.join(tempRoot, 'corrupt-settings');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), 'original\n');
    fs.writeFileSync(path.join(cfg, 'settings.json'), '{ broken json');
    const cleaned = path.join(tempRoot, 'c2.md');
    fs.writeFileSync(cleaned, 'new\n');

    const res = runScript(['--apply', cleaned], cfg);
    assert.notStrictEqual(res.status, 0);
    assert.match(res.stderr, /Invalid JSON/i);
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'CLAUDE.md'), 'utf8'), 'original\n');
    assert.strictEqual(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'), '{ broken json');
    assert.strictEqual(fs.existsSync(path.join(cfg, 'settings.json.bak')), false);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'crabshell-backup')), false);
  });

  test('D209_T002 F5: --apply without a value exits 1 with an error message and writes nothing', () => {
    const cfg = path.join(tempRoot, 'no-value-apply');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ theme: 'dark' }));

    const r1 = runScript(['--apply'], cfg);
    assert.strictEqual(r1.status, 1, `expected exit 1, got ${r1.status}`);
    assert.match(r1.stderr, /--apply requires/i);

    const r2 = runScript(['--apply='], cfg);
    assert.strictEqual(r2.status, 1, `expected exit 1 for --apply=, got ${r2.status}`);
    assert.match(r2.stderr, /--apply requires/i);

    const r3 = runScript(['--apply', '--settings-only'], cfg);
    assert.strictEqual(r3.status, 1, `expected exit 1 when --apply has flag next, got ${r3.status}`);
    assert.match(r3.stderr, /--apply requires/i);
    assert.strictEqual(fs.existsSync(path.join(cfg, 'crabshell-backup')), false);
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
