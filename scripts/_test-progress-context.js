'use strict';
// D222_T004: the task-progress hook integration (core/progress-context.js) through the real
// hook entry points, with the hook payload shapes they receive: UserPromptSubmit
// (inject-rules main), SessionStart (memory-context), compaction (compaction-context),
// SubagentStart (subagent-context), Codex PostToolUse recorders and the Codex Stop hook
// (adapters/codex/stop.js), and the save paths (delta finalize, Codex memory save).
// The lookup and renderer (core/progress getProgress, core/progress-view renderResume) are
// replaced by small fakes with the D222 shared interface, so this runs before or after the
// sibling tickets land; the observed-change cases use the real core/progress-store.
// Names are generated per run so no rule can lean on one product's words.
//
// Run: node scripts/_test-progress-context.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const progressContext = require('./core/progress-context');
const { buildMemoryContext } = require('./core/memory-context');
const { buildCompactionContext } = require('./core/compaction-context');
const { buildSubagentContext } = require('./core/subagent-context');
const { readSelection, readSessionState } = require('./core/session-state');
const { readEvidence } = require('./core/turn-state');
const injectRules = require('./inject-rules');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-progress-context-'));
const word = () => crypto.randomBytes(3).toString('hex');
let count = 0;

function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

// An existing Crabshell project: documents, a logbook long enough that old entries fall
// outside the start tail, and an entry the keyword snippets can find.
function makeProject(label, { withDocs = true } = {}) {
  const dir = path.join(scratch, `p${++count}-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  const names = { a: `feat${word()}`, b: `feat${word()}`, other: `misc${word()}`, note: `note${word()}` };
  if (withDocs) {
    write(dir, '.crabshell/discussion/D001-a.md', `# D001 - ${names.a}\n`);
    write(dir, '.crabshell/discussion/INDEX.md', '| ID | Title | Status |\n|---|---|---|\n| D001 | a | open |\n| D002 | b | open |\n');
    const entries = [];
    entries.push(`## 2026-10-01_1000 (local 10-01_0300)\n- decided ${names.a} needs sign-in\n`);
    entries.push(`## 2026-10-01_1100 (local 10-01_0400)\n- found ${names.note} tooltip clipped\n`);
    for (let i = 0; i < 80; i++) entries.push(`## 2026-10-${String(2 + (i % 27)).padStart(2, '0')}_${String(1000 + i).slice(-4)} (local x)\n- worked on ${names.other} screen ${i}\n`);
    write(dir, '.crabshell/memory/logbook.md', entries.join('\n'));
  }
  return { dir, names };
}

// Fake lookup with the shared interface. state.mode: missing | throw | incomplete | ready.
const state = { mode: 'ready', items: [], calls: [] };
function item(id, title, decision, extra = {}) {
  return {
    id, title, status: 'in-progress', decision, result: '', next: `check ${title} again`, blocker: '', owner: '',
    conflict: false, history: [], sources: [{ source: `.crabshell/discussion/${id}.md`, line: 1 }], aliases: [], files: [],
    updatedAt: '2026-10-02', ...extra,
  };
}
function fakeGetProgress(projectDir, options) {
  state.calls.push({ projectDir, ...options });
  if (state.mode === 'missing') { const e = new Error("Cannot find module './progress'"); e.code = 'MODULE_NOT_FOUND'; throw e; }
  if (state.mode === 'throw') throw new Error('broken reader');
  const query = String(options.query || '').toLowerCase();
  const matches = state.items.filter(it => query && query.includes(it.title.toLowerCase()));
  let selected = matches.length === 1 ? matches[0] : null;
  if (!selected && !matches.length && options.activeId && (!query || query === 'what is left there?')) selected = state.items.find(it => it.id === options.activeId) || null;
  return {
    items: state.items, selected, candidates: selected ? [] : matches,
    complete: state.mode === 'ready', warnings: [], asOf: '2026-10-03T00:00:00.000Z',
  };
}
function fakeRenderResume(progress, { maxChars } = {}) {
  const text = progress.selected
    ? `RESUME ${progress.selected.id} | decision: ${progress.selected.decision} | next: ${progress.selected.next}`
    : progress.candidates.length ? `CHOOSE ${progress.candidates.map(c => c.id).join(', ')}` : '';
  return maxChars ? text.slice(0, maxChars) : text;
}
// hasData: the project is treated as having progress data (an index or a change file).
function useFakes(extra = {}) {
  progressContext.setModules({ getProgress: fakeGetProgress, renderResume: fakeRenderResume, hasData: () => true, ...extra });
}

async function prompt(projectDir, sessionId, text, turn) {
  let out = '';
  const err = console.error;
  console.error = () => {};
  try {
    await injectRules.main({
      projectDir, host: 'codex', emitContext: value => { out += value; },
      hookData: { session_id: sessionId, turn_id: turn || `turn-${word()}`, prompt: text, hook_event_name: 'UserPromptSubmit' },
    });
  } finally { console.error = err; }
  return out;
}
const session = () => crypto.randomUUID();
// D222_T008: the agent of a session writes a discussion or ticket document: that family is held.
const hold = (dir, sid, id) => require('./core/held-work').noteDocWrite(dir, sid,
  id.includes('_T') ? `.crabshell/ticket/${id}-x.md` : `.crabshell/discussion/${id}-a.md`);

// ---------- before the lookup is ready: the old memory path, unchanged ----------

test('UserPromptSubmit: missing, broken or incomplete lookup gives the same context as before (snippets, no task)', async () => {
  const { dir, names } = makeProject('not-ready');
  state.items = [item('D001', names.a, 'guests may save')];
  const outputs = [];
  for (const mode of ['missing', 'throw', 'incomplete']) {
    state.mode = mode;
    useFakes();
    outputs.push(await prompt(dir, session(), `how is ${names.a} going now?`));
  }
  for (const out of outputs) {
    assert.ok(out.includes('## Relevant Memory Snippets'), 'old keyword snippets still come');
    assert.ok(out.includes(`decided ${names.a} needs sign-in`), 'the old entry is found');
    assert.ok(!out.includes('Current Task'), 'no task section');
  }
  assert.ok(!fs.existsSync(path.join(dir, '.crabshell', 'progress')), 'no progress data written');
});

test('SessionStart: not ready sends the held family text without a focus record; an old-format selection is not held', () => {
  const { dir, names } = makeProject('start-not-ready');
  state.items = [item('D001', names.a, 'guests may save')];
  for (const mode of ['missing', 'throw', 'incomplete']) {
    state.mode = mode;
    useFakes();
    const sid = session();
    hold(dir, sid, 'D001');
    const withTask = buildMemoryContext(dir, { source: 'resume', sessionId: sid });
    assert.ok(withTask.includes('## Current Task (Crabshell progress)') && withTask.includes('이 일로 이루려는 것 (D001'), `mode ${mode}`);
    assert.ok(!withTask.includes('RESUME D001'), `mode ${mode}: no progress record in the held text`);
  }
  // A selection file written before D222_T008 was a prompt's lookup, not held work.
  state.mode = 'ready';
  useFakes();
  const old = session();
  require('./core/session-state').writeSessionState(dir, old, 'progress-selection', { id: 'D001', previousId: null, selectedAt: '2026-12-01T00:00:00.000Z' });
  assert.strictEqual(buildMemoryContext(dir, { source: 'resume', sessionId: old }), buildMemoryContext(dir, { source: 'resume', sessionId: old, includeTask: false }));
  assert.strictEqual(readSelection(dir, old), null);
  assert.strictEqual(require('./core/session-state').readLooked(dir, old).id, 'D001', 'read as the last looked-up item');
});

// ---------- ready: task lookup, snippets, repeats, corrections, switches ----------

test('UserPromptSubmit ready: held work comes from document writes, is sent when it changes, and no prompt changes or clears it', async () => {
  const { dir, names } = makeProject('ready');
  state.mode = 'ready';
  state.items = [item('D001', names.a, 'guests may save on the device'), item('D002', names.b, 'landscape covers fit')];
  useFakes();
  const sid = session();
  const before = await prompt(dir, sid, `how is ${names.a} going now?`);
  assert.ok(before.includes('## Named Item (Crabshell progress)') && before.includes('RESUME D001') && !before.includes('## Current Task'), before);
  assert.strictEqual(readSelection(dir, sid), null, 'the user\'s words hold nothing');
  assert.ok(before.includes('## Relevant Memory Snippets') && before.includes(`decided ${names.a} needs sign-in`));
  const lastCall = state.calls[state.calls.length - 1];
  assert.strictEqual(lastCall.persist, false, 'hook lookup is read-only');
  assert.strictEqual(lastCall.fast, true, 'hook lookup does not read every source');
  assert.strictEqual(lastCall.wholeNames, true, 'only a whole name selects');
  assert.ok(!fs.existsSync(path.join(dir, '.crabshell', 'progress')), 'a prompt writes no progress data');

  hold(dir, sid, 'D001');
  const out = await prompt(dir, sid, 'and then?');
  assert.ok(out.includes('## Current Task (Crabshell progress)') && out.includes('이 일로 이루려는 것 (D001') && !out.includes('RESUME D001'), out);
  assert.strictEqual(readSelection(dir, sid).id, 'D001');
  assert.ok(!(await prompt(dir, sid, 'and then?')).includes('Current Task'), 'unchanged held work is not repeated');
  write(dir, '.crabshell/discussion/D001-a.md', `# D001 - ${names.a}\n\n## Intent\nmembers sync later\n`);
  assert.ok((await prompt(dir, sid, 'and then?')).includes('members sync later'), 'a corrected discussion is sent again');

  const named = await prompt(dir, sid, `and what about ${names.b}?`);
  assert.ok(named.includes('## Named Item') && named.includes('RESUME D002') && named.includes('still D001'), named);
  assert.ok(!named.includes('Task switched'), 'naming another item switches nothing');
  assert.strictEqual(readSelection(dir, sid).id, 'D001');
  assert.ok(!(await prompt(dir, sid, `and what about ${names.b}?`)).includes('## Named Item'), 'the same reference is not repeated');

  const elsewhere = await prompt(dir, sid, `what happened with ${names.note} lately?`);
  assert.ok(elsewhere.includes(`found ${names.note} tooltip clipped`), 'a prompt about something else still gets its logbook snippet');
  assert.ok(!elsewhere.includes('## Current Task'), 'and no repeat of the held work');
  assert.strictEqual(readSelection(dir, sid).id, 'D001', 'an unrelated topic keeps the held work');

  hold(dir, sid, 'D002');
  const switched = await prompt(dir, sid, 'go on');
  assert.ok(switched.includes('RESUME D002') && switched.includes('Task switched from D001 to D002'), switched);
  assert.ok(!switched.includes('guests may save'), 'the previous work\'s record is not carried');
  state.items.push(item('D002_T001', `${names.b} ticket`, 'covers keep the ratio'));
  hold(dir, sid, 'D002_T001');
  const child = await prompt(dir, sid, 'go on');
  assert.ok(child.includes('RESUME D002_T001') && !child.includes('Task switched'), 'a ticket of the held discussion is the same work');

  write(dir, '.crabshell/discussion/INDEX.md', '| ID | Title | Status |\n|---|---|---|\n| D001 | a | open |\n| D002 | b | concluded |\n');
  await prompt(dir, sid, 'and then?');
  assert.strictEqual(readSelection(dir, sid), null, 'a held discussion that ended is let go');
});

test('UserPromptSubmit: explicit ID keeps snippets, a large goal defers them without losing them', async () => {
  const { dir, names } = makeProject('goal-budget');
  const { PROMPT_MAX_CHARS } = require('./core/memory-budgets');
  const query = `What happened with D001 and ${names.note}?`;
  const goal = value => write(dir, '.crabshell/project.md',
    `# Project\n\n## Goal\nOutcome: ${value}\nConfirmed: user, 2026-12-13\n`);
  goal('Initial');
  assert.ok(progressContext.refresh(dir).complete);
  const both = await prompt(dir, session(), query);
  assert.ok(both.includes('## Named Item') && both.includes(`found ${names.note} tooltip clipped`), both);
  const sid = session();
  buildMemoryContext(dir, { source: 'startup', sessionId: sid });
  goal('Updated ' + 'x'.repeat(PROMPT_MAX_CHARS));
  const crowded = await prompt(dir, sid, query);
  assert.ok(crowded.length <= PROMPT_MAX_CHARS && crowded.includes('## Named Item'));
  assert.ok(crowded.includes('Outcome: Updated') && crowded.includes('chars cut]'));
  assert.ok(!crowded.includes('## Relevant Memory Snippets'));
  assert.ok(!readSessionState(dir, sid, 'injected-snippets').headings.includes('2026-10-01_1100 (local 10-01_0400)'), 'an entry that did not fit is not recorded as delivered');
  const { readGoalSent } = require('./core/turn-state');
  assert.ok(readGoalSent(dir, sid).partial);
  const retry = await prompt(dir, sid, query);
  assert.ok(retry.includes(`found ${names.note} tooltip clipped`));

  // A smaller change can fit in full once the task and anchor stop repeating.
  const next = session();
  goal('Original');
  buildMemoryContext(dir, { source: 'startup', sessionId: next });
  const update = () => injectRules.projectGoalUpdate(dir, { session_id: next });
  goal('Final');
  const padding = PROMPT_MAX_CHARS - update().text.length;
  goal('x'.repeat(padding) + 'Final');
  assert.ok((await prompt(dir, next, query)).includes('chars cut]'));
  assert.ok(readGoalSent(dir, next).partial);
  const restored = await prompt(dir, next, query);
  assert.ok(restored.includes('Final') && restored.length <= PROMPT_MAX_CHARS);
  assert.ok(!readGoalSent(dir, next).partial);
});

test('UserPromptSubmit: only snippets that reach the output count as delivered', async () => {
  const { dir, names } = makeProject('snippet-budget');
  const { PROMPT_MEMORY_MAX_CHARS, SNIPPET_CAP_CHARS } = require('./core/memory-budgets');
  const sid = session();
  const query = `How is ${names.a} going?`;
  state.mode = 'ready';
  state.items = [item('D001', names.a, 'decision '.repeat(SNIPPET_CAP_CHARS))];
  useFakes();
  write(dir, '.crabshell/memory/logbook.md',
    `## First\n${names.a} ${names.a} ${'x'.repeat(PROMPT_MEMORY_MAX_CHARS)}\n## Second\n${names.a} follow-up\n`);
  const first = await prompt(dir, sid, query);
  const taskStart = first.indexOf('\n## Named Item');
  assert.ok(taskStart >= 0 && first.length - taskStart <= PROMPT_MEMORY_MAX_CHARS);
  assert.ok(first.includes('### First') && first.includes('chars cut]') && !first.includes('### Second'));
  assert.deepStrictEqual(readSessionState(dir, sid, 'injected-snippets').headings, ['First']);
  const second = await prompt(dir, sid, query);
  assert.ok(second.includes('### Second') && !second.includes('### First') && !second.includes('## Named Item'));
  const other = session();
  const error = console.error;
  try {
    console.error = () => {};
    await injectRules.main({ projectDir: dir, hookData: { session_id: other, prompt: query },
      emitContext: () => { throw new Error('delivery failed'); } });
  } finally { console.error = error; }
  assert.strictEqual(readSessionState(dir, other, 'injected-snippets'), null);
  assert.ok((await prompt(dir, other, query)).includes('### First'));
});

test('UserPromptSubmit: a project without progress data is not looked up at all', async () => {
  const { dir, names } = makeProject('no-data');
  let called = 0;
  progressContext.setModules({ getProgress: () => { called++; return {}; } });
  const out = await prompt(dir, session(), `how is ${names.a} going now?`);
  assert.strictEqual(called, 0, 'no index and no change file: no lookup');
  assert.ok(out.includes('## Relevant Memory Snippets'), 'old snippets');
});

test('UserPromptSubmit: parallel sessions keep their own task', async () => {
  const { dir, names } = makeProject('parallel');
  state.mode = 'ready';
  state.items = [item('D001', names.a, 'x'), item('D002', names.b, 'y')];
  useFakes();
  const s1 = session();
  const s2 = session();
  hold(dir, s1, 'D001');
  hold(dir, s2, 'D002');
  assert.ok((await prompt(dir, s1, 'what is left there?')).includes('이 일로 이루려는 것 (D001'));
  assert.ok((await prompt(dir, s2, 'what is left there?')).includes('RESUME D002'), 'without a discussion file, its record');
  assert.strictEqual(readSelection(dir, s1).id, 'D001');
  assert.strictEqual(readSelection(dir, s2).id, 'D002');
  const s1Again = await prompt(dir, s1, 'what is left there?');
  assert.ok(!s1Again.includes('D002'), 'the other session\'s task does not leak');
});

test('UserPromptSubmit: several matching tasks attach nothing and the snippets stay', async () => {
  const { dir, names } = makeProject('ambiguous');
  state.mode = 'ready';
  state.items = [item('D001', names.a, 'x'), item('D009', `${names.a}x`, 'y')];
  useFakes();
  const sid = session();
  const out = await prompt(dir, sid, `how is ${names.a} or ${names.a}x going now?`);
  assert.ok(!out.includes('(Crabshell progress)'), out);
  assert.ok(out.includes('## Relevant Memory Snippets'), 'snippets stay');
  assert.strictEqual(readSelection(dir, sid), null, 'nothing held');
});

// ---------- session start, compaction, worker hand-off ----------

test('SessionStart ready: the session task comes back, the logbook tail gives up its room, the next prompt does not repeat it', async () => {
  const { dir, names } = makeProject('start-ready');
  state.mode = 'ready';
  state.items = [item('D001', names.a, 'guests may save')];
  useFakes();
  const sid = session();
  hold(dir, sid, 'D001');
  const old = buildMemoryContext(dir, { source: 'startup', sessionId: sid, includeTask: false });
  const ctx = buildMemoryContext(dir, { source: 'startup', sessionId: sid });
  assert.ok(ctx.includes('## Current Task (Crabshell progress)') && ctx.includes('이 일로 이루려는 것 (D001'));
  assert.ok(ctx.includes('not user authority to resume'), 'authority boundary');
  const { loadedMemoryHeadings } = require('./core/memory-context');
  assert.ok(loadedMemoryHeadings(ctx).length <= loadedMemoryHeadings(old).length, 'the logbook tail is not longer than before');
  assert.ok(ctx.includes(names.other) && old.includes(names.other), 'the recent logbook comes with the held work too (D240)');
  const recent = readSessionState(dir, sid, 'injected-snippets').headings;
  assert.deepStrictEqual(recent, loadedMemoryHeadings(ctx), 'the start records the logbook entries it carried');
  const resumedSame = buildMemoryContext(dir, { source: 'resume', sessionId: sid });
  assert.ok(!resumedSame.includes('Current Task') && !resumedSame.includes(names.other), 'resume omits unchanged task and logbook tail (D230)');
  assert.deepStrictEqual(readSessionState(dir, sid, 'injected-snippets').headings, recent, 'a resume keeps that record');
  const next = await prompt(dir, sid, 'what is left there?');
  assert.ok(!next.includes('Current Task'), 'not repeated after the start carried it');

  const fresh = buildMemoryContext(dir, { source: 'clear', sessionId: sid });
  assert.ok(!fresh.includes('Current Task'), '/clear starts without it');
  const afterClear = await prompt(dir, sid, 'what is left there?');
  assert.ok(afterClear.includes('이 일로 이루려는 것 (D001'), 'after a start that did not carry it, the next prompt sends it');
});

test('Compaction: the held work is pinned before the document list; the list narrows only after a turn about it', () => {
  const { dir, names } = makeProject('compact');
  for (let i = 10; i < 70; i++) {
    fs.appendFileSync(path.join(dir, '.crabshell/discussion/INDEX.md'), `| D0${i} | filler ${word()} ${'x'.repeat(60)} | open |\n`);
  }
  fs.appendFileSync(path.join(dir, '.crabshell/discussion/INDEX.md'), '| D777 | the selected work | open |\n');
  state.mode = 'ready';
  state.items = [item('D777', names.a, 'guests may save')];
  useFakes();
  const sid = session();
  hold(dir, sid, 'D777');
  const { noteTurnItems } = require('./core/turn-state');
  const { MAX_CONTEXT_CHARS } = require('./core/compaction-context');
  noteTurnItems(dir, sid, ['D777']);
  const ctx = buildCompactionContext(dir, { sessionId: sid });
  assert.ok(ctx.length <= MAX_CONTEXT_CHARS, `length ${ctx.length}`);
  const at = ctx.indexOf('RESUME D777');
  assert.ok(at > 0 && at < ctx.indexOf('### Active Documents'), 'pinned before the bounded part');
  const own = ctx.indexOf('D777: the selected work');
  assert.ok(own > 0 && !ctx.includes('D010:'), 'only the documents of the held work remain');
  assert.ok(ctx.includes(names.other), 'the recent logbook stays (D240)');
  assert.strictEqual(readEvidence(dir, sid).id, 'D777');
  noteTurnItems(dir, sid, []);
  const other = buildCompactionContext(dir, { sessionId: sid });
  assert.ok(other.includes('RESUME D777') && other.includes('D010:'), 'a turn about something else keeps the whole list');
  state.mode = 'incomplete';
  const plain = buildCompactionContext(dir, { sessionId: sid });
  assert.ok(!plain.includes('Current Task'), 'no discussion file and no ready lookup: nothing to carry');
  assert.ok(plain.includes('D010:'), 'the full active list');
  assert.strictEqual(readEvidence(dir, sid), null, 'forgotten, so the next ready prompt sends it');
});

test('SubagentStart: the held work reaches a worker of a turn about it, framed by the brief; otherwise the old context', () => {
  const { dir, names } = makeProject('worker');
  state.mode = 'ready';
  state.items = [item('D001', names.a, 'guests may save')];
  useFakes();
  const sid = session();
  hold(dir, sid, 'D001');
  const { noteTurnItems } = require('./core/turn-state');
  noteTurnItems(dir, sid, []);
  assert.strictEqual(buildSubagentContext(dir, { payload: { session_id: sid } }), buildSubagentContext(dir), 'a turn about something else: as before');
  noteTurnItems(dir, sid, ['D001']);
  const withTask = buildSubagentContext(dir, { payload: { session_id: sid, agent_type: 'general-purpose' } });
  assert.ok(withTask.includes('이 일로 이루려는 것 (D001') && withTask.includes('does not widen them'));
  assert.ok(withTask.includes('## Worker Contract'), 'worker rules intact');
  assert.strictEqual(buildSubagentContext(dir, { payload: { agent_type: 'general-purpose' } }), buildSubagentContext(dir), 'no session: as before');
});

// ---------- Codex: observed changes stored only at the end of a turn ----------

async function postToolUse(projectDir, payload) {
  const { CHECKS } = require('./adapters/codex/post-tool-use');
  const { runChecks } = require('./core/dispatch');
  return runChecks(CHECKS, payload, projectDir);
}
// The Codex Stop hook as the host runs it; it prints nothing.
function stop(projectDir, payload) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'adapters', 'codex', 'stop.js')],
    { cwd: projectDir, input: JSON.stringify({ hook_event_name: 'Stop', cwd: projectDir, ...payload }), encoding: 'utf8', windowsHide: true });
  assert.deepStrictEqual([result.status, result.stdout], [0, ''], result.stderr);
}
const patch = files => `*** Begin Patch\n${files.map(f => `*** Add File: ${f}\n+hello`).join('\n')}\n*** End Patch`;

test('Codex first work in a folder without documents or git: the Stop stores observed paths once', async () => {
  const { dir } = makeProject('docless', { withDocs: false });
  progressContext.setModules(null); // the real progress-store
  const sid = session();
  const file = `src/${word()}.txt`;
  write(dir, file, 'hello');
  await postToolUse(dir, { session_id: sid, cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: patch([file, '.crabshell/x.md', '../outside.txt', '.git/config']) }, tool_response: 'Success. Updated the following files' });
  assert.deepStrictEqual(readSessionState(dir, sid, progressContext.OBSERVED_STATE).files, [file], 'only the project file');
  assert.ok(!fs.existsSync(path.join(dir, '.crabshell', 'progress')), 'nothing stored before Stop');

  stop(dir, { session_id: sid, is_interrupt: true });
  assert.ok(!fs.existsSync(path.join(dir, '.crabshell', 'progress', 'changes.jsonl')), 'an interrupted turn stores nothing');

  stop(dir, { session_id: sid });
  const { loadChanges, progressPaths } = require('./core/progress-store');
  const stored = loadChanges(progressPaths(dir).changes).changes;
  assert.strictEqual(stored.length, 1, JSON.stringify(stored));
  assert.deepStrictEqual([stored[0].type, stored[0].target, stored[0].source, stored[0].value], ['observed', file, file, file]);
  assert.strictEqual(readSessionState(dir, sid, progressContext.OBSERVED_STATE), null, 'the list is cleared');

  stop(dir, { session_id: sid });
  assert.strictEqual(loadChanges(progressPaths(dir).changes).changes.length, 1, 'a retried Stop stores nothing twice');
});

test('Codex: a failed call or a question-only turn records nothing; a selected task becomes the target', async () => {
  const { dir, names } = makeProject('codex-target');
  progressContext.setModules(null);
  const sid = session();
  const file = `lib/${word()}.js`;
  await postToolUse(dir, { session_id: sid, cwd: dir, tool_name: 'apply_patch', tool_input: { command: patch([file]) }, tool_response: { success: false, error: 'rejected' } });
  assert.strictEqual(readSessionState(dir, sid, progressContext.OBSERVED_STATE), null, 'failed call');
  stop(dir, { session_id: sid });
  assert.ok(!fs.existsSync(path.join(dir, '.crabshell', 'progress')), 'question-only turn writes no progress data');

  state.mode = 'ready';
  state.items = [item('D001', names.a, 'x')];
  require('./core/session-state').writeSelection(dir, sid, 'D001');
  // D222_T008: the held work is the target only in a turn about it.
  require('./core/turn-state').noteTurnItems(dir, sid, ['D001']);
  await postToolUse(dir, { session_id: sid, cwd: dir, tool_name: 'apply_patch', tool_input: { command: patch([`${file}.missing`]) }, tool_response: 'Failed to apply patch' });
  assert.strictEqual(readSessionState(dir, sid, progressContext.OBSERVED_STATE), null, 'a patch whose file is not there is not a change');
  write(dir, file, 'x');
  await postToolUse(dir, { session_id: sid, cwd: dir, tool_name: 'apply_patch', tool_input: { command: patch([file]) }, tool_response: 'Success.' });
  stop(dir, { session_id: sid });
  const { loadChanges, progressPaths } = require('./core/progress-store');
  const stored = loadChanges(progressPaths(dir).changes).changes;
  assert.deepStrictEqual([stored[0].target, stored[0].source], ['D001', file]);
  // A turn about something else: the change is kept under its own path.
  require('./core/turn-state').noteTurnItems(dir, sid, []);
  const other = `lib/${word()}.js`;
  write(dir, other, 'y');
  await postToolUse(dir, { session_id: sid, cwd: dir, tool_name: 'apply_patch', tool_input: { command: patch([other]) }, tool_response: 'Success.' });
  stop(dir, { session_id: sid });
  const later = loadChanges(progressPaths(dir).changes).changes.find(change => change.source === other);
  assert.strictEqual(later.target, other);
});

test('Codex: a store failure keeps the change for the next Stop with the same key', () => {
  const { dir } = makeProject('retry', { withDocs: false });
  const sid = session();
  progressContext.noteObserved(dir, sid, ['a.txt', 'b.txt']);
  const keys = [];
  let fail = true;
  progressContext.setModules({ appendChange: (p, change) => { if (fail && change.value === 'b.txt') throw new Error('disk busy'); keys.push(change.key); return change; } });
  const first = progressContext.flushObserved(dir, sid);
  assert.deepStrictEqual([first.stored, first.failed], [1, 1]);
  assert.deepStrictEqual(readSessionState(dir, sid, progressContext.OBSERVED_STATE).files, ['b.txt']);
  fail = false;
  const second = progressContext.flushObserved(dir, sid);
  assert.deepStrictEqual([second.stored, second.failed], [1, 0]);
  assert.ok(keys[1].endsWith(':b.txt') && keys[0].split(':').slice(0, 3).join() === keys[1].split(':').slice(0, 3).join(), 'same list key');
});

// ---------- save paths refresh after the commit ----------

test('refresh: persist after a save, skipped without an index when build is off, failures reported not thrown', () => {
  const { dir } = makeProject('refresh');
  const calls = [];
  const snapshot = (p, opts) => { calls.push(opts); return { complete: true, warnings: [] }; };
  progressContext.setModules({ snapshot, progressPaths: p => ({ index: path.join(p, '.crabshell', 'progress', 'index.json') }) });
  assert.strictEqual(progressContext.refresh(dir, { build: false }).reason, 'no-index');
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(progressContext.refresh(dir).refreshed, true);
  assert.deepStrictEqual(calls[0], { persist: true, fast: false });
  progressContext.setModules({ snapshot: () => ({ warnings: [{ code: 'save-failed' }] }) });
  assert.strictEqual(progressContext.refresh(dir).reason, 'save-failed');
  progressContext.setModules({ snapshot: () => { throw new Error('x'); } });
  assert.strictEqual(progressContext.refresh(dir).refreshed, false);
});

test('Codex memory save and Claude delta finalize refresh once, after the entry is in the logbook', () => {
  const { dir } = makeProject('saves');
  const seen = [];
  const logbook = path.join(dir, '.crabshell', 'memory', 'logbook.md');
  progressContext.setModules({ snapshot: () => { seen.push(fs.readFileSync(logbook, 'utf8')); return { complete: true, warnings: [] }; } });
  const log = console.log;
  console.log = () => {};
  try { require('./codex-memory').save({ _: [], message: `note ${word()}`, 'project-dir': dir }); } finally { console.log = log; }
  assert.strictEqual(seen.length, 1);
  assert.ok(seen[0].includes('### Codex session note'), 'refresh ran after the append');

  const { DELTA_TEMP_FILE, MEMORY_DIR } = require('./constants');
  const memoryDir = path.join(dir, '.crabshell', MEMORY_DIR);
  fs.writeFileSync(path.join(memoryDir, DELTA_TEMP_FILE), '--- [2026-10-03T00:00:00Z] session=abcd1234 ---\nuser asked\n');
  const { prepareDelta, finalizeDelta } = require('./core/delta-transaction');
  const job = prepareDelta(dir);
  assert.throws(() => finalizeDelta(dir, job.jobId, job.summaryFile), /not found/);
  assert.strictEqual(seen.length, 1, 'a failed finalize does not refresh');
  const summary = `- summarized ${word()}`;
  fs.writeFileSync(job.summaryFile, summary);
  const result = finalizeDelta(dir, job.jobId, job.summaryFile);
  assert.strictEqual(result.completed, true);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(result, 'progress'), false, 'the save result is unchanged');
  assert.strictEqual(seen.length, 2);
  assert.ok(seen[1].includes(summary), 'refresh ran after the commit');
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log('PASS:', name); }
    catch (e) { failed++; console.log('FAIL:', name, '--', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e); }
    finally { progressContext.setModules(null); state.calls = []; }
  }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
