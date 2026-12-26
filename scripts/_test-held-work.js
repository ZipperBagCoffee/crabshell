'use strict';
// D222_T007-T010: the held work of a session (core/held-work) through the real recorders and
// readers: a Claude Write payload on a discussion or ticket holds its family, a worker's write
// holds nothing, the family text keeps its reading order and leaves out whole lines, a document
// write refreshes the progress index, a partial title selects nothing, command option words
// are not decision changes, and the session start lists the open discussions.
//
// Run: node scripts/_test-held-work.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
async function runAll() {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log(`PASS: ${name}`); }
    catch (error) { failed++; console.log(`FAIL: ${name} -- ${String(error.stack || error).split('\n').slice(0, 3).join(' | ')}`); }
  }
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-held-work-'));
const sid = () => crypto.randomUUID();
function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}
let n = 0;
function project() {
  const dir = path.join(scratch, `p${++n}`);
  write(dir, '.crabshell/discussion/INDEX.md', '| ID | Title | Status | Created | Related |\n|---|---|---|---|---|\n| [[D001-table|D001]] | Table output | open | 2026-12-18 | |\n| [[D002-reader|D002]] | Reader | open | 2026-12-18 | |\n| [[D003-old|D003]] | Old work | concluded | 2026-12-01 | |\n');
  write(dir, '.crabshell/ticket/INDEX.md', '| ID | Ticket | Status | Date | Parent |\n|---|---|---|---|---|\n| [[D001_T001-a|D001_T001]] | Right-align numbers | verified | 2026-12-18 | D001 |\n| [[D001_T002-b|D001_T002]] | Cut long cells | todo | 2026-12-18 | D001 |\n');
  write(dir, '.crabshell/discussion/D001-table.md', [
    '---', 'type: discussion', 'id: D001', 'title: "Table output"', 'status: open', '---', '', '# D001 - Table output', '',
    '## Intent', 'Better output.', '', '**Goal:** G1 — readable tables', '', '## Constraints', '- [Project] none declared', '- [User] Examples are never edited; the engine is fixed.', '- [Inferred] a guess', '',
    '## Intent Anchor', '- IA-1: numbers right-aligned', '- IA-2: long cells cut', '(Finalized after confirmation with user)', '',
    '## Out of Scope', '- colors', '', '## Convergence Criteria', 'A stranger reads any table at once.', '', '## Plan', 'x', '',
  ].join('\n'));
  write(dir, '.crabshell/ticket/D001_T002-b.md', '# D001_T002\n');
  write(dir, '.crabshell/project.md', '# P\n\n## Goal\nOutcome: Anyone can read our reports.\nDone when:\n- G1: tables are readable\nConfirmed: user, 2026-12-18\n');
  return dir;
}
const payload = (dir, session, file, extra = {}) => ({
  hook_event_name: 'PostToolUse', session_id: session, cwd: dir, tool_name: 'Write',
  tool_input: { file_path: path.join(dir, file), content: 'x' }, tool_response: { success: true }, ...extra,
});

const heldWork = require('./core/held-work');
const sessionState = require('./core/session-state');

test('T008 AC9: a Claude Write on a ticket holds its discussion family; a worker\'s write holds nothing', () => {
  const dir = project();
  const main = sid();
  require('./doc-watchdog').recordEdit(payload(dir, main, '.crabshell/ticket/D001_T002-b.md'), dir);
  require('./doc-watchdog').recordEdit(payload(dir, main, 'src/x.js'), dir);
  const held = heldWork.readHeld(dir, main);
  assert.deepStrictEqual([held.id, held.family], ['D001_T002', 'D001']);
  const worker = sid();
  require('./doc-watchdog').recordEdit(payload(dir, worker, '.crabshell/discussion/D001-table.md', { agent_id: 'a1' }), dir);
  assert.strictEqual(heldWork.readHeld(dir, worker), null);
  require('./doc-watchdog').recordEdit(payload(dir, main, 'src/x.js'), dir);
  assert.strictEqual(heldWork.readHeld(dir, main).id, 'D001_T002', 'a code edit changes nothing held');
  write(dir, '.crabshell/discussion/D002-reader.md', '# D002\n');
  require('./doc-watchdog').recordEdit(payload(dir, main, '.crabshell/discussion/D002-reader.md'), dir);
  const moved = heldWork.readHeld(dir, main);
  assert.deepStrictEqual([moved.id, moved.family, moved.previousId], ['D002', 'D002', 'D001_T002'], 'another family moves the hold');
});

test('D243 AC1: the family text opens with the goals and how the whole is judged, then user constraints, open tickets, Out of Scope; no detail list', () => {
  const dir = project();
  const text = heldWork.familyBrief(dir, 'D001');
  const order = ['프로젝트의 큰 목표: Anyone can read our reports.', '이 일로 이루려는 것 (D001 — Table output)', 'Better output.', '보태는 것: G1 — readable tables', '전체가 되었는지 보는 법:', 'A stranger reads any table', '사용자 제약', 'Examples are never edited', '끝나지 않은 티켓:', 'D001_T002 (todo)', 'Out of Scope:', '- colors', '세부 항목과 기준은 원문에 있다: .crabshell/discussion/D001-table.md'];
  let at = -1;
  for (const part of order) { const next = text.indexOf(part); assert.ok(next > at, `${part} in order:\n${text}`); at = next; }
  assert.ok(!text.includes('[Inferred]') && !text.includes('[Project]') && !text.includes('D001_T001') && !text.includes('IA-1') && !text.includes('**Goal:**'), text);
  write(dir, '.crabshell/ticket/D001_T002-b.md', '# D001_T002\n\n## Intent\nb\n\n**Goal:** G2 — faster tables\n');
  assert.ok(heldWork.familyBrief(dir, 'D001', { item: 'D001_T002' }).includes('보태는 것: G2 — faster tables'), 'a ticket with its own goal names it');
  const file = path.join(dir, '.crabshell/discussion/D001-table.md');
  const saved = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, saved.replace('Better output.', '**Purpose:** ' + 'long purpose '.repeat(200)));
  const long = heldWork.familyBrief(dir, 'D001', { maxChars: 900 });
  assert.ok(long.length <= 900 && !long.includes('long purpose') && long.includes('Examples are never edited') && long.includes('D001_T002 (todo)') && /\(1줄 생략/.test(long), long);
  fs.writeFileSync(file, saved.replace('Better output.', '**Purpose:** readable'));
  assert.ok(heldWork.familyBrief(dir, 'D001').includes('**Purpose:** readable'), 'a purpose with a bold label stays');
  fs.writeFileSync(file, saved.replace('## Convergence Criteria\nA stranger reads any table at once.\n\n## Plan', '## Convergence Criteria\n## Plan'));
  assert.ok(!/전체가 되었는지|## Plan/.test(heldWork.familyBrief(dir, 'D001')), 'an empty section is empty, not the next one');
  fs.writeFileSync(file, saved);
  const decided = heldWork.familyBrief(dir, 'D001', { decision: 'cells wrap' });
  assert.ok(decided.indexOf('Examples are never edited') < decided.indexOf('현재 결정: cells wrap') && decided.indexOf('현재 결정: cells wrap') < decided.indexOf('끝나지 않은 티켓:'), decided);
  assert.ok(!heldWork.familyBrief(dir, 'D001', { projectGoal: false }).includes('프로젝트의 큰 목표'), 'a worker reads the project goal beside this text');
});

test('T008 AC1: a short budget keeps whole lines from the top and names how many were left out and where', () => {
  const dir = project();
  const full = heldWork.familyBrief(dir, 'D001');
  const cut = heldWork.familyBrief(dir, 'D001', { maxChars: 330 });
  assert.ok(cut.length <= 330, cut.length);
  assert.ok(cut.includes('[User] Examples are never edited; the engine is fixed.'), 'the user constraint stays whole');
  assert.ok(/\(\d+줄 생략, 원문에서 읽기: \.crabshell\/discussion\/D001-table\.md\)$/.test(cut), cut);
  assert.ok(full.length > 330);
});

test('T008: a held discussion that ends is let go; an old-format selection is the last looked-up item', () => {
  const dir = project();
  const s = sid();
  heldWork.noteDocWrite(dir, s, '.crabshell/discussion/D003-old.md');
  assert.strictEqual(heldWork.readHeld(dir, s), null);
  assert.strictEqual(sessionState.readSelection(dir, s), null);
  const old = sid();
  sessionState.writeSessionState(dir, old, sessionState.SELECTION_STATE, { id: 'D001', previousId: null, selectedAt: 'x' });
  assert.strictEqual(sessionState.readSelection(dir, old), null);
  assert.strictEqual(sessionState.readLooked(dir, old).id, 'D001');
});

test('T007: a document write refreshes the progress index so the next lookup is complete; a code write does not', () => {
  const dir = project();
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  assert.ok(progressContext.refresh(dir).complete);
  fs.appendFileSync(path.join(dir, '.crabshell/discussion/D001-table.md'), '\n## Discussion Log\n\n---\n### [2026-12-18 10:00] Note\nmore\n');
  assert.strictEqual(progressContext.lookup(dir, { query: 'D001' }).reason, 'incomplete', 'the edit makes the index stale');
  const { POST_CHECKS } = require('./adapters/claude/post-tool-use');
  const check = POST_CHECKS.find(item => item.name === 'progress-refresh');
  const code = payload(dir, sid(), 'src/x.js');
  assert.ok(check.accepts(code));
  check.run(code, dir);
  assert.strictEqual(progressContext.lookup(dir, { query: 'D001' }).reason, 'incomplete', 'a code write refreshes nothing');
  const started = Date.now();
  check.run(payload(dir, sid(), '.crabshell/discussion/D001-table.md'), dir);
  const ms = Date.now() - started;
  const found = progressContext.lookup(dir, { query: 'D001' });
  assert.strictEqual(found.reason, 'ready', found.reason);
  console.log(`  (refresh in the PostToolUse check took ${ms} ms on a small project)`);
});

test('T009 AC1/AC2: a partial title selects nothing on the hook path; the whole title still selects', () => {
  const dir = project();
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const partial = progressContext.lookup(dir, { query: 'how does the output look' });
  assert.ok(!partial.ready && !partial.selected, partial.reason);
  const whole = progressContext.lookup(dir, { query: 'what about Table output now' });
  assert.ok(whole.ready && whole.selected.id === 'D001', whole.reason);
});

test('T009 AC3: words in a command option or code span are not a decision change; a sentence still is', () => {
  const { memoryNote } = require('./core/progress-sources');
  assert.strictEqual(memoryNote('Session note', 'Ran git diff --name-only with the --changed flag.').change, false);
  assert.strictEqual(memoryNote('Session note', 'Ran `git log --changed` and the build passed.').decision, '');
  assert.strictEqual(memoryNote('Session note', 'The rule was changed: tickets now name tests.').change, true);
  assert.strictEqual(memoryNote('', '검증 범위 결정을 변경했다: 이제 실제 세션으로 본다.').change, true);
});

test('T010: the session start lists open discussions (not ended ones), drops the list whole when it does not fit, and a prompt carries none', () => {
  const dir = project();
  const { buildMemoryContext } = require('./core/memory-context');
  const start = buildMemoryContext(dir, { source: 'startup' });
  assert.ok(start.includes('## Open Discussions') && start.includes('- D001 — Table output') && start.includes('- D002 — Reader') && !start.includes('D003 — Old work'), start);
  const compact = buildMemoryContext(dir, { source: 'compact' });
  assert.ok(compact.includes('## Open Discussions'), 'after a compaction too');
  const tight = buildMemoryContext(dir, { source: 'startup', maxChars: start.length - 20 });
  assert.ok(!tight.includes('## Open Discussions') && tight.includes('open (.crabshell/discussion/INDEX.md)'), tight);
});

test('Review fixes: a failed call or a write that leaves no document holds nothing; the last ticket of a call is held', () => {
  const dir = project();
  const s = sid();
  require('./doc-watchdog').recordEdit(payload(dir, s, '.crabshell/discussion/D001-table.md', { tool_response: { success: false } }), dir);
  assert.strictEqual(heldWork.readHeld(dir, s), null, 'a failed call');
  require('./doc-watchdog').recordEdit(payload(dir, s, '.crabshell/ticket/D009_T001-gone.md'), dir);
  assert.strictEqual(heldWork.readHeld(dir, s), null, 'a document that does not exist after the call');
  write(dir, '.crabshell/hotfix/H001-x.md', '# H001\n');
  const patch = { hook_event_name: 'PostToolUse', session_id: s, cwd: dir, tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Update File: .crabshell/hotfix/H001-x.md\n@@\n-a\n+b\n*** Update File: .crabshell/ticket/D001_T002-b.md\n@@\n-a\n+b\n*** End Patch' }, tool_response: 'Success.' };
  require('./doc-watchdog').recordEdit(patch, dir);
  assert.strictEqual((heldWork.readHeld(dir, s) || {}).id, 'D001_T002', 'the ticket after a hotfix in one patch');
});

test('Review fixes: a held item stays in a fast lookup that names another ID; a file path or partial words select nothing; the alias or title alone selects', () => {
  const dir = project();
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const both = progressContext.lookup(dir, { query: 'what about D002?', activeId: 'D001' });
  assert.ok(both.progress.items.some(item => item.id === 'D001'), 'the held item is still read');
  assert.ok(!progressContext.lookup(dir, { query: 'output from this table' }).selected, 'unordered words are not the title');
  assert.ok(progressContext.lookup(dir, { query: 'look at table output' }).selected, 'the title, spacing and case ignored');
});

test('Review fixes: a turn about something else does not mark the held work; naming nothing forgets the last reference', async () => {
  const dir = project();
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const s = sid();
  heldWork.noteDocWrite(dir, s, '.crabshell/discussion/D001-table.md');
  const inject = require('./inject-rules');
  const turnState = require('./core/turn-state');
  const run = async text => { let out = ''; const err = console.error; console.error = () => {}; try { await inject.main({ projectDir: dir, host: 'codex', emitContext: v => { out += v; }, hookData: { session_id: s, turn_id: sid(), prompt: text, hook_event_name: 'UserPromptSubmit' } }); } finally { console.error = err; } return out; };
  assert.ok((await run('start')).includes('이 일로 이루려는 것 (D001'), 'the held text the first time');
  assert.deepStrictEqual(turnState.readTurnItems(dir, s), [], 'sending the text alone does not make the turn about it');
  await run('continue');
  assert.deepStrictEqual(turnState.readTurnItems(dir, s), ['D001'], 'a continuation does');
  await run('what is the weather like');
  assert.deepStrictEqual(turnState.readTurnItems(dir, s), [], 'an unrelated turn is not about the held work');
  assert.ok(!heldWork.heldInTurn(dir, s, heldWork.readHeld(dir, s)));
  assert.ok((await run('and the Reader one, D002?')).includes('## Named Item'));
  await run('something else');
  assert.ok((await run('and the Reader one, D002?')).includes('## Named Item'), 'named again after a turn that named nothing');
});

test('Review fixes: a span or a bracketed option is not a decision or a next step, and the span is still shown', () => {
  const { memoryNote } = require('./core/progress-sources');
  assert.strictEqual(memoryNote('Session note', 'Ran git diff (--changed).').change, false);
  const note = memoryNote('Session note', 'Decided to keep `a.b --pending check` as it is.');
  assert.strictEqual(note.next, '');
  assert.ok(note.decision.includes('`a.b --pending check`'), note.decision);
});

  test('Remaining fixes: the longest whole name wins over a longer competing title; a path, even a document path with an ID, names nothing and the title beside it still selects', () => {
  const dir = project();
  const idx = path.join(dir, '.crabshell/discussion/INDEX.md');
  fs.appendFileSync(idx, '| [[D004-driver|D004]] | Table output driver | open | 2026-12-18 | |\n');
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const pick = q => (progressContext.lookup(dir, { query: q }).selected || {}).id || null;
  assert.strictEqual(pick('fix Table output please'), 'D001');
  assert.strictEqual(pick('now the table output driver'), 'D004');
  assert.strictEqual(pick('look at .crabshell/discussion/D001-table.md'), null, 'an ID inside a path');
  assert.strictEqual(pick('fix Table output in src/table.js'), 'D001', 'a file name beside the title');
});

test('Remaining fixes: a partial title match does not make the turn about the held work; items outside a discussion are their own family', async () => {
  const dir = project();
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const s = sid();
  heldWork.noteDocWrite(dir, s, '.crabshell/discussion/D001-table.md');
  const inject = require('./inject-rules');
  const turnState = require('./core/turn-state');
  const run = async text => { const err = console.error; console.error = () => {}; try { await inject.main({ projectDir: dir, host: 'codex', emitContext: () => {}, hookData: { session_id: s, turn_id: sid(), prompt: text, hook_event_name: 'UserPromptSubmit' } }); } finally { console.error = err; } };
  await run('start');
  await run('fix output in the weather service');
  assert.deepStrictEqual(turnState.readTurnItems(dir, s), [], 'a partial match');
  const s2 = sid();
  sessionState.writeSelection(dir, s2, 'H001', { family: null });
  const run2 = async text => { const err = console.error; console.error = () => {}; try { await inject.main({ projectDir: dir, host: 'codex', emitContext: () => {}, hookData: { session_id: s2, turn_id: sid(), prompt: text, hook_event_name: 'UserPromptSubmit' } }); } finally { console.error = err; } };
  write(dir, '.crabshell/hotfix/INDEX.md', '| ID | Title | Status | Created |\n|---|---|---|---|\n| [[H001-a|H001]] | Upload limit | open | 2026-12-18 |\n| [[H002-b|H002]] | Login page | open | 2026-12-18 |\n');
  progressContext.refresh(dir);
  await run2('hello');
  await run2('H002');
  assert.ok(!turnState.readTurnItems(dir, s2).includes('H001'), 'H002 is not in H001\'s family');
});

test('Remaining fixes: a Codex plain-text patch failure holds nothing', () => {
  const dir = project();
  const s = sid();
  const patch = { hook_event_name: 'PostToolUse', session_id: s, cwd: dir, tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Update File: .crabshell/discussion/D001-table.md\n@@\n-a\n+b\n*** End Patch' }, tool_response: 'apply_patch verification failed: Failed to find expected lines' };
  require('./doc-watchdog').recordEdit(patch, dir);
  assert.strictEqual(heldWork.readHeld(dir, s), null);
});

test('Remaining fixes: a name inside another word, a tie, or a path alone selects nothing', () => {
  const dir = project();
  fs.appendFileSync(path.join(dir, '.crabshell/discussion/INDEX.md'), '| [[D005-port|D005]] | Portable outputs | open | 2026-12-18 | |\n');
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const pick = (q, activeId) => (progressContext.lookup(dir, { query: q, activeId }).selected || {}).id || null;
  assert.strictEqual(pick('check portable outputs now'), 'D005', 'not D001 inside "portable outputs"');
  assert.strictEqual(pick('.crabshell/discussion/D001-table.md', 'D001'), null, 'a path alone is not a continuation');
  assert.ok(require('./core/tool-shape').isToolFailure({ output: 'apply_patch verification failed: x' }));
});

test('Third check: whole words on both sides, a finished longer name, paths between words, a title with a file-like word', () => {
  const dir = project();
  fs.appendFileSync(path.join(dir, '.crabshell/discussion/INDEX.md'), '| [[D006-node|D006]] | Node.js support | open | 2026-12-18 | |\n| [[D007-sup|D007]] | Support | open | 2026-12-18 | |\n| [[D008-drv|D008]] | Table output driver | concluded | 2026-12-01 | |\n');
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const pick = (q, activeId) => (progressContext.lookup(dir, { query: q, activeId }).selected || {}).id || null;
  assert.strictEqual(pick('the Readerboard'), null);
  assert.strictEqual(pick('Table outputs here'), null);
  assert.strictEqual(pick('Table src/foo.js output'), null);
  assert.strictEqual(pick('Node.js support next'), 'D006');
  assert.strictEqual(pick('the old Table output driver'), null, 'a finished longer name');
  assert.strictEqual(pick('docs/D001/Makefile'), null);
  assert.strictEqual(pick('src/foo.js?', 'D001'), null);
  assert.strictEqual(require('./core/tool-shape').isToolFailure({ exit_code: 0, output: 'Failed to apply patch regression test passed' }), false);
});

test('Fourth check: names inside paths or before an extension, punctuation inside a name, a title with a slash, explicit success, a hotfix edit', () => {
  const dir = project();
  fs.appendFileSync(path.join(dir, '.crabshell/discussion/INDEX.md'), '| [[D009-ie|D009]] | Import/export | open | 2026-12-18 | |\n| [[D008-drv|D008]] | Table output driver | concluded | 2026-12-01 | |\n');
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const pick = (q, activeId) => (progressContext.lookup(dir, { query: q, activeId }).selected || {}).id || null;
  assert.strictEqual(pick('fix src/Reader.js'), null);
  assert.strictEqual(pick('fix Table-output'), 'D001');
  assert.strictEqual(pick('Table output: driver'), null, 'the finished longer name');
  assert.strictEqual(pick('Import/export'), 'D009');
  assert.strictEqual(pick('docs/D001/Makefile', 'D001'), null);
  assert.strictEqual(require('./core/tool-shape').isToolFailure({ success: true, output: 'Failed to apply patch test passed' }), false);
  const s = sid();
  sessionState.writeSelection(dir, s, 'H001', { family: null });
  require('./core/turn-state').noteTurnItems(dir, s, []);
  write(dir, '.crabshell/hotfix/H001-upload.md', '# H001\n');
  require('./doc-watchdog').recordEdit(payload(dir, s, '.crabshell/hotfix/H001-upload.md'), dir);
  assert.ok(heldWork.heldInTurn(dir, s, heldWork.readHeld(dir, s)), 'editing the held hotfix makes the turn about it');
});

test('Remaining fixes: an option keeps the question mark after it; a code span can be the subject', () => {
  const { memoryNote } = require('./core/progress-sources');
  assert.strictEqual(memoryNote('Note', 'Decided to use --mode=fast?').decision, '');
  assert.strictEqual(memoryNote('Note', 'Ran it with --file=src.changed only.').change, false);
  assert.strictEqual(memoryNote('', '`a.b` 정책 변경했다.').topic, '`a.b`');
  const note = memoryNote('', '`cache` 정책 변경했다.');
  assert.deepStrictEqual([note.topic, note.change], ['`cache`', true]);
});

test('D237_T002: one word of a logbook heading names no work; a multi-word note name, a one-word document title and an ID do', () => {
  const dir = project();
  fs.appendFileSync(path.join(dir, '.crabshell/discussion/INDEX.md'), '| [[D007-sup|D007]] | Support | open | 2026-12-18 | |\n');
  write(dir, '.crabshell/memory/logbook.md', '## 2026-01-13_check\n- ran the hook once\n\n## 2026-01-14_1000\n### Cache policy\n- decided: keep one hour\n\n## 2026-01-15_probe\n- D050 started\n');
  const progressContext = require('./core/progress-context');
  progressContext.setModules(null);
  progressContext.refresh(dir);
  const pick = q => (progressContext.lookup(dir, { query: q }).selected || {}).id || null;
  assert.strictEqual(pick('please check the hook'), null, 'a note known by one word');
  assert.strictEqual(pick('probe the port'), null, 'an ID without a document, titled by a one-word heading');
  assert.strictEqual(pick('check the cache policy'), 'note:Cache policy');
  assert.strictEqual(pick('check Support'), 'D007');
  assert.strictEqual(pick('check D007'), 'D007');
});

runAll().then(() => {
  console.log(`held-work: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  process.exit(failed ? 1 : 0);
});
