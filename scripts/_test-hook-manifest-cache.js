'use strict';
// D194_T004: one Bash PreToolUse call reads the verification manifest once and expands its
// entries once (core/manifest-cache); the Codex adapter hands every check the same copy of
// the payload, so the project is walked once (core/project-state viewFor); an entry already
// told to declare its outputs gets no before-run snapshot (core/declaration-guidance).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const scripts = __dirname;
const PLUGIN_ROOT = path.join(scripts, '..');
const RUNNER_DIR = path.join(PLUGIN_ROOT, 'skills', 'verifying', 'scripts', 'runner');
const MANIFEST = path.join('.crabshell', 'verification', 'manifest.json');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-manifest-cache-'));
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${String(error.message).split('\n')[0]}`); }
}
const write = (dir, rel, content) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), content); };
const fold = file => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));
let serial = 0;

// A git project whose manifest has a discovered check per test file and a declaration that
// makes files (so the pending-inputs guard expands the entries too).
function project(name, testFiles = ['a.test.js', 'b.test.js']) {
  const root = path.join(base, name);
  for (const file of testFiles) write(root, `tests/${file}`, '');
  write(root, 'build.js', '');
  write(root, MANIFEST, JSON.stringify({
    schemaVersion: 2,
    entries: [
      { id: 'T', type: 'structural', discover: { pattern: 'tests/*.test.js' }, contract: { exitCode: 0 } },
      { id: 'BUILD', type: 'structural', command: { file: 'node', args: ['build.js'] }, outputs: ['dist/'], contract: { exitCode: 0 } },
    ],
  }, null, 2));
  spawnSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  return root;
}
const bash = (root, command, extra = {}) => ({ session_id: 'g', turn_id: 't', cwd: root, hook_event_name: 'PreToolUse',
  tool_name: 'Bash', tool_use_id: `m${++serial}`, tool_input: { command }, ...extra });

// The Claude PreToolUse hook as Claude runs it, with a counter loaded first: reads of the
// project's manifest and the runner's expansions, split into the hook's own and those the
// runner's project-state module makes by itself (runner files are outside this change).
const COUNTER = path.join(base, 'count-manifest.js');
write(base, 'count-manifest.js', [
  "'use strict';",
  "const fs = require('fs'); const path = require('path');",
  "const fold = file => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));",
  "const target = fold(process.env.COUNT_MANIFEST);",
  "const runnerOwn = () => /[\\\\/]runner[\\\\/]project-state\\.js/.test(new Error().stack);",
  "const counts = { reads: 0, expands: {}, runnerReads: 0, runnerExpands: 0 };",
  "const read = fs.readFileSync;",
  "fs.readFileSync = function (file, ...rest) {",
  "  if (typeof file === 'string' && fold(file) === target) { if (runnerOwn()) counts.runnerReads++; else counts.reads++; }",
  "  return read.call(this, file, ...rest);",
  "};",
  "const runnerManifest = require(path.join(process.env.COUNT_RUNNER, 'manifest.js'));",
  "const expand = runnerManifest.expandEntries;",
  "runnerManifest.expandEntries = function (manifest, root) {",
  "  if (runnerOwn()) counts.runnerExpands++; else counts.expands[fold(root)] = (counts.expands[fold(root)] || 0) + 1;",
  "  return expand.apply(this, arguments);",
  "};",
  "process.on('exit', () => process.stderr.write('\\nCOUNTS ' + JSON.stringify(counts) + '\\n'));",
  '',
].join('\n'));
function countedHook(root, payload, host = 'claude') {
  const result = spawnSync(process.execPath, ['-r', COUNTER, path.join(scripts, 'adapters', host, 'pre-tool-use.js')], {
    cwd: root, input: JSON.stringify(payload), encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: host === 'claude' ? root : '', CRABSHELL_BACKGROUND: '', COUNT_MANIFEST: path.join(root, MANIFEST), COUNT_RUNNER: RUNNER_DIR },
  });
  assert.strictEqual(result.status, 0, result.stderr);
  const line = result.stderr.split('\n').find(text => text.startsWith('COUNTS '));
  assert.ok(line, `no counts: ${result.stderr}`);
  let output = null;
  try { output = JSON.parse(result.stdout.trim().split('\n').pop()); } catch (_) {}
  const specific = output && output.hookSpecificOutput;
  return { counts: JSON.parse(line.slice('COUNTS '.length)), context: (specific && specific.additionalContext) || '', denied: Boolean(specific && specific.permissionDecision === 'deny') };
}

async function main() {
  await test('AC1 a declared check: the hook reads the manifest once and expands it once for its root', () => {
    const root = project('ac1');
    const { counts, denied } = countedHook(root, bash(root, 'node tests/a.test.js'));
    assert.strictEqual(denied, false, 'the declared check was refused');
    assert.strictEqual(counts.reads, 1, `manifest reads: ${JSON.stringify(counts)}`);
    assert.deepStrictEqual(counts.expands, { [fold(root)]: 1 }, `expansions: ${JSON.stringify(counts)}`);
    // The runner's entryUpToDate (rerun-guard) reads and expands on its own: at most once each.
    assert.ok(counts.runnerReads <= 1 && counts.runnerExpands <= 1, `runner's own: ${JSON.stringify(counts)}`);
    console.log(`  counts: ${JSON.stringify({ hookReads: counts.reads, hookExpansions: Object.values(counts.expands)[0], runnerOwnReads: counts.runnerReads, runnerOwnExpansions: counts.runnerExpands })}`);
  });

  await test('AC1 a declared check with CRABSHELL_RERUN=1 (no runner record asked): one read and one expansion in all', () => {
    const root = project('ac1-rerun');
    const { counts } = countedHook(root, bash(root, 'CRABSHELL_RERUN=1 node tests/b.test.js'));
    assert.deepStrictEqual({ reads: counts.reads + counts.runnerReads, expands: Object.values(counts.expands).reduce((a, b) => a + b, 0) + counts.runnerExpands },
      { reads: 1, expands: 1 }, JSON.stringify(counts));
  });

  await test('AC1 an undeclared command: one read and one expansion', () => {
    const root = project('ac1-undeclared');
    const { counts } = countedHook(root, bash(root, 'git status'));
    assert.deepStrictEqual({ reads: counts.reads + counts.runnerReads, expands: Object.values(counts.expands).reduce((a, b) => a + b, 0) + counts.runnerExpands },
      { reads: 1, expands: 1 }, JSON.stringify(counts));
  });

  await test('AC1 Codex: its PreToolUse hook shares the read too (an undeclared command and a declared check)', () => {
    const root = project('ac1-codex');
    const undeclared = countedHook(root, bash(root, 'git status'), 'codex').counts;
    assert.deepStrictEqual({ reads: undeclared.reads + undeclared.runnerReads, expands: Object.values(undeclared.expands).reduce((a, b) => a + b, 0) + undeclared.runnerExpands },
      { reads: 1, expands: 1 }, JSON.stringify(undeclared));
    const declared = countedHook(root, bash(root, 'node tests/a.test.js'), 'codex').counts;
    assert.strictEqual(declared.reads, 1, JSON.stringify(declared));
    assert.deepStrictEqual(declared.expands, { [fold(root)]: 1 }, JSON.stringify(declared));
    assert.ok(declared.runnerReads <= 1 && declared.runnerExpands <= 1, JSON.stringify(declared));
  });

  await test('AC1 twin: decisions are the same with the shared read (an undeclared wrapper still gets its hint)', () => {
    const root = project('ac1-wrapper');
    const { context, denied } = countedHook(root, bash(root, 'rtk node tests/a.test.js'));
    assert.strictEqual(denied, false);
    assert.ok(/is not a declared wrapper/.test(context), context);
  });

  // In-process from here: the reads of chosen files are counted at the file system.
  const reads = new Map();
  const read = fs.readFileSync;
  fs.readFileSync = function (file, ...rest) {
    if (typeof file === 'string') reads.set(fold(file), (reads.get(fold(file)) || 0) + 1);
    return read.call(this, file, ...rest);
  };
  const readsOf = file => reads.get(fold(file)) || 0;
  const runnerManifest = require(path.join(RUNNER_DIR, 'manifest.js'));
  const expand = runnerManifest.expandEntries;
  const expansions = [];
  runnerManifest.expandEntries = function (manifest, root) { expansions.push(fold(root)); return expand.apply(this, arguments); };
  const cache = require('./core/manifest-cache');

  await test('AC2 another worktree\'s manifest is read on its own; each path once per hook call', () => {
    const main = project('ac2-main');
    const other = project('ac2-other', ['c.test.js']);
    write(other, MANIFEST, JSON.stringify({ schemaVersion: 2, entries: [], wrappers: ['other-only'] }));
    const [fileA, fileB] = [path.join(main, MANIFEST), path.join(other, MANIFEST)];
    const before = [readsOf(fileA), readsOf(fileB)];
    cache.withHookCache(() => {
      const a = cache.readManifest(fileA);
      const b = cache.readManifest(fileB);
      assert.strictEqual(a.entries.length, 2);
      assert.deepStrictEqual([b.entries.length, b.wrappers[0]], [0, 'other-only']);
      assert.strictEqual(cache.readManifest(fileA), a, 'the second read in one call is not the first one');
      assert.strictEqual(cache.readManifest(fileB), b);
    });
    assert.deepStrictEqual([readsOf(fileA) - before[0], readsOf(fileB) - before[1]], [1, 1]);
  });

  await test('AC2 one manifest expanded for two worktree roots: each root gets its own files, once', () => {
    const main = project('ac2-roots-main', ['a.test.js']);
    const linked = project('ac2-roots-linked', ['x.test.js', 'y.test.js']);
    const file = path.join(main, MANIFEST);
    const ids = entries => entries.map(entry => entry.id).sort();
    const start = expansions.length;
    cache.withHookCache(() => {
      const manifest = cache.readManifest(file);
      const here = cache.expandedEntries(file, manifest, main);
      const there = cache.expandedEntries(file, manifest, linked);
      assert.deepStrictEqual(ids(here), ['BUILD', 'T:tests/a.test.js']);
      assert.deepStrictEqual(ids(there), ['BUILD', 'T:tests/x.test.js', 'T:tests/y.test.js']);
      assert.strictEqual(cache.expandedEntries(file, manifest, main), here);
      assert.strictEqual(cache.expandedEntries(file, manifest, linked), there);
    });
    assert.deepStrictEqual(expansions.slice(start), [fold(main), fold(linked)]);
  });

  await test('AC2 changing a returned array or entry does not change the cache', () => {
    const root = project('ac2-frozen');
    const file = path.join(root, MANIFEST);
    cache.withHookCache(() => {
      const manifest = cache.readManifest(file);
      const entries = cache.expandedEntries(file, manifest, root);
      const was = JSON.stringify(entries);
      assert.throws(() => entries.push({ id: 'X' }), TypeError);
      assert.throws(() => { entries[0].id = 'X'; }, TypeError);
      assert.throws(() => { manifest.entries.length = 0; }, TypeError);
      assert.strictEqual(JSON.stringify(cache.expandedEntries(file, cache.readManifest(file), root)), was);
      assert.strictEqual(cache.readManifest(file).entries.length, 2);
    });
  });

  await test('AC2 twin: outside a hook call nothing is kept (a rewritten manifest and a new test file are seen)', () => {
    const root = project('ac2-fresh', ['a.test.js']);
    const file = path.join(root, MANIFEST);
    const first = cache.readManifest(file);
    write(root, MANIFEST, JSON.stringify({ schemaVersion: 2, entries: [first.entries[0]], wrappers: ['w'] }));
    const second = cache.readManifest(file);
    assert.deepStrictEqual([second.entries.length, second.wrappers[0]], [1, 'w']);
    assert.deepStrictEqual(cache.expandedEntries(file, second, root).map(entry => entry.id), ['T:tests/a.test.js']);
    write(root, 'tests/b.test.js', '');
    assert.deepStrictEqual(cache.expandedEntries(file, second, root).map(entry => entry.id), ['T:tests/a.test.js', 'T:tests/b.test.js']);
  });

  // The runner's view builds (one walk of the project each) and the hook's view requests.
  const runnerState = require(path.join(RUNNER_DIR, 'project-state.js'));
  const coreState = require('./core/project-state');
  const selectionView = runnerState.selectionView;
  const viewFor = coreState.viewFor;
  let builds = 0;
  let asked = 0;
  runnerState.selectionView = function () { builds++; return selectionView.apply(this, arguments); };
  coreState.viewFor = function () { asked++; return viewFor.apply(this, arguments); };
  const { runChecks } = require('./core/dispatch');
  const codexChecks = require('./adapters/codex/pre-tool-use').CHECKS;

  await test('AC3 Codex: one PreToolUse call walks the project once; the second check gets the same view', async () => {
    const root = project('ac3');
    [builds, asked] = [0, 0];
    await cache.withHookCache(() => runChecks(codexChecks, bash(root, 'node tests/a.test.js'), root));
    assert.ok(asked >= 2, `the view was asked for ${asked} time(s)`);
    assert.strictEqual(builds, 1, `${builds} walks for ${asked} requests`);
  });

  await test('AC3 twin: two Codex calls (two payloads) walk the project once each', async () => {
    const root = project('ac3-twin');
    builds = 0;
    await cache.withHookCache(() => runChecks(codexChecks, bash(root, 'node tests/a.test.js'), root));
    await cache.withHookCache(() => runChecks(codexChecks, bash(root, 'node tests/b.test.js'), root));
    assert.strictEqual(builds, 2);
  });
  runnerState.selectionView = selectionView;
  coreState.viewFor = viewFor;
  fs.readFileSync = read;
  runnerManifest.expandEntries = expand;

  // AC4 through the Claude hook, as a manual run arrives.
  const snapshotOf = (root, id) => path.join(root, '.crabshell', 'memory', 'run-snapshots', `${id}.json`);
  const hints = (root, shown) => write(root, path.join('.crabshell', 'memory', 'hook-hints.json'), JSON.stringify({ shown }));

  await test('AC4 an entry already given the outputs hint gets no snapshot; one without it gets one', () => {
    const root = project('ac4');
    hints(root, ['T:tests/a.test.js:runner', 'T:tests/a.test.js:outputs']);
    const hinted = bash(root, 'node tests/a.test.js');
    countedHook(root, hinted);
    assert.strictEqual(fs.existsSync(snapshotOf(root, hinted.tool_use_id)), false, 'a snapshot was written for a hinted entry');
    const plain = bash(root, 'node tests/b.test.js');
    countedHook(root, plain);
    assert.strictEqual(fs.existsSync(snapshotOf(root, plain.tool_use_id)), true, 'no snapshot for an entry without the hint');
  });

  await test('AC4 twin: only the outputs hint counts (another hint of the entry, or an unreadable record, still snapshots)', () => {
    const root = project('ac4-twin');
    hints(root, ['T:tests/a.test.js:runner', 'T:tests/a.test.js:inputs']);
    const other = bash(root, 'node tests/a.test.js');
    countedHook(root, other);
    assert.strictEqual(fs.existsSync(snapshotOf(root, other.tool_use_id)), true, 'another hint stopped the snapshot');
    write(root, path.join('.crabshell', 'memory', 'hook-hints.json'), '{ not json');
    const unreadable = bash(root, 'node tests/b.test.js');
    countedHook(root, unreadable);
    assert.strictEqual(fs.existsSync(snapshotOf(root, unreadable.tool_use_id)), true, 'an unreadable hint record stopped the snapshot');
  });

  await test('AC4 after a hinted run: PostToolUse finds no snapshot and adds no outputs hint', () => {
    const root = project('ac4-after');
    hints(root, ['T:tests/a.test.js:outputs']);
    const payload = bash(root, 'node tests/a.test.js');
    countedHook(root, payload);
    write(root, 'dist/out.txt', 'made\n');
    const text = require('./core/declaration-guidance').afterRun({ ...payload, hook_event_name: 'PostToolUse', duration_ms: 500,
      tool_response: { stdout: 'ok', stderr: '', interrupted: false } }, root);
    assert.ok(!/outputs/.test(text || ''), text);
  });
}

main().catch(error => { failed++; console.log(`FAIL: ${error.message}`); }).finally(() => {
  try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
