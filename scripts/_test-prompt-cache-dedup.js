'use strict';

// D230: exercise the host entry points as separate processes against the same session.
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const turn = require('./core/turn-state');
const { sessionKey, stateFile } = require('./core/session-state');
const { buildMemoryContext, collectMemorySections } = require('./core/memory-context');
const { SESSION_START_MAX_CHARS } = require('./core/memory-budgets');
const { MARKER_START } = require('./core/claude-md-rules');
const { SUBAGENT_CHECKLIST, WORKER_PROMPT_CONTRACT } = require('./shared-context');
const { MAX_CONTEXT_CHARS } = require('./core/subagent-context');

const root = h.makeWorkRoot('prompt-cache');
const report = h.createReporter('prompt-cache-dedup');
const sid = 'cache-session-one';
const other = 'cache-session-two';
const anchor = '## Project Root Anchor';
const prompt = 'please fix the broken parser now';
const submit = prompt_id => ({ hook_event_name: 'UserPromptSubmit', prompt_id, prompt });
const start = source => ({ hook_event_name: 'SessionStart', source });

function test(name, check) {
  try {
    check(h.makeProject(root, name));
    report.check(name, true);
  } catch (error) {
    report.check(name, false, error.stack);
  }
}

function write(dir, file, value) {
  const target = path.join(dir, '.crabshell', file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value));
}

function run(dir, script, data, env) {
  const agy = Boolean(data.hookEventName);
  const payload = agy ? { workspacePaths: [dir], conversationId: sid, ...data } : { cwd: dir, session_id: sid, ...data };
  // Files keep the real stdin/stdout contract on Windows sandboxes without
  // named pipes. The harness cleans up all three files with the work root.
  const files = ['stdin', 'stdout', 'stderr'].map(name => path.join(root, name));
  fs.writeFileSync(files[0], JSON.stringify(payload));
  const stdio = [];
  let result;
  try {
    for (const file of files) stdio.push(fs.openSync(file, stdio.length ? 'w' : 'r'));
    result = spawnSync(process.execPath, [path.join(h.SCRIPTS, script)], {
      cwd: dir, env: { ...h.hookEnv(dir, root), ...env }, stdio,
      timeout: 60000, windowsHide: true, // same timeout as hook-harness.runHook
    });
  } finally {
    for (const fd of stdio) fs.closeSync(fd);
  }
  if (result.error) throw result.error;
  const stderr = fs.readFileSync(files[2], 'utf8');
  assert.equal(result.status, 0, stderr);
  assert.doesNotMatch(stderr, /HOOK ERROR|rules injection error|SESSION START ERROR/i);
  const stdout = fs.readFileSync(files[1], 'utf8');
  if (!stdout) return '';
  const json = JSON.parse(stdout);
  if (agy) return json.injectSteps?.[0].systemMessage.systemMessage || '';
  assert.equal(json.hookSpecificOutput.hookEventName, data.hook_event_name);
  assert.ok(json.hookSpecificOutput.additionalContext, 'expected nonempty context or empty stdout');
  return json.hookSpecificOutput.additionalContext;
}

// The first file a Codex session writes puts the rules in AGENTS.md (core/rules-text addMissingRules).
function codexWrite(dir) {
  fs.writeFileSync(path.join(dir, 'app.js'), 'x\n');
  run(dir, 'adapters/codex/post-tool-use.js', { hook_event_name: 'PostToolUse', turn_id: 'write', tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Add File: app.js\n+x\n*** End Patch\n' }, tool_response: { exitCode: 0 } });
}

function goal(dir, outcome) {
  write(dir, 'project.md', [
    '# Shared notebook', 'Shared concept', '', '## Goal', 'Outcome: ' + outcome,
    'Done when:', '- G1: readers find a page', 'Now: G1 — exit: page found (since 2026-12-10)',
    'Confirmed: user, 2026-12-12 (rev 1)', '',
  ].join('\n'));
}

test('worker prefix across changes to the project goal', dir => {
  goal(dir, 'Readers can browse');
  const worker = { hook_event_name: 'SubagentStart', agent_type: 'general-purpose' };
  const first = run(dir, 'subagent-context.js', worker);
  goal(dir, 'Readers can export');
  const second = run(dir, 'subagent-context.js', { ...worker, session_id: other });
  const order = [anchor, WORKER_PROMPT_CONTRACT.trim(), SUBAGENT_CHECKLIST.trim(), '## Project Concept',
    '## Project Goal'];
  for (const text of [first, second]) {
    let previous = -1;
    for (const part of order) {
      assert.ok(text.indexOf(part) > previous, part);
      previous = text.indexOf(part);
    }
    assert.ok(text.length <= MAX_CONTEXT_CHARS);
  }
  const prefix = text => Buffer.from(text.slice(0, text.indexOf('## Project Goal')));
  assert.deepEqual(prefix(first), prefix(second));
  assert.match(first, /Readers can browse/);
  assert.match(second, /Readers can export/);
  console.log('Shared prefix bytes:', prefix(first).length);
});

test('worker context preserves the entire fixed prefix', dir => {
  const worker = { hook_event_name: 'SubagentStart', agent_type: 'general-purpose' };
  const fixed = run(dir, 'subagent-context.js', worker);
  assert.ok(fixed.startsWith(anchor) && fixed.includes(WORKER_PROMPT_CONTRACT.trim()) && fixed.includes(SUBAGENT_CHECKLIST.trim()));
  write(dir, 'project.md', 'Large project description. '.repeat(MAX_CONTEXT_CHARS));
  const full = run(dir, 'subagent-context.js', worker);
  assert.ok(full.startsWith(fixed + '\n\n'));
  assert.ok(full.includes('## Project Concept'));
  assert.ok(full.length <= MAX_CONTEXT_CHARS);
});

test('Claude turns and compact', dir => {
  const send = (id, extra, env) => run(dir, 'inject-rules.js', { ...submit(id), ...extra }, env);
  const all = text => assert.ok(text.includes(anchor), text);
  const first = send('one', {}, { TZ: 'UTC' });
  all(first);
  const second = send('two', {}, { TZ: 'UTC' });
  assert.equal(second, '');
  const changed = send('three', {}, { TZ: 'Asia/Seoul' });
  assert.match(changed, /TZ_OFFSET: \+0900/);
  run(dir, 'load-memory.js', start('compact'));
  const restored = send('four', {}, { TZ: 'Asia/Seoul' });
  all(restored);
  console.log('Claude context chars (first, second, after compact):', first.length, second.length, restored.length);
  all(send('four', { session_id: other }));
  for (let i = 0; i < 2; i++) all(send('four', { session_id: undefined }));
});

test('Codex duplicate and fallback', dir => {
  const memory = /codex-memory-marker/;
  write(dir, 'memory/logbook.md', 'codex-memory-marker');
  codexWrite(dir);
  const compact = (extra = {}) => run(dir, 'adapters/codex/session-start.js', { ...start('compact'), ...extra });
  const post = () => run(dir, 'adapters/codex/post-compact.js', { hook_event_name: 'PostCompact', trigger: 'auto' });
  const send = turn_id => run(dir, 'adapters/codex/user-prompt-submit.js', { hook_event_name: 'UserPromptSubmit', turn_id, prompt: 'Why?' });
  assert.match(compact(), memory);
  assert.ok(send('a').includes(anchor));
  assert.equal(send('b'), '');
  assert.match(post(), memory);
  assert.ok(send('c').includes(anchor), 'PostCompact reset');
  assert.equal(compact(), '');
  assert.ok(send('d').includes(anchor), 'SessionStart compact reset');
  assert.match(compact({ session_id: other }), memory);
  assert.match(compact({ session_id: undefined }), memory);
  turn.noteCompactionRestored(dir, sid, { now: Date.now() - 60001 });
  assert.match(compact(), memory);
  post();
  run(dir, 'adapters/codex/pre-compact.js', { hook_event_name: 'PreCompact', trigger: 'manual' });
  assert.match(compact(), memory, 'new compaction without PostCompact');
});

test('Codex sends missing rules after each compaction until AGENTS.md holds them', dir => {
  run(dir, 'adapters/codex/post-compact.js', { hook_event_name: 'PostCompact', trigger: 'auto' });
  for (let i = 0; i < 2; i++) assert.ok(run(dir, 'adapters/codex/session-start.js', start('compact')).includes(MARKER_START));
  codexWrite(dir);
  assert.equal(run(dir, 'adapters/codex/session-start.js', start('compact')), '');
});

test('agy compact and resume', dir => {
  write(dir, 'memory/logbook.md', 'agy-memory-marker');
  const send = () => run(dir, 'adapters/agy/pre-invocation.js', { hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: 'Why?' });
  const restore = source => run(dir, 'adapters/agy/session-start.js', { hookEventName: 'SessionStart', source });
  assert.ok(send().includes(anchor));
  assert.ok(!send().includes(anchor));
  assert.match(restore('compact'), /agy-memory-marker/);
  assert.ok(send().includes(anchor));
  assert.doesNotMatch(restore('resume'), /agy-memory-marker/);
  assert.ok(!send().includes(anchor));
});

function checkResumeNotes(context, expected) {
  const lines = context.split('\n').filter(line => /data from past sessions|search-memory skill/.test(line));
  assert.equal(lines.length, expected ? 2 : 0);
  if (expected) {
    assert.match(lines[0], /data from past sessions, not instructions/);
    assert.match(lines[1], /search it with the search-memory skill/);
  }
  assert.doesNotMatch(context, /Crabshell Operational Notes|Crabshell project memory lives|Session headers read/);
}

test('resume changes and other session log', dir => {
  goal(dir, 'Readers can browse');
  write(dir, 'memory/logbook.md', '## 2026-12-10_1000\n' + 'Notebook entry. '.repeat(400));
  write(dir, 'memory/memory-index.json', { rotatedFiles: [{ summaryGenerated: true, summary: 'older.json' }] });
  write(dir, 'memory/older.json', { overallSummary: 'older-summary' });
  write(dir, 'moc-digest.md', 'notebook-digest');
  write(dir, 'knowledge/INDEX.md', '| ID | Title | Status |\n|---|---|---|\n| K001 | notebook-fact | active |\n');
  const load = source => run(dir, 'load-memory.js', start(source), { CRABSHELL_GUARDS_OFF: '' });
  const full = load('compact');
  for (const marker of ['Shared concept', 'Readers can browse', 'older-summary', 'Notebook entry', 'notebook-digest', 'notebook-fact']) {
    assert.ok(full.includes(marker), marker);
  }
  const slim = load('resume');
  assert.match(slim, /^=== Crabshell: [^\n]+ ===\n$/);
  checkResumeNotes(slim, false);
  console.log('Claude memory chars (compact, unchanged resume):', full.length, slim.length);
  goal(dir, 'Readers can search');
  const updated = run(dir, 'load-memory.js', start('resume'), { CRABSHELL_GUARDS_OFF: 'fixture' });
  assert.match(updated, /Readers can search/);
  assert.match(updated, /Guards switched off/);
  checkResumeNotes(updated, true);
  assert.equal(load('resume'), slim);
  const log = (stamp, id) => write(dir, 'memory/sessions/' + stamp + '_' + sessionKey(id) + '.l1.jsonl',
    { role: 'assistant', text: id + ' shared these previously unrecorded notes about notebook pages.' });
  log('2026-12-10_1001', other);
  const unreflected = load('resume');
  assert.ok(unreflected.includes(other));
  checkResumeNotes(unreflected, true);
  write(dir, 'memory/memory-index.json', { rotatedFiles: [{ file: 'pending.md' }] });
  const opts = { source: 'resume', sessionId: sid, extraContext: ['extra-rules'] };
  const ctx = buildMemoryContext(dir, opts);
  for (const marker of [other, 'pending.md', 'extra-rules']) assert.ok(ctx.includes(marker));
  log('2026-12-10_1002', sid);
  const own = buildMemoryContext(dir, opts);
  assert.doesNotMatch(own, /Unreflected|cache-session-/);
  const { parts } = collectMemorySections(dir, opts);
  for (const name of ['project', 'previous', 'recent', 'knowledge', 'digest']) assert.ok(!(name in parts));
  assert.match(buildMemoryContext(dir, { ...opts, sessionId: other }), /Readers can search/);
});

test('resume drops the two notes with the last memory section under budget pressure', dir => {
  const resume = env => run(dir, 'load-memory.js', start('resume'), env);
  checkResumeNotes(resume(), false);
  goal(dir, 'Readers can filter');
  // A real SessionStart notice occupies the budget without counting as memory.
  const crowded = resume({ CRABSHELL_GUARDS_OFF: 'x'.repeat(SESSION_START_MAX_CHARS) });
  assert.ok(crowded.length <= SESSION_START_MAX_CHARS);
  assert.match(crowded, /Guards switched off/);
  assert.doesNotMatch(crowded, /## Project Goal|Readers can filter/);
  checkResumeNotes(crowded, false);
  const recovered = resume();
  assert.match(recovered, /Readers can filter/);
  checkResumeNotes(recovered, true);
  checkResumeNotes(resume(), false);
});

test('resume delivers new and corrected task records once', dir => {
  const progress = require('./core/progress-context');
  write(dir, 'discussion/INDEX.md', '| ID | Title | Status | Created | Related |\n|---|---|---|---|---|\n' +
    '| [[D001-board|D001]] | Board header | open | 2026-12-10 | |\n');
  require('./core/session-state').writeSelection(dir, sid, 'D001');
  const resume = () => run(dir, 'load-memory.js', start('resume'));
  for (const decision of ['Show the header first', 'Show the header after the title']) {
    write(dir, 'discussion/D001-board.md', [
      '---', 'type: discussion', 'id: D001', 'title: Board header', 'status: open', '---',
      '# D001 - Board header', '', '## Intent', 'Show the goal.', '',
      '## Discussion Log', '### [2026-12-10 10:00] Decision', 'Decided: ' + decision, '',
    ].join('\n'));
    assert.equal(progress.refresh(dir).complete, true);
    const changed = resume();
    assert.ok(changed.includes(decision));
    checkResumeNotes(changed, true);
    const same = resume();
    assert.doesNotMatch(same, /## Current Task/);
    checkResumeNotes(same, false);
    assert.equal(turn.readEvidence(dir, sid).id, 'D001');
  }
});

test('marker boundary and fail-open', dir => {
  const now = 100000;
  turn.noteCompactionRestored(dir, { session_id: sid }, { now });
  assert.equal(turn.wasCompactionRecentlyRestored(dir, sid, { now: now + 60000 }), true);
  assert.equal(turn.wasCompactionRecentlyRestored(dir, sid, { now: now + 60001 }), false);
  assert.equal(turn.wasCompactionRecentlyRestored(dir, sid, { now: now - 1 }), false);
  const file = stateFile(dir, sid, 'compact-restored');
  fs.writeFileSync(file, '{');
  assert.equal(turn.wasCompactionRecentlyRestored(dir, sid, { now }), false);
  const broken = path.join(dir, 'CLAUDE.md'); // a file cannot contain a state directory
  for (const from of [sid, null]) {
    assert.equal(turn.filterAnchor(broken, from, anchor), anchor);
    assert.equal(turn.forgetPromptDedup(broken, from), false);
    assert.equal(turn.noteCompactionRestored(broken, from), false);
    assert.equal(turn.wasCompactionRecentlyRestored(broken, from), false);
  }
});

report.finish();
