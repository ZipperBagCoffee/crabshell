'use strict';
// D246_T002: the user's own messages reach a subagent word for word, through the real SubagentStart
// hook processes. Transcript entries are the recorded shapes of _test-user-words.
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
report.finish();
