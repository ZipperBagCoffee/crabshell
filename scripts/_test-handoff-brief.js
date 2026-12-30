'use strict';
// D246_T003: the brief a command sends to another agent gets the user's original messages before the
// command runs, through the real PreToolUse hook process of Claude, Codex and agy.
// D250_T001: the new ones above the brief with the question to settle first, the others after it.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { notePrompt } = require('./core/user-messages');
const { BEGIN, END, START_OVER, START_OVER_FILE, handoff } = require('./core/handoff-brief');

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
const ASKED = 'Settle this before you read the brief';
const OTHERS = "## Appendix: the user's other messages";
const read = file => fs.readFileSync(file, 'utf8');
const say = (dir, text) => notePrompt(dir, { session_id: SESSION }, text);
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
  const at = [ASKED, 'make the thing anew from there', 'change nothing and report that', 'one more thing', END, 'NEVER open the old menu.', OTHERS, FIRST, SECOND].map(text => later.indexOf(text));
  report.check(`H14 ${host}: handed on again, the new message and the question stand above the brief and the others after it`,
    later.startsWith('# Task\n' + BEGIN) && at.every((place, index) => place > (index ? at[index - 1] : 0)) && !once.includes(ASKED), later);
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
{
  const { dir, brief } = setup();
  const other = brief.replace('.md', ' b.md');
  fs.writeFileSync(other, '# Other part\nPaint it.\n');
  pre('claude', dir, START(brief));
  say(dir, '이 방식 말고 원본에서 다시 시작해');
  const told = [brief, other, brief].map(file => pre('claude', dir, START(file)).out);
  const top = file => read(file).slice(read(file).indexOf(BEGIN), read(file).indexOf(END));
  report.check('H15 several workers in a row get the same new messages, and the coordinator hears of starting over once per message',
    top(brief) === top(other) && top(other).includes('원본에서 다시 시작해') && !top(other).includes(FIRST) && told.map(out => out.includes('starting-over')).join() === 'true,false,false', told.join('\n') + top(other));
  say(dir, '네');
  fs.writeFileSync(brief, '# Task\n네모난 단추를 고친다 (메시지 1 참고).\n');
  pre('claude', dir, START(brief));
  report.check('H16 a message the brief names is above it, and a short one inside another word is not taken as held',
    /From before, named in the brief: message 1\./.test(top(brief)) && top(brief).includes(FIRST) && top(brief).includes('---\n네\n') && read(brief).indexOf(SECOND) > read(brief).indexOf(OTHERS), read(brief));
  fs.appendFileSync(brief, '\n## Added later\nAlso the frame.\n');
  pre('claude', dir, START(brief));
  report.check('H17 what the coordinator adds under the appendix stays in the brief', read(brief).split('Also the frame.').length === 2 && read(brief).indexOf('Also the frame.') < read(brief).indexOf(OTHERS) && read(brief).split(OTHERS).length === 2, read(brief));
  say(dir, 'the left one is still crooked');
  const note = path.join(root, 'note.md').replace(/\\/g, '/');
  fs.writeFileSync(note, 'Straighten the left one.\n');
  pre('claude', dir, `orca orchestration send --to dispatch:ctx_1 --subject fix --body-file "${note}"`);
  const named = /The other messages are in (\S+), word for word/.exec(read(note));
  report.check('H18 a short message to a worker that runs gets the new words and the path of the others, not the appendix',
    read(note).includes('still crooked') && !read(note).includes(OTHERS) && !read(note).includes(FIRST) && Boolean(named) && read(named[1]).includes(FIRST), read(note));
}
{
  const { dir } = setup();
  const docs = path.join(dir, '.crabshell');
  for (const folder of ['ticket', 'discussion']) fs.mkdirSync(path.join(docs, folder), { recursive: true });
  fs.writeFileSync(path.join(docs, 'ticket', 'D021_T001-x.md'), ['# D021_T001', '', '## Acceptance Criteria',
    '- [ ] AC1: the door is ~~red~~ (2026-12-25, "red" was a guess (mine)) blue', '- [ ] ~~AC2: keep the old hinge~~ (2026-12-26, it was dropped)', 
    '- [ ] AC3: ~~no new parts~~ (nobody asked for it)', '- [ ] AC4: it  opens', '- [ ] AC5: ~~oak~~ (2026-12-26, dropped)', '  the frame is pine', '', '## Verification', 'open it', ''].join('\n'));
  fs.writeFileSync(path.join(docs, 'discussion', 'D021-x.md'), '# D021\n\n## Plan\n**Skills:**\n- drawing: `references/pictures.md`, every angle\n- ~~carving: by hand~~ (2026-12-26, dropped)\n- verifying: once\n**Design review:** none: small\n');
  const plainBrief = path.join(root, 'struck.md').replace(/\\/g, '/');
  fs.writeFileSync(plainBrief, '# D021_T001\nDo it.\n');
  pre('claude', dir, START(plainBrief));
  const seen = read(plainBrief);
  report.check('H19 conditions the ticket struck through do not reach the worker, the ones in force do, word for word',
    seen.includes('- [ ] AC1: the door is blue\n- [ ] AC4: it  opens\n- [ ] AC5:\n  the frame is pine') && !/red|hinge|no new parts|nobody asked|oak|carving/.test(seen) && seen.includes('- verifying: once'), seen);

  const fresh = path.join(root, 'new folder');
  fs.mkdirSync(fresh);
  const over = path.join(fresh, START_OVER_FILE).replace(/\\/g, '/');
  const folder = fresh.replace(/\\/g, '/');
  const bare = `# D021_T001 again\n${START_OVER}\n\nStart from door.glb.\n`;
  say(dir, 'not from the old door, start over');
  const ways = {
    codex: `codex exec -C "${folder}" - < "${over}"`,
    'codex, named in the prompt': `codex exec -C "${folder}" 'Read BRIEF.md and do it.'`,
    agy: `agy --mode accept-edits --print "Read ${over} and do what it says." --add-dir "${folder}"`,
    claude: `cd "${folder}" && claude -p "$(cat BRIEF.md)"`,
    orca: `orca orchestration worker-start --worktree "path:${folder}" --agent codex --spec-file "${over}"`,
  };
  const bad = Object.entries(ways).filter(([, command]) => {
    fs.writeFileSync(over, bare);
    const { out } = pre('claude', dir, command);
    const text = read(over);
    const right = text.startsWith(`# D021_T001 again\n${START_OVER}\n\n${BEGIN}`) && text.indexOf('start over\n') < text.indexOf('Start from door.glb.') && text.indexOf(OTHERS) > text.indexOf('Start from door.glb.')
      && text.includes(FIRST) && text.includes('AC4: it  opens') && text.includes('Skills for this work: drawing, verifying.') && text.includes('work only in the folder of this file');
    return !right || /\.crabshell|open the ticket|pictures\.md/.test(text) || text.includes(ASKED) || text.includes(dir.replace(/\\/g, '/')) || out.includes('starting-over');
  }).map(([name]) => name);
  report.check('H20 a brief that starts work over is filled for every way of starting a worker, with no question and no way back to the old records', bad.length === 0, bad.join(' | ') + read(over));
  const whole = read(over);
  fs.mkdirSync(path.join(fresh, '.crabshell', 'memory'), { recursive: true });
  notePrompt(fresh, { session_id: SESSION }, 'Read BRIEF.md and do it.');
  pre('codex', fresh, 'cat BRIEF.md');
  pre('codex', fresh, 'codex exec - < BRIEF.md');
  pre('claude', setup().dir, `cat "${over}"`);
  report.check('H21 the worker or another session reading that brief does not put its own messages in it', read(over) === whole, read(over));
  fs.writeFileSync(over, bare);
  pre('claude', dir, `node C:/x/scripts/start-over.js --to "${folder}" --first "${over}"`);
  const early = pre('claude', dir, `node C:/x/scripts/start-over.js --to "${folder}2" && codex exec -C "${folder}2" - < "${folder}2/BRIEF.md"`).out;
  report.check('H22 start-over.js itself hands nothing on; made and handed on by one command, the coordinator is told', read(over) === bare && early.includes('is not there yet') && !early.includes('user-messages.md'), early);
}
{
  const { dir, brief } = setup();
  for (const mark of ['가', '나', '다']) say(dir, mark + ' "큰" 말\n' + mark.repeat(130000));
  pre('claude', dir, START(brief));
  say(dir, 'the last word');
  pre('claude', dir, START(brief));
  const limit = 1048576;
  const size = file => Buffer.byteLength(JSON.stringify(read(file)));
  report.check('H23 over what one Orca request carries, the appendix gives way to the path of every message',
    size(brief) < limit && read(brief).includes('the last word') && !read(brief).includes(OTHERS) && /The other messages are in \S+user-messages\.md/.test(read(brief)), String(size(brief)));
  const fresh = path.join(root, 'new2');
  fs.mkdirSync(fresh);
  const over = path.join(fresh, START_OVER_FILE).replace(/\\/g, '/');
  fs.writeFileSync(over, `# Again\n${START_OVER}\nStart from x.\n`);
  pre('claude', dir, `codex exec -C new2 - < "${over}"`);
  report.check('H24a only an Orca request has that limit: codex exec reads every message whole', size(over) > limit && !read(over).includes('Too long to put here whole'), String(size(over)));
  pre('claude', dir, START(over));
  report.check('H24 in a new folder the messages that do not fit one Orca request are named, to be asked for',
    size(over) < limit && size(over) > limit / 2 && /Too long to put here whole: message 3\. Ask whoever gave you/.test(read(over)) && read(over).includes(FIRST) && !read(over).includes('user-messages.md'), size(over) + read(over).slice(0, 1500));
}
{
  // D250, final review: only handing a brief on changes it, and another session's messages in it stay.
  const { dir, brief } = setup();
  const fresh = path.join(root, 'claude notes');
  fs.mkdirSync(fresh);
  const over = path.join(fresh, START_OVER_FILE).replace(/\\/g, '/');
  const bare = `# Again\n${START_OVER}\n\nStart from x.\n`;
  fs.writeFileSync(over, bare);
  const idle = [`cat "${over}"`, `rg claude "${over}"`, `rg -n "claude -p" ${over}`, `cp "${over}" /tmp/x`, `orca orchestration worker-start --retry-request r1 --spec-file "${over}"`]
    .filter(command => { pre('claude', dir, command); return read(over) !== bare; });
  execFileSync('git', ['-C', fresh, 'init', '-q']);
  execFileSync('git', ['-C', fresh, 'add', START_OVER_FILE], { stdio: 'ignore' });
  pre('claude', dir, `codex exec - < "${over}"`);
  report.check('H25 reading, searching, copying or retrying a brief that starts work over changes nothing, and neither does a tracked one', idle.length === 0 && read(over) === bare, idle.join(' | '));
  const program = `"C:/a b/agy.exe" --print "Read ${over} and do it."`;
  execFileSync('git', ['-C', fresh, 'rm', '-q', '--cached', START_OVER_FILE]);
  pre('claude', dir, program);
  report.check('H25b a host started by its quoted path is seen', read(over).includes(FIRST));

  say(dir, 'not this way');
  pre('claude', dir, START(brief));
  const whole = read(brief);
  const other = h.makeProject(root, 'other');
  pre('codex', other, `codex exec - < "${brief}"`);
  const silent = read(brief) === whole;
  notePrompt(other, { session_id: 'aaaaaaaa-1111-4222-8333-944455566677' }, 'Pass the brief on.');
  const payload = { hook_event_name: 'PreToolUse', session_id: 'aaaaaaaa-1111-4222-8333-944455566677', turn_id: 't1', cwd: other, tool_name: 'Bash', tool_input: { command: `codex exec - < "${brief}"` } };
  for (let turn = 0; turn < 2; turn++) spawnSync(process.execPath, [path.join(__dirname, 'adapters', 'codex', 'pre-tool-use.js')], { input: JSON.stringify(payload), encoding: 'utf8', cwd: other, env: { ...process.env, CLAUDE_PROJECT_DIR: other, CRABSHELL_BACKGROUND: '' } });
  report.check('H26 handed on by another session, the brief keeps the messages it carries', silent && [FIRST, SECOND, 'not this way', 'Pass the brief on.', ASKED].every(text => read(brief).split(text).length === 2), read(brief));

  const again = path.join(root, 'quoted.md').replace(/\\/g, '/');
  fs.writeFileSync(again, '# Next\nGo on.\n');
  say(dir, `look at this brief:\n<pasted_content id="q1">\n${whole}\n</pasted_content id="q1">`);
  pre('claude', dir, START(again));
  const once = read(again);
  pre('claude', dir, START(again));
  report.check('H27 a message that quotes such a brief does not double anything when it is sent again', once.includes('look at this brief:') && once.endsWith('-->\n') && read(again) === once, read(again).length + ' ' + once.length);
}
report.finish();
