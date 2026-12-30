'use strict';
// D250_T002: work starts over in a folder that holds only the accepted files, and they come back.
// Every case runs the real command on a git project in a temporary folder.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { BEGIN, START_OVER } = require('./core/handoff-brief');
const { notePrompt } = require('./core/user-messages');

const WINDOWS = process.platform === 'win32';
const report = h.createReporter('start-over');
// Without the links of the temporary folder's own path (macOS), so a path reads the same everywhere.
const root = fs.realpathSync(h.makeWorkRoot('start-over'));
const REJECTED = 'REJECTED_GRID_121x55';
const RECORD = 'OLD_SESSION_RECORD_offset_0.0231';
const KOREAN = '한글 작업';
const CP949 = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb, 0x20, 0xc0, 0xdb, 0xbe, 0xf7]); // the same as a Korean .bat holds it

const sh = (cwd, command, args, input) => spawnSync(command, args, { cwd, input, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
const git = (cwd, ...args) => {
  const run = sh(cwd, 'git', ['-c', 'user.name=The User', '-c', 'user.email=user@example.com', '-c', 'core.autocrlf=false', ...args]);
  if (run.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + run.stderr);
  return run.stdout;
};
function put(dir, rel, content) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel));
const text = (dir, rel) => read(dir, rel).toString('utf8');
const has = (dir, rel) => fs.existsSync(path.join(dir, rel));
function snapshot(dir, skip = () => false) {
  const files = {};
  const visit = folder => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      const rel = h.forward(path.relative(dir, file));
      if (skip(rel) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(file);
      else files[rel] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    }
  };
  visit(dir);
  return files;
}
const own = rel => rel.startsWith('.crabshell/start-over');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The ways a script spells the project's path, each as { file: content }.
function spellings(dir) {
  const slash = h.forward(dir);
  const back = slash.replace(/\//g, '\\');
  const files = {
    'tools/render.py': 'import os, sculpt_lib; from pipeline import common\nROOT = "' + slash + '"\nos.makedirs(ROOT + "/out", exist_ok=True)\nopen(ROOT + "/out/r.txt", "w").write("new")\nOLD = "' + slash + '/pipeline/old/sculpt.py"\nMESH = os.path.join(ROOT, "assets/accepted/body.obj")\n',
    'tools/write.js': 'const fs = require("fs");\nfs.writeFileSync("' + slash + '/tools/made.txt", "made");\n',
    'tools/other.txt': 'kept: ' + slash + '2/a.txt and ' + slash + '.bak/a.txt and ' + slash + '-v2\n',
    'tools/escaped.json': JSON.stringify({ raw: slash + '/assets', path: back + '\\assets\\accepted\\body.obj' }) + '\n',
    'tools/python.json': JSON.stringify({ out: slash + '/out' }).replace(/[\x80-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n',
    'tools/url.html': '<a href="file:///' + encodeURI(slash) + '/out/x.png">x</a>\n',
    'tools/note.md': '\ufeff' + slash + '에서 실행한다.\r\n둘째 줄\r\n',
    'tools/wide.ps1': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('$root = "' + back + '"\r\n', 'utf16le')]),
  };
  if (WINDOWS) {
    files['tools/case.sh'] = 'cd ' + slash.toLowerCase() + '\ncat /' + slash[0].toLowerCase() + slash.slice(2) + '/README.md\n';
    const [before, after] = back.split(KOREAN);
    // An ASCII path in a Korean file: a Korean folder name has no sure way into it.
    if (after === undefined) files['tools/korean.bat'] = Buffer.concat([Buffer.from('rem '), CP949, Buffer.from('\r\ncd ' + back + '\r\n')]);
    files['tools/ansi.bat'] = after === undefined ? 'cd ' + back + '\r\n' : Buffer.concat([Buffer.from('cd ' + before), CP949, Buffer.from(after + '\r\n')]);
  }
  return files;
}

function makeProject(name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  put(dir, '.gitignore', '/assets/accepted/\n*.log\n.crabshell/\n');
  put(dir, 'AGENTS.md', '# Rules\nDraw by hand.\n');
  put(dir, 'pipeline/old/sculpt.py', REJECTED + '\n');
  put(dir, 'pipeline/common.py', 'VALUE = 1\n');
  for (const [rel, content] of Object.entries(spellings(dir))) put(dir, rel, content);
  put(dir, 'tools/sculpt_lib.py', 'pass\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'the rejected result');
  put(dir, 'assets/accepted/body.obj', 'v 0.1 0.2 0.3\nf 1/1/1 2/2/2 3/3/3\n');
  put(dir, 'assets/accepted/body [v2]#1.bin', Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(h.forward(dir) + '/textures/skin.png'), Buffer.from([0])]));
  put(dir, 'assets/accepted/wide.bin', Buffer.concat([Buffer.from([9, 0, 0, 7]), Buffer.from(h.forward(dir) + '/x', 'utf16le')]));
  put(dir, '합격/얼굴 원본.txt', '원본\n');
  put(dir, '합격/.crabshell/memory/logbook.md', RECORD + '\n');
  put(dir, '.crabshell/memory/logbook.md', '# Logbook\n\n## 2026-12-29_0100 (local 12-29_1000)\n- ' + RECORD + '\n');
  put(dir, '.crabshell/project.md', '# Project\n' + RECORD + '\n');
  fs.symlinkSync(path.join(dir, 'pipeline', 'old'), path.join(dir, '합격', 'link'), WINDOWS ? 'junction' : 'dir');
  return dir;
}

const CLI = path.join(__dirname, 'start-over.js');
const run = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
const START = { keep: 'assets/accepted;합격;tools;AGENTS.md', 'rejected-files': 'pipeline/old', goal: '앞머리를 다시 만든다\n이마를 가린다', start: 'assets/accepted/body.obj', rejected: 'It was sculpted from a block; the user wants it to start from the accepted base.', first: 'The fringe only.' };
const startArgs = (dir, to, more = {}) => ['--project-dir=' + dir, '--to=' + to, ...Object.entries({ ...START, ...more }).map(([name, value]) => '--' + name + '=' + value)];
const refused = (result, words, to) => result.status === 1 && words.every(word => result.stderr.includes(word)) && !result.stdout && !fs.existsSync(to);

for (const name of ['P', KOREAN]) {
  const dir = makeProject(name);
  const to = path.join(root, 'new', name === 'P' ? 'start 새' : 'start');
  // The host that runs the command may point git elsewhere and name the user.
  const before = snapshot(dir);
  const made = run(startArgs(dir, to), { GIT_DIR: path.join(root, 'elsewhere'), GIT_AUTHOR_NAME: 'The User', GIT_AUTHOR_EMAIL: 'user@example.com' });
  const label = '"' + name + '"';
  report.check('S1 ' + label + ': it starts, and the project is as before but for the record', made.status === 0 && same(snapshot(dir, own), before), made.stderr);
  if (made.status !== 0) continue;

  const objects = sh(to, 'git', ['cat-file', '--batch-all-objects', '--batch']).stdout;
  const everything = Object.keys(snapshot(to, rel => rel.startsWith('.git/objects'))).map(rel => rel + '\n' + read(to, rel).toString('latin1')).join('\n');
  report.check('S2 ' + label + ': the rejected result and the old records are nowhere in the new folder or its git objects',
    ![REJECTED, RECORD].some(word => everything.includes(word) || objects.includes(word)) && !has(to, 'pipeline') && !has(to, '합격/link') && !has(to, '합격/.crabshell'));
  report.check('S3 ' + label + ': the accepted files are there; the ignored ones are not committed and git is clean',
    same(read(to, 'assets/accepted/body.obj'), read(dir, 'assets/accepted/body.obj')) && has(to, '합격/얼굴 원본.txt')
    && git(to, 'log', '--all', '--oneline').trim().split('\n').length === 1 && !git(to, 'ls-files').includes('accepted') && git(to, '-c', 'core.quotepath=false', 'ls-files').includes('합격/얼굴 원본.txt')
    && git(to, 'status', '--porcelain') === '', git(to, 'status', '--porcelain'));
  report.check('S4 ' + label + ": the commit does not name the user", !/The User|user@example/.test(git(to, 'log', '--format=%an %ae %cn %ce')));

  const holds = value => [value, value.replace(/\//g, '\\'), JSON.stringify(value.replace(/\//g, '\\')).slice(1, -1), encodeURI(value)].map(item => item.toLowerCase());
  const oldRoot = h.forward(dir);
  const left = Object.keys(snapshot(to, rel => rel.startsWith('.git/objects') || rel.endsWith('.bin') || ['tools/other.txt', 'tools/korean.bat'].includes(rel)))
    .filter(rel => [read(to, rel).toString('utf8'), read(to, rel).toString('utf16le')].some(content => holds(oldRoot).some(word => content.toLowerCase().includes(word))));
  report.check('S5 ' + label + ': no text file holds the old path', left.length === 0, left.join(', '));
  const newRoot = h.forward(to);
  const newBack = newRoot.replace(/\//g, '\\');
  const expected = {
    'tools/other.txt': text(dir, 'tools/other.txt'),
    'tools/escaped.json': JSON.stringify({ raw: newRoot + '/assets', path: newBack + '\\assets\\accepted\\body.obj' }) + '\n',
    'tools/note.md': '\ufeff' + newRoot + '에서 실행한다.\r\n둘째 줄\r\n',
  };
  const wrong = Object.entries(expected).filter(([rel, content]) => text(to, rel) !== content).map(([rel]) => rel + ': ' + text(to, rel));
  report.check('S6 ' + label + ': each spelling is kept, and Z:/P2, Z:/P.bak and Z:/P-v2 are left alone', wrong.length === 0, wrong.join('\n'));
  report.check('S7 ' + label + ': UTF-16 stays UTF-16, JSON escapes stay JSON',
    same(read(to, 'tools/wide.ps1'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('$root = "' + newBack + '"\r\n', 'utf16le')])) && JSON.parse(text(to, 'tools/python.json')).out === newRoot + '/out');
  if (WINDOWS) {
    report.check('S8 ' + label + ': another case, /z/ and a code page', text(to, 'tools/case.sh') === 'cd ' + newRoot + '\ncat /' + newRoot[0].toLowerCase() + newRoot.slice(2) + '/README.md\n'
      && text(to, 'tools/ansi.bat') === 'cd ' + newBack + '\r\n', text(to, 'tools/case.sh') + text(to, 'tools/ansi.bat'));
  }

  const out = made.stdout;
  const order = ['New folder: ' + newRoot, 'What went in: ', 'Look at before', 'Start a new worker', 'codex exec -C', 'claude -p', 'agy ', 'orca repo add', '--return='].map(word => out.indexOf(word));
  report.check('S9 ' + label + ': it says the folder, what went in, what to look at and the next commands, in that order', order.every((at, index) => at >= 0 && (!index || at > order[index - 1])), out);
  report.check('S10 ' + label + ': it names the lines whose file is missing, the binary files with the old path, the link and the records',
    out.includes('tools/render.py:5 → pipeline/old/sculpt.py (rejected)') && out.includes('tools/render.py:1 → pipeline/common.py') && (!WINDOWS || out.includes('      tools/korean.bat') === (name === 'P')) && out.includes('assets/accepted/body [v2]#1.bin') && out.includes('assets/accepted/wide.bin') && out.includes('합격/link') && out.includes('합격/.crabshell')
    && !out.includes('→ assets/accepted/body.obj') && !out.includes('sculpt_lib'), out);

  const ran = sh(to, process.execPath, [path.join(to, 'tools', 'write.js')]);
  report.check('S11 ' + label + ': a copied script writes into the new folder, not into the project', ran.status === 0 && text(to, 'tools/made.txt') === 'made' && same(snapshot(dir, own), before), ran.stderr);

  const brief = text(to, 'BRIEF.md');
  const parts = ['# 앞머리를 다시 만든다\n' + START_OVER + '\n', '이마를 가린다', START.start, START.rejected, START.first].map(part => brief.indexOf(part));
  report.check('B1 ' + label + ': the brief reads heading, mark, what to make, what to start from, the rejected way, the first part', parts[0] === 0 && parts.every((at, index) => !index || at > parts[index - 1]), brief);
  report.check('B2 ' + label + ': git does not track the brief', sh(to, 'git', ['ls-files', '--error-unmatch', 'BRIEF.md']).status !== 0);
}

const dir = path.join(root, 'P');
const to = path.join(root, 'new', 'start 새');
{
  for (const host of ['codex', 'agy']) report.check('R1 ' + host + ' takes the new folder as its root', path.relative(require('./adapters/' + host + '/hook-contract').findProjectRoot(path.join(to, 'tools')), to) === '');
  const session = 'b1f0c2d4-1111-4222-8333-944455566677';
  const context = (host, folder) => (host === 'claude' ? h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', source: 'startup', session_id: session, cwd: folder }, folder)
    : h.runHook(root, 'adapters/' + host + '/session-start.js', [], host === 'agy' ? { hookEventName: 'SessionStart', conversationId: session, workspacePaths: [folder] } : { hook_event_name: 'SessionStart', source: 'startup', session_id: session, cwd: folder }, folder)).stdout;
  const copy = path.join(root, 'copy'); // session starts write into the folder they run in
  fs.cpSync(to, copy, { recursive: true });
  for (const host of ['claude', 'codex', 'agy']) report.check('R2 a ' + host + ' session there loads nothing of the old records (one in the project does)', !context(host, copy).includes(RECORD) && context(host, dir).includes(RECORD));

  // The hook that adds the user's messages (T1) takes this brief as one that starts work over.
  notePrompt(dir, { session_id: session }, 'Do not sculpt it from a block 그대로');
  const handed = path.join(root, 'new', '넘긴 것');
  const lines = run(startArgs(dir, handed)).stdout.split('\n');
  const bare = read(handed, 'BRIEF.md');
  const silent = ['codex exec', 'claude -p', 'agy --mode', 'worker-start'].filter(word => {
    put(handed, 'BRIEF.md', bare);
    const command = lines.find(item => item.includes(word)).replace(/^\s*(?:\w+:\s+)?/, '').replace('<agent>', 'codex');
    h.runHook(root, 'adapters/claude/pre-tool-use.js', [], { hook_event_name: 'PreToolUse', session_id: session, turn_id: 't1', cwd: dir, tool_name: 'Bash', tool_input: { command } }, dir);
    const brief = text(handed, 'BRIEF.md');
    return !brief.includes(BEGIN) || !brief.includes('Do not sculpt it from a block 그대로') || brief.includes(h.forward(dir) + '/');
  });
  report.check('R3 each command it prints makes the hook put the user\'s messages into the brief', silent.length === 0, silent.join(', '));
}
{
  const target = path.join(root, 'refused');
  const cases = [
    ['a folder with a rejected file in it', { keep: 'pipeline' }, ['pipeline/old/sculpt.py']],
    ['a file inside a rejected folder', { keep: 'pipeline/old/sculpt.py' }, ['pipeline/old/sculpt.py']],
    ['the rejected folder by another path', { keep: '합격/link' }, ['합격/link/sculpt.py']],
    ['a kept path that is not there', { keep: 'tools;assets/none.obj;gone' }, ['assets/none.obj', 'gone']],
    ['a rejected path that is not there', { 'rejected-files': 'pipeline/odl' }, ['pipeline/odl']],
    ['old records', { keep: '.crabshell/project.md' }, ['.crabshell/project.md']],
    ['a file outside the project', { keep: '../new' }, ['../new']],
    ['a missing option', { first: '' }, ['--first']],
    ['an unknown option', { dorp: 'x' }, ['--dorp']],
  ];
  const before = snapshot(dir);
  const bad = cases.filter(([, more, words]) => !refused(run(startArgs(dir, target, more)), words, target)).map(([name]) => name);
  report.check('N1 it refuses before writing anything: ' + cases.map(([name]) => name).join(', '), bad.length === 0 && same(snapshot(dir), before), bad.join(', '));
  const within = run(startArgs(dir, path.join(dir, 'tools', 'new')));
  const full = run(startArgs(dir, to));
  report.check('N2 a new folder inside the project, or one that holds something, is refused', within.status === 1 && !has(dir, 'tools/new') && full.status === 1 && full.stderr.includes('not an empty folder'), within.stderr + full.stderr);

  const real = fs.statfsSync;
  const { error } = console;
  let said = '';
  fs.statfsSync = () => ({ bavail: 1, bsize: 10 });
  console.error = line => { said += line; };
  require('./start-over').main(startArgs(dir, target));
  fs.statfsSync = real;
  console.error = error;
  process.exitCode = 0;
  report.check('N3 too little free space is refused', said.includes('Not enough free space') && !fs.existsSync(target), said);
}
{
  const back = (...files) => run(['--project-dir=' + dir, '--return=' + to, '--files=' + files.join(';')]);
  const oldTool = text(dir, 'tools/write.js');
  put(to, 'tools/write.js', '// better\n' + text(to, 'tools/write.js'));
  put(to, 'pipeline/old/sculpt.py', 'ROOT = "' + h.forward(to) + '"\nHAIR = ROOT + "/out/hair.obj"\n');
  put(to, 'out/hair.obj', 'v 1 2 3\n');
  put(dir, 'tools/write.js.bak', 'an older backup\n');
  const result = back('tools/write.js', 'pipeline/old/sculpt.py');
  report.check('A1 accepted files come back with the project\'s own path in them, also in place of a rejected one',
    result.status === 0 && text(dir, 'tools/write.js') === '// better\n' + oldTool && text(dir, 'pipeline/old/sculpt.py').startsWith('ROOT = "' + h.forward(dir) + '"'), result.stderr + result.stdout);
  report.check('A2 what was there is kept as .bak, never over an older one',
    text(dir, 'tools/write.js.bak') === 'an older backup\n' && text(dir, 'tools/write.js.bak2') === oldTool && text(dir, 'pipeline/old/sculpt.py.bak') === REJECTED + '\n', result.stdout);
  report.check('A3 a file it names that did not come back is said', result.stdout.includes('pipeline/old/sculpt.py:2 → out/hair.obj'), result.stdout);
  put(to, 'tools/write.js', '// better still\n');
  report.check('A4 a later version of a file that came back is no conflict', back('tools/write.js').status === 0 && text(dir, 'tools/write.js') === '// better still\n');

  put(dir, 'AGENTS.md', '# Rules\nSomeone else wrote this.\n');
  put(dir, 'out/hair.obj', 'made in the project meanwhile\n');
  fs.rmSync(path.join(dir, 'tools', 'url.html'));
  put(to, 'AGENTS.md', '# Rules\nfrom the new folder\n');
  const before = snapshot(dir);
  const conflict = back('AGENTS.md', 'out/hair.obj', 'tools/url.html', 'tools/escaped.json');
  report.check('A5 a target changed, made or removed since the start: nothing is written and each is named',
    conflict.status === 1 && same(snapshot(dir), before) && ['AGENTS.md was changed', 'out/hair.obj was made', 'tools/url.html is gone'].every(word => conflict.stderr.includes(word)) && !conflict.stderr.includes('escaped.json'), conflict.stderr);
  const unknown = run(['--project-dir=' + dir, '--return=' + path.join(root, 'copy'), '--files=AGENTS.md']);
  report.check('A6 a folder that was not started from this project is refused', unknown.status === 1 && same(snapshot(dir), before), unknown.stderr);
}
// A project with its new folder right beside it, links, and a rejected file under other names.
{
  const side = path.join(root, 'side');
  const link = (target, at) => fs.symlinkSync(target, path.join(side, at), WINDOWS ? 'junction' : 'dir');
  const files = {
    'page.txt': 'page\n', 'b.txt': 'b\n', 'accepted/face one.txt': 'face\n', 'old/out.txt': REJECTED + '\n', 'old/empty.txt': '', 'accepted/empty.txt': '',
    'tool/write.js': '\nrequire("fs").appendFileSync("../side/page.txt", "FROM WORKER");\n',
    'tool/join.py': 'open(os.path.join("..", "side", "page.txt"), "a")\n',
    'tool/deep.bat': 'cd %~dp0..\\..\\side\\out\r\n',
    'tool/data.bin': 'a\0../side/page.txt\0',
    'tool/fine.txt': '../side2/a.txt ../side.bak/a.txt ../tool/write.js ...side\n',
    '.crabshell/memory/logbook.md': RECORD + '\n', '.claude/memory/a.md': RECORD + '\n',
  };
  for (const [rel, content] of Object.entries(files)) put(side, rel, content);
  git(side, 'init', '-q');
  const beside = path.join(root, 'side new');
  const keep = { keep: 'page.txt;b.txt;accepted;tool', 'rejected-files': 'old', goal: 'write out/new.txt' };
  const made = run(startArgs(side, beside, { ...keep, start: 'accepted/face one.txt에서 시작하고, accepted/no-such-file.txt, e.g. https://example.com/a.png' }));
  const look = made.stdout.slice(made.stdout.indexOf('Look at before'), made.stdout.indexOf('Start a new worker'));
  report.check('L1 each relative way into the old project is named with its line, and no other path',
    ['tool/write.js:2 → ../side/page.txt', 'tool/join.py:1 → ../side', 'tool/deep.bat:1 → ../../side/out', 'tool/data.bin → ../side/page.txt'].every(word => look.includes(word)) && !look.includes('fine.txt'), made.stderr + look);
  report.check('L2 a file only --start names and nobody has is said; the goal\'s own, an existing one and a URL are not',
    look.includes('      accepted/no-such-file.txt\n') && !/new\.txt|one\.txt|a\.png|e\.g/.test(look), look);

  const config = path.join(root, 'claude home');
  put(config, 'projects/side/memory/MEMORY.md', RECORD + '\n');
  link(path.join(side, '.crabshell', 'memory'), 'inputs');
  link(path.join(side, '.git'), 'history');
  link(path.join(side, '.claude'), 'settings');
  link(path.join(config, 'projects', 'side', 'memory'), 'notes');
  link(path.join(side, 'old'), 'draft');
  fs.linkSync(path.join(side, 'old', 'out.txt'), path.join(side, 'tool', 'hard.txt'));
  put(side, 'accepted/copy.txt', REJECTED + '\n');
  const target = path.join(root, 'refused');
  const cases = [
    ['a link into .crabshell', 'inputs', ['inputs (it leads to', '.crabshell/memory']],
    ['a link into .git', 'history', ['history (it leads to']],
    ['a link into a host\'s memory', 'notes', ['notes (it leads to']],
    ['a link to the rejected folder', 'draft', ['draft/out.txt']],
    ['a hard link to a rejected file', 'tool', ['tool/hard.txt = old/out.txt']],
    ['a copy of a rejected file', 'accepted', ['accepted/copy.txt = old/out.txt']],
  ];
  const before = snapshot(side, own);
  const bad = cases.filter(([, item, words]) => !refused(run(startArgs(side, target, { ...keep, keep: item }), { CLAUDE_CONFIG_DIR: config }), words, target)).map(([name]) => name);
  report.check('L3 it refuses before writing anything: ' + cases.map(([name]) => name).join(', '), bad.length === 0 && same(snapshot(side, own), before), bad.join(', '));
  run(startArgs(side, target, { ...keep, keep: 'settings;page.txt' }));
  report.check('L4 a memory inside a linked folder stays out', has(target, 'page.txt') && !has(target, 'settings/memory'));

  const neighbour = path.join(root, 'neighbour');
  put(neighbour, 'notice.txt', 'x\n');
  link(neighbour, 'out');
  put(beside, 'out/from-work.txt', 'NEW\n');
  const away = run(['--project-dir=' + side, '--return=' + beside, '--files=page.txt;out/from-work.txt']);
  report.check('L5 a place that a link leads out of the project is refused, and nothing is written',
    away.status === 1 && away.stderr.includes('out/from-work.txt → ' + h.forward(neighbour)) && same(Object.keys(snapshot(neighbour)), ['notice.txt']) && same(snapshot(side, own), before), away.stderr);

  // Someone changes the last file just after the first one was put in place.
  put(beside, 'page.txt', 'better page\n');
  put(beside, 'b.txt', 'better b\n');
  put(beside, 'made/here/c.txt', 'c\n');
  const { renameSync } = fs;
  const { error } = console;
  let said = '';
  let placed = false;
  fs.renameSync = (from, target) => {
    renameSync(from, target);
    if (placed || path.basename(target) !== 'c.txt') return;
    placed = text(side, 'page.txt') === 'better page\n';
    put(side, 'b.txt', 'CONCURRENT\n');
  };
  console.error = line => { said += line; };
  require('./start-over').main(['--project-dir=' + side, '--return=' + beside, '--files=page.txt;made;b.txt']);
  fs.renameSync = renameSync;
  console.error = error;
  process.exitCode = 0;
  const after = snapshot(side, own);
  delete after['b.txt'];
  delete before['b.txt'];
  report.check('L6 a file changed while the others are being put in place: it is named and all of them are undone',
    placed && said.includes('b.txt was changed') && !said.includes('page.txt') && text(side, 'b.txt') === 'CONCURRENT\n' && same(after, before) && !has(side, 'made'), JSON.stringify({ placed, made: has(side, 'made'), more: Object.keys(after).filter(rel => after[rel] !== before[rel]), less: Object.keys(before).filter(rel => !after[rel]) }) + said);
}
{
  const plain = path.join(root, 'plain');
  put(plain, 'a/keep.txt', 'x\n');
  const target = path.join(root, 'from plain');
  fs.mkdirSync(target);
  const made = run(startArgs(plain, target, { keep: 'a', 'rejected-files': 'none' }));
  report.check('P1 a project without git, no rejected file, into an empty folder that is there', made.status === 0 && git(target, 'ls-files').trim() === 'a/keep.txt', made.stderr);
}
report.finish();
