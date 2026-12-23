'use strict';
// D216: a discussion closes only with a complete Closing Check (all hosts); a ticket with
// numbered acceptance criteria is verified only with a record per criterion.
// The Claude, Codex and agy adapters run as real hook processes.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { closingCheckProblems, intentIds, logEntries } = require('./core/discussion-close');
const { acceptanceCriteria } = require('./core/plan-entry');
const { indexStatusChanges } = require('./core/index-rows');

const report = h.createReporter('discussion-close');
const root = h.makeWorkRoot('discussion-close');
let count = 0;
const SESSION = 'sess-discussion-close-0001';
const CODEX = '01a0706a-e31a-7802-9355-0abe2e32c999';

const DISCUSSION = (closing = '(placeholder)') => `---
type: discussion
id: D001
title: "x"
status: open
created: 2026-12-08
tags: []
---

# D001 - x

## Intent
x

## Intent Anchor
- IA-1: first
- ~~IA-2: second~~ (dropped by the user, 2026-12-08)

## Out of Scope
- none stated

## Plan
**Approach:** x

## Closing Check
${closing}

## Discussion Log

---
### [2026-12-08 10:00] Started
x

---
### [2026-12-08 10:30] Scope change
→ IA-2 struck
`;
// D233: a row left undone says why and how next time; the user decision is optional.
const FULL_TABLE = `| Item | Where it went | Result | State | Why not done | Next time | User decision |
|---|---|---|---|---|---|---|
| IA-1 | D001_T001 | built | done | | | |
| IA-2 | dropped | — | left | not needed after the scope change | bring it back only if asked | user: not needed, 2026-12-08 |
| [2026-12-08 10:30] | IA-2 struck | recorded | done | | | |
| D001_T001 | ticket | verified | done | | | |
| D001_T002 | ticket | not built | left | ran out of the round | build it in a new discussion | |`;
const OLD_TABLE = `| Item | Where it went | Result | State | User decision |
|---|---|---|---|---|
| IA-1 | D001_T001 | built | done | |
| IA-2 | dropped | — | left | user: not needed, 2026-12-08 |
| [2026-12-08 10:30] | IA-2 struck | recorded | done | |
| D001_T001 | ticket | verified | done | |
| D001_T002 | ticket | not built | left | user: later, 2026-12-08 |`;

function project({ t2 = 'todo', t2Row = true } = {}) {
  const dir = h.makeProject(root, `p${++count}`);
  for (const [folder, header] of [['discussion', '| ID | Title | Status | Created | Related |'], ['ticket', '| ID | Title | Status | Created | Parent |']]) {
    fs.mkdirSync(path.join(dir, '.crabshell', folder), { recursive: true });
    fs.writeFileSync(path.join(dir, '.crabshell', folder, 'INDEX.md'), `# Index\n\n${header}\n|---|---|---|---|---|\n`);
  }
  fs.appendFileSync(path.join(dir, '.crabshell', 'discussion', 'INDEX.md'), '| [[D001-x|D001]] | x | open | 2026-12-08 | D001_T001 |\n');
  fs.appendFileSync(path.join(dir, '.crabshell', 'ticket', 'INDEX.md'), '| [[D001_T001-a|D001_T001]] | a | verified | 2026-12-08 | D001 |\n'
    + (t2Row ? `| [[D001_T002-b|D001_T002]] | b | ${t2} | 2026-12-08 | D001 |\n` : ''));
  fs.writeFileSync(path.join(dir, '.crabshell', 'ticket', 'D001_T001-a.md'), '# D001_T001\n');
  fs.writeFileSync(path.join(dir, '.crabshell', 'ticket', 'D001_T002-b.md'), '# D001_T002\n');
  return dir;
}
const doc = dir => path.join(dir, '.crabshell', 'discussion', 'D001-x.md');
const index = dir => path.join(dir, '.crabshell', 'discussion', 'INDEX.md');
const edit = (file, oldString, newString) => ({ session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file, old_string: oldString, new_string: newString } });
const claude = (dir, payload) => h.runHook(root, 'adapters/claude/pre-tool-use.js', [], { ...payload, cwd: dir }, dir);
const denied = result => /"permissionDecision":\s*"deny"/.test(result.stdout);
const reasonOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason || ''; } catch { return result.stdout; } };
const INDEX_CLOSE = ['| [[D001-x|D001]] | x | open |', '| [[D001-x|D001]] | x | concluded |'];

// C1-C3: each way of closing is blocked without the Closing Check.
{
  const dir = project();
  fs.writeFileSync(doc(dir), DISCUSSION());
  const byIndex = claude(dir, edit(index(dir), ...INDEX_CLOSE));
  report.check('C1 the INDEX row changed to concluded with no Closing Check table is denied, naming the section and columns',
    denied(byIndex) && /D001 cannot become "concluded"/.test(reasonOf(byIndex)) && /\| Item \| Where it went \| Result \| State \| Why not done \| Next time \| User decision \|/.test(reasonOf(byIndex)), reasonOf(byIndex).slice(0, 300));
  const byFront = claude(dir, edit(doc(dir), 'status: open', 'status: abandoned'));
  report.check('C2 the frontmatter status changed to abandoned is denied too', denied(byFront) && /"abandoned"/.test(reasonOf(byFront)), reasonOf(byFront).slice(0, 200));
  const byLog = claude(dir, edit(doc(dir), '→ IA-2 struck\n', '→ IA-2 struck\n\n---\n### [2026-12-08 11:00] Status change: open → Concluded\ndone\n'));
  report.check('C3 a "Status change … → Concluded" log entry (any case) is denied too', denied(byLog), reasonOf(byLog).slice(0, 200));
  const unrelated = claude(dir, edit(doc(dir), 'IA-1: first', 'IA-1: first item'));
  report.check('C3b an ordinary edit of an open discussion passes', !denied(unrelated), reasonOf(unrelated).slice(0, 200));
}
// C4: the full table lets it close; each missing part is named.
{
  const dir = project();
  fs.writeFileSync(doc(dir), DISCUSSION(FULL_TABLE));
  report.check('C4 a complete Closing Check lets the INDEX row become concluded', !denied(claude(dir, edit(index(dir), ...INDEX_CLOSE))));
  const text = DISCUSSION(FULL_TABLE);
  const problems = closingCheckProblems(dir, 'D001', text.replace('| IA-2 | dropped | — | left | not needed after the scope change | bring it back only if asked | user: not needed, 2026-12-08 |\n', '').replace('| [2026-12-08 10:30] | IA-2 struck | recorded | done | | | |\n', ''));
  report.check('C5 a struck-through IA item and a log entry without rows are named', problems.some(p => /IA-2/.test(p) && /\[2026-12-08 10:30\]/.test(p)), problems.join(' / '));
  const undecided = closingCheckProblems(dir, 'D001', text.replace('| ran out of the round | build it in a new discussion |', '| | |'));
  report.check('C6 (D233) a ticket that is not verified needs "left" with why and how next time', undecided.some(p => /D001_T002 \(todo\)/.test(p)) && undecided.some(p => /rows left undone need Why not done and Next time: D001_T002/.test(p)), undecided.join(' / '));
  const half = closingCheckProblems(dir, 'D001', text.replace('| ran out of the round | build it in a new discussion | |', '| ran out of the round | | user: later, 2026-12-08 |'));
  report.check('C7 (D233) a reason without the next step, even with a user decision, does not hand the row on', half.some(p => /Next time: D001_T002/.test(p)), half.join(' / '));
  const old = closingCheckProblems(dir, 'D001', DISCUSSION(OLD_TABLE));
  report.check('C7b (D233) a table in the older shape with rows left is told which columns it needs', old.some(p => /IA-2, D001_T002 \(the table needs these columns: \| Item \| Where it went \| Result \| State \| Why not done \| Next time \| User decision \|\)/.test(p)), old.join(' / '));
  const noLeft = OLD_TABLE.replace('| left | user: not needed, 2026-12-08 |', '| done | |').replace('| not built | left | user: later, 2026-12-08 |', '| built | done | |');
  const verifiedDir = project({ t2: 'verified' });
  report.check('C7c (D233) a table with nothing left needs neither the reason columns nor a user decision', closingCheckProblems(verifiedDir, 'D001', DISCUSSION(noLeft)).length === 0, closingCheckProblems(verifiedDir, 'D001', DISCUSSION(noLeft)).join(' / '));
  const CARRIED = '## Carried Over\n| ID | From | Left | Why not done | Next time |\n|---|---|---|---|---|\n| C1 | D000 IA-3 | a check | no host | run it there |\n| C2 | D000 D000_T002 | a fix | late | first thing |\n\n## Plan';
  const carriedText = text.replace('## Plan', CARRIED);
  const noCarried = closingCheckProblems(dir, 'D001', carriedText);
  report.check('C7d (D233) every carried-over item needs its own row', noCarried.some(p => /no row for C1, C2/.test(p)), noCarried.join(' / '));
  const withCarried = carriedText.replace('| D001_T001 | ticket | verified | done | | | |', '| D001_T001 | ticket | verified | done | | | |\n| C1 | D001_T001 | checked | done | | | |\n| C2 | not taken | — | left | outside this plan | a new discussion | |');
  report.check('C7e (D233) carried-over items done or left again with why and next let it close', closingCheckProblems(dir, 'D001', withCarried).length === 0, closingCheckProblems(dir, 'D001', withCarried).join(' / '));
  const noRow = project({ t2Row: false });
  fs.writeFileSync(doc(noRow), text);
  const missingIndex = closingCheckProblems(noRow, 'D001', text);
  report.check('C8 a ticket file with no INDEX row is named', missingIndex.some(p => /no row in ticket\/INDEX\.md: D001_T002/.test(p)), missingIndex.join(' / '));
  const badState = closingCheckProblems(dir, 'D001', text.replace('| built | done |', '| built | ok |'));
  report.check('C9 State other than done/left is named', badState.some(p => /State must be/.test(p)), badState.join(' / '));
  report.check('C10 IA ids (struck-through too) and log entries except Started are read',
    intentIds(text).join(',') === 'IA-1,IA-2' && logEntries(text).map(e => e.time).join(',') === '2026-12-08 10:30');
}
// A discussion linked to a completed legacy plan still closes through the usual check.
{
  const dir = project();
  const plan = path.join(dir, '.crabshell', 'plan');
  fs.mkdirSync(plan, { recursive: true });
  fs.writeFileSync(path.join(plan, 'INDEX.md'), '| P001 | Export | done | 2026-12-08 | D001 |\n');
  fs.writeFileSync(index(dir), fs.readFileSync(index(dir), 'utf8').replace('D001_T001', 'P001'));
  fs.writeFileSync(doc(dir), DISCUSSION(FULL_TABLE).replace('**Approach:** x', '→ See [[P001-export|P001]]'));
  const result = claude(dir, edit(index(dir), ...INDEX_CLOSE));
  report.check('C4b completed linked plan and complete Closing Check permit closing', result.status === 0 && !denied(result));
}
// C11: Codex apply_patch and agy edits are checked the same way.
{
  const dir = project();
  fs.writeFileSync(doc(dir), DISCUSSION());
  const file = index(dir).replace(/\\/g, '/');
  const patch = `*** Begin Patch\n*** Update File: ${file}\n@@\n-${INDEX_CLOSE[0]} 2026-12-08 | D001_T001 |\n+${INDEX_CLOSE[1]} 2026-12-08 | D001_T001 |\n*** End Patch\n`;
  const codex = h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: patch } }, dir);
  report.check('C11 a Codex apply_patch closing the discussion INDEX row is denied', /deny/.test(codex.stdout) && /Closing Check/.test(codex.stdout), codex.stdout.slice(0, 300));
  const agy = h.runHook(root, 'adapters/agy/pre-tool-use.js', [], { hookEventName: 'PreToolUse', conversationId: 'agy-close-1', workspacePaths: [dir],
    toolCall: { id: 'tc1', name: 'write_file', args: { Path: index(dir), Content: fs.readFileSync(index(dir), 'utf8').replace(INDEX_CLOSE[0], INDEX_CLOSE[1]) } } }, dir);
  report.check('C12 an agy write_file closing the discussion INDEX row is denied', /Closing Check/.test(agy.stdout) && /"decision":"deny"/.test(agy.stdout), agy.stdout.slice(0, 300));
  const changes = indexStatusChanges({ kind: 'patch', removed: [`${INDEX_CLOSE[0]} x |`], added: [`${INDEX_CLOSE[1]} x |`] }, new Set(['open', 'concluded']));
  report.check('C13 indexStatusChanges reads a patch\'s removed and added lines', changes.length === 1 && changes[0].toStatus === 'concluded');
}
// N1-N6: numbered tickets need a record per criterion before verified (log guard, all hosts).
{
  const { numberedTicketProblems } = require('./log-guard');
  const dir = project();
  const ticket = (verification, fidelity = '| IA-1 | built | none | test | — |', final = '### Correctness\nok\n### Coherence\nok\n### Improvement Opportunities\nnone\n') => `# D001_T002\n\n## Acceptance Criteria\n- [ ] AC1: a\n- [ ] AC2: b\n\n## Execution Results\nran\n\n## Verification Results\n${verification}\n\n## Reader Check\nnot confirmed\n\n## Intent Fidelity\n| Item | Result | Deviation | Evidence | Reason |\n|---|---|---|---|---|\n${fidelity}\n\n## Final Verification\n${final}\n## Log\n`;
  const good = ticket('AC1: node t → ok → pass\nAC2: node u → 3/3 → pass');
  report.check('N1 every criterion passed, Intent Fidelity a table, sub-headings filled → no problem', numberedTicketProblems(good, 'D001_T002', dir) === null);
  report.check('N1b a blank Next Direction fails the same check as any empty heading',
    /empty ### Next Direction/.test(numberedTicketProblems(good.replace('## Log', '### Next Direction\n## Log'), 'D001_T002', dir)));
  const P1 = 'AC1: node t → ok → pass\n';
  const problemOf = (verification, fidelity, final) => numberedTicketProblems(ticket(verification, fidelity, final), 'D001_T002', dir) || '';
  report.check('N1c a future cycle is not a handoff', /AC2 is left without/.test(problemOf(P1 + 'AC2: left → next cycle')));
  const missing = problemOf(P1);
  report.check('N2 a criterion with no verdict is named with the format', /no "pass", "fail" or "left" verdict for AC2; write "AC1:/.test(missing), missing);
  const leftBare = problemOf(P1 + 'AC2: not checked → left');
  report.check('N3 a left criterion that names nobody is named', /AC2 is left without saying who takes it/.test(leftBare), leftBare);
  const handed = ['left → D001_T001', 'left → user: later, 2026-12-08', 'ran once → left: why: no Codex host here; next: run it after install'].map(line => problemOf(P1 + 'AC2: ' + line));
  report.check('N4 (D236) a left criterion keeps the ticket done even when handed on, and only the missing handoff is named',
    handed.every(text => /last verdict of AC2 is left; keep the ticket at "done"/.test(text) && !/without saying who takes it/.test(text))
    && /without saying who takes it/.test(problemOf(P1 + 'AC2: left → D001_T009')) && /without saying who takes it/.test(problemOf(P1 + 'AC2: left: why: no host')), handed.join(' / '));
  const failedLater = problemOf(P1 + 'AC2: node u → ok → pass\nAC2: reopened → blank → fail: not saved');
  report.check('N4b (D236) a later fail replaces an earlier pass; a bare verdict or a count alone is no pass',
    /last verdict of AC2 is fail/.test(failedLater)
    && /AC1, AC2 pass without saying what was done and what was seen/.test(problemOf('AC1: pass\nAC2: 12/12 → pass')), failedLater);
  const P2 = P1 + 'AC2: node u → 3/3 → pass';
  const drift = problemOf(P2, '| IA-1 | half | partial | test | — |');
  report.check('N5 a partial Intent Fidelity row without a taker, prose instead of a table, and an empty sub-heading are named',
    /marked partial/.test(drift)
    && /not a table/.test(numberedTicketProblems(ticket(P2).replace(/\| Item[\s\S]*?\n\n## Final/, 'all good\n\n## Final'), 'D001_T002', dir) || '')
    && /empty ### Coherence/.test(problemOf(P2, undefined, '### Correctness\nok\n### Coherence\n### Improvement Opportunities\nnone\n')), drift);
  report.check('N5b (D236) a partial row is handed on by why and next; a departed row needs "approved by user:" with a date (D237)',
    problemOf(P2, '| IA-1 | half | partial | test | why: one host only; next: the other two |') === ''
    && /marked partial/.test(problemOf(P2, '| IA-1 | why: past; next: done | partial | log | — |'))
    && /marked departed without the user's approval/.test(problemOf(P2, '| IA-1 | user: old, 2026-01-01 | departed | log | — |'))
    && /marked departed without the user's approval/.test(problemOf(P2, '| IA-1 | other | departed | test | why: easier; next: redo |'))
    && /as "approved by user: <what>, <YYYY-MM-DD>"/.test(problemOf(P2, '| IA-1 | other | departed | test | user: agreed, 2026-12-08 |'))
    && problemOf(P2, '| IA-1 | other | departed | test | approved by user: drop the export, 2026-12-08 |') === '');
  {
    const doneDir = project({ t2: 'done' });
    const asLeft = closingCheckProblems(doneDir, 'D001', DISCUSSION(FULL_TABLE));
    const asDone = closingCheckProblems(doneDir, 'D001', DISCUSSION(FULL_TABLE.replace('not built | left | ran out of the round | build it in a new discussion', 'not seen | done | |')));
    report.check('N5c (D236) a ticket kept at done closes with its discussion through a left row with why and next, not as a done row',
      asLeft.length === 0 && asDone.some(text => /D001_T002 \(done\)/.test(text)), asLeft.concat(asDone).join(' / '));
  }
  report.check('N6 a ticket without numbered criteria (older tickets) is not checked', numberedTicketProblems('# T\n\n## Acceptance Criteria\n- [ ] a\n', 'D001_T002', dir) === null);
  // through the real hook: INDEX done → verified on Codex
  fs.writeFileSync(path.join(dir, '.crabshell', 'ticket', 'D001_T002-b.md'), ticket('AC1: node t → ok → pass'));
  const tindex = path.join(dir, '.crabshell', 'ticket', 'INDEX.md').replace(/\\/g, '/');
  fs.writeFileSync(tindex, fs.readFileSync(tindex, 'utf8').replace('| b | todo |', '| b | done |'));
  const codex = h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Update File: ${tindex}\n@@\n-| [[D001_T002-b|D001_T002]] | b | done | 2026-12-08 | D001 |\n+| [[D001_T002-b|D001_T002]] | b | verified | 2026-12-08 | D001 |\n*** End Patch\n` } }, dir);
  report.check('N7 Codex: moving a numbered ticket to verified without its records is denied', /deny/.test(codex.stdout) && /AC2/.test(codex.stdout), codex.stdout.slice(0, 300));
  const partial = h.runHook(root, 'adapters/claude/pre-tool-use.js', [], { session_id: SESSION, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: tindex, old_string: '| b | done |', new_string: '| b | verified |' } }, dir);
  report.check('N9 Claude: an edit of part of the row ("| b | done |" → "| b | verified |") is read against the file and denied (live session D216)', denied(partial) && /AC2/.test(reasonOf(partial)), reasonOf(partial).slice(0, 200));
  // D237: a dated refusal is no approval, through the Codex and agy processes too.
  const toVerified = cell => {
    fs.writeFileSync(path.join(dir, '.crabshell', 'ticket', 'D001_T002-b.md'), ticket(P2, `| IA-1 | other | departed | test | ${cell} |`));
    const patch = `*** Begin Patch\n*** Update File: ${tindex}\n@@\n-| [[D001_T002-b|D001_T002]] | b | done | 2026-12-08 | D001 |\n+| [[D001_T002-b|D001_T002]] | b | verified | 2026-12-08 | D001 |\n*** End Patch\n`;
    return [
      h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: patch } }, dir).stdout,
      h.runHook(root, 'adapters/agy/pre-tool-use.js', [], { hookEventName: 'PreToolUse', conversationId: 'agy-close-2', workspacePaths: [dir],
        toolCall: { id: 'tc2', name: 'write_file', args: { Path: tindex, Content: fs.readFileSync(tindex, 'utf8').replace('| b | done |', '| b | verified |') } } }, dir).stdout,
    ];
  };
  const refused = toVerified('user: rejected, 2026-12-08');
  const approved = toVerified('approved by user: drop the export, 2026-12-08');
  report.check('N11 (D237) Codex and agy: a departed row with a dated refusal keeps the ticket at done; the approval form verifies it',
    refused.every(out => /"deny"/.test(out) && /marked departed/.test(out)) && approved.every(out => !/"deny"/.test(out)), refused.concat(approved).join(' / ').slice(0, 400));
  const closeDir = project();
  fs.writeFileSync(doc(closeDir), DISCUSSION());
  const partialClose = claude(closeDir, edit(index(closeDir), '| x | open |', '| x | concluded |'));
  report.check('N10 Claude: closing the discussion by an edit of part of its INDEX row is denied too', denied(partialClose) && /Closing Check/.test(reasonOf(partialClose)), reasonOf(partialClose).slice(0, 200));
  const acs = acceptanceCriteria('## Acceptance Criteria\n- [ ] AC1: a\n- [x] **AC2:** b\n- c\n');
  report.check('N8 acceptanceCriteria reads numbered items (checkbox and bold optional) and lists the others', acs.numbers.join(',') === 'AC1,AC2' && acs.unnumbered.join(',') === 'c');
}

report.finish();
h.cleanup && h.cleanup();
