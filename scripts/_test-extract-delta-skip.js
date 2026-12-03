'use strict';
// D194_T001: extract-delta starts reading a session's L1 after its committed part
// (sessionDelta[key].committedL1) only when that part is still there byte for byte; the result
// must equal a read from the start. Each case runs extractDelta on a project and on a copy
// without the saved part, and compares the delta text and the index.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { extractDelta, readSessionL1 } = require('./extract-delta');
const { dedupeL1 } = require('./counter');

const KEY = 'abcd1234';
const FIELD = 'committedL1';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-delta-skip-'));
let passed = 0;
let failed = 0;
let counter = 0;

function test(name, fn) {
  try { fn(); passed++; console.log('PASS: ' + name); }
  catch (error) { failed++; console.log('FAIL: ' + name + ' --- ' + error.message); }
}

const ts = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
// Every other line holds multi-byte text, so byte offsets differ from string offsets.
const entry = n => JSON.stringify(n % 2 ? { ts: ts(n), role: 'user', text: '\u{d55c}\u{ae00} line ' + n } : { ts: ts(n), role: 'assistant', text: 'reply ' + n });
const l1Text = numbers => numbers.map(entry).join('\n'); // a real L1 has no newline after its last line
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const memoryOf = dir => path.join(dir, '.crabshell', 'memory');
const indexPath = dir => path.join(memoryOf(dir), 'memory-index.json');
const readIndex = dir => JSON.parse(fs.readFileSync(indexPath(dir), 'utf8'));
const writeIndex = (dir, index) => fs.writeFileSync(indexPath(dir), JSON.stringify(index));
const sessionsOf = dir => path.join(memoryOf(dir), 'sessions');
const l1Name = (stamp = '20260101_000000') => `${stamp}_${KEY}.l1.jsonl`;

function project(committedTs, lines, name = l1Name()) {
  const dir = path.join(temp, 'p' + (++counter));
  fs.mkdirSync(sessionsOf(dir), { recursive: true });
  writeIndex(dir, { version: 1, current: 'logbook.md', rotatedFiles: [], stats: {}, lastMemoryUpdateTs: committedTs,
    sessionDelta: { [KEY]: { seenAt: new Date().toISOString(), committedTs } } });
  fs.writeFileSync(path.join(sessionsOf(dir), name), lines);
  return dir;
}

function run(dir, session = KEY) {
  const previous = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = dir;
  try { return extractDelta(session); }
  finally { if (previous === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = previous; }
}

const deltaPath = dir => path.join(memoryOf(dir), 'delta_temp.txt');
// The delta text without its wall-clock headers.
const deltaText = dir => (fs.existsSync(deltaPath(dir)) ? fs.readFileSync(deltaPath(dir), 'utf8') : '')
  .replace(/^--- \[[^\]]*\] session=\S+ ---$/gm, '--- header ---');
function comparable(index) {
  const copy = JSON.parse(JSON.stringify(index));
  delete copy.deltaCreatedAtMemoryMtime;
  for (const value of Object.values(copy.sessionDelta || {})) { delete value[FIELD]; delete value.seenAt; }
  return copy;
}
const saved = dir => (readIndex(dir).sessionDelta[KEY] || {})[FIELD];

// Runs extractDelta on `dir` and on a copy without the saved committed part; both must agree.
// Returns the start byte the run on `dir` read from and its result.
function runBoth(dir) {
  const scratch = dir + '-scratch';
  fs.cpSync(dir, scratch, { recursive: true });
  const index = readIndex(scratch);
  delete index.sessionDelta[KEY][FIELD];
  writeIndex(scratch, index);
  const before = readIndex(dir).sessionDelta[KEY];
  const name = fs.readdirSync(sessionsOf(dir)).filter(file => file.includes(KEY)).sort().reverse()[0];
  const ceiling = before.committedTs;
  const start = readSessionL1(path.join(sessionsOf(dir), name), name, before[FIELD], ceiling).start;
  const result = run(dir);
  const fresh = run(scratch);
  assert.deepStrictEqual({ ...result, tokens: undefined }, { ...fresh, tokens: undefined }, 'same result');
  assert.strictEqual(deltaText(dir), deltaText(scratch), 'same delta text');
  assert.deepStrictEqual(comparable(readIndex(dir)), comparable(readIndex(scratch)), 'same index');
  assert.deepStrictEqual(saved(dir), saved(scratch), 'same committed part saved');
  return { start, result };
}

// Marks the queued delta as summarized: the session's committedTs moves to its pendingTs.
function commit(dir) {
  const index = readIndex(dir);
  const session = index.sessionDelta[KEY];
  session.committedTs = session.pendingTs;
  delete session.pendingTs;
  index.lastMemoryUpdateTs = index.pendingLastProcessedTs;
  delete index.pendingLastProcessedTs;
  writeIndex(dir, index);
  fs.rmSync(deltaPath(dir), { force: true });
}

const byteEnd = numbers => Buffer.byteLength(numbers.map(entry).join('\n') + '\n');
const append = (dir, numbers, name = l1Name()) => fs.appendFileSync(path.join(sessionsOf(dir), name), '\n' + l1Text(numbers));

// A project after one extraction (lines 1-8, committed through line 5) and its summary
// (committed through 8), with lines 9-10 added since.
function committedProject() {
  const dir = project(ts(5), l1Text(range(1, 8)));
  run(dir);
  commit(dir);
  append(dir, [9, 10]);
  return dir;
}

test('the first run saves the committed part: whole lines up to committedTs and their hash', () => {
  const dir = project(ts(5), l1Text(range(1, 8)));
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 3);
  const part = saved(dir);
  assert.strictEqual(part.file, l1Name());
  assert.strictEqual(part.offset, byteEnd(range(1, 5)));
  assert.strictEqual(part.ts, ts(5));
  const bytes = fs.readFileSync(path.join(sessionsOf(dir), l1Name()));
  assert.strictEqual(part.sha1, crypto.createHash('sha1').update(bytes.subarray(0, part.offset)).digest('hex'));
});

test('after a summary the next run starts at the committed part and equals a read from the start', () => {
  const dir = committedProject();
  const before = saved(dir);
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, before.offset, 'read started after the committed part');
  assert.strictEqual(result.entryCount, 2);
  assert.strictEqual(saved(dir).offset, byteEnd(range(1, 8)), 'committed part grew to line 8');
});

test('a committed part that ends at the file end without a newline stops before the last line', () => {
  const dir = project(ts(8), l1Text(range(1, 8)));
  const { result } = runBoth(dir);
  assert.strictEqual(result.success, false);
  assert.strictEqual(saved(dir).offset, byteEnd(range(1, 7)));
});

test('file name changed: reads from the start', () => {
  const dir = committedProject();
  fs.renameSync(path.join(sessionsOf(dir), l1Name()), path.join(sessionsOf(dir), l1Name('20260101_000100')));
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 2);
  assert.strictEqual(saved(dir).file, l1Name('20260101_000100'));
});

test('file shrank below the saved offset: reads from the start', () => {
  const dir = committedProject();
  const file = path.join(sessionsOf(dir), l1Name());
  fs.writeFileSync(file, l1Text([1, 2, 9, 10]));
  assert(fs.statSync(file).size < saved(dir).offset, 'the file is shorter than the saved offset');
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 2);
});

test('same file rewritten with the same size and a newline at the offset: reads from the start', () => {
  const dir = committedProject();
  const file = path.join(sessionsOf(dir), l1Name());
  const before = fs.readFileSync(file);
  // Line 1 now carries a later timestamp of the same length: it must reach the delta again.
  const rewritten = Buffer.from(before.toString('utf8').replace(ts(1), ts(59)));
  assert.strictEqual(rewritten.length, before.length);
  assert.strictEqual(rewritten[saved(dir).offset - 1], 0x0a);
  fs.writeFileSync(file, rewritten);
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 3, 'line 1 is new again');
  assert(deltaText(dir).includes('line 1'), 'the rewritten line is in the delta');
});

test('offset inside a line: reads from the start', () => {
  const dir = committedProject();
  const file = path.join(sessionsOf(dir), l1Name());
  const bytes = fs.readFileSync(file);
  const offset = byteEnd([1, 2]) + 5;
  const index = readIndex(dir);
  index.sessionDelta[KEY][FIELD] = { file: l1Name(), offset, ts: ts(5), sha1: crypto.createHash('sha1').update(bytes.subarray(0, offset)).digest('hex') };
  writeIndex(dir, index);
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 2);
});

test('a queued delta thrown away: the next run starts at the committed part and extracts it again', () => {
  const dir = project(ts(5), l1Text(range(1, 8)));
  run(dir);
  fs.rmSync(deltaPath(dir));
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, saved(dir).offset);
  assert.strictEqual(result.entryCount, 3, 'lines 6-8 again');
});

test('two runs in a row: the second finds nothing new, as a read from the start does', () => {
  const dir = project(ts(5), l1Text(range(1, 8)));
  runBoth(dir);
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, saved(dir).offset);
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.reason, 'No new content');
});

test('a run with nothing new still saves a committed part that grew', () => {
  const dir = project(ts(5), l1Text(range(1, 8)));
  run(dir);
  commit(dir);
  const { result } = runBoth(dir);
  assert.strictEqual(result.reason, 'No new content');
  assert.strictEqual(saved(dir).offset, byteEnd(range(1, 7)));
});

test('a baseline before the saved part (committedTs moved back): reads from the start', () => {
  const dir = committedProject();
  const index = readIndex(dir);
  index.sessionDelta[KEY].committedTs = ts(3);
  writeIndex(dir, index);
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 7, 'lines 4-10');
  assert.strictEqual(saved(dir).ts, ts(3));
});

test('a line without ts ends the committed part', () => {
  const lines = [entry(1), entry(2), JSON.stringify({ role: 'user', text: 'no timestamp' }), entry(3), entry(9)].join('\n');
  const dir = project(ts(5), lines);
  const { result } = runBoth(dir);
  assert.strictEqual(saved(dir).offset, byteEnd([1, 2]));
  assert(deltaText(dir).includes('no timestamp'), 'a line without ts is extracted, as before');
  assert.strictEqual(result.entryCount, 2);
});

test('dedupeL1 removes the selected file: the other file of the session is read from the start', () => {
  const dir = project(ts(5), l1Text(range(1, 12)), l1Name('20260101_000000'));
  fs.writeFileSync(path.join(sessionsOf(dir), l1Name('20260102_000000')), l1Text(range(1, 8)));
  run(dir);
  assert.strictEqual(saved(dir).file, l1Name('20260102_000000'), 'the newer name was read');
  commit(dir);
  const previous = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = dir;
  const log = console.log;
  console.log = () => {};
  try { dedupeL1(); } finally { console.log = log; if (previous === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = previous; }
  assert(!fs.existsSync(path.join(sessionsOf(dir), l1Name('20260102_000000'))), 'dedupeL1 kept the larger file');
  const { start, result } = runBoth(dir);
  assert.strictEqual(start, 0);
  assert.strictEqual(result.entryCount, 4, 'lines 9-12');
  assert.strictEqual(saved(dir).file, l1Name('20260101_000000'));
});

test('without a session id (legacy) nothing is saved', () => {
  const dir = project(ts(5), l1Text(range(1, 8)));
  const result = run(dir, null);
  assert.strictEqual(result.success, true);
  assert.strictEqual(saved(dir), undefined);
});

fs.rmSync(temp, { recursive: true, force: true });
console.log('\nResults: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
process.exit(failed > 0 ? 1 : 0);
