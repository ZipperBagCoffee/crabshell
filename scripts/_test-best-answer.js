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
const { DEFAULT_MODE, QUESTION, modeOf, questionFor, statePath } = require('./best-answer');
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
function transcript(answer, prompt = '이거 어떻게 돼?', { withTool = true, promptId = null } = {}) {
  const file = path.join(base, `t${++transcripts}.jsonl`);
  const userBase = promptId ? { promptId, promptSource: 'typed', turnOrigin: 'human' } : { origin: { kind: 'human' } };
  const lines = [
    { type: 'user', ...userBase, message: { role: 'user', content: prompt } },
  ];
  if (withTool) {
    lines.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.js' } }] } });
    lines.push({ type: 'user', ...(promptId ? { promptId } : {}), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } });
  }
  lines.push({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
  fs.writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n') + '\n');
  return file;
}
const PLAIN = '이건 설정 파일이에요.';
const EXECUTE = 'Implement the active ticket.';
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
    control.noteExecutionAuthorization(dir, { session_id: 's1', prompt_id: 'p1', prompt: EXECUTE });
    const second = stop(dir, { prompt_id: 'p1', stop_hook_active: true }, PLAIN, 'claude', EXECUTE);
    assert.equal(second.reason, 'execution-authorized');
    assert.equal(second.question, undefined);
    const third = stop(dir, { prompt_id: 'p1', stop_hook_active: true }, PLAIN, 'claude', EXECUTE);
    assert.equal(third.action, 'allow');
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
    const payload = { hook_event_name: 'Stop', session_id: 's1', prompt_id: 'p2',
      transcript_path: transcript(PLAIN, EXECUTE), last_assistant_message: PLAIN };
    assert.equal(require('./best-answer').stopStep(payload, dir, true), null);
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

  check('D188_T010: bestAnswer.language adds a language hint; unset or blank keeps the question as it was', () => {
    const korean = project(JSON.stringify({ bestAnswer: { language: 'Korean' } }));
    const asked = stop(korean, { prompt_id: 'p1' }).question;
    assert.equal(asked, questionFor({ language: 'Korean' }));
    assert(asked.includes('Best answer (in Korean)?'), asked);
    assert.equal(stop(project(), { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(stop(project(JSON.stringify({ bestAnswer: { language: '  ' } })), { prompt_id: 'p1' }).question, QUESTION);
    assert.equal(questionFor({ language: 42 }), QUESTION);
  });

  check('D188_T010: a project language wins over the user-wide one, and the user-wide one alone applies', () => {
    fs.writeFileSync(path.join(home, '.crabshell', 'config.json'), JSON.stringify({ bestAnswer: { language: 'Korean' } }));
    try {
      assert(stop(project(), { prompt_id: 'p1' }).question.includes('Best answer (in Korean)?'));
      assert(stop(project(JSON.stringify({ bestAnswer: { language: 'Japanese' } })), { prompt_id: 'p1' }).question.includes('Best answer (in Japanese)?'));
    } finally { fs.rmSync(path.join(home, '.crabshell', 'config.json'), { force: true }); }
  });

  check('D189/D207/D218: the question points to the Before every answer rule, asks for corrections only, and ends on one conclusion sentence', () => {
    assert.equal(QUESTION, 'Best answer? Check it against the "Before every answer" rule. If one fails, write only the corrections, at most 3 short bullets. Either way, end with exactly one sentence the user grasps at once: what is now true after this turn, plus anything the user must decide or do; not the steps or item statuses.');
    assert(!/✓|rewrite the whole answer/.test(QUESTION), 'no pass mark, no whole rewrite');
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
    lines.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.js' } }] } });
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

  check('D232_T003 AC1-AC2: default mode is always (asks on zero-tool and tool turns); tools-only skips zero-tool turns; off disables', () => {
    assert.equal(DEFAULT_MODE, 'always', 'DEFAULT_MODE must be always');
    assert.equal(modeOf({}), 'always', 'unset config resolves to always');
    const dirDefault = project();
    const chatFile = transcript('그냥 대화 답입니다.', '안녕?', { withTool: false, promptId: 'chat-1' });
    assert.equal(stop(dirDefault, { prompt_id: 'chat-1', transcript_path: chatFile }).question, QUESTION, 'default always asks even on zero-tool chat');
    const workFile = transcript('파일 확인했습니다.', '확인해줘', { withTool: true, promptId: 'work-1' });
    assert.equal(stop(dirDefault, { prompt_id: 'work-1', transcript_path: workFile }).question, QUESTION, 'default always asks on tool-using turn');

    const dirToolsOnly = project(JSON.stringify({ bestAnswer: { mode: 'tools-only' } }));
    const chatFile2 = transcript('그냥 대화 답입니다.', '안녕?', { withTool: false, promptId: 'chat-2' });
    assert.equal(stop(dirToolsOnly, { prompt_id: 'chat-2', transcript_path: chatFile2 }).question, undefined, 'mode=tools-only skips zero-tool chat');
    const workFile2 = transcript('파일 확인했습니다.', '확인해줘', { withTool: true, promptId: 'work-2' });
    assert.equal(stop(dirToolsOnly, { prompt_id: 'work-2', transcript_path: workFile2 }).question, QUESTION, 'mode=tools-only asks on tool-using turn');

    const dirAlways = project(JSON.stringify({ bestAnswer: { mode: 'always' } }));
    const chatFile3 = transcript('그냥 대화 답입니다.', '안녕?', { withTool: false, promptId: 'chat-3' });
    assert.equal(stop(dirAlways, { prompt_id: 'chat-3', transcript_path: chatFile3 }).question, QUESTION, 'mode=always asks on zero-tool chat');

    const dirOff = project(JSON.stringify({ bestAnswer: { mode: 'off' } }));
    assert.equal(stop(dirOff, { prompt_id: 'work-3', transcript_path: workFile }).question, undefined, 'mode=off disables asking');
  });

  check('D232_T003 AC4: three Stops with the same prompt_id ask once for normal, newer-version, and unwritable state files', () => {
    const runThree = dir => [
      stop(dir, { prompt_id: 'p-repeat', stop_hook_active: false }).question,
      stop(dir, { prompt_id: 'p-repeat', stop_hook_active: true }).question,
      stop(dir, { prompt_id: 'p-repeat', stop_hook_active: true }).question,
    ];
    assert.deepEqual(runThree(project()), [QUESTION, undefined, undefined], 'normal state asks once');

    const newerDir = project();
    const newerContent = '{"schemaVersion":99,"sessions":{}}';
    fs.writeFileSync(statePath(newerDir), newerContent);
    assert.deepEqual(runThree(newerDir), [QUESTION, undefined, undefined], 'newer-version state asks once');
    assert.equal(fs.readFileSync(statePath(newerDir), 'utf8'), newerContent, 'newer-version state file is not overwritten');

    const newerUnshapedDir = project();
    const newerUnshaped = '{"schemaVersion":99}';
    fs.writeFileSync(statePath(newerUnshapedDir), newerUnshaped);
    assert.deepEqual(runThree(newerUnshapedDir), [QUESTION, undefined, undefined], 'newer-version unshaped state asks once');
    assert.equal(fs.readFileSync(statePath(newerUnshapedDir), 'utf8'), newerUnshaped, 'newer-version unshaped file is not overwritten');

    const unwritableDir = project();
    fs.mkdirSync(statePath(unwritableDir));
    assert.deepEqual(runThree(unwritableDir), [QUESTION, undefined, undefined], 'unwritable state asks once');
  });

  check('D229-B3: same-prompt queued/notification messages after tool use still ask; malformed, stale, and truncated transcripts fail-open under tools-only', () => {
    const toolsOnlyProject = () => project(JSON.stringify({ bestAnswer: { mode: 'tools-only' } }));
    const writeLines = rows => {
      const file = path.join(base, `t${++transcripts}.jsonl`);
      fs.writeFileSync(file, rows.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
      return file;
    };
    const { turnHadToolUse } = require('./best-answer');

    // Tool call followed by queued user message under the SAME promptId must still detect tool use.
    const mixedQueued = writeLines([
      { ...originEntries.typed, promptId: 'p-mixed-q' },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.js' } }] } },
      { ...originEntries.queued, promptId: 'p-mixed-q' },
      { type: 'assistant', message: { content: [{ type: 'text', text: PLAIN }] } },
    ]);
    assert.equal(turnHadToolUse(mixedQueued, 'p-mixed-q'), true, 'queued message under same promptId keeps tool_use');
    assert.equal(stop(toolsOnlyProject(), { prompt_id: 'p-mixed-q', transcript_path: mixedQueued }).question, QUESTION, 'mixed queued turn asks');

    // Tool call followed by same-prompt task notification must still detect tool use.
    const mixedNotify = writeLines([
      { ...originEntries.typed, promptId: 'p-mixed-n' },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'ls' } }] } },
      { ...originEntries.taskNotification, promptId: 'p-mixed-n' },
      { type: 'assistant', message: { content: [{ type: 'text', text: PLAIN }] } },
    ]);
    assert.equal(turnHadToolUse(mixedNotify, 'p-mixed-n'), true, 'taskNotification under same promptId keeps tool_use');
    assert.equal(stop(toolsOnlyProject(), { prompt_id: 'p-mixed-n', transcript_path: mixedNotify }).question, QUESTION, 'mixed notify turn asks');

    // Malformed line inside current prompt must return null (unknown -> fail-open to asking).
    const malformed = writeLines([
      { ...originEntries.typed, promptId: 'p-malformed' },
      '{corrupt json line',
      { type: 'assistant', message: { content: [{ type: 'text', text: PLAIN }] } },
    ]);
    assert.equal(turnHadToolUse(malformed, 'p-malformed'), null, 'malformed record returns unknown');
    assert.equal(stop(toolsOnlyProject(), { prompt_id: 'p-malformed', transcript_path: malformed }).question, QUESTION, 'malformed transcript fails open');

    // Stale transcript containing only an earlier promptId must return null (fail-open to asking).
    const stale = writeLines([
      { ...originEntries.typed, promptId: 'p-older' },
      { type: 'assistant', message: { content: [{ type: 'text', text: PLAIN }] } },
    ]);
    assert.equal(turnHadToolUse(stale, 'p-current-missing'), null, 'stale transcript returns unknown');
    assert.equal(stop(toolsOnlyProject(), { prompt_id: 'p-current-missing', transcript_path: stale }).question, QUESTION, 'stale transcript fails open');

    // Truncated read hitting maxBytes limit before prompt boundary must return null.
    const padded = writeLines([
      { ...originEntries.typed, promptId: 'p-trunc' },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'x'.repeat(2000) }] } },
    ]);
    assert.equal(turnHadToolUse(padded, 'p-trunc', { maxBytes: 512, chunkBytes: 256 }), null, 'truncated transcript returns unknown');

    // Pure zero-tool turn after an earlier tool-using prompt must cleanly return false (skip in tools-only, ask in default always).
    const cleanAfterTool = writeLines([
      { ...originEntries.typed, promptId: 'p-prev' },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu3', name: 'Read', input: { file_path: 'b.js' } }] } },
      { ...originEntries.toolResult, promptId: 'p-prev' },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'prev done' }] } },
      { ...originEntries.typed, promptId: 'p-clean' },
      { type: 'assistant', message: { content: [{ type: 'text', text: PLAIN }] } },
    ]);
    assert.equal(turnHadToolUse(cleanAfterTool, 'p-clean'), false, 'zero-tool turn after earlier tool turn skips');
    assert.equal(stop(toolsOnlyProject(), { prompt_id: 'p-clean', transcript_path: cleanAfterTool }).question, undefined, 'tools-only skips clean chat after prior tool turn');
    assert.equal(stop(project(), { prompt_id: 'p-clean', transcript_path: cleanAfterTool }).question, QUESTION, 'default always asks on clean chat after prior tool turn');
  });
} finally {
  if (savedEntry === undefined) delete process.env.CLAUDE_CODE_ENTRYPOINT; else process.env.CLAUDE_CODE_ENTRYPOINT = savedEntry;
  for (const [key, value] of Object.entries(savedHome)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  fs.rmSync(base, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
