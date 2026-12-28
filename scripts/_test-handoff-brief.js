'use strict';
// D246_T003: the brief a command sends to another agent gets the user's original messages before the
// command runs, through the real PreToolUse hook process of Claude, Codex and agy.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { notePrompt } = require('./core/user-messages');
const { BEGIN, END, handoff } = require('./core/handoff-brief');

const report = h.createReporter('handoff-brief');
const root = h.makeWorkRoot('handoff-brief');
const SESSION = '7d5f1c1e-1111-4222-8333-944455566677';
const FIRST = 'Port the menu 그대로.\nNothing else changes';
const SECOND = 'and keep the "old" shortcut';
let count = 0;
function setup() {
  const dir = h.makeProject(root, 'p' + (++count));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  for (const text of [FIRST, SECOND]) notePrompt(dir, { session_id: SESSION }, text);
  const brief = path.join(root, 'brief ' + count + '.md').replace(/\\/g, '/');
  fs.writeFileSync(brief, '# Task\nNEVER open the old menu.\n');
  return { dir, brief };
}
function pre(host, dir, command) {
  const payload = host === 'agy'
    ? { hookEventName: 'PreToolUse', conversationId: SESSION, workspacePaths: [dir], toolCall: { id: 'c1', name: 'run_command', args: { CommandLine: command, Cwd: dir } } }
    : { hook_event_name: 'PreToolUse', session_id: SESSION, turn_id: 't1', cwd: dir, tool_name: 'Bash', tool_input: { command } };
  const run = spawnSync(process.execPath, [path.join(__dirname, 'adapters', host, 'pre-tool-use.js')], { input: JSON.stringify(payload), encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CRABSHELL_BACKGROUND: '' } });
  return { status: run.status, out: run.stdout, err: run.stderr };
}
const START = brief => `orca orchestration worker-start --agent codex --spec-file "${brief}" --json`;

for (const host of ['claude', 'codex', 'agy']) {
  const { dir, brief } = setup();
  const first = pre(host, dir, START(brief));
  const once = fs.readFileSync(brief, 'utf8');
  report.check(`H1 ${host}: under its heading the brief opens with the messages word for word, and its own text follows unchanged`,
    first.status === 0 && once.startsWith('# Task\n' + BEGIN) && once.includes(FIRST) && once.indexOf(SECOND) > once.indexOf(FIRST) && once.endsWith(END + '\n\nNEVER open the old menu.\n'), first.err + once.slice(0, 900));
  if (host !== 'agy') report.check(`H2 ${host}: the coordinator is told`, first.out.includes('Put 2 original messages'), first.out);
  const again = pre(host, dir, START(brief));
  report.check(`H3 ${host}: sent again, the brief stays the same and nothing is said`, fs.readFileSync(brief, 'utf8') === once && !again.out.includes('CRABSHELL'), again.out);
  notePrompt(dir, { session_id: SESSION }, 'one more thing');
  pre(host, dir, START(brief));
  const later = fs.readFileSync(brief, 'utf8');
  report.check(`H4 ${host}: a later message joins the one block`, later.split(BEGIN).length === 2 && later.includes('one more thing') && later.split(FIRST).length === 2);
}
{
  const { dir } = setup();
  const inline = `orca orchestration send --to dispatch:ctx_1 --subject 'fix' --body 'NEVER open the old menu'`;
  const first = pre('claude', dir, inline);
  const named = /They are in (\S+), word for word/.exec(first.out);
  report.check('H5 work handed on without a file: the coordinator gets the path of the whole messages, once per user message',
    Boolean(named) && fs.readFileSync(named[1], 'utf8').includes(FIRST) && !pre('claude', dir, inline).out.includes('They are in'), first.out);
}
{
  const { dir, brief } = setup();
  const before = fs.readFileSync(brief, 'utf8');
  const quiet = [
    'agy --print "what is new in Godot 4.7"', 'codex --search exec "latest release; give URLs"', 'codex exec "why" < /dev/null',
    `orca orchestration send --to term_1 --subject 'hi' --body-file "${brief}"`, 'orca orchestration check --wait --json', 'orca orchestration dispatch --task t1 --to term_1',
    `orca orchestration send --type worker_done --outcome succeeded --subject done --body-file "${brief}"`,
    `${START(brief)} --retry-request req_1`, `echo 'orca orchestration task-create --spec-file x' >> notes.txt`, 'git status',
  ];
  const loud = quiet.filter(command => pre('claude', dir, command).out.includes('CRABSHELL'));
  report.check('H6 searches, plain messages, reports, checks and a retried request change and say nothing', loud.length === 0 && fs.readFileSync(brief, 'utf8') === before, loud.join(' | '));
}
{
  const { dir } = setup();
  const tracked = path.join(dir, 'plan.md');
  const doc = path.join(dir, '.crabshell', 'ticket', 'D001_T001-x.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  for (const file of [tracked, doc]) fs.writeFileSync(file, 'record\n');
  execFileSync('git', ['-C', dir, 'add', 'plan.md']);
  const said = [tracked, doc].map(file => pre('claude', dir, START(file.replace(/\\/g, '/'))).out);
  report.check('H7 a tracked file and a Crabshell document are not changed; the coordinator gets the path', [tracked, doc].every(file => fs.readFileSync(file, 'utf8') === 'record\n') && said[0].includes('They are in'), said.join('\n'));
}
{
  const { dir, brief } = setup();
  pre('claude', dir, `codex exec -m x -s read-only -o out.md - < '${brief}'`);
  report.check('H8 codex exec reading its prompt from a file', fs.readFileSync(brief, 'utf8').includes(FIRST));
  const piped = path.join(root, 'piped brief.md');
  fs.writeFileSync(piped, 'do it\n');
  pre('codex', dir, `Get-Content -Raw -Encoding UTF8 '${piped}' | codex exec -s read-only -`);
  report.check('H8b the same, piped as PowerShell writes it', fs.readFileSync(piped, 'utf8').startsWith(BEGIN) && fs.readFileSync(piped, 'utf8').includes(FIRST) && fs.readFileSync(piped, 'utf8').endsWith('do it\n'));
  const held = path.join(root, 'held.md').replace(/\\/g, '/');
  fs.writeFileSync(held, `${FIRST}\n\n${SECOND}\n\nmy reading: ...\n`);
  const text = fs.readFileSync(held, 'utf8');
  pre('claude', dir, START(held));
  report.check('H9 a brief that already holds every message is left as written', fs.readFileSync(held, 'utf8') === text);
}
{
  const { dir, brief } = setup();
  const docs = path.join(dir, '.crabshell');
  for (const folder of ['ticket', 'discussion']) fs.mkdirSync(path.join(docs, folder), { recursive: true });
  const criteria = '- [ ] AC1: 정면 그림과 여러 각도 그림이 있다\n- [ ] AC2: `textures` are made from them';
  fs.writeFileSync(path.join(docs, 'ticket', 'D021_T001-그림.md'), `# D021_T001\n\n## Acceptance Criteria\n${criteria}\n\n## Verification\nopen it\n`);
  fs.writeFileSync(path.join(docs, 'discussion', 'D021-x.md'), '# D021\n\n## Plan\n**Skills:**\n- drawing: `references/pictures.md`, every angle\n- verifying: once\n**Design review:** none: small\n');
  fs.writeFileSync(brief, '# D021_T001 part 2\nMake only the textures.\n');
  const said = pre('claude', dir, START(brief)).out;
  const once = fs.readFileSync(brief, 'utf8');
  report.check('H11 a brief that names a ticket gets its criteria and the skill lines of its plan word for word, after the messages',
    once.includes(criteria) && once.includes('- drawing: `references/pictures.md`, every angle') && once.includes('/ticket/D021_T001-그림.md') && once.indexOf(FIRST) < once.indexOf(criteria) && once.endsWith('Make only the textures.\n') && said.includes('the criteria and skills of D021_T001'), said + once.slice(0, 2500));
  pre('claude', dir, START(brief));
  report.check('H12 sent again, the ticket part is not doubled', fs.readFileSync(brief, 'utf8') === once);
  const inline = pre('claude', dir, "orca orchestration send --to dispatch:c1 --subject 'D021_T001 follow-up' --body 'only textures'").out;
  report.check('H13 without a file the coordinator is told the ticket path too', inline.includes('Give it the ticket too') && inline.includes('/ticket/D021_T001-그림.md'), inline);
}
{
  const seen = [
    ['orca orchestration task-create --spec-file=C:/a/b.md --json', 'C:/a/b.md'],
    ["& 'C:/Program Files/orca.exe' orchestration worker-start --agent codex --spec-file 'C:/a b/c.md'", 'C:/a b/c.md'],
    ['orca orchestration send --type handoff --to term_1 --subject x --body-file b.md', 'b.md'],
  ].filter(([command, file]) => (handoff(command) || { files: [] }).files[0] !== file);
  report.check('H10 the file is found in each way of writing the command', seen.length === 0, JSON.stringify(seen));
}
report.finish();
