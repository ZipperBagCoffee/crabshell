'use strict';
// D246_T002: the user's own messages reach a subagent word for word, through the real SubagentStart
// hook processes. Transcript entries are the recorded shapes of _test-user-words.
// D249: on agy they come from its transcript (step shapes as agy 1.6.4 writes them), and a
// shortened conversation is told where they are, through the real PreInvocation hook process.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { stateFile, writeSessionState } = require('./core/session-state');
const { MAX_CONTEXT_CHARS } = require('./core/subagent-context');
const { HEADING, PROMPTS_STATE, notePrompt, renderMessages, userMessages } = require('./core/user-messages');
const HUMAN = require('./fixtures/hook-payloads/user-words/claude-transcript-human-words.json').records;

const report = h.createReporter('user-messages');
const root = h.makeWorkRoot('user-messages');
const SESSION = HUMAN.typed.sessionId;
const clone = value => JSON.parse(JSON.stringify(value));
const typed = (text, extra = {}) => ({ ...clone(HUMAN.typed), ...extra, message: { role: 'user', content: text } });
let count = 0;
const project = () => h.makeProject(root, 'p' + (++count));
const transcript = entries => { const file = path.join(root, 't' + (++count) + '.jsonl'); h.writeTranscript(file, entries); return file; };
const HOOKS = { claude: 'subagent-context.js', codex: 'adapters/codex/subagent-start.js' };
function start(dir, payload, host = 'claude') {
  const input = JSON.stringify({ hook_event_name: 'SubagentStart', session_id: SESSION, agent_id: 'a1', agent_type: 'general-purpose', cwd: dir, ...payload });
  const run = spawnSync(process.execPath, [path.join(__dirname, HOOKS[host])], { input, encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CRABSHELL_BACKGROUND: '' } });
  let context = '';
  try { context = JSON.parse(run.stdout).hookSpecificOutput.additionalContext; } catch {}
  return { status: run.status, context };
}

const FIRST = 'Make the 저장 button blue.\n  Keep "the rest" as it is — don\'t touch it!';
const SECOND = 'no, only the button';
{
  const { status, context } = start(project(), { transcript_path: transcript([typed(FIRST), typed(SECOND)]) });
  report.check('U1 a subagent gets every message word for word, oldest first', status === 0 && context.includes(FIRST) && context.indexOf(SECOND) > context.indexOf(FIRST) && context.includes('Every message the user wrote'), context.slice(-600));
}
{
  const peer = typed('PEER SAYS do it all', { promptSource: 'system', turnOrigin: 'peer' });
  const { context } = start(project(), { transcript_path: transcript([typed(FIRST), peer]) });
  report.check('U2 another sender\'s message in the session is not one of the user\'s', context.includes(FIRST) && !context.includes('PEER SAYS'), context.slice(-600));
}
{
  const dir = project();
  const long = 'long line of the request 요청\n'.repeat(700);
  const { context } = start(dir, { transcript_path: transcript([typed(long), typed(SECOND)]) });
  const named = /message 1\. Read them in (\S+) before you start/.exec(context);
  const whole = named ? fs.readFileSync(named[1], 'utf8') : '';
  report.check('U3 a message over the limit is never cut: it is named with a file that holds it whole', context.length <= MAX_CONTEXT_CHARS && context.includes(SECOND) && !context.includes('long line of the request') && whole.includes(long), 'len=' + context.length + ' named=' + (named && named[1]));
}
{
  const dir = project();
  fs.writeFileSync(path.join(dir, '.crabshell', 'project.md'), 'Large project description. '.repeat(MAX_CONTEXT_CHARS));
  const { context } = start(dir, { transcript_path: transcript([typed(FIRST)]) });
  report.check('U4 with no room left the project description gives way, the messages stay reachable', context.length <= MAX_CONTEXT_CHARS && context.includes(HEADING) && (context.includes(FIRST) || /Read them in \S+/.test(context)), 'len=' + context.length);
}
{
  const dir = project();
  notePrompt(dir, { session_id: SESSION }, FIRST);
  notePrompt(dir, { session_id: SESSION }, FIRST);
  notePrompt(dir, { session_id: SESSION }, '<task-notification>done</task-notification>');
  notePrompt(dir, { session_id: SESSION }, SECOND);
  const { context } = start(dir, {}, 'codex');
  report.check('U5 Codex: the prompts the session received, once each, said to be of unknown sender', context.includes(FIRST) && context.split(SECOND).length === 2 && context.split(FIRST).length === 2 && !context.includes('<task-notification>') && context.includes('does not say who sent each one'), context.slice(-700));
}
{
  const bare = start(project(), {});
  const dir = project();
  writeSessionState(dir, SESSION, PROMPTS_STATE, { items: [] });
  fs.writeFileSync(stateFile(dir, SESSION, PROMPTS_STATE), '{broken');
  const broken = start(dir, { transcript_path: path.join(root, 'missing.jsonl') });
  report.check('U6 nothing saved, or a broken record: the subagent starts as before', [bare, broken].every(run => run.status === 0 && run.context.includes('## Worker Contract') && !run.context.includes(HEADING)));
}
{
  const data = { own: true, messages: [1, 2, 3].map(n => ({ n, at: null, text: 'm' + n + ' ' + 'x'.repeat(n === 2 ? 900 : 20) })) };
  const text = renderMessages(data, { room: 1100, file: 'C:/f.md' });
  report.check('U7 an older short message still fits after a long one is left out, and the gap is named', text.length <= 1100 && text.includes('m1 ') && text.includes('m3 ') && !text.includes('m2 ') && text.includes('message 2.') && renderMessages(data, { room: 10, file: 'C:/f.md' }) === '', String(text.length));
  report.check('U8 no message, no text', renderMessages({ own: true, messages: [] }, { room: 5000, file: null }) === '' && userMessages(project(), { session_id: SESSION }).messages.length === 0);
}
{
  const dir = project();
  const logs = path.join(root, 'agy');
  fs.mkdirSync(logs, { recursive: true });
  const compact = path.join(logs, 'transcript.jsonl');
  const LONG = 'the whole request '.repeat(200) + 'with </USER_REQUEST> in it, and its last word';
  let step = 0;
  const add = (fields, cut = {}) => {
    const entry = { step_index: step, source: 'SYSTEM', status: 'DONE', created_at: '2026-12-28T10:00:' + String(step).padStart(2, '0') + 'Z', ...fields };
    step += 1;
    fs.appendFileSync(path.join(logs, 'transcript_full.jsonl'), JSON.stringify(entry) + '\n');
    fs.appendFileSync(compact, JSON.stringify({ ...entry, ...cut }) + '\n');
  };
  const input = text => `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: now.\n</ADDITIONAL_METADATA>`;
  const typedInput = text => add({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: input(text) }, text === LONG ? { content: input(text).slice(0, 500), truncated_fields: ['content'] } : {});
  const agy = (hook, where, fields) => spawnSync(process.execPath, [path.join(__dirname, 'adapters', 'agy', hook)], { input: JSON.stringify({ conversationId: SESSION, workspacePaths: [where], transcriptPath: compact, ...fields }), encoding: 'utf8', cwd: where, env: { ...process.env, CLAUDE_PROJECT_DIR: where, CRABSHELL_BACKGROUND: '' } }).stdout;
  const call = (invocationNum, where = dir) => agy('pre-invocation.js', where, { hookEventName: 'PreInvocation', invocationNum, lastUserInput: FIRST });
  typedInput(LONG);
  add({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'USER_INPUT and CHECKPOINT are only words here' });
  typedInput(FIRST);
  const payload = { session_id: SESSION, transcript_path: compact };
  const before = userMessages(dir, payload);
  const quiet = call(1);
  typedInput(SECOND);
  const after = userMessages(dir, payload);
  report.check('U9 agy: every input of the transcript, whole, also one typed while it worked, said to be of unknown sender',
    before.messages.map(item => item.text).join('|') === [LONG, FIRST].join('|') && after.messages.map(item => item.text).join('|') === [LONG, FIRST, SECOND].join('|') && after.own === false && after.messages[2].at === '2026-12-28T10:00:03Z', JSON.stringify(after).slice(-400));
  const brief = path.join(root, 'agy-brief.md');
  fs.writeFileSync(brief, '# Task\nPaint the door.\n');
  agy('pre-tool-use.js', dir, { hookEventName: 'PreToolUse', toolCall: { id: 'c1', name: 'run_command', args: { CommandLine: `orca orchestration task-create --spec-file "${brief.replace(/\\/g, '/')}" --json`, Cwd: dir } } });
  report.check('U11 agy: a message typed while it worked is in the brief sent in the same turn', [LONG, FIRST, SECOND].every(text => fs.readFileSync(brief, 'utf8').includes(text)), fs.readFileSync(brief, 'utf8').slice(0, 600));
  add({ type: 'CHECKPOINT', content: '# Resuming from a compaction' });
  const told = call(2);
  const named = /is in (\S+), word for word/.exec(told);
  const again = call(3);
  add({ type: 'CHECKPOINT', content: '# Resuming from a compaction' });
  report.check('U10 agy: a shortened conversation is told once where every message is, and again after the next shortening',
    quiet.trim() === '{}' && Boolean(named) && [LONG, FIRST, SECOND].every(text => fs.readFileSync(named[1], 'utf8').includes(text)) && again.trim() === '{}' && call(4).includes('This conversation was shortened'), quiet + told + again);
  const bare = path.join(root, 'agy-bare');
  fs.mkdirSync(path.join(bare, '.git'), { recursive: true });
  fs.writeFileSync(path.join(bare, '.gitignore'), 'node_modules/\n');
  const early = call(1, bare);
  const none = fs.existsSync(path.join(bare, '.crabshell'));
  const first = call(0, bare);
  report.check('U12 agy: in a project without a storage folder the notice waits until it is made, with its .gitignore line',
    early.trim() === '{}' && !none && first.includes('This conversation was shortened') && fs.readFileSync(path.join(bare, '.gitignore'), 'utf8').includes('.crabshell') && fs.existsSync(path.join(bare, '.crabshell', 'memory', 'memory-index.json')), early + first.slice(-300));
}
{
  const dir = project();
  const check = 'orca orchestration check --run run_55f7 --terminal term_be4e-6332';
  const notice = `You have 1 orchestration message. Run \`${check}\`.`;
  const pasted = `<pasted_content id="a1">\n${notice}\n</pasted_content id="a1">`;
  const shown = [`why does this come?\n> ${notice}`, `look:\n\`\`\`\n${notice}\n\`\`\``, `${pasted}\nwhat is it`, `it says ${notice} every time`];
  const sent = [
    FIRST, notice,
    'You have 3 orchestration messages. Run `orca orchestration check --terminal term_be4e`',
    `You have 2 new orchestration messages (1 urgent) after delivery dlv_1, which you have not acknowledged. If you no longer have it, run \`${check}\` to see it again; once it is handled, run \`${check} --ack dlv_1\`, then \`${check}\` for the new mail.`,
    `${SECOND}\n${notice}\n${notice}\nand hurry`, ...shown,
  ];
  for (const text of sent) notePrompt(dir, { session_id: SESSION }, text);
  const { messages } = userMessages(dir, { session_id: SESSION });
  report.check("U13 Orca's own notice lines are left out, with the number of every other message as it was; what the user quotes or adds stays",
    messages.map(item => item.n).join() === '1,5,6,7,8,9' && messages[1].text === `${SECOND}\nand hurry` && shown.every((text, index) => messages[index + 2].text === text), JSON.stringify(messages));
  const { context } = start(dir, {}, 'codex');
  report.check('U14 a subagent is told of the missing numbers and not to patch a result whose way was rejected, within the limit',
    context.includes('A missing number was only an automatic notice') && context.includes('rejects the way it was made') && context.includes('make it anew from the right starting point') && context.length <= MAX_CONTEXT_CHARS, context.slice(-900));
}
report.finish();
