// _test-inject-per-turn.js — D194_T002: per-turn injection of inject-rules.js
// (whole-word memory snippet matching, no repeated sections within one turn, no index lock
// when nothing is written). Every case runs the hook as the host does, in a temp project.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const entry = path.join(__dirname, 'inject-rules.js');
const mod = require(entry);

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS: ' + name); } catch (error) { failed++; console.log('FAIL: ' + name + ' --- ' + error.message); }
}

const created = [];
function project(memoryMd) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-per-turn-'));
  created.push(root);
  const memory = path.join(root, '.crabshell', 'memory');
  fs.mkdirSync(memory, { recursive: true });
  if (memoryMd) fs.writeFileSync(path.join(memory, 'logbook.md'), memoryMd);
  return root;
}
function section(heading, body) { return '## ' + heading + '\n' + body + '\n\n'; }

// --- AC1: whole-word matching for Latin words, part matching for Korean ---
test('AC1 "you" and "add" inside other words do not match a memory section', () => {
  const root = project(section('Session young', 'the young team will address the open items'));
  assert.strictEqual(mod.getRelevantMemorySnippets(root, 'can you fix the add button'), null);
});

test('AC1 twin: the words standing alone still match', () => {
  const root = project(section('Session whole', 'we add a new flow here') + section('Session other', 'young address'));
  const out = mod.getRelevantMemorySnippets(root, 'can you fix the add button');
  assert.ok(out && out.includes('Session whole'), 'whole word "add" matches');
  assert.ok(!out.includes('Session other'), 'the section with only embedded words stays out');
});

test('AC1 a pronoun alone in a section does not match (stop word)', () => {
  const root = project(section('Session pronoun', 'you said that you would'));
  assert.strictEqual(mod.getRelevantMemorySnippets(root, 'can you fix the add button'), null);
});

test('AC1 punctuation next to a word still counts as a word edge', () => {
  const root = project(section('Session punct', 'the (add-button) and "button," rule'));
  const out = mod.getRelevantMemorySnippets(root, 'fix the button please');
  assert.ok(out && out.includes('Session punct'));
});

test('AC1 Korean keyword "메모리" matches "메모리를" (particle attached)', () => {
  const root = project(section('Session ko', '메모리를 정리했다') + section('Session none', '아무 관련 없는 글'));
  const out = mod.getRelevantMemorySnippets(root, '메모리 정리 작업 해줘');
  assert.ok(out && out.includes('Session ko'), 'part match for Hangul');
  assert.ok(!out.includes('Session none'));
});

test('AC1 a word of a script without spaces (Japanese) is part-matched like Korean', () => {
  const root = project(section('Session ja', '設定ファイルを直した'));
  const out = mod.getRelevantMemorySnippets(root, 'please open 設定ファイル now');
  assert.ok(out && out.includes('Session ja'));
});

test('AC1 an emoji or surrogate pair before a keyword is not a word letter', () => {
  const root = project(section('Session emoji', '\u{1F600}button works'));
  const out = mod.getRelevantMemorySnippets(root, 'fix the button please');
  assert.ok(out && out.includes('Session emoji'));
});

// --- AC2: no repeated section within one turn ---
function run(root, payload, extraEnv) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, ...(extraEnv || {}) };
  delete env.CRABSHELL_HOOK_CAPTURE_DIR;
  const result = spawnSync(process.execPath, [entry], { cwd: root, env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: root, ...payload }), encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
  const out = result.stdout.trim();
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : '';
}
const SESSION = 'pertrn01-aaaa-bbbb';

test('AC2 a second message of the same turn leaves out the same memory snippet', () => {
  const root = project(section('Session one', 'the handler needs a rewrite') + section('Session two', 'the dialog needs a rewrite'));
  const first = run(root, { session_id: SESSION, prompt_id: 'turn-a', prompt: 'please rewrite the handler code' });
  assert.ok(first.includes('Session one'), 'first message gets the snippet');
  const second = run(root, { session_id: SESSION, prompt_id: 'turn-a', prompt: 'please rewrite the handler code' });
  assert.ok(!second.includes('Relevant Memory Snippets'), 'same text is not added again');
});

test('AC2 twin: a different snippet is added in the same session, the same snippet is not repeated across turns of one session, and a new session gets it again', () => {
  const root = project(section('Session one', 'the handler needs a rewrite') + section('Session two', 'the dialog needs a layout'));
  const first = run(root, { session_id: SESSION, prompt_id: 'turn-a', prompt: 'please update the handler code' });
  assert.ok(first.includes('Session one'), 'first prompt gets Session one');
  assert.ok(!first.includes('Session two'), 'Session two did not match the first prompt');
  const changed = run(root, { session_id: SESSION, prompt_id: 'turn-a', prompt: 'please update the dialog layout' });
  assert.ok(changed.includes('Session two'), 'snippet matched by another word is added');
  assert.ok(!changed.includes('Session one'), 'already-injected snippet stays out');
  const repeated = run(root, { session_id: SESSION, prompt_id: 'turn-b', prompt: 'please update the dialog layout' });
  assert.ok(!repeated.includes('Session two'), 'same snippet is not repeated in a later turn of the same session');
  const third = run(root, { session_id: SESSION, prompt_id: 'turn-c', prompt: 'please update the dialog layout' });
  assert.ok(!third.includes('Session two'), 'three prompts matching the same snippet in one session inject it once');
  const otherSession = run(root, { session_id: 'pertrn02-cccc-dddd', prompt_id: 'turn-a', prompt: 'please update the dialog layout' });
  assert.ok(otherSession.includes('Session two'), 'a different session still receives the snippet');
});

test('AC2 without a session id nothing is deduplicated across calls (unchanged fallback)', () => {
  const root = project(section('Session one', 'the handler needs a rewrite'));
  const payload = { prompt: 'please rewrite the handler code' };
  assert.ok(run(root, payload).includes('Session one'));
  assert.ok(run(root, payload).includes('Session one'));
});

function ticketProject(status) {
  const root = project(section('Session x', 'nothing relevant'));
  const memory = path.join(root, '.crabshell', 'memory');
  fs.mkdirSync(path.join(root, '.crabshell', 'ticket'), { recursive: true });
  fs.writeFileSync(path.join(memory, 'regressing-state.json'), JSON.stringify({
    active: true, phase: 'execution', cycle: 1, totalCycles: 3, discussion: 'D001', planId: 'P079',
    ticketIds: ['P079_T001'], lastUpdatedAt: new Date().toISOString(),
  }));
  setTicket(root, status);
  return root;
}
function setTicket(root, status) {
  fs.writeFileSync(path.join(root, '.crabshell', 'ticket', 'INDEX.md'),
    '# Ticket Index\n\n| ID | Title | Status | Created | Plan |\n|----|-------|--------|---------|------|\n' +
    '| P079_T001 | Fix something | ' + status + ' | 2026-03-29 | P079 |\n');
}

test('AC2 ticket status and workflow text are added once per turn, again when the status changes', () => {
  const root = ticketProject('todo');
  const payload = { session_id: SESSION, prompt_id: 'turn-t', prompt: 'please fix the broken parser now' };
  const first = run(root, payload);
  assert.ok(first.includes('Tickets Need Status Update') && first.includes('P079_T001 (todo)'), 'first message has the ticket warning');
  assert.ok(first.includes('## Active Crabshell Workflow'), 'first message has the workflow text');
  const second = run(root, payload);
  assert.ok(!second.includes('Tickets Need Status Update'), 'same ticket status is not repeated');
  assert.ok(!second.includes('## Active Crabshell Workflow'), 'same workflow text is not repeated');
  setTicket(root, 'in-progress');
  const third = run(root, payload);
  assert.ok(third.includes('P079_T001 (in-progress)'), 'the changed ticket status is added');
});

test('AC2 filterRepeatedSections: no session or turn number returns the sections as given', () => {
  const { filterRepeatedSections } = require('./core/turn-state');
  const sections = { workflow: 'w', tickets: null, snippets: 's' };
  assert.deepStrictEqual(filterRepeatedSections(project(), { prompt_id: 'x' }, sections, { sameTurn: true }), sections);
});

// --- AC3: no index lock with frequency 1 ---
// A preload counts the lock acquisitions of the hook process (the lock file is removed again
// on release, so its absence afterward would prove nothing).
function lockCalls(root, frequency) {
  const counterFile = path.join(root, 'lock-calls.txt');
  const preload = path.join(root, 'count-locks.js');
  const fileLock = path.join(__dirname, 'core', 'file-lock.js');
  fs.writeFileSync(preload, [
    "const fs = require('fs');",
    'const fl = require(' + JSON.stringify(fileLock) + ');',
    'const original = fl.acquireIndexLock;',
    'let calls = 0;',
    'fl.acquireIndexLock = function () { calls++; return original.apply(this, arguments); };',
    "process.on('exit', () => fs.writeFileSync(" + JSON.stringify(counterFile) + ', String(calls)));',
  ].join('\n'));
  if (frequency !== undefined) {
    fs.writeFileSync(path.join(root, '.crabshell', 'memory', 'config.json'), JSON.stringify({ rulesInjectionFrequency: frequency }));
  }
  // The session's first execution prompt runs the once-per-session lifecycle (core/execution-lifecycle),
  // which takes the index lock by itself; the count is of the next turn.
  run(root, { session_id: SESSION, prompt_id: 'lock-turn-1', prompt: 'please fix the broken parser now' });
  const options = '--require ' + JSON.stringify(preload);
  run(root, { session_id: SESSION, prompt_id: 'lock-turn-2', prompt: 'please fix the broken parser now' }, { NODE_OPTIONS: options });
  return Number(fs.readFileSync(counterFile, 'utf8'));
}

test('AC3 frequency 1 on a session\'s second execution turn takes no index lock', () => {
  assert.strictEqual(lockCalls(project(section('Session x', 'nothing')), undefined), 0);
});

test('AC3 twin: legacy rulesInjectionFrequency 2 in config is ignored, takes no index lock, and writes no rulesInjectionCount', () => {
  const root = project(section('Session x', 'nothing'));
  assert.strictEqual(lockCalls(root, 2), 0, 'no index lock taken even when legacy rulesInjectionFrequency is set');
  const indexPath = path.join(root, '.crabshell', 'memory', 'memory-index.json');
  const index = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : {};
  assert.strictEqual(index.rulesInjectionCount, undefined, 'rulesInjectionCount is not written');
});

for (const root of created) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
console.log('\nResults: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
