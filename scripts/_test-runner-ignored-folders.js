'use strict';
// D143_T021: in a git work tree the project walk skips the folders git ignores (a
// dependency folder of thousands of files cost every hook call a second). The list is kept
// beside the records and git is asked again only when a rule file changes or the walk meets
// a folder it has not seen. The verification folder is walked even when git ignores it; a
// folder without git is walked whole; an ignored file a check reads is still its input.
// D196: git-ignored files are left out too (a check's own report file reran every declared
// check on every run); a known folder whose names changed has only its files asked about.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { copyRunner } = require('../skills/verifying/scripts/runner/install');
const { projectState } = require('../skills/verifying/scripts/runner/project-state');

const RUNNER = path.join(__dirname, '..', 'skills', 'verifying', 'scripts', 'run-verify.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-ignored-folders-'));
let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${String(error.message).split('\n')[0]}`); }
}
const write = (root, rel, content) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), content); };
const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true });
const many = (root, folder, count) => { for (let i = 0; i < count; i++) write(root, `${folder}/f${i}.js`, `module.exports = ${i};\n`); };

// A project: a check that reads src/a.js, a manifest, the runner, optional .gitignore.
function project(root, { gitignore = null, init = true } = {}) {
  write(root, 'src/a.js', 'module.exports = 1;\n');
  write(root, 'checks/a.js', "require('assert').ok(require('../src/a.js'));\n");
  write(root, '.crabshell/verification/manifest.json', JSON.stringify({ schemaVersion: 2,
    entries: [{ id: 'A', type: 'structural', command: { file: 'node', args: ['checks/a.js'] }, contract: { exitCode: 0 } }] }));
  copyRunner(RUNNER, path.join(root, '.crabshell', 'verification'));
  if (gitignore !== null) write(root, '.gitignore', gitignore);
  if (init) { git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base'); }
  return root;
}
const files = root => projectState(root, path.join(root, '.crabshell', 'verification')).snapshot().list();
const has = (list, prefix) => list.some(file => file.startsWith(prefix));
// Run with no git on PATH: proves the walk used the kept list.
function withoutGit(fn) {
  const saved = process.env.PATH;
  process.env.PATH = path.dirname(process.execPath);
  try { return fn(); } finally { process.env.PATH = saved; }
}

const main = project(path.join(base, 'main'), { gitignore: 'deps/\nbuild/\n.crabshell/\n' });
many(main, 'deps/pkg', 300);

test('git-ignored folders are not walked; the verification folder is, even when git ignores .crabshell/', () => {
  const list = files(main);
  assert.ok(!has(list, 'deps/'), 'deps/ files in the snapshot');
  assert.ok(list.includes('.crabshell/verification/manifest.json') && list.includes('.crabshell/verification/run-verify.js'), 'verification files missing');
  assert.ok(list.includes('src/a.js'));
});

test('the next walk needs no git: the kept list is reused', () => {
  const list = withoutGit(() => files(main));
  assert.ok(!has(list, 'deps/'), 'deps/ walked without git');
});

test('a new ignored folder is left out at once, and later walks need no git', () => {
  many(main, 'build/out', 200);
  assert.ok(!has(files(main), 'build/'), 'build/ walked');
  assert.ok(!has(withoutGit(() => files(main)), 'build/'), 'build/ walked without git');
});

test('a changed .gitignore is noticed: an unignored folder is walked again', () => {
  write(main, '.gitignore', 'build/\n.crabshell/\n');
  assert.ok(has(files(main), 'deps/'), 'deps/ still skipped after it was unignored');
  write(main, '.gitignore', 'deps/\nbuild/\n.crabshell/\n');
  assert.ok(!has(files(main), 'deps/'), 'deps/ walked after it was ignored again');
});

test('a broken kept list counts as none: the walk still skips ignored folders', () => {
  fs.writeFileSync(path.join(main, '.crabshell', 'verification', 'ignored-folders.json'), '{ broken');
  assert.ok(!has(files(main), 'deps/'), 'deps/ walked after a broken list');
});

test('the kept list is not part of the project', () => {
  assert.ok(!files(main).includes('.crabshell/verification/ignored-folders.json'));
});

test('a folder without git is walked whole', () => {
  const plain = project(path.join(base, 'plain'), { gitignore: 'deps/\n', init: false });
  many(plain, 'deps/pkg', 50);
  assert.ok(has(files(plain), 'deps/'), 'deps/ skipped without git');
});

test('a folder that becomes a repository later is noticed: its ignored folders are skipped from then on', () => {
  const later = project(path.join(base, 'later'), { gitignore: 'deps/\n', init: false });
  many(later, 'deps/pkg', 50);
  assert.ok(has(files(later), 'deps/'), 'deps/ skipped before git');
  git(later, 'init', '-q');
  assert.ok(!has(files(later), 'deps/'), 'deps/ walked after git init');
});

test('a project in a subfolder of a repository uses the repository\'s rules', () => {
  const repo = path.join(base, 'repo');
  write(repo, '.gitignore', 'deps/\n');
  git(repo, 'init', '-q');
  const sub = project(path.join(repo, 'sub'), { init: false });
  many(sub, 'deps/pkg', 50);
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');
  assert.ok(!has(files(sub), 'deps/'), 'deps/ walked in a subfolder project');
});

test('a worktree: its exclude file is found where git keeps it, and a change to it is noticed', () => {
  const wt = path.join(base, 'worktree');
  assert.strictEqual(git(main, 'worktree', 'add', '-q', wt).status, 0);
  many(wt, 'other/pkg', 30);
  assert.ok(has(files(wt), 'other/'), 'other/ skipped before it was excluded');
  const exclude = path.resolve(wt, git(wt, 'rev-parse', '--git-path', 'info/exclude').stdout.trim());
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  fs.appendFileSync(exclude, '\nother/\n');
  assert.ok(!has(files(wt), 'other/'), 'other/ walked after the exclude file changed');
});

test('an ignored file a check reads stays its input: changing it reruns the check', () => {
  const root = project(path.join(base, 'reads-ignored'), { gitignore: 'deps/\n' });
  write(root, 'deps/lib/x.js', 'module.exports = 1;\n');
  write(root, 'checks/a.js', "require('assert').ok(require('../deps/lib/x.js'));\n");
  const env = { ...process.env, CRABSHELL_VERIFY_JSON: '' };
  for (const key of ['PROJECT_ROOT', 'CLAUDE_PROJECT_DIR', 'CRABSHELL_VERIFY_RUNNING']) delete env[key];
  const run = args => spawnSync(process.execPath, [path.join(root, '.crabshell', 'verification', 'run-verify.js'), ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  assert.strictEqual(run([]).status, 0);
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, [], 'reran with nothing changed');
  write(root, 'deps/lib/x.js', 'module.exports = 2;\n');
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, ['A'], 'the ignored input did not rerun its reader');
});

// D196: git-ignored files, not only folders.
const runIn = root => {
  const env = { ...process.env, CRABSHELL_VERIFY_JSON: '' };
  for (const key of ['PROJECT_ROOT', 'CLAUDE_PROJECT_DIR', 'CRABSHELL_VERIFY_RUNNING']) delete env[key];
  return args => spawnSync(process.execPath, [path.join(root, '.crabshell', 'verification', 'run-verify.js'), ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
};
const setEntries = (root, entries) => write(root, '.crabshell/verification/manifest.json', JSON.stringify({ schemaVersion: 2, entries }));

test('a git-ignored file a check writes does not rerun checks: the next --changed reuses them all', () => {
  const root = project(path.join(base, 'writes-ignored'), { gitignore: 'report.xml\n.crabshell/\n' });
  write(root, 'checks/w.js', "require('fs').writeFileSync('report.xml', String(Date.now()));\n");
  // A declared check, and a check run by another program with unknown inputs.
  setEntries(root, [
    { id: 'W', type: 'structural', command: { file: 'node', args: ['checks/w.js'] }, inputs: ['src/a.js'], contract: { exitCode: 0 } },
    { id: 'G', type: 'structural', command: { file: 'git', args: ['--version'] }, contract: { exitCode: 0 } },
  ]);
  const run = runIn(root);
  assert.strictEqual(run([]).status, 0);
  assert.ok(fs.existsSync(path.join(root, 'report.xml')), 'the check wrote no report');
  // The report appeared while G ran, before git was asked about it: G's pass was held back
  // once (it reads the whole project). From then on the report is known.
  assert.strictEqual(run(['--changed']).status, 0);
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, [], 'reran with nothing changed');
  // W runs again (its input changed) and rewrites the report: the run after that reruns nothing.
  write(root, 'src/a.js', 'module.exports = 2;\n');
  assert.strictEqual(run(['--changed']).status, 0);
  const after = JSON.parse(run(['--changed', '--dry-run']).stdout);
  assert.deepStrictEqual(after.selected, [], `the rewritten ignored report reran checks: ${JSON.stringify(after.reasons)}`);
});

test('a new ignored file in a known folder leaves the walk at once, and later walks need no git', () => {
  const root = project(path.join(base, 'new-ignored-file'), { gitignore: '*.log\n.crabshell/\n' });
  assert.ok(files(root).includes('src/a.js'));
  write(root, 'src/run.log', 'one\n');
  assert.ok(!files(root).includes('src/run.log'), 'a new ignored file was walked');
  assert.ok(!withoutGit(() => files(root)).includes('src/run.log'), 'the kept list did not hold the file');
  write(root, 'src/b.js', 'module.exports = 2;\n');
  const later = files(root);
  assert.ok(later.includes('src/b.js') && !later.includes('src/run.log'), 'a new plain file was not walked, or the ignored one came back');
  fs.rmSync(path.join(root, 'src', 'run.log'));
  files(root);
  const kept = JSON.parse(fs.readFileSync(path.join(root, '.crabshell', 'verification', 'ignored-folders.json'), 'utf8')).ignored;
  assert.ok(!kept.includes('src/run.log'), 'a deleted ignored file stayed in the kept list');
});

test('a tracked file that matches an ignore rule is still walked', () => {
  const root = project(path.join(base, 'tracked-ignored'), { gitignore: '*.log\n.crabshell/\n' });
  write(root, 'src/keep.log', 'tracked\n');
  git(root, 'add', '-f', 'src/keep.log'); git(root, 'commit', '-qm', 'keep');
  write(root, 'src/c.js', 'module.exports = 3;\n');
  assert.ok(files(root).includes('src/keep.log'), 'a tracked file was left out');
});

test('an ignored file a check declares by pattern stays its input: changing it reruns the check', () => {
  const root = project(path.join(base, 'declared-ignored'), { gitignore: 'data/*.csv\n.crabshell/\n' });
  write(root, 'data/x.csv', 'a,b\n');
  write(root, 'checks/d.js', "require('fs').readFileSync('data/x.csv');\n");
  setEntries(root, [{ id: 'D', type: 'structural', command: { file: 'git', args: ['--version'] }, inputs: ['data/*.csv'], contract: { exitCode: 0 } }]);
  const run = runIn(root);
  assert.strictEqual(run([]).status, 0);
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, [], 'reran with nothing changed');
  write(root, 'data/x.csv', 'a,b,c\n');
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, ['D'], 'the declared ignored input did not rerun its check');
});

test('an ignored folder that holds the start of a declared pattern is walked for that pattern only', () => {
  const root = project(path.join(base, 'declared-folder'), { gitignore: 'data/\n.crabshell/\n' });
  write(root, 'data/x.csv', 'a,b\n');
  write(root, 'data/notes.txt', 'n\n');
  write(root, 'data/big/y.csv', 'deep\n');
  setEntries(root, [{ id: 'F', type: 'structural', command: { file: 'git', args: ['--version'] }, inputs: ['data/*.csv'], contract: { exitCode: 0 } }]);
  const list = files(root);
  assert.ok(list.includes('data/x.csv'), 'the declared ignored file was left out');
  assert.ok(!list.includes('data/notes.txt') && !has(list, 'data/big/'), 'other ignored files in the folder were walked');
});

test('a check that writes a new ignored file on every run (a timestamped log) reruns nothing after', () => {
  const root = project(path.join(base, 'timestamped'), { gitignore: 'logs/*.log\n.crabshell/\n' });
  write(root, 'logs/.keep', '');
  write(root, 'checks/l.js', "require('fs').writeFileSync('logs/' + Date.now() + '.log', 'x');\n");
  setEntries(root, [
    { id: 'L', type: 'structural', command: { file: 'node', args: ['checks/l.js'] }, inputs: ['src/a.js'], contract: { exitCode: 0 } },
    { id: 'G', type: 'structural', command: { file: 'git', args: ['--version'] }, contract: { exitCode: 0 } },
  ]);
  const run = runIn(root);
  assert.strictEqual(run([]).status, 0);
  const first = JSON.parse(run(['--changed', '--dry-run']).stdout);
  assert.deepStrictEqual(first.selected, [], `the new log held back a pass: ${JSON.stringify(first.reasons)}`);
  write(root, 'src/a.js', 'module.exports = 5;\n');
  assert.strictEqual(run(['--changed']).status, 0);
  const after = JSON.parse(run(['--changed', '--dry-run']).stdout);
  assert.deepStrictEqual(after.selected, [], `a second log reran checks: ${JSON.stringify(after.reasons)}`);
});

test('a folder whose files the rules ignore one by one is walked: a file added there that git does not ignore is seen', () => {
  const root = project(path.join(base, 'file-rule-folder'), { gitignore: 'shots/*.png\n.crabshell/\n' });
  write(root, 'shots/a.png', 'p');
  const list = files(root);
  assert.ok(!list.includes('shots/a.png'), 'an ignored file was walked');
  write(root, 'shots/notes.md', 'n');
  assert.ok(files(root).includes('shots/notes.md'), 'a file git does not ignore was left out');
});

test('after the update, ignored files the last snapshot held are not changes', () => {
  const root = project(path.join(base, 'upgrade'), { gitignore: '*.log\n.crabshell/\n' });
  write(root, 'src/x.log', 'x');
  setEntries(root, [{ id: 'U', type: 'structural', command: { file: 'git', args: ['--version'] }, inputs: ['src/a.js'], contract: { exitCode: 0 } }]);
  const run = runIn(root);
  assert.strictEqual(run([]).status, 0);
  // The older runner walked ignored files: its snapshot holds src/x.log.
  const mapFile = path.join(root, '.crabshell', 'verification', 'test-map.json');
  const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
  const stat = fs.statSync(path.join(root, 'src', 'x.log'));
  map.snapshot.files['src/x.log'] = [stat.size, stat.mtimeMs, stat.ctimeMs, Number(stat.ino) || 0, null];
  fs.writeFileSync(mapFile, JSON.stringify(map));
  const dry = JSON.parse(run(['--changed', '--dry-run']).stdout);
  assert.deepStrictEqual(dry.selected, [], `a left-out ignored file counted as gone: ${JSON.stringify(dry.reasons)}`);
});

test('a check that reads a folder recursively keeps the ignored files in it as inputs', () => {
  const root = project(path.join(base, 'copies-folder'), { gitignore: '*.png\n.crabshell/\n' });
  write(root, 'assets/a.png', 'one');
  write(root, 'assets/b.txt', 'b');
  // A recursive listing stands for every file under the folder (D151_T007).
  write(root, 'checks/c.js', "require('fs').readdirSync('assets', { recursive: true });\n");
  setEntries(root, [{ id: 'C', type: 'structural', command: { file: 'node', args: ['checks/c.js'] }, contract: { exitCode: 0 } }]);
  const run = runIn(root);
  assert.strictEqual(run([]).status, 0);
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, [], 'reran with nothing changed');
  write(root, 'assets/a.png', 'two');
  assert.deepStrictEqual(JSON.parse(run(['--changed', '--dry-run']).stdout).selected, ['C'], 'a copied ignored file did not rerun its reader');
});

test('a list kept before ignored files were recorded is made again once', () => {
  const root = project(path.join(base, 'old-list'), { gitignore: '*.log\n.crabshell/\n' });
  write(root, 'src/old.log', 'x\n');
  const listPath = path.join(root, '.crabshell', 'verification', 'ignored-folders.json');
  files(root);
  const kept = JSON.parse(fs.readFileSync(listPath, 'utf8'));
  // The older form: folders only, no folder names.
  fs.writeFileSync(listPath, JSON.stringify({ git: true, ignored: kept.ignored.filter(rel => rel.endsWith('/')), walked: kept.walked, rules: kept.rules }));
  assert.ok(!files(root).includes('src/old.log'), 'an older list kept the ignored file in the walk');
  assert.ok(JSON.parse(fs.readFileSync(listPath, 'utf8')).listings, 'the list was not made again');
});

try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
