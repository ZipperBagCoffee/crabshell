// Comprehensive log-guard.js test — Integration lens (WA3)
'use strict';

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const scriptPath = path.join(__dirname, 'log-guard.js');
const nodePath = process.execPath;
const projectDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'crabshell-log-guard-'));
for (const dir of ['ticket', 'discussion', 'plan', 'memory']) {
  fs.mkdirSync(path.join(projectDir, '.crabshell', dir), { recursive: true });
}

// --- Unit test imports (direct function testing) ---
const {
  detectStatusChanges,
  detectStatusChangesWrite,
  isExemptTransition,
  findDocumentFile,
  validatePendingSections,
  evaluateLogGuard,
  ALL_STATUSES,
  TERMINAL_STATUSES,
  INDEX_PATTERN,
} = require('./log-guard');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL: ${name} — ${e.message}`);
    failed++;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label || ''} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// --- Integration test helper ---

function runScript(hookData) {
  const json = JSON.stringify(hookData);
  try {
    const result = execSync(
      `"${nodePath}" "${scriptPath}"`,
      {
        input: json,
        // Relative paths in the payload resolve inside the temporary project, never the
        // repository's own tickets (D143_T006: the guard read the real INDEX.md).
        cwd: projectDir,
        env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
        timeout: 5000,
        encoding: 'utf8'
      }
    );
    return { exitCode: 0, stdout: result };
  } catch (e) {
    return { exitCode: e.status, stdout: e.stdout || '' };
  }
}

// --- Temp file helpers for integration tests ---

const tmpTicketDir = path.join(projectDir, '.crabshell', 'ticket');
const tmpDiscDir = path.join(projectDir, '.crabshell', 'discussion');
const tmpDocFile = path.join(tmpTicketDir, 'P999_T001-test-doc.md');
const tmpDiscFile = path.join(tmpDiscDir, 'D999-test-discussion.md');
const UNFINISHED_EXEC = '## Execution Results\n(placeholder — parent writes implementation evidence here)\n\n';
const UNFINISHED_FINAL = '## Final Verification\n(placeholder — parent writes the final evaluation here)\n### Correctness\n### Coherence\n\n';

// Save originals for restore
function createTempDoc(logContent, sections = '') {
  const content = `# P999_T001 - Test Document

## Intent
Test document for log-guard tests.

${sections}## Log

${logContent}`;
  fs.writeFileSync(tmpDocFile, content, 'utf8');
}

function cleanupTempDoc() {
  try { fs.unlinkSync(tmpDocFile); } catch {}
}

function cleanupTempDisc() {
  try { fs.unlinkSync(tmpDiscFile); } catch {}
}

// ============================================================
// UNIT TESTS: detectStatusChanges
// ============================================================

test('detectStatusChanges: single status change detected', () => {
  const old = '| P001_T001 | Title | todo | 2026-03-15 | P001 |';
  const nw = '| P001_T001 | Title | done | 2026-03-15 | P001 |';
  const result = detectStatusChanges(old, nw);
  assertEqual(result.length, 1, 'count');
  assertEqual(result[0].fromStatus, 'todo', 'from');
  assertEqual(result[0].toStatus, 'done', 'to');
  assertEqual(result[0].docId, 'P001_T001', 'docId');
});

test('detectStatusChanges: in-progress→verified detected', () => {
  const old = '| P073_T002 | Some work | in-progress | 2026-03-29 | P073 |';
  const nw = '| P073_T002 | Some work | verified | 2026-03-29 | P073 |';
  const result = detectStatusChanges(old, nw);
  assertEqual(result.length, 1, 'count');
  assertEqual(result[0].toStatus, 'verified', 'to');
});

test('EC-6: Non-status edit (title change) → no change detected', () => {
  const old = '| P001_T001 | Old Title | done | 2026-03-15 | P001 |';
  const nw = '| P001_T001 | New Title | done | 2026-03-15 | P001 |';
  const result = detectStatusChanges(old, nw);
  assertEqual(result.length, 0, 'should be empty');
});

test('EC-9: New row addition → no change detected', () => {
  const old = '| P001_T001 | Title | done | 2026-03-15 | P001 |';
  const nw = '| P001_T001 | Title | done | 2026-03-15 | P001 |\n| P001_T002 | New ticket | todo | 2026-03-16 | P001 |';
  const result = detectStatusChanges(old, nw);
  assertEqual(result.length, 0, 'should be empty — no existing row changed status');
});

test('detectStatusChanges: null inputs → empty array', () => {
  assertEqual(detectStatusChanges(null, null).length, 0, 'null,null');
  assertEqual(detectStatusChanges('', '').length, 0, 'empty,empty');
});

test('detectStatusChanges: multi-row with one status change', () => {
  const old = '| P001_T001 | Title A | done | 2026 | P001 |\n| P001_T002 | Title B | todo | 2026 | P001 |';
  const nw = '| P001_T001 | Title A | done | 2026 | P001 |\n| P001_T002 | Title B | in-progress | 2026 | P001 |';
  const result = detectStatusChanges(old, nw);
  assertEqual(result.length, 1, 'count');
  assertEqual(result[0].docId, 'P001_T002', 'docId');
  assertEqual(result[0].fromStatus, 'todo', 'from');
  assertEqual(result[0].toStatus, 'in-progress', 'to');
});

test('detectStatusChanges: batch edit with 2 status changes', () => {
  const old = '| P001_T001 | A | todo | 2026 | P001 |\n| P001_T002 | B | in-progress | 2026 | P001 |';
  const nw = '| P001_T001 | A | in-progress | 2026 | P001 |\n| P001_T002 | B | done | 2026 | P001 |';
  const result = detectStatusChanges(old, nw);
  assertEqual(result.length, 2, 'count');
});

// ============================================================
// UNIT TESTS: isExemptTransition
// ============================================================

test('Exempt: todo→in-progress', () => {
  assert(isExemptTransition('todo', 'in-progress'), 'should be exempt');
});

test('Exempt: draft→approved', () => {
  assert(isExemptTransition('draft', 'approved'), 'should be exempt');
});

test('Exempt: blocked→in-progress', () => {
  assert(isExemptTransition('blocked', 'in-progress'), 'should be exempt');
});

test('Exempt: any→abandoned', () => {
  assert(isExemptTransition('todo', 'abandoned'), 'should be exempt');
  assert(isExemptTransition('in-progress', 'abandoned'), 'should be exempt');
  assert(isExemptTransition('done', 'abandoned'), 'should be exempt');
});

test('Not exempt: in-progress→done', () => {
  assert(!isExemptTransition('in-progress', 'done'), 'should NOT be exempt');
});

test('Not exempt: done→verified', () => {
  assert(!isExemptTransition('done', 'verified'), 'should NOT be exempt');
});

test('Not exempt: open→concluded', () => {
  assert(!isExemptTransition('open', 'concluded'), 'should NOT be exempt');
});

// ============================================================
// INTEGRATION TESTS: full script execution
// ============================================================

test('Integration: Edit on non-INDEX.md file → allow', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: { file_path: '.crabshell/ticket/P001_T001-test.md', old_string: 'old', new_string: 'new' }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('Integration: Edit on INDEX.md outside .crabshell/ → allow', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: { file_path: 'docs/INDEX.md', old_string: 'old', new_string: 'new' }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('EC-6 Integration: non-status edit on INDEX.md → allow', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: {
      file_path: '.crabshell/ticket/INDEX.md',
      old_string: '| P001_T001 | Old Title | done | 2026-03-15 | P001 |',
      new_string: '| P001_T001 | New Title | done | 2026-03-15 | P001 |'
    }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('EC-9 Integration: new row addition → allow', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: {
      file_path: '.crabshell/ticket/INDEX.md',
      old_string: '| P075_T002 | Multi-agent analytical lenses in SKILL.md | todo | 2026-03-29 | P075 |',
      new_string: '| P075_T002 | Multi-agent analytical lenses in SKILL.md | todo | 2026-03-29 | P075 |\n| P076_T001 | New ticket | todo | 2026-03-29 | P076 |'
    }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('EC-1/Exempt Integration: todo→in-progress → allow (even without log)', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: {
      file_path: '.crabshell/ticket/INDEX.md',
      old_string: '| P075_T002 | Multi-agent analytical lenses in SKILL.md | todo | 2026-03-29 | P075 |',
      new_string: '| P075_T002 | Multi-agent analytical lenses in SKILL.md | in-progress | 2026-03-29 | P075 |'
    }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('Exempt Integration: any→abandoned → allow', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: {
      file_path: '.crabshell/ticket/INDEX.md',
      old_string: '| P075_T002 | Multi-agent analytical lenses in SKILL.md | todo | 2026-03-29 | P075 |',
      new_string: '| P075_T002 | Multi-agent analytical lenses in SKILL.md | abandoned | 2026-03-29 | P075 |'
    }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('Terminal transition: in-progress→done WITH substantive log → allow', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.

---
### [2026-03-29 11:00] Implementation Complete
Implemented all acceptance criteria. Feature X works with full test coverage passing.
`);
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode');
  } finally {
    cleanupTempDoc();
  }
});

// Contract change (D119 cycle 8): the work-log length rule was removed — results
// live in the result sections, and the log may hold only its Created entry.
test('Terminal transition: in-progress→done with only a Created log entry → allow', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.
`);
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode');
  } finally {
    cleanupTempDoc();
  }
});

test('Terminal transition: done→verified while Final Verification is still template → BLOCK', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.
`, UNFINISHED_FINAL);
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | verified | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 2, 'exitCode');
    assert(r.stdout.includes('Final Verification'), 'reason names the section');
  } finally {
    cleanupTempDoc();
  }
});

for (const [result, expected] of [
  ['ran → did not pass', 2],
  ['passed before, failed now', 2],
  ['ran → pass → failed now', 2],
  ['ran → ok → pass  ', 0],
  ['pass', 2], // D236: a verdict alone does not say what was done and seen
  ['12/12 → pass', 2],
  ['→ → pass', 2],
  ['loaded the page five times → usable after 1.2 s, limit 2 s → pass', 0],
  ['ran → ok → pass\nAC1: reopened it → blank → fail: not saved', 2],
  ['ran → ok → pass\n  → reopened it → fail', 2],
  ['ran → ok → pass\nAC1: could not reopen → left: why: no device; next: reopen on a phone', 2],
  ['ran → blank → fail\nAC1: pass', 2],
  ['ran → blank → fail\nAC1: fixed, ran again → text shown → pass', 0],
  ['ran → ok → pass\nAC1: pass', 2], // the current pass brings its own evidence
  ['12 → 12 → pass', 2], // no action
  ['counted the rows → 12 → pass', 0],
  ['ran → ok → pass\nAC1 screenshot: shot.png\nThe other suite had failed 0 of 12', 0],
  ['ran → ok → pass\nAC2: opened after AC1 → blank → fail', 0],
  ['ran → ok → pass\nNote on AC1: the first try → fail', 0],
  ['ran → ok → pass\nAC1 → Left menu opened', 0],
  ['ran → ok → pass\nAC1: paid with a refused card → Failed payment warning appeared', 0],
  ['paid with a refused card → Failed payment warning appeared → pass', 0],
  ['tapped the icon → Left menu opened → pass', 0],
  ['ran → ok → pass\nAC1foo: ran → blank → fail', 0],
  ['\nAC1foo: ran → ok → pass', 2],
  ['ran\n  → ok\n  → pass', 0],
  // What was seen may open with left or failed; with detail before the final pass it is no verdict.
  ['measured the button → left: 16px, top: 24px → pass', 0],
  ['ran the suite → failed: 0, passed: 12 → pass', 0],
  ['ran → ok → pass\nAC1: measured the button → left: 16px, top: 24px → pass', 0],
  ['ran → blank → fail → pass', 2],
  ['ran → blank → failed. → pass', 2],
  ['ran → blank → left → pass', 2],
  ['ran → ok → pass\nAC1: reopened → fail - not saved', 2],
  ['ran → ok → pass\nAC1: reopened → fail — not saved', 2],
  ['ran → ok → pass\nAC1: reopened → fail (not saved)', 2],
  ['ran → ok → pass\nAC1: could not reopen → left — why: no device; next: reopen on a phone', 2],
  ['ran → ok → pass\nAC1: could not reopen → left → D001_T001', 2],
  ['ran → ok → pass\n  fail: not saved after a restart', 2],
  ['ran → ok → pass\n  - left: why: no device; next: reopen on a phone', 2],
  ['ran → ok → pass\n  Left menu opened too', 0],
  ['ran → ok → pass\n  Failed payment warning appeared too', 0],
  ['ran → ok → pass\nAC1: opened it → left-aligned text, fail-open hook', 0],
]) {
  test('D232 done → verified checks the final verdict in AC1: ' + result, () => {
    createTempDoc('### [2026-03-29 10:00] Created\nCreated ticket.\n### [2026-03-29 11:00] Checked\nRan test.\n',
      '## Acceptance Criteria\n- [ ] AC1: test\n\n## Execution Results\nran\n\n## Verification Results\nAC1: ' + result +
      '\n\n## Reader Check\nnot confirmed\n\n## Intent Fidelity\n| Item | Result | Deviation | Evidence | Reason |\n|---|---|---|---|---|\n| IA-1 | built | none | test | ok |\n\n## Final Verification\n### Correctness\nok\n\n');
    try {
      const r = runScript({ tool_name: 'Edit', tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | verified | 2026-03-29 | P999 |',
      } });
      assertEqual(r.exitCode, expected, r.stdout);
      if (expected === 2) assert(r.stdout.includes('AC1'), 'reason names the criterion');
    } finally {
      cleanupTempDoc();
    }
  });
}

// D237: a departed row is approved only by "approved by user: <what>, <date>" at the start of its
// last cell or after ";"; partial handoffs are unchanged.
for (const [deviation, cell, expected, result = 'built'] of [
  ['departed', 'user: rejected, 2026-12-22', 2],
  ['departed', 'user: approval on hold, 2026-12-22', 2],
  ['departed', 'user: agreed, 2026-12-22', 2],
  ['departed', 'not approved by user: drop the export, 2026-12-22', 2],
  ['departed', 'agent reports approved by user: drop the export, 2026-12-22', 2],
  ['departed', 'why: no host; next: run it; not approved by user: drop it, 2026-12-22', 2],
  ['departed', 'approved by user: drop the export', 2],
  ['departed', 'approved by user: , 2026-12-22', 2],
  ['departed', 'approved by user: waiting; asked, 2026-12-22', 2],
  ['departed', 'approved by user: drop the export, 2026-12-22', 0],
  ['departed', 'why: no host; next: run it; approved by user: drop the export, 2026-12-22', 0],
  ['partial', 'user: later, 2026-12-22', 0],
  ['partial', 'why: no host; next: run it', 0],
  // The Deviation cell counts when it opens with the word; another column's mention does not.
  ['departed (simpler)', 'user: rejected, 2026-12-22', 2],
  ['**departed**', 'user: rejected, 2026-12-22', 2],
  ['departed:', 'user: rejected, 2026-12-22', 2],
  ['~~none~~ departed', 'user: rejected, 2026-12-22', 2],
  ['**partial** (one host)', '—', 2],
  ['departed', 'user: rejected, 2026-12-22', 2, 'a | b'],
  ['**departed** (simpler)', 'approved by user: drop the export, 2026-12-22', 0],
  ['partial (one host)', 'why: no host; next: run it', 0],
  ['none', '—', 0, 'departed from the old layout'],
  ['none', '—', 0, 'partial'],
  ['none (departed was considered)', '—', 0],
]) {
  test(`D237 done → verified with a ${deviation} row: ${cell} (result: ${result})`, () => {
    createTempDoc('### [2026-03-29 10:00] Created\nCreated ticket.\n',
      '## Acceptance Criteria\n- [ ] AC1: test\n\n## Execution Results\nran\n\n## Verification Results\nAC1: ran → ok → pass' +
      '\n\n## Reader Check\nnot confirmed\n\n## Intent Fidelity\n| Item | Result | Deviation | Evidence | Reason |\n|---|---|---|---|---|\n| IA-1 | ' + result + ' | ' + deviation + ' | test | ' + cell + ' |\n\n## Final Verification\n### Correctness\nok\n\n');
    try {
      const r = runScript({ tool_name: 'Edit', tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | verified | 2026-03-29 | P999 |',
      } });
      assertEqual(r.exitCode, expected, r.stdout);
      if (expected === 2 && /departed/.test(deviation)) assert(r.stdout.includes('approved by user: <what>, <YYYY-MM-DD>'), 'reason gives the approval form');
    } finally {
      cleanupTempDoc();
    }
  });
}

// Contract change (D119 cycle 8): only tickets are checked; a discussion concludes
// through its Final Report or an explicit status-change entry.
test('Terminal transition: open→concluded for a discussion → allow (not checked)', () => {
  fs.writeFileSync(tmpDiscFile, `# D999 - Test Discussion

## Discussion Log

---
### [2026-03-29 10:00] Created
Started the discussion about test topic.
`, 'utf8');
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/discussion/INDEX.md',
        old_string: '| D999 | Test Discussion | open | 2026-03-29 | |',
        new_string: '| D999 | Test Discussion | concluded | 2026-03-29 | |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode');
  } finally {
    cleanupTempDisc();
  }
});

test('EC-7: Orphaned INDEX entry (no document file) → fail-open (allow)', () => {
  cleanupTempDoc();
  const r = runScript({
    tool_name: 'Edit',
    tool_input: {
      file_path: '.crabshell/ticket/INDEX.md',
      old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
      new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
    }
  });
  assertEqual(r.exitCode, 0, 'exitCode — fail-open when document file missing');
});

test('EC-10: No loaded-skill bypass — blocks regardless of skills-loaded state', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.
`, UNFINISHED_EXEC);
  const { noteSkillLoaded, clearLoadedSkills } = require('./core/skill-flag');
  const sessionId = 'log-guard-ec10-session';
  noteSkillLoaded(projectDir, { session_id: sessionId, tool_name: 'Skill', tool_input: { skill: 'ticketing' } });

  try {
    const r = runScript({
      session_id: sessionId,
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 2, 'exitCode — loaded skill should NOT bypass');
  } finally {
    cleanupTempDoc();
    clearLoadedSkills(projectDir, sessionId);
  }
});

test('Non-terminal transition: in-progress→blocked → allow (no log needed)', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.
`);
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | blocked | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode');
  } finally {
    cleanupTempDoc();
  }
});

test('Integration: empty/malformed hook data → allow (fail-open)', () => {
  const r1 = runScript({});
  assertEqual(r1.exitCode, 0, 'exitCode empty');

  const r2 = runScript({ tool_name: 'Edit' });
  assertEqual(r2.exitCode, 0, 'exitCode no input');
});

test('Integration: Windows backslash path in file_path', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.

---
### [2026-03-29 11:00] Work Complete
Implemented feature X with full test coverage passing all acceptance criteria.
`);
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell\\ticket\\INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode — backslash should be normalized');
  } finally {
    cleanupTempDoc();
  }
});

test('Integration: absolute path to INDEX.md', () => {
  const r = runScript({
    tool_name: 'Edit',
    tool_input: {
      file_path: path.join(projectDir, '.crabshell', 'ticket', 'INDEX.md'),
      old_string: '| P075_T002 | Title | todo | 2026-03-29 | P075 |',
      new_string: '| P075_T002 | Title | in-progress | 2026-03-29 | P075 |'
    }
  });
  assertEqual(r.exitCode, 0, 'exitCode — exempt transition');
});

test('Integration: Read tool → allow (not Write|Edit)', () => {
  const r = runScript({ tool_name: 'Read', tool_input: { file_path: '.crabshell/ticket/INDEX.md' } });
  assertEqual(r.exitCode, 0, 'exitCode');
});

test('Integration: Write to non-INDEX.md file → allow (trigger 2 only for plan/ticket)', () => {
  const r = runScript({
    tool_name: 'Write',
    tool_input: { file_path: 'src/app.js', content: 'console.log("hello")' }
  });
  assertEqual(r.exitCode, 0, 'exitCode');
});

// ============================================================
// ADVERSARIAL TESTS (WA4): bypass resistance scenarios
// ============================================================

test('ADV-5: ADVERSARIAL — status change via row with extra whitespace still detected', () => {
  createTempDoc(`---
### [2026-03-29 10:00] Created
Created the document for guard testing.
`, UNFINISHED_EXEC);
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '|  P999_T001  |  Test doc  |  in-progress  |  2026-03-29  |  P999  |',
        new_string: '|  P999_T001  |  Test doc  |  done  |  2026-03-29  |  P999  |'
      }
    });
    // Unfinished Execution Results → should block even with extra spaces in row
    assertEqual(r.exitCode, 2, 'exitCode — extra whitespace rows should still be parsed');
  } finally {
    cleanupTempDoc();
  }
});

test('ADV-6: ADVERSARIAL — batch: 2 ticket changes, one ticket unfinished → BLOCK', () => {
  const tmpDoc2 = path.join(tmpTicketDir, 'P999_T002-test-doc2.md');
  // T001 has substantive log
  createTempDoc(`---
### [2026-03-29 10:00] Created
Initial creation for batch test document one.

---
### [2026-03-29 11:00] Work Log
Completed all acceptance criteria. Full implementation done with tests.
`);
  // T002 still has template Execution Results
  fs.writeFileSync(tmpDoc2, `# P999_T002 - Test Document 2

## Execution Results
(placeholder — parent writes implementation evidence here)

## Log

---
### [2026-03-29 10:00] Created
Created second document for batch test.
`, 'utf8');

  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Doc1 | in-progress | 2026 | P999 |\n| P999_T002 | Doc2 | in-progress | 2026 | P999 |',
        new_string: '| P999_T001 | Doc1 | done | 2026 | P999 |\n| P999_T002 | Doc2 | done | 2026 | P999 |'
      }
    });
    // T002 is unfinished → entire batch should block
    assertEqual(r.exitCode, 2, 'exitCode — batch should block if ANY ticket is unfinished');
  } finally {
    cleanupTempDoc();
    try { fs.unlinkSync(tmpDoc2); } catch {}
  }
});

test('ADV-7: ADVERSARIAL — batch: 2 terminal + 1 exempt in same edit → only checks terminal', () => {
  const tmpDoc2 = path.join(tmpTicketDir, 'P999_T002-test-doc2.md');
  const tmpDoc3 = path.join(tmpTicketDir, 'P999_T003-test-doc3.md');

  // T001: has substantive log (terminal change done→verified)
  createTempDoc(`---
### [2026-03-29 10:00] Created
Initial creation for batch/exempt test document.

---
### [2026-03-29 11:00] Verification Complete
All tests pass. Verified against acceptance criteria with full evidence.
`);
  // T002: todo→in-progress (exempt, no log needed)
  fs.writeFileSync(tmpDoc2, `# P999_T002 - Test
## Log
---
### [2026-03-29 10:00] Created
Created.
`, 'utf8');
  // T003: has substantive log (terminal change in-progress→done)
  fs.writeFileSync(tmpDoc3, `# P999_T003 - Test
## Log
---
### [2026-03-29 10:00] Created
Created for the third batch test document.

---
### [2026-03-29 11:00] Work Complete
Feature implemented and acceptance criteria all met.
`, 'utf8');

  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Doc1 | done | 2026 | P999 |\n| P999_T002 | Doc2 | todo | 2026 | P999 |\n| P999_T003 | Doc3 | in-progress | 2026 | P999 |',
        new_string: '| P999_T001 | Doc1 | verified | 2026 | P999 |\n| P999_T002 | Doc2 | in-progress | 2026 | P999 |\n| P999_T003 | Doc3 | done | 2026 | P999 |'
      }
    });
    // T001: done→verified (terminal, has log) → OK
    // T002: todo→in-progress (exempt) → OK
    // T003: in-progress→done (terminal, has log) → OK
    assertEqual(r.exitCode, 0, 'exitCode — all terminal transitions have logs, exempt is exempt');
  } finally {
    cleanupTempDoc();
    try { fs.unlinkSync(tmpDoc2); } catch {}
    try { fs.unlinkSync(tmpDoc3); } catch {}
  }
});

test('ADV-8: ADVERSARIAL — Write tool on INDEX.md also triggers Trigger 1', () => {
  // Create a temp plan doc with only Created entry
  const planDir = path.join(projectDir, '.crabshell', 'plan');
  const tmpPlanDoc = path.join(planDir, 'P999-test-write-plan.md');
  fs.writeFileSync(tmpPlanDoc, `# P999 - Write Test Plan

## Log

---
### [2026-03-29 10:00] Created
Created plan for Write trigger testing purposes.
`, 'utf8');

  // Test Write detection at unit level (can't safely overwrite real INDEX.md)
  const tmpPlanIndex = path.join(planDir, 'INDEX_write_test.md');
  fs.writeFileSync(tmpPlanIndex, '| P999 | Write Test | approved | 2026 | | |', 'utf8');

  try {
    const changes = detectStatusChangesWrite(
      tmpPlanIndex.replace(/\\/g, '/'),
      '| P999 | Write Test | done | 2026 | | |'
    );
    assertEqual(changes.length, 1, 'Write should detect status change');
    assertEqual(changes[0].docId, 'P999');
    assertEqual(changes[0].fromStatus, 'approved');
    assertEqual(changes[0].toStatus, 'done');
  } finally {
    try { fs.unlinkSync(tmpPlanDoc); } catch {}
    try { fs.unlinkSync(tmpPlanIndex); } catch {}
  }
});

test('ADV-11: writing a ticket body does not trigger the INDEX guard', () => {
    const ticket = path.join(projectDir, '.crabshell', 'ticket', 'D001_T002-next.md').replace(/\\/g, '/');
    assertEqual(evaluateLogGuard({ tool_name: 'Write', tool_input: { file_path: ticket, content: '# next\n' } }, projectDir), null, 'result');
});

test('ADV-14: Integration — Write to INDEX.md with no status changes → allow', () => {
  const r = runScript({
    tool_name: 'Write',
    tool_input: {
      file_path: '.crabshell/ticket/INDEX.md',
      content: '| P075_T002 | Same Title | todo | 2026-03-29 | P075 |'
    }
  });
  // Since we read the actual INDEX.md and compare, no status change should be found
  // (the content doesn't match any existing row's ID in the file format)
  assertEqual(r.exitCode, 0, 'exitCode — no status change in Write');
});

// ============================================================
// UNIT TESTS: validatePendingSections
// ============================================================

test('validatePendingSections: ticket with all pending sections → invalid', () => {
  const content = `# P001_T001 - Test Ticket

## Execution Results (Work Agent)
(pending)

## Verification Results (Review Agent)
(pending)

## Orchestrator Evaluation
(pending)

## Log

---
### [2026-03-29 10:00] Created
Created ticket.
`;
  const result = validatePendingSections(content, 'P001_T001');
  assert(!result.valid, 'should be invalid');
  assert(result.reason.includes('Execution Results'), 'reason should mention Execution Results');
  assert(result.reason.includes('Verification Results'), 'reason should mention Verification Results');
  assert(result.reason.includes('Orchestrator Evaluation'), 'reason should mention Orchestrator Evaluation');
});

test('validatePendingSections: ticket with only Execution Results pending → invalid', () => {
  const content = `# P001_T001 - Test Ticket

## Execution Results (Work Agent)
(pending)

## Verification Results (Review Agent)
All criteria verified. Tests pass.

## Orchestrator Evaluation
Approved. All good.

## Log

---
### [2026-03-29 10:00] Created
Created ticket.
`;
  const result = validatePendingSections(content, 'P001_T001');
  assert(!result.valid, 'should be invalid');
  assert(result.reason.includes('Execution Results'), 'reason should mention Execution Results');
  assert(!result.reason.includes('Verification Results'), 'reason should NOT mention Verification Results');
  assert(!result.reason.includes('Orchestrator Evaluation'), 'reason should NOT mention Orchestrator Evaluation');
});

test('validatePendingSections: ticket with actual content in all sections → valid', () => {
  const content = `# P001_T001 - Test Ticket

## Execution Results (Work Agent)
Implemented feature X. All acceptance criteria met.

## Verification Results (Review Agent)
Verified all criteria. Tests pass with full coverage.

## Orchestrator Evaluation
4-factor evaluation complete. PASS.

## Log

---
### [2026-03-29 10:00] Created
Created ticket.
`;
  const result = validatePendingSections(content, 'P001_T001');
  assert(result.valid, 'should be valid');
});

test('validatePendingSections: non-ticket (discussion) → skipped (valid)', () => {
  const content = `# D001 - Test Discussion

## Execution Results (Work Agent)
(pending)

## Log

---
### [2026-03-29 10:00] Created
Created.
`;
  const result = validatePendingSections(content, 'D001');
  assert(result.valid, 'should be valid — non-ticket documents are not checked');
});

test('validatePendingSections: non-ticket (plan) → skipped (valid)', () => {
  const content = `# P001 - Test Plan

## Execution Results (Work Agent)
(pending)
`;
  const result = validatePendingSections(content, 'P001');
  assert(result.valid, 'should be valid — plans are not checked');
});

test('validatePendingSections: null content → valid', () => {
  const result = validatePendingSections(null, 'P001_T001');
  assert(result.valid, 'should be valid for null content');
});

test('validatePendingSections: ticket without result sections at all → valid', () => {
  const content = `# P001_T001 - Test Ticket

## Intent
Some intent.

## Log

---
### [2026-03-29 10:00] Created
Created ticket.
`;
  const result = validatePendingSections(content, 'P001_T001');
  assert(result.valid, 'should be valid — no result sections means nothing to check');
});

// ============================================================
// INTEGRATION TESTS: pending section check
// ============================================================

test('Pending Integration: ticket with (pending) in Execution Results → BLOCK', () => {
  const content = `# P999_T001 - Test Document

## Intent
Test document for pending guard tests.

## Execution Results (Work Agent)
(pending)

## Verification Results (Review Agent)
All verified. Tests pass with full coverage and evidence.

## Orchestrator Evaluation
Approved after review.

## Log

---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.

---
### [2026-03-29 11:00] Implementation Complete
Implemented all acceptance criteria. Feature X works with full test coverage passing.
`;
  fs.writeFileSync(tmpDocFile, content, 'utf8');
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 2, 'exitCode — should block due to pending Execution Results');
    assert(r.stdout.includes('"decision":"block"') || r.stdout.includes('"decision": "block"'), 'should have block decision');
    assert(r.stdout.includes('pending'), 'reason should mention pending');
  } finally {
    cleanupTempDoc();
  }
});

test('Pending Integration: ticket with actual content in all sections → ALLOW', () => {
  const content = `# P999_T001 - Test Document

## Intent
Test document for pending guard tests.

## Execution Results (Work Agent)
Implemented feature X. All acceptance criteria met with evidence.

## Verification Results (Review Agent)
Verified all criteria. Tests pass with full coverage. P/O/G table complete.

## Orchestrator Evaluation
4-factor evaluation: Correctness PASS, Completeness PASS, Methodology PASS, Quality PASS.

## Log

---
### [2026-03-29 10:00] Created
Test doc initial creation for guard testing.

---
### [2026-03-29 11:00] Implementation Complete
Implemented all acceptance criteria. Feature X works with full test coverage passing.
`;
  fs.writeFileSync(tmpDocFile, content, 'utf8');
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| P999_T001 | Test doc | in-progress | 2026-03-29 | P999 |',
        new_string: '| P999_T001 | Test doc | done | 2026-03-29 | P999 |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode — should allow (all sections filled)');
  } finally {
    cleanupTempDoc();
  }
});

test('Pending Integration: discussion with (pending) → NOT checked (allow)', () => {
  fs.writeFileSync(tmpDiscFile, `# D999 - Test Discussion

## Execution Results (Work Agent)
(pending)

## Discussion Log

---
### [2026-03-29 10:00] Started
Discussion started with analysis of the problem space and constraints.

---
### [2026-03-29 11:00] Key Decision
Decided to use approach B after comparing three alternatives with evidence.
`, 'utf8');
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/discussion/INDEX.md',
        old_string: '| D999 | Test Discussion | open | 2026-03-29 | |',
        new_string: '| D999 | Test Discussion | concluded | 2026-03-29 | |'
      }
    });
    assertEqual(r.exitCode, 0, 'exitCode — discussions are not subject to pending check');
  } finally {
    cleanupTempDisc();
  }
});

test('D206: verified transition missing both result sections and Skill Use Result reports both in one block', () => {
  const discFile = path.join(tmpDiscDir, 'D998-batch-skills.md');
  const ticketFile = path.join(tmpTicketDir, 'D998_T001-batch-skills.md');
  fs.writeFileSync(discFile, `# D998 - Batch Skills

## Plan
**Approach:** x
**Reader Structure:** none: no visible output
**Values:** none: x
**Structure:** x
**Start state:** x
**User burden:** none: x
**Skills:**
- crabshell:verifying: run real hook payloads
**Design review:** none: x
`, 'utf8');
  fs.writeFileSync(ticketFile, `# D998_T001 - Test

## Execution Results
(placeholder — parent writes implementation evidence here)

## Skill Use
(placeholder — one "### <skill>" per skill)

## Verification Results
(placeholder — per acceptance criterion)

## Final Verification
(placeholder — parent writes the final evaluation here)
### Correctness
### Coherence
`, 'utf8');
  try {
    const r = runScript({
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/INDEX.md',
        old_string: '| [[D998_T001-batch-skills|D998_T001]] | Test | in-progress | 2026-12-05 | [[D998-batch-skills|D998]] |',
        new_string: '| [[D998_T001-batch-skills|D998_T001]] | Test | verified | 2026-12-05 | [[D998-batch-skills|D998]] |'
      }
    });
    assertEqual(r.exitCode, 2, 'exitCode — should block');
    assert(r.stdout.includes('Execution Results') && r.stdout.includes('Verification Results') && r.stdout.includes('Final Verification'),
      `should report unfinished result sections: ${r.stdout}`);
    assert(r.stdout.includes('## Skill Use') && r.stdout.includes('verifying'),
      `should also report missing Skill Use Result in the same block: ${r.stdout}`);
  } finally {
    try { fs.unlinkSync(discFile); } catch {}
    try { fs.unlinkSync(ticketFile); } catch {}
  }
});

// ============================================================
// Summary
// ============================================================

console.log(`\n${'='.repeat(50)}`);
console.log(`Results: ${passed} passed, ${failed} failed, ${passed + failed} total`);
if (failed > 0) {
  console.log('SOME TESTS FAILED');
  process.exit(1);
} else {
  console.log('ALL TESTS PASSED');
}
