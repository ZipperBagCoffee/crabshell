'use strict';
// The rules the model is given (D120 T3; updated for D207 single-source rules-text.js).
// Verifies:
//   - UserPromptSubmit (inject-rules.js) injects per-turn state only, NOT behavioral rule copies;
//   - the principles order in RULES (Be Logical, Common Sense, Take Pride, Depth);
//   - retired wording stays out of RULES and the verifying skill;
//   - Simple Communication stays short (<= 1,200 chars) and RULES stays under budget.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');

const report = h.createReporter('rule-wording');
const { RULES } = require('./core/rules-text');
const { SUBAGENT_CHECKLIST } = require('./shared-context');
const verifyingSkill = fs.readFileSync(path.join(__dirname, '..', 'skills', 'verifying', 'SKILL.md'), 'utf8');

const lines = text => text.split('\n');
const lineStarting = (text, label) => lines(text).find(line => line.startsWith(label)) || '';
const consecutive = (text, labels) => {
  const all = lines(text);
  const at = all.findIndex(line => line.startsWith(labels[0]));
  return at >= 0 && labels.every((label, offset) => (all[at + offset] || '').startsWith(label));
};

{
  // D207 AC1: UserPromptSubmit emits per-turn anchors/state without behavioral rule copies.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rule-wording-hook-'));
  try {
    fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
    const hookErrors = [];
    const outputs = ['이거 됐나?', '이 버그 고쳐줘'].map((prompt, turn) => {
      const r = spawnSync(process.execPath, [path.join(__dirname, 'inject-rules.js')], { cwd: dir, encoding: 'utf8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CRABSHELL_BACKGROUND: '', HOOK_DATA: '' },
        input: JSON.stringify({ cwd: dir, session_id: 'wording-test', prompt_id: `turn-${turn}`, hook_event_name: 'UserPromptSubmit', prompt }) });
      if (r.error || r.status !== 0) hookErrors.push(String(r.error || r.stderr || 'exit ' + r.status));
      try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return ''; }
    });
    const noCopies = outputs.every(ctx =>
      ctx.includes('## Project Root Anchor') &&
      !ctx.includes('## Rules Quick-Check') &&
      !ctx.includes('## Crabshell Turn Contract') &&
      !ctx.includes('## CRITICAL RULES'));
    report.check('W1 UserPromptSubmit emits anchors without repeating behavioral rules on question and execution turns',
      hookErrors.length === 0 && noCopies,
      hookErrors.join('; '));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

report.check('W2 the principles run Be Logical, Common Sense, Take Pride, Depth on consecutive lines',
  consecutive(RULES, ['- **Be Logical**:', '- **Common Sense**:', '- **Take Pride**:', '- **Depth**:']));
report.check('W3 SUBAGENT_CHECKLIST is derived from RULES without parent-only lines',
  SUBAGENT_CHECKLIST.includes('## Worker Rules') &&
  !SUBAGENT_CHECKLIST.includes('Simple Communication') &&
  !SUBAGENT_CHECKLIST.includes('Before every answer'));

{
  const retired = [
    ['rules', RULES, /P\/O\/G check/],
    ['rules', RULES, /Search internet if unsure/],
    ['rules', RULES, /record after doing/],
    ['rules', RULES, /### UNDERSTANDING-FIRST/],
    ['rules', RULES, /reopen the earlier fix/],
    ['Common Sense', lineStarting(RULES, '- **Common Sense**:'), /purpose/i],
    ['verifying skill', verifyingSkill, /Run the full set before a release/],
  ];
  const back = retired.filter(([, text, pattern]) => pattern.test(text)).map(([where, , pattern]) => `${where}: ${pattern}`);
  report.check('W4 retired wording stays out of the rules and the verifying skill', back.length === 0, back.join('; '));
}

{
  const line = lineStarting(RULES, '- **Simple Communication**:');
  report.check('W5 Simple Communication stays short (at most 1,200 characters)', line.length > 0 && line.length <= 1200, String(line.length));
}

{
  // H027: the D207 limit (9,000) forced cuts that dropped the answer checks' meaning; restored wording needs more room.
  report.check('W6 the rules block stays compact (<= 9,800 characters, below D207 baseline 11,702)', RULES.length <= 9800, String(RULES.length));
}

report.finish();
