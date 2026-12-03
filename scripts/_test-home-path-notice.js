'use strict';
// D188_T005: the home-path notice. After a commit that adds the home folder path, in any of
// its spellings, the model is told file:line; a commit that only removes it, or adds none,
// gets nothing; a call that is not a finished git commit never runs git. Every home path in
// this file is built at run time (os.homedir() or a made-up home), never written out: a
// literal one would be the very leak the check looks for.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { firesFile } = require('./core/guard-fires');

let notice = null;
try { notice = require('./home-path-notice'); } catch (error) { notice = { loadError: error }; }

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${error.message}`); }
}
function need(name) {
  if (typeof notice[name] !== 'function') {
    throw new Error(`home-path-notice.js does not export ${name}${notice.loadError ? ` (${notice.loadError.message.split('\n')[0]})` : ''}`);
  }
  return notice[name];
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-home-path-'));
const HOME = os.homedir();
// Made-up homes: a Windows one with a space, a POSIX one with a regex character, and a
// Korean name on another drive. The code names none of them.
const WINDOWS_HOME = path.win32.join('C:' + path.win32.sep, 'Users', 'some one');
const POSIX_HOME = path.posix.join('/home', 'some.one');
const KOREAN_HOME = path.win32.join('D:' + path.win32.sep, 'Profiles', '홍길동');
const ROOT_HOME = path.posix.join('/', 'root');

// Every spelling the notice promises for a home, built from its parts.
function spellings(home) {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  const drive = /^[A-Za-z]:$/.test(parts[0]) ? parts.shift()[0] : null;
  const forward = (drive ? drive + ':/' : '/') + parts.join('/');
  const back = (drive ? drive + ':' + path.win32.sep : path.win32.sep) + parts.join(path.win32.sep);
  const out = { forward, back, jsonEscaped: JSON.stringify(back).slice(1, -1), upperCase: forward.toUpperCase() };
  if (/[a-zA-Z0-9]/.test(parts[parts.length - 1])) out.claudeFolder = home.replace(/[^a-zA-Z0-9]/g, '-');
  if (drive) {
    out.gitBash = `/${drive.toLowerCase()}/${parts.join('/')}`;
    out.wslMount = `/mnt/${drive.toLowerCase()}/${parts.join('/')}`;
  }
  return out;
}

// The 1-based line numbers of lines whose flag is true.
const flagged = rows => rows.map((row, index) => (row[1] ? index + 1 : null)).filter(Boolean);

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=Crabshell Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
  { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}
function repo(name) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  return dir;
}
// files: { name: text } to write, or { name: null } to delete; then one commit of everything.
function commit(dir, files, message) {
  for (const [name, text] of Object.entries(files)) {
    const target = path.join(dir, name);
    if (text === null) { fs.rmSync(target); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
}
// A Claude PostToolUse payload of a finished git commit run in cwd.
const committed = (cwd, extra = {}) => ({
  hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_use_id: 'u1',
  tool_input: { command: 'git commit -m "notes"' },
  tool_response: { stdout: '', stderr: '', interrupted: false, isImage: false }, cwd, ...extra,
});
// The file:line places a notice names, and what it says after them.
function places(text) {
  const match = /home folder path: (.*?)(, and (\d+) more)?\. Amend it before pushing/.exec(text || '');
  assert.ok(match, `not a home-path notice: ${text}`);
  return { shown: match[1].split(', '), more: match[3] ? Number(match[3]) : 0 };
}

// The commit every git case starts from: each spelling of this machine's home on its own
// line, a JSON file that stores it, and a Korean file name with a space.
const notesSpellings = Object.values(spellings(HOME));
const NOTES = ['intro', ...notesSpellings.map(form => `see ${form}/Documents/a.txt`), 'end'].join('\n') + '\n';
const SETTINGS = JSON.stringify({ name: 'demo', dir: path.join(HOME, 'work') }, null, 2) + '\n';
const KOREAN_FILE = '메모 파일.txt';
const KOREAN_TEXT = ['first', `cd ${path.join(HOME, 'project')}`].join('\n') + '\n';
// The places a notice names by default for a commit of NOTES alone.
const notesPlaces = notesSpellings.map((form, index) => `docs/notes.md:${index + 2}`);
const defaultShown = () => ({ shown: notesPlaces.slice(0, notice.DEFAULTS.maxShown),
  more: Math.max(0, notesPlaces.length - notice.DEFAULTS.maxShown) });
const expectedPlaces = [
  ...notesPlaces,
  'settings.json:3',
  `${KOREAN_FILE}:2`,
];

// 1-based numbers of the lines of a text that the home's pattern matches.
function homePathLines(text, { home }) {
  const pattern = need('homePathPattern')(home);
  if (!pattern) return [];
  const found = [];
  text.split('\n').forEach((line, index) => { if (pattern.test(line)) found.push(index + 1); });
  return found;
}

test('each spelling of a home is found: this machine, a Windows, a POSIX and a Korean home', () => {
  for (const home of [HOME, WINDOWS_HOME, POSIX_HOME, KOREAN_HOME]) {
    for (const [name, form] of Object.entries(spellings(home))) {
      const text = ['plain line', `path = "${form}/Documents/x"`, `cd ${form}`].join('\n');
      assert.deepStrictEqual(homePathLines(text, { home }), [2, 3], `${home} as ${name}: ${form}`);
    }
  }
});

test('a longer name, a path that only ends in the home, and a flag are not the home', () => {
  const cases = [
    [WINDOWS_HOME, [
      [WINDOWS_HOME + 's' + path.win32.sep + 'x', false],
      [WINDOWS_HOME + '_old', false],
      [WINDOWS_HOME + path.win32.sep + 'x', true],
    ]],
    [POSIX_HOME, [
      [POSIX_HOME.replace('.', 'X') + '/x', false],
      ['/srv' + POSIX_HOME + '/x', false],
      [POSIX_HOME + '/x', true],
    ]],
    [ROOT_HOME, [
      ['cd project' + ROOT_HOME + '/x', false],
      ['git log -' + ROOT_HOME.replace('/', '-'), false],
      ['the project' + ROOT_HOME.replace('/', '-') + ' folder', false],
      ['source ' + ROOT_HOME + '/.bashrc', true],
      ['~/.claude/projects/' + ROOT_HOME.replace('/', '-') + '-work', true],
    ]],
    [KOREAN_HOME, [
      [KOREAN_HOME + '님' + path.win32.sep + 'x', false],
      [KOREAN_HOME.replace(/[^a-zA-Z0-9]/g, '-'), false],
      [KOREAN_HOME + path.win32.sep + 'x', true],
    ]],
  ];
  for (const [home, rows] of cases) {
    assert.deepStrictEqual(homePathLines(rows.map(row => row[0]).join('\n'), { home }), flagged(rows), home);
  }
});

test('a home that names no folder below a root gives no pattern', () => {
  const homePathPattern = need('homePathPattern');
  for (const home of ['', path.posix.sep, 'C:' + path.win32.sep, 'C:/', null]) {
    assert.strictEqual(homePathPattern(home), null, JSON.stringify(home));
  }
});

test('added lines are read by the hunk counts, not by a leading +', () => {
  const addedLines = need('addedLines');
  const diff = [
    'diff --git a/one.txt b/one.txt',
    'index 1111111..2222222 100644',
    '--- a/one.txt',
    '+++ b/one.txt',
    '@@ -1 +1,2 @@',
    '-old',
    '+++ text that starts with two pluses',
    '+second',
    '@@ -10,0 +12 @@',
    '+late',
    '\\ No newline at end of file',
    'diff --git a/gone.txt b/gone.txt',
    'deleted file mode 100644',
    '--- a/gone.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-removed',
    'diff --git a/with space.txt b/with space.txt',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/with space.txt\t',
    '@@ -0,0 +1 @@',
    '+x',
  ].join('\n');
  assert.deepStrictEqual(addedLines(diff), [
    { file: 'one.txt', line: 1, text: '++ text that starts with two pluses' },
    { file: 'one.txt', line: 2, text: 'second' },
    { file: 'one.txt', line: 12, text: 'late' },
    { file: 'with space.txt', line: 1, text: 'x' },
  ]);
});

test('a commit that adds the home path is named file:line, from the folder the shell ran in', () => {
  const homePathNotice = need('homePathNotice');
  const dir = repo('adds');
  commit(dir, { 'docs/notes.md': NOTES, 'settings.json': SETTINGS, [KOREAN_FILE]: KOREAN_TEXT }, 'add notes');
  const elsewhere = path.join(work, 'not-a-repo');
  fs.mkdirSync(elsewhere, { recursive: true });
  const fromCwd = places(homePathNotice(committed(dir), elsewhere, { maxShown: expectedPlaces.length }));
  assert.deepStrictEqual(fromCwd.shown.slice().sort(), expectedPlaces.slice().sort());
  assert.strictEqual(fromCwd.more, 0);
  // No cwd in the payload: the project folder is used.
  const noCwd = committed(dir);
  delete noCwd.cwd;
  const fromProject = places(homePathNotice(noCwd, dir, { maxShown: expectedPlaces.length }));
  assert.deepStrictEqual(fromProject.shown.slice().sort(), expectedPlaces.slice().sort());
  // A shorter list names the first places and counts the rest.
  const short = places(homePathNotice(committed(dir), elsewhere, { maxShown: 2 }));
  assert.deepStrictEqual(short.shown, fromCwd.shown.slice(0, 2));
  assert.strictEqual(short.more, expectedPlaces.length - 2);
});

test('a commit that only removes the home path, or adds none, gets no notice', () => {
  const homePathNotice = need('homePathNotice');
  const pattern = need('homePathPattern')(HOME);
  const dir = repo('removes');
  commit(dir, { 'docs/notes.md': NOTES, 'settings.json': SETTINGS, [KOREAN_FILE]: KOREAN_TEXT }, 'add notes');
  commit(dir, {
    'docs/notes.md': 'intro\nend\n',
    'settings.json': JSON.stringify({ name: 'demo', dir: 'work' }, null, 2) + '\n',
    [KOREAN_FILE]: null,
  }, 'remove the home path');
  // The removed lines are in the commit, so a reader of removed lines would fire here.
  const removed = git(dir, '-c', 'core.quotePath=false', 'show', '--format=', '--unified=0', 'HEAD')
    .split('\n').filter(line => line.startsWith('-') && !line.startsWith('---') && pattern.test(line));
  assert.ok(removed.length > 0, 'the removal commit holds no removed home path line');
  assert.strictEqual(homePathNotice(committed(dir), dir), null);
  commit(dir, { 'plain.txt': 'nothing personal here\n' }, 'plain');
  assert.strictEqual(homePathNotice(committed(dir), dir), null);
});

test('a call that is not a finished git commit never runs git', () => {
  const homePathNotice = need('homePathNotice');
  const dir = path.join(work, 'spy');
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(work, 'codex-rollout.jsonl');
  const codexRecord = (status, exitCode) => fs.writeFileSync(transcript, JSON.stringify({
    type: 'event_msg',
    payload: { type: 'item_completed', thread_id: 's', turn_id: 't',
      item: { type: 'CommandExecution', id: 'u1', cwd: dir, status, exit_code: exitCode } },
  }) + '\n');
  const codex = { tool_response: 'commit output', turn_id: 't', transcript_path: transcript };
  const silent = [
    ['git status', committed(dir, { tool_input: { command: 'git status' } }), {}],
    ['git commit only inside quoted text', committed(dir, { tool_input: { command: 'echo "git commit"' } }), {}],
    ['a Claude PostToolUseFailure', committed(dir, { hook_event_name: 'PostToolUseFailure', error: 'Exit code 1' }), {}],
    ['an exit code 1 in the response', committed(dir, { tool_response: { exit_code: 1, stdout: 'nothing to commit' } }), {}],
    ['an interrupted commit', committed(dir, { tool_response: { stdout: '', stderr: '', interrupted: true } }), {}],
    ['a commit sent to the background', committed(dir, { tool_input: { command: 'git commit -m x', run_in_background: true },
      tool_response: { backgroundTaskId: 'b1' } }), {}],
    ['a file write', { hook_event_name: 'PostToolUse', tool_name: 'Write', cwd: dir,
      tool_input: { file_path: 'a.txt', content: 'git commit' }, tool_response: {} }, {}],
    ['a Codex commit its transcript records as failed', committed(dir, codex), { host: 'codex', record: ['failed', 1] }],
  ];
  const running = [
    ['git commit', committed(dir), {}, dir],
    ['git commit after cd', committed(dir, { tool_input: { command: 'cd sub && git commit -m x' } }), {}, dir],
    ['a Codex call with its own workdir', committed(dir, { tool_input: { command: 'git commit -m x', workdir: 'sub' } }), {}, path.join(dir, 'sub')],
    ['a Codex commit its transcript records as done', committed(dir, codex), { host: 'codex', record: ['completed', 0] }, dir],
  ];
  const calls = [];
  const spy = (args, cwd) => { calls.push({ args, cwd }); return ''; };
  const called = ([, payload, options]) => {
    calls.length = 0;
    if (options.record) codexRecord(...options.record);
    homePathNotice(payload, dir, { host: options.host, runGit: spy });
    return calls.slice();
  };
  assert.deepStrictEqual(silent.filter(row => called(row).length).map(row => row[0]), []);
  for (const row of running) {
    assert.deepStrictEqual(called(row), [{ args: [...notice.SHOW_ARGS], cwd: row[3] }], row[0]);
  }
});

// The real hook processes, as the hosts run them.
function hookRun(script, payload, project, extraEnv = {}) {
  return h.runHook(work, script, [], payload, project, extraEnv);
}
const lastJson = stdout => {
  const lines = stdout.split(/\r?\n/).filter(line => line.trim());
  return lines.length ? JSON.parse(lines[lines.length - 1]) : null;
};
const contextOf = output => (output && output.hookSpecificOutput && output.hookSpecificOutput.additionalContext) || '';
const firedGuards = project => {
  try { return fs.readFileSync(firesFile(project), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line).guard); }
  catch { return []; }
};

test('Claude PostToolUse output carries the notice after such a commit, and nothing after git status', () => {
  const dir = repo('claude-hook');
  commit(dir, { 'docs/notes.md': NOTES }, 'add notes');
  const run = hookRun('adapters/claude/post-tool-use.js', committed(dir), dir);
  assert.strictEqual(run.status, 0, run.stderr);
  assert.deepStrictEqual(places(contextOf(lastJson(run.stdout))), defaultShown());
  assert.ok(firedGuards(dir).includes('home-path-notice'), 'the notice is not in the guard-fire record');
  const status = hookRun('adapters/claude/post-tool-use.js', committed(dir, { tool_input: { command: 'git status' } }), dir);
  assert.strictEqual(status.status, 0, status.stderr);
  assert.ok(!contextOf(lastJson(status.stdout)).includes('home folder path'), status.stdout);
});

try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
