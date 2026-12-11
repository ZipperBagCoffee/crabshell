'use strict';
// D149_T001: memory notices (pending save, pending archive summaries, the Codex note) are
// decided once per host turn. An execution request saves before other work; any other turn
// answers first and saves in the same response; a notice given answer-first that saw no
// progress by the next turn comes back as before-other-work. Turn numbers come from real
// Claude Code 2.1.319 captures (fixtures/hook-payloads).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const turnStart = require('./fixtures/hook-payloads/native/claude-UserPromptSubmit-turn-start.json');
const queued = require('./fixtures/hook-payloads/native/claude-UserPromptSubmit-queued.json');
const { notePrompt } = require('./core/turn-state');
const { readSessionState, writeSessionState, stateFile } = require('./core/session-state');
const { MEMORY_DIR, INDEX_FILE, DELTA_TEMP_FILE } = require('./constants');

let notice;
try { notice = require('./core/memory-notice'); } catch (error) { notice = { loadError: error }; }
// D220_T003: a detached worker saves; a notice is given only when the worker failed or stalled.
let worker = null;
try { worker = require('./memory-worker'); } catch (_) { worker = null; }
const WORKER_STATE = 'memory-worker.json';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); } catch (error) { failed++; console.log(`FAIL: ${name} -- ${error.message}`); }
}

const created = [];
// workerFailed: the background worker recorded a failure for each pending kind, so the
// notice rules below (wording, timing) are exercised; the worker's own rules are tested apart.
function project({ delta = false, rotated = [], index = {}, workerFailed = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-memory-notice-'));
  created.push(root);
  const memory = path.join(root, '.crabshell', MEMORY_DIR);
  fs.mkdirSync(memory, { recursive: true });
  const fullIndex = { ...index };
  if (delta) {
    fullIndex.deltaReady = true;
    // Enough input to pass the pending threshold (core/memory-notice checkDeltaPending).
    fs.writeFileSync(path.join(memory, DELTA_TEMP_FILE), 'pending input line\n'.repeat(2000));
  }
  if (rotated.length) fullIndex.rotatedFiles = rotated.map(file => ({ file, summaryGenerated: false }));
  fs.writeFileSync(path.join(memory, INDEX_FILE), JSON.stringify(fullIndex));
  if (workerFailed && worker) for (const kind of ['delta', 'rotate']) worker.recordFailure(memory, kind, 'test: worker failed');
  return { root, memory, index: fullIndex };
}
const writeWorkerState = (p, state) => fs.writeFileSync(path.join(p.memory, WORKER_STATE), JSON.stringify(state));
const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString();

const nextTurn = { ...turnStart, prompt_id: 'd149-next-turn-0000' };
const thirdTurn = { ...turnStart, prompt_id: 'd149-third-turn-0000' };
const noTurn = { session_id: turnStart.session_id, hook_event_name: 'UserPromptSubmit', prompt: 'What changed?' };

function decide(p, payload, { intent = 'question', newTurn = true, host = 'claude' } = {}) {
  return notice.memoryNotices(p.root, payload, { host, intent, newTurn, index: p.index });
}

// The expected wording comes from the notice module itself: these tests check which notice
// is chosen and when, not how it is phrased, so rewording a notice breaks none of them.
const firm = (name, files) => notice.noticeText(name, { firm: true, files });
const answerFirst = (name, files) => notice.noticeText(name, { firm: false, files });

test('module loads', () => {
  assert.ok(!notice.loadError, notice.loadError && notice.loadError.message);
});

test('each notice has two different wordings, both carrying its trigger and its skill call', () => {
  for (const [name, row] of Object.entries(notice.NOTICES)) {
    assert.notStrictEqual(firm(name), answerFirst(name), name);
    for (const text of [firm(name), answerFirst(name)]) {
      assert.ok(text.includes(row.header), `${name} header`);
      assert.ok(text.includes(`skill="${row.skill}"`), `${name} skill call`);
    }
  }
});

// AC1 — the turn's first prompt is told apart from a queued prompt of the same turn.
test('notePrompt: first prompt of a turn is newTurn, a queued prompt of the same turn is not', () => {
  const p = project();
  assert.strictEqual(notePrompt(p.root, turnStart, { intent: 'question', userAuthored: true }).newTurn, true);
  assert.strictEqual(notePrompt(p.root, queued, { intent: 'default', userAuthored: false }).newTurn, false);
  assert.strictEqual(notePrompt(p.root, nextTurn, { intent: 'question', userAuthored: true }).newTurn, true);
});

test('notePrompt: a same-turn prompt keeps other fields of the turn record; a new turn starts clean', () => {
  const p = project();
  notePrompt(p.root, turnStart, { intent: 'question', userAuthored: true });
  const stored = readSessionState(p.root, turnStart.session_id, 'turn', null);
  writeSessionState(p.root, turnStart.session_id, 'turn', { ...stored, extraField: 'kept' });
  notePrompt(p.root, queued, { intent: 'default', userAuthored: false });
  assert.strictEqual(readSessionState(p.root, turnStart.session_id, 'turn', null).extraField, 'kept');
  notePrompt(p.root, nextTurn, { intent: 'question', userAuthored: true });
  assert.strictEqual(readSessionState(p.root, turnStart.session_id, 'turn', null).extraField, undefined);
});

test('notePrompt: a payload without a turn number counts as a new turn every time', () => {
  const p = project();
  assert.strictEqual(notePrompt(p.root, noTurn, { intent: 'question', userAuthored: true }).newTurn, true);
  assert.strictEqual(notePrompt(p.root, noTurn, { intent: 'question', userAuthored: true }).newTurn, true);
});

// AC2 — wording by intent; nothing on a later prompt of the turn.
test('a question turn gets the answer-first save notice', () => {
  const p = project({ delta: true });
  const out = decide(p, turnStart, { intent: 'question' });
  assert.strictEqual(out.context, answerFirst('delta'));
  assert.deepStrictEqual(out.stderr, [notice.NOTICES.delta.signal([])]);
});

test('an execution turn gets the before-other-work save notice', () => {
  const p = project({ delta: true });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, firm('delta'));
});

test('a later prompt of the same turn gets no memory notice', () => {
  const p = project({ delta: true });
  decide(p, turnStart, { intent: 'question' });
  const out = decide(p, queued, { intent: 'default', newTurn: false });
  assert.strictEqual(out.context, '');
  assert.deepStrictEqual(out.stderr, []);
});

// AC3 — a missed answer-first notice comes back as before-other-work.
test('answer-first notice with no progress by the next turn comes back before other work', () => {
  const p = project({ delta: true });
  assert.strictEqual(decide(p, turnStart, { intent: 'question' }).context, answerFirst('delta'));
  assert.strictEqual(decide(p, nextTurn, { intent: 'question' }).context, firm('delta'));
});

test('progress on the save (a prepared job) keeps the next turn answer-first', () => {
  const p = project({ delta: true });
  decide(p, turnStart, { intent: 'question' });
  p.index.deltaJob = { id: 'job-after-notice', status: 'ready' };
  assert.strictEqual(decide(p, nextTurn, { intent: 'question' }).context, answerFirst('delta'));
});

test('after a before-other-work notice the next question turn is answer-first again', () => {
  const p = project({ delta: true });
  decide(p, turnStart, { intent: 'question' });
  assert.strictEqual(decide(p, nextTurn, { intent: 'question' }).context, firm('delta'));
  assert.strictEqual(decide(p, thirdTurn, { intent: 'question' }).context, answerFirst('delta'));
});

test('without a turn number every prompt gets the before-other-work notice (old behavior)', () => {
  const p = project({ delta: true });
  assert.strictEqual(decide(p, noTurn, { intent: 'question' }).context, firm('delta'));
  assert.strictEqual(decide(p, noTurn, { intent: 'question' }).context, firm('delta'));
});

// AC4 — Codex, nothing pending, archive summaries.
test('Codex gets only its pending note, never a Claude skill trigger', () => {
  const p = project({ delta: true, rotated: ['logbook_20260101_000000.md'] });
  const out = decide(p, { ...turnStart, turn_id: 'codex-turn' }, { intent: 'question', host: 'codex' });
  assert.ok(out.context.includes(notice.CODEX_PENDING), out.context);
  for (const row of Object.values(notice.NOTICES)) {
    assert.ok(!(out.context + out.stderr.join('\n')).includes(row.header), out.context);
  }
});

test('nothing pending gives nothing and clears the record', () => {
  const p = project({ delta: true });
  decide(p, turnStart, { intent: 'question' });
  fs.rmSync(path.join(p.memory, DELTA_TEMP_FILE));
  p.index.deltaReady = false;
  const out = decide(p, nextTurn, { intent: 'question' });
  assert.strictEqual(out.context, '');
  const record = readSessionState(p.root, turnStart.session_id, notice.STATE_NAME, {});
  assert.strictEqual(record.delta, undefined);
});

test('archive summaries follow the same rules and name the files', () => {
  const files = ['logbook_20260101_000000.md'];
  const p = project({ rotated: files });
  assert.strictEqual(decide(p, turnStart, { intent: 'question' }).context, answerFirst('rotate', files));
  assert.strictEqual(decide(p, nextTurn, { intent: 'question' }).context, firm('rotate', files));
});

test('the pending-save size comes from the project config, with the module default otherwise', () => {
  const small = 'x'.repeat(Math.floor(notice.MIN_DELTA_SIZE / 2));
  const withoutConfig = project({ index: { deltaReady: true } });
  fs.writeFileSync(path.join(withoutConfig.memory, DELTA_TEMP_FILE), small);
  assert.strictEqual(decide(withoutConfig, turnStart, { intent: 'execution' }).context, '');
  const withConfig = project({ index: { deltaReady: true } });
  fs.writeFileSync(path.join(withConfig.memory, DELTA_TEMP_FILE), small);
  fs.writeFileSync(path.join(withConfig.memory, 'config.json'), JSON.stringify({ deltaMinBytes: small.length - 1 }));
  assert.strictEqual(decide(withConfig, turnStart, { intent: 'execution' }).context, firm('delta'));
});

// AC5 — a broken record never throws and errs toward saving first.
test('a corrupt notice record gives the before-other-work notice without throwing', () => {
  const p = project({ delta: true });
  const file = stateFile(p.root, turnStart.session_id, notice.STATE_NAME);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ not json');
  assert.strictEqual(decide(p, turnStart, { intent: 'question' }).context, firm('delta'));
});

// D189_T003 — once this session's main agent opened a notice's skill (PostToolUse of the
// Skill call, through the skill tracker), the notice asks for the skill's steps without a
// new Skill call. Compaction forgets it (_test-memory-notice-timing.js runs that path).
const { noteSkillLoaded } = require('./core/skill-flag');
const skillCall = (skill, extra = {}) => ({
  hook_event_name: 'PostToolUse', session_id: turnStart.session_id, tool_name: 'Skill', tool_input: { skill }, tool_response: {}, ...extra,
});
const trackSkill = (call, root) => noteSkillLoaded(root, call);
const loadedFirm = (name, files) => notice.noticeText(name, { firm: true, files, loaded: true });
const loadedAnswerFirst = (name, files) => notice.noticeText(name, { firm: false, files, loaded: true });

test('a notice for a skill the session already loaded names the skill and asks for no Skill call, in both wordings', () => {
  for (const [name, row] of Object.entries(notice.NOTICES)) {
    for (const wording of [{ firm: true }, { firm: false }]) {
      const text = notice.noticeText(name, { ...wording, loaded: true });
      assert.notStrictEqual(text, notice.noticeText(name, wording), name);
      assert.ok(text.includes(row.header), `${name} header`);
      assert.ok(text.includes(row.skill), `${name} names its skill`);
      assert.ok(!text.includes(`skill="${row.skill}"`), `${name} still asks for a Skill call`);
    }
  }
});

test('after the session opened memory-delta, its later save notices ask for the steps, not a new Skill call', () => {
  const p = project({ delta: true });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, firm('delta'));
  trackSkill(skillCall('crabshell:memory-delta'), p.root);
  assert.strictEqual(decide(p, nextTurn, { intent: 'execution' }).context, loadedFirm('delta'));
  assert.strictEqual(decide(p, thirdTurn, { intent: 'question' }).context, loadedAnswerFirst('delta'));
});

test('a subagent opening memory-delta (agent_id) does not count for the main agent', () => {
  const p = project({ delta: true });
  trackSkill(skillCall('crabshell:memory-delta', { agent_id: 'a-sub-0001', agent_type: 'general-purpose' }), p.root);
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, firm('delta'));
});

test('another session opening memory-delta does not count for this session', () => {
  const p = project({ delta: true });
  trackSkill(skillCall('crabshell:memory-delta', { session_id: 'ffffffff-9999-4999-8999-999999999999' }), p.root);
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, firm('delta'));
});

test('each notice reads its own skill: memory-delta loaded leaves the archive notice asking for its call', () => {
  const files = ['logbook_20260101_000000.md'];
  const p = project({ delta: true, rotated: files });
  trackSkill(skillCall('memory-delta'), p.root);
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, loadedFirm('delta') + firm('rotate', files));
  trackSkill(skillCall('crabshell:memory-rotate'), p.root);
  assert.strictEqual(decide(p, nextTurn, { intent: 'execution' }).context, loadedFirm('delta') + loadedFirm('rotate', files));
});

test('Codex never gets the loaded wording', () => {
  const p = project({ delta: true });
  trackSkill(skillCall('memory-delta'), p.root);
  assert.strictEqual(decide(p, { ...turnStart, turn_id: 'codex-turn' }, { intent: 'execution', host: 'codex' }).context, `\n${notice.CODEX_PENDING}\n`);
});

// D220_T003 — the notice waits on the background worker: nothing while it saves or has not
// failed; the notice when it failed, or when its request or the job outlived the worker timeout.
test('a pending save with no worker failure and nothing stale gives no notice (the worker saves it)', () => {
  const p = project({ delta: true, workerFailed: false });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, '');
  writeWorkerState(p, { requestedAt: new Date().toISOString(), timeoutMs: 600000 });
  assert.strictEqual(decide(p, nextTurn, { intent: 'execution' }).context, '');
});

test('a live worker hides the notice even after a recorded failure', () => {
  const p = project({ delta: true });
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(p.memory, 'memory-worker.lock'), JSON.stringify({ pid: process.pid, token: 'live', startedAt: now, heartbeatAt: now, timeoutMs: 600000 }));
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, '');
});

test('a start request older than the worker timeout that never finished brings the notice', () => {
  const p = project({ delta: true, workerFailed: false });
  writeWorkerState(p, { requestedAt: minutesAgo(11), timeoutMs: 600000 });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, firm('delta'));
  writeWorkerState(p, { requestedAt: minutesAgo(11), finishedAt: minutesAgo(10), timeoutMs: 600000 });
  assert.strictEqual(decide(p, nextTurn, { intent: 'execution' }).context, '');
});

test('a prepared job older than the worker timeout with no live worker brings the notice', () => {
  const p = project({ index: { deltaJob: { id: '11111111-2222-4333-8444-555555555555', status: 'ready', preparedAt: minutesAgo(11) } }, workerFailed: false });
  const input = path.join(p.memory, 'delta-jobs', '11111111-2222-4333-8444-555555555555', 'input.txt');
  fs.mkdirSync(path.dirname(input), { recursive: true });
  fs.writeFileSync(input, 'prepared input\n');
  writeWorkerState(p, { timeoutMs: 600000 });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, firm('delta'));
  p.index.deltaJob.preparedAt = new Date().toISOString();
  assert.strictEqual(decide(p, nextTurn, { intent: 'execution' }).context, '');
});

test('a failure older than the latest start request is superseded by that run: no notice', () => {
  const p = project({ delta: true, workerFailed: false });
  writeWorkerState(p, { requestedAt: minutesAgo(1), failures: { delta: { at: minutesAgo(2), reason: 'old' } }, timeoutMs: 600000 });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, '');
});

test('an archive waiting longer than the worker timeout brings the archive notice', () => {
  const files = ['logbook_20260101_000000.md'];
  const p = project({ rotated: files, workerFailed: false });
  assert.strictEqual(decide(p, turnStart, { intent: 'execution' }).context, '');
  p.index.rotatedFiles[0].rotatedAt = minutesAgo(11);
  writeWorkerState(p, { timeoutMs: 600000 });
  assert.strictEqual(decide(p, nextTurn, { intent: 'execution' }).context, firm('rotate', files));
});

test('Codex keeps its pending note without a worker failure (no worker runs for it)', () => {
  const p = project({ delta: true, workerFailed: false });
  assert.strictEqual(decide(p, { ...turnStart, turn_id: 'codex-turn' }, { intent: 'execution', host: 'codex' }).context, `\n${notice.CODEX_PENDING}\n`);
});

for (const dir of created) fs.rmSync(dir, { recursive: true, force: true });
console.log(`\nmemory-notice: ${passed} passed, ${failed} failed out of ${passed + failed}`);
process.exitCode = failed ? 1 : 0;
