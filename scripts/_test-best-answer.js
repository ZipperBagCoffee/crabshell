'use strict';
// D177: the best-answer question once per user prompt at the main agent's Stop, through
// completion-controller: asked when no other check blocks, deferred to the next Stop when
// one does, other checks run once more after the question, off by config, Claude only.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { handlePayload } = require('./completion-controller');
const { ITEMS, QUESTION, questionFor, statePath } = require('./best-answer');
const control = require('./core/completion-control');
const { notePrompt } = require('./core/turn-state');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-best-answer-'));
const savedEntry = process.env.CLAUDE_CODE_ENTRYPOINT;
const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
const home = path.join(base, 'home'); // the user-wide ~/.crabshell/config.json lives here
fs.mkdirSync(path.join(home, '.crabshell'), { recursive: true });
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.CLAUDE_CODE_ENTRYPOINT = 'cli'; // an interactive session
let passed = 0;
let failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${String(error.message).split('\n')[0]}`); }
}

let projects = 0;
function project(config) {
  const dir = path.join(base, `p${++projects}`);
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
  if (config !== undefined) fs.writeFileSync(path.join(dir, '.crabshell', 'memory', 'config.json'), config);
  return dir;
}
let transcripts = 0;
function transcript(answer, prompt = '이거 어떻게 돼?') {
  const file = path.join(base, `t${++transcripts}.jsonl`);
  const lines = [
    { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: prompt } },
    { type: 'assistant', message: { content: [{ type: 'text', text: answer }] } },
  ];
  fs.writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n') + '\n');
  return file;
}
const PLAIN = '이건 설정 파일이에요.';
const EXECUTE = 'Implement the active ticket.';
// A real Stop block from completion-controller: an authorized request while a regressing
// workflow is still active (fixture as in _test-cross-runtime-parent-completion.js).
function activeWorkflow(dir, promptId) {
  const storage = path.join(dir, '.crabshell');
  for (const sub of ['discussion', 'plan', 'ticket', 'memory']) fs.mkdirSync(path.join(storage, sub), { recursive: true });
  fs.writeFileSync(path.join(storage, 'discussion', 'D777-fixture.md'), '---\nid: D777\nstatus: open\n---\n# D777\n');
  fs.writeFileSync(path.join(storage, 'plan', 'P777-fixture.md'), '---\nid: P777\nstatus: in-progress\n---\n## Acceptance Criteria\n- fixture\n');
  fs.writeFileSync(path.join(storage, 'ticket', 'P777_T001-fixture.md'), '---\nid: P777_T001\nstatus: in-progress\n---\n## Acceptance Criteria\n- fixture\n\n## Log\n- fixture active\n');
  fs.writeFileSync(path.join(storage, 'memory', 'regressing-state.json'), JSON.stringify({ active: true, phase: 'execution',
    discussion: 'D777', planId: 'P777', ticketIds: ['P777_T001'], lastUpdatedAt: new Date().toISOString() }));
  control.noteExecutionAuthorization(dir, { session_id: 's1', prompt_id: promptId, prompt: EXECUTE });
}
function stop(dir, extra = {}, answer = PLAIN, host = 'claude', prompt) {
  const payload = { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false,
    transcript_path: transcript(answer, prompt), last_assistant_message: answer, ...extra };
  return handlePayload(payload, { host, projectDir: dir }).result;
}

try {
  check('AC1: the first Stop of a prompt, no other check blocking, carries the question', () => {
    const dir = project();
    const result = stop(dir, { prompt_id: 'p1' });
    assert.notEqual(result.action, 'block');
    assert.equal(result.question, QUESTION);
  });

  check('AC1: main prints it as Stop additionalContext and exits 0', () => {
    const dir = project();
    const payload = { hook_event_name: 'Stop', session_id: 's1', prompt_id: 'p1', stop_hook_active: false,
      transcript_path: transcript(PLAIN), last_assistant_message: PLAIN, cwd: dir };
    const run = spawnSync(process.execPath, [path.join(__dirname, 'completion-controller.js')],
      { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_ENTRYPOINT: 'cli' } });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim());
    assert.equal(out.hookSpecificOutput.hookEventName, 'Stop');
    assert.equal(out.hookSpecificOutput.additionalContext, QUESTION);
    assert.equal(out.decision, undefined);
  });

  check('AC2: after the question, the next Stop asks nothing and the other checks run once more', () => {
    const dir = project();
    assert.equal(stop(dir, { prompt_id: 'p1' }, PLAIN, 'claude', EXECUTE).question, QUESTION);
    activeWorkflow(dir, 'p1');
    const second = stop(dir, { prompt_id: 'p1', stop_hook_active: true }, PLAIN, 'claude', EXECUTE);
    assert.equal(second.action, 'block', 'the other Stop checks should judge the revised answer');
    assert.equal(second.question, undefined);
    const third = stop(dir, { prompt_id: 'p1', stop_hook_active: true }, PLAIN, 'claude', EXECUTE);
    assert.notEqual(third.action, 'block');
    assert.equal(third.question, undefined);
  });

  check('AC2: a revised answer the other checks accept ends the turn', () => {
    const dir = project();
    stop(dir, { prompt_id: 'p1' });
    const second = stop(dir, { prompt_id: 'p1', stop_hook_active: true });
    assert.notEqual(second.action, 'block');
    assert.equal(second.question, undefined);
  });

  check('AC3: when another check blocks, the question waits for the next Stop, then nothing more', () => {
    const dir = project();
    activeWorkflow(dir, 'p2');
    const first = stop(dir, { prompt_id: 'p2' }, PLAIN, 'claude', EXECUTE);
    assert.equal(first.action, 'block');
    assert(!String(first.reason).includes(QUESTION), 'question must not join another block');
    const second = stop(dir, { prompt_id: 'p2', stop_hook_active: true }, PLAIN, 'claude', EXECUTE);
    assert.equal(second.question, QUESTION);
    const third = stop(dir, { prompt_id: 'p2', stop_hook_active: true }, PLAIN, 'claude', EXECUTE);
    assert.notEqual(third.action, 'block');
    assert.equal(third.question, undefined);
  });

  check('D179: an answer that agrees with nothing checked is not blocked; it gets the question', () => {
    const dir = project();
    const result = stop(dir, { prompt_id: 'p1' }, '맞아요, 제가 틀렸어요.', 'claude', '그거 틀렸잖아');
    assert.notEqual(result.action, 'block');
    assert.equal(result.question, QUESTION);
  });

  check('a new prompt is asked again', () => {
    const dir = project();
    stop(dir, { prompt_id: 'p1' });
    assert.equal(stop(dir, { prompt_id: 'p2' }).question, QUESTION);
  });

  check('AC4: bestAnswer.ask false turns it off', () => {
    const dir = project(JSON.stringify({ bestAnswer: { ask: false } }));
    const result = stop(dir, { prompt_id: 'p1' });
    assert.equal(result.question, undefined);
    assert.equal(fs.existsSync(statePath(dir)), false);
  });

  check('D188_T010: bestAnswer.language adds a language item; unset or blank keeps the question as it was', () => {
    const korean = project(JSON.stringify({ bestAnswer: { language: 'Korean' } }));
    const asked = stop(korean, { prompt_id: 'p1' }).question;
    assert.equal(asked, questionFor({ language: 'Korean' }));
    assert(asked.includes(`${ITEMS.length}) ${ITEMS[ITEMS.length - 1]} ${ITEMS.length + 1}) not written in Korean. Fix what fails`), asked);
    assert.equal(stop(project(), { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(stop(project(JSON.stringify({ bestAnswer: { language: '  ' } })), { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(questionFor({ language: 42 }), QUESTION);
  });

  check('D188_T010: a project language wins over the user-wide one, and the user-wide one alone applies', () => {
    fs.writeFileSync(path.join(home, '.crabshell', 'config.json'), JSON.stringify({ bestAnswer: { language: 'Korean' } }));
    try {
      assert(stop(project(), { prompt_id: 'p1' }).question.includes(`${ITEMS.length + 1}) not written in Korean.`));
      assert(stop(project(JSON.stringify({ bestAnswer: { language: 'Japanese' } })), { prompt_id: 'p1' }).question.includes(`${ITEMS.length + 1}) not written in Japanese.`));
    } finally { fs.rmSync(path.join(home, '.crabshell', 'config.json'), { force: true }); }
  });

  check('D189: the question lists the checks, asks for no summary, and ends on the one-mark reply', () => {
    // The wording the user set (D189 Plan B1): the spelling is the contract.
    assert.equal(QUESTION, 'Check: 1) not your best 2) agreed without checking 3) cut corners 4) ad hoc, not thought through 5) skipped a skill that covers it 6) left out, changed or added something against the request without listing it. Fix what fails and say what changed; if nothing does, reply only ✓.');
    assert(!/summar/i.test(questionFor({ language: 'Korean' })), 'no summary request');
  });

  check('D189: an empty answer is not asked; a later Stop of the prompt with an answer is', () => {
    const dir = project();
    assert.equal(stop(dir, { prompt_id: 'p1', last_assistant_message: '' }).question, undefined);
    assert.equal(stop(dir, { prompt_id: 'p1', last_assistant_message: ' \n\t' }).question, undefined);
    assert.equal(stop(dir, { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(stop(dir, { prompt_id: 'p1' }).question, undefined);
    assert.equal(stop(project(), { last_assistant_message: '' }).question, undefined, 'no prompt id: empty answer');
  });

  check('D189: a Stop without last_assistant_message is asked as before', () => {
    const payload = { hook_event_name: 'Stop', session_id: 's1', prompt_id: 'p1', stop_hook_active: false, transcript_path: transcript(PLAIN) };
    assert.equal(handlePayload(payload, { host: 'claude', projectDir: project() }).result.question, QUESTION);
  });

  check('AC5: SubagentStop and the Codex host get no question', () => {
    const dir = project();
    const sub = handlePayload({ hook_event_name: 'SubagentStop', session_id: 's1', prompt_id: 'p1' }, { host: 'claude', projectDir: dir }).result;
    assert.equal(sub.question, undefined);
    assert.equal(stop(dir, { prompt_id: 'p1' }, PLAIN, 'codex').question, undefined);
  });

  check('AC6: without prompt_id it asks only when stop_hook_active is false', () => {
    const dir = project();
    assert.equal(stop(dir, {}).question, QUESTION);
    assert.equal(stop(dir, { stop_hook_active: true }).question, undefined);
  });

  check('AC6: a broken config or state file keeps it on, once per prompt', () => {
    const dir = project('{ not json');
    fs.writeFileSync(statePath(dir), '{ not json');
    assert.equal(stop(dir, { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(stop(dir, { prompt_id: 'p1', stop_hook_active: true }).question, undefined);
  });

  check('AC6: an unwritable state file still asks once and never throws', () => {
    const dir = project();
    fs.mkdirSync(statePath(dir)); // a directory where the file should be: every write fails
    assert.equal(stop(dir, { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(stop(dir, { prompt_id: 'p1', stop_hook_active: true }).question, undefined);
  });

  check('a claude -p / Agent SDK run (entrypoint sdk-*) gets no question; skipEntrypoints [] asks there too', () => {
    const dir = project();
    process.env.CLAUDE_CODE_ENTRYPOINT = 'sdk-cli';
    try {
      assert.equal(stop(dir, { prompt_id: 'p1' }).question, undefined);
      const open = project(JSON.stringify({ bestAnswer: { skipEntrypoints: [] } }));
      assert.equal(stop(open, { prompt_id: 'p1' }).question, QUESTION);
    } finally { process.env.CLAUDE_CODE_ENTRYPOINT = 'cli'; }
  });

  check('the user-wide config turns it off everywhere; a project setting wins over it', () => {
    const globalFile = path.join(home, '.crabshell', 'config.json');
    fs.writeFileSync(globalFile, JSON.stringify({ bestAnswer: { ask: false } }));
    try {
      assert.equal(stop(project(), { prompt_id: 'p1' }).question, undefined);
      const back = project(JSON.stringify({ bestAnswer: { ask: true } }));
      assert.equal(stop(back, { prompt_id: 'p1' }).question, QUESTION);
    } finally { fs.rmSync(globalFile, { force: true }); }
  });

  check('sessions keep their own prompt state', () => {
    const dir = project();
    stop(dir, { prompt_id: 'p1' });
    assert.equal(stop(dir, { prompt_id: 'p1', session_id: 's2' }).question, QUESTION);
    assert.equal(stop(dir, { prompt_id: 'p1', stop_hook_active: true }).question, undefined);
  });

  // D198_T005: only turns the user started by typing get the question; task-notification,
  // subagent hand-back (peer) and scheduled (cron) turns do not (real transcript shapes).
  const originEntries = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'fixtures', 'hook-payloads', 'skill-check', 'claude-transcript-prompt-origins.json'), 'utf8'
  )).records;
  function originTranscript(rows, answer = PLAIN) {
    const file = path.join(base, `t${++transcripts}.jsonl`);
    const lines = rows.map(([kind, promptId]) => ({ ...originEntries[kind], promptId }));
    lines.push({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
    fs.writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n') + '\n');
    return file;
  }

  check('D198_T005: user-typed turns (typed, queued, suggestionAccepted) get the question', () => {
    for (const kind of ['typed', 'queued', 'suggestionAccepted']) {
      const dir = project();
      const promptId = `prompt-${kind}`;
      const file = originTranscript([['scheduled', 'prompt-earlier'], [kind, promptId]]);
      assert.equal(stop(dir, { prompt_id: promptId, transcript_path: file }).question, QUESTION, kind);
    }
  });

  check('D198_T005: task-notification, subagent hand-back (peer) and cron turns get no question', () => {
    for (const kind of ['taskNotification', 'peer', 'scheduled']) {
      const dir = project();
      const promptId = `prompt-${kind}`;
      const file = originTranscript([['typed', 'prompt-earlier'], [kind, promptId]]);
      assert.equal(stop(dir, { prompt_id: promptId, transcript_path: file }).question, undefined, `${kind} after earlier turn`);
      assert.equal(fs.existsSync(statePath(dir)), false, `${kind} does not write best-answer state`);
      const dirStart = project();
      const fileStart = originTranscript([[kind, promptId]]);
      assert.equal(stop(dirStart, { prompt_id: promptId, transcript_path: fileStart }).question, undefined, `${kind} at transcript start`);
    }
  });

  check('D198_T005: a real Stop payload with unknown origin uses stored prompt state; agent_id gets no question', () => {
    const realStop = JSON.parse(fs.readFileSync(
      path.join(__dirname, 'fixtures', 'hook-payloads', 'native', 'claude-Stop-turn-end.json'), 'utf8'
    ));
    assert.equal(realStop.last_user_message, undefined, 'real Stop payload carries no last_user_message');
    assert.equal(realStop.prompt, undefined, 'real Stop payload carries no prompt');
    assert.equal(stop(project(), { prompt_id: 'p1', agent_id: 'sub-1' }).question, undefined, 'agent_id');

    const nonTypedDir = project();
    notePrompt(nonTypedDir, realStop, { userTyped: false });
    assert.equal(handlePayload(realStop, { host: 'claude', projectDir: nonTypedDir }).result.question, undefined, 'stored non-typed prompt suppresses question');
    assert.equal(fs.existsSync(statePath(nonTypedDir)), false, 'stored non-typed prompt writes no best-answer state');

    const queuedTypedDir = project();
    notePrompt(queuedTypedDir, realStop, { userTyped: false });
    notePrompt(queuedTypedDir, realStop, { userTyped: true });
    assert.equal(handlePayload(realStop, { host: 'claude', projectDir: queuedTypedDir }).result.question, QUESTION, 'later typed message in same prompt restores question');

    const otherPromptDir = project();
    notePrompt(otherPromptDir, { ...realStop, prompt_id: 'prompt-earlier' }, { userTyped: false });
    assert.equal(handlePayload(realStop, { host: 'claude', projectDir: otherPromptDir }).result.question, QUESTION, 'stored state for another prompt_id falls back to asking');

    const emptyDir = project();
    assert.equal(handlePayload(realStop, { host: 'claude', projectDir: emptyDir }).result.question, QUESTION, 'no stored state with unknown origin falls back to asking');
  });
} finally {
  if (savedEntry === undefined) delete process.env.CLAUDE_CODE_ENTRYPOINT; else process.env.CLAUDE_CODE_ENTRYPOINT = savedEntry;
  for (const [key, value] of Object.entries(savedHome)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  fs.rmSync(base, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
