'use strict';
// D187_T003: a corrupt state file is copied aside before it is overwritten, a file written
// by a newer Crabshell is never overwritten, and an unreadable index keeps delta_temp.txt.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { readState } = require('./core/state-file');
const { readIndexSafe, updateIndex } = require('./core/memory-index-file');
const best = require('./best-answer');
const { runExecutionLifecycle } = require('./core/execution-lifecycle');
const { INDEX_FILE, DELTA_TEMP_FILE } = require('./constants');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-state-files-'));
// An interactive session, without this machine's own ~/.crabshell settings.
Object.assign(process.env, { CLAUDE_CODE_ENTRYPOINT: 'cli', HOME: base, USERPROFILE: base });
const stopPayload = { hook_event_name: 'Stop', session_id: 'session-1', prompt_id: 'p1', last_assistant_message: 'Done.' };
let passed = 0;
let failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${String(error.message).split('\n')[0]}`); }
}
let projects = 0;
function project() {
  const dir = path.join(base, `p${++projects}`);
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
  return { dir, mem: path.join(dir, '.crabshell', 'memory') };
}
const copiesOf = (mem, name) => fs.readdirSync(mem).filter(f => f.startsWith(name + '.corrupt-'));
function quiet(fn) { // returns what fn printed to stderr
  const write = process.stderr.write;
  let out = '';
  process.stderr.write = chunk => { out += chunk; return true; };
  try { fn(); } finally { process.stderr.write = write; }
  return out;
}

try {
  check('readState: ok, missing, corrupt, newer', () => {
    const { mem } = project();
    const file = path.join(mem, 'x.json');
    assert.strictEqual(readState(file, { version: 1, defaults: {} }).status, 'missing');
    fs.writeFileSync(file, '{"version":1,"a":1}');
    assert.strictEqual(readState(file, { version: 1, defaults: {} }).status, 'ok');
    fs.writeFileSync(file, '{"version":9}');
    assert.strictEqual(readState(file, { version: 1, defaults: {} }).status, 'newer');
    fs.writeFileSync(file, '{"vers');
    const res = readState(file, { version: 1, defaults: { d: 1 } });
    assert.strictEqual(res.status, 'corrupt');
    assert.deepStrictEqual(res.value, { d: 1 });
  });

  check('AC1: a corrupt memory-index.json is kept as .corrupt-<time> once, then overwritten', () => {
    const { mem } = project();
    const file = path.join(mem, INDEX_FILE);
    const original = '{"version":1,"rotatedFiles":[';
    fs.writeFileSync(file, original);
    const archive = path.join(mem, 'memory_1.md');
    fs.writeFileSync(archive, 'x');
    updateIndex(archive, 1, mem);
    readIndexSafe(file); // a second read must not add a second copy
    const copies = copiesOf(mem, INDEX_FILE);
    assert.strictEqual(copies.length, 1);
    assert.ok(/\.corrupt-\d{14}$/.test(copies[0]));
    assert.strictEqual(fs.readFileSync(path.join(mem, copies[0]), 'utf8'), original);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rotatedFiles.length, 1);
  });

  check('AC2: a newer memory-index.json is not overwritten and says so', () => {
    const { mem } = project();
    const file = path.join(mem, INDEX_FILE);
    const original = '{"version":7,"rotatedFiles":[],"future":true}';
    fs.writeFileSync(file, original);
    const archive = path.join(mem, 'memory_1.md');
    fs.writeFileSync(archive, 'x');
    const err = quiet(() => updateIndex(archive, 1, mem));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
    assert.ok(/newer Crabshell \(version 7\); not overwritten/.test(err), err);
  });

  check('AC2: a newer best-answer.json is not overwritten; the question still comes once per turn', () => {
    const { dir, mem } = project();
    const file = path.join(mem, best.STATE_FILE);
    const original = '{"schemaVersion":3,"sessions":{}}';
    fs.writeFileSync(file, original);
    let asked;
    const err = quiet(() => { asked = best.stopStep(stopPayload, dir); });
    assert.strictEqual(asked, best.QUESTION);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
    assert.ok(/not overwritten/.test(err), err);
    quiet(() => { asked = best.stopStep({ ...stopPayload, stop_hook_active: true }, dir); });
    assert.strictEqual(asked, null);
  });

  check('a corrupt best-answer.json is copied aside before the Stop overwrites it', () => {
    const { dir, mem } = project();
    const file = path.join(mem, best.STATE_FILE);
    fs.writeFileSync(file, '{broken');
    best.stopStep(stopPayload, dir);
    const copies = copiesOf(mem, best.STATE_FILE);
    assert.strictEqual(copies.length, 1);
    assert.strictEqual(fs.readFileSync(path.join(mem, copies[0]), 'utf8'), '{broken');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions['session-1'].asked, true);
  });

  check('AC3: delta_temp.txt stays when the index is corrupt or newer, goes when it is fine', () => {
    for (const [content, kept] of [['{"version":1,', true], ['{"version":4}', true], ['{"version":1}', false]]) {
      const { dir, mem } = project();
      fs.writeFileSync(path.join(mem, INDEX_FILE), content);
      fs.writeFileSync(path.join(mem, DELTA_TEMP_FILE), 'queued');
      runExecutionLifecycle(dir, { session_id: 's' }, { host: 'claude' });
      assert.strictEqual(fs.existsSync(path.join(mem, DELTA_TEMP_FILE)), kept, content);
    }
  });
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
