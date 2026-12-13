'use strict';
// D207: DELEGATION_REMINDER / shouldInjectDelegationReminder were removed from
// per-turn UserPromptSubmit injection; parallel/delegation policy lives once in
// scripts/core/rules-text.js with no fixed worker counts or pairings.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

process.env.CLAUDE_PROJECT_DIR = process.env.CLAUDE_PROJECT_DIR || process.cwd();

const injectRules = require(path.join(__dirname, 'inject-rules.js'));
const { RULES } = require(path.join(__dirname, 'core', 'rules-text.js'));
const { SUBAGENT_CHECKLIST } = require('./shared-context');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (e) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${e.message}`);
    failed++;
  }
}

console.log('\n=== parallel-reminder retirement tests ===\n');

test('shouldInjectDelegationReminder and DELEGATION_REMINDER are removed from inject-rules exports', () => {
  assert.strictEqual(injectRules.shouldInjectDelegationReminder, undefined);
  assert.strictEqual(injectRules.DELEGATION_REMINDER, undefined);
});

test('UserPromptSubmit does not inject a Parallel Work Check reminder on parallel-keyword prompts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parallel-reminder-hook-'));
  try {
    fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
    const r = spawnSync(process.execPath, [path.join(__dirname, 'inject-rules.js')], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CRABSHELL_BACKGROUND: '', HOOK_DATA: '' },
      input: JSON.stringify({
        cwd: dir,
        session_id: 'parallel-reminder-test',
        prompt_id: 'turn-0',
        hook_event_name: 'UserPromptSubmit',
        prompt: 'Fix these two files in parallel with an agent.',
      }),
    });
    assert.strictEqual(r.status, 0, String(r.error || r.stderr));
    const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(!ctx.includes('Parallel Work Check'), 'Parallel Work Check must not be injected per turn');
    assert.ok(ctx.includes('Project Root Anchor'), 'environment anchor stays');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RULES carries parallel-work guidance with no count-driven default', () => {
  for (const context of [RULES, SUBAGENT_CHECKLIST]) {
    assert.match(context, /^- \*\*Speed and batching\*\*:[^\n]*\bparallel\b/im);
    assert.match(context, /^- \*\*Depth\*\*:/m, 'field guidance reaches parent and workers');
  }
  assert.ok(!/multiple WAs|1:1|single-file/i.test(RULES), 'RULES must not contain fixed-count delegation policy');
});

console.log(`\n${passed + failed} tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
