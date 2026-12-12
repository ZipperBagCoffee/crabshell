'use strict';
// D222_T002: core/progress-store.js on scratch projects shaped like an existing Crabshell
// project (documents, logbook, archives, an in-progress save). Each case checks that the
// store never changes anything outside .crabshell/progress/, keeps corrections and observed
// changes once each, reports missing or conflicting evidence, and that fast lookups read no
// source file. The source reader (core/progress-sources.js, ticket T001) is replaced by a
// small fake with the shared interface, so this runs whether or not T001 has landed; the
// last case uses the real reader when it exists.
//
// Run: node scripts/_test-progress-upgrade.js

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');
const store = require('./core/progress-store');
const { createStore, progressPaths, loadChanges } = store;

let passed = 0, failed = 0;
const pending = [];
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '--', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e); }
}
function testAsync(name, fn) { pending.push([name, fn]); }

const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-progress-upgrade-'));
let projectCount = 0;

// ---------- fixture project ----------

function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

function entry(stamp, uuid, lines) {
  return `## ${stamp}\n${lines.map(l => `- ${l}`).join('\n')}\n<!-- crabshell-delta:${uuid}:${'ab'.repeat(32)} -->\n`;
}

// Names are generated per project so no rule can lean on one product's words.
function makeProject(label) {
  const dir = path.join(scratchRoot, `p${++projectCount}-${label}`);
  const word = crypto.randomBytes(3).toString('hex');
  write(dir, '.crabshell/discussion/D001-feature.md', `# D001 - feature ${word}\nDecision: keep ${word} for members only.\n`);
  write(dir, '.crabshell/ticket/D001_T001-step.md', `# D001_T001 - step ${word}\nResult: built the ${word} screen.\n`);
  write(dir, '.crabshell/memory/logbook.md', entry('2026-10-01_1000', 'u-1', [`decided ${word} rule`]) + '\n' + entry('2026-10-02_1000', 'u-2', [`changed ${word} rule`]));
  // An in-progress save and per-session state that the store must never touch.
  write(dir, '.crabshell/memory/memory-index.json', JSON.stringify({ deltaJob: { id: 'job-1', status: 'summarizing' }, sessionDelta: { abc123: { offset: 42 } } }));
  write(dir, '.crabshell/memory/delta-jobs/job-1/input.txt', 'pending conversation');
  write(dir, '.crabshell/memory/session-state/abc123/state.json', '{"turn":3}');
  write(dir, '.crabshell/project.md', `Project ${word}\n`);
  return { dir, word };
}

// The shared reader interface, minimal: every .md under .crabshell except progress/ and
// backups; a record per "# " or "## " heading; id from a document heading or a save marker.
function fakeSources() {
  const calls = { list: 0, read: 0, readPaths: [] };
  function walk(root, rel, out) {
    let names;
    try { names = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (_) { return; }
    for (const d of names) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (!/^\.crabshell\/(progress|backup)$/.test(r)) walk(root, r, out); continue; }
      if (!d.name.endsWith('.md')) continue;
      const st = fs.statSync(path.join(root, r));
      out.push({ path: r, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  return {
    calls,
    listSources(projectDir) { calls.list++; const out = []; walk(projectDir, '.crabshell', out); return out; },
    readSource(projectDir, source) {
      calls.read++; calls.readPaths.push(source.path);
      const lines = fs.readFileSync(path.join(projectDir, source.path), 'utf8').split('\n');
      const recs = [];
      let cur = null;
      lines.forEach((line, i) => {
        const h = /^#{1,2} (.+)$/.exec(line);
        if (h) {
          if (cur) recs.push(cur);
          const docId = /^([A-Z]\d+(?:_T\d+)?) - /.exec(h[1]);
          cur = { id: docId ? docId[1] : '', title: h[1], kind: docId ? 'doc' : 'log', text: '', source: source.path, line: i + 1, date: '', status: '', parent: '', aliases: [], files: [] };
          return;
        }
        if (!cur) return;
        const m = /crabshell-delta:([^:]+):/.exec(line);
        if (m) { cur.id = m[1]; return; }
        cur.text += (cur.text ? '\n' : '') + line;
      });
      if (cur) recs.push(cur);
      return recs.filter(r => r.kind === 'log' || r.title.includes(' - '));
    },
  };
}

// Hash of every file outside .crabshell/progress/: must not change in any case below.
function outsideHash(dir) {
  const h = crypto.createHash('sha256');
  (function walk(rel) {
    const abs = path.join(dir, rel);
    for (const d of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (r === '.crabshell/progress') continue;
      if (d.isDirectory()) walk(r); else { h.update(r); h.update(fs.readFileSync(path.join(dir, r))); }
    }
  })('');
  return h.digest('hex');
}

const codes = res => res.warnings.map(w => w.code);
const byId = (res, id) => res.records.filter(r => r.id === id);
const read = file => fs.readFileSync(file);

// ---------- cases ----------

test('U1 first lookup and repeat, read-only: nothing is written, not even the progress folder', () => {
  const p = makeProject('readonly');
  const before = outsideHash(p.dir);
  const src = fakeSources();
  const s = createStore({ sources: src, readerId: 'fake-1' });
  const r1 = s.snapshot(p.dir);
  const r2 = s.snapshot(p.dir);
  assert.strictEqual(fs.existsSync(path.join(p.dir, '.crabshell/progress')), false);
  assert.strictEqual(outsideHash(p.dir), before);
  assert.strictEqual(r1.complete, true);
  assert.deepStrictEqual(r1.records.map(r => r.id).sort(), r2.records.map(r => r.id).sort());
  assert.ok(byId(r1, 'D001').length === 1 && byId(r1, 'u-2').length === 1);
  for (const k of ['id', 'title', 'kind', 'text', 'source', 'line', 'date', 'status', 'parent', 'aliases', 'files']) assert.ok(k in r1.records[0], `record field ${k}`);
  assert.ok(r1.asOf && !Number.isNaN(Date.parse(r1.asOf)));
});

test('U2 fast lookup with no index reads no source and says what it has not read', () => {
  const p = makeProject('fast-empty');
  const src = fakeSources();
  const r = createStore({ sources: src, readerId: 'fake-1' }).snapshot(p.dir, { fast: true, persist: true });
  assert.strictEqual(src.calls.read, 0);
  assert.strictEqual(r.complete, false);
  assert.ok(codes(r).includes('unread'));
  assert.ok(r.warnings.find(w => w.code === 'unread').sources.length >= 3);
  assert.strictEqual(fs.existsSync(progressPaths(p.dir).index), false, 'fast read nothing, so nothing to publish');
});

test('U3 persisted first run, then repeat: the repeat reuses everything and rewrites nothing', () => {
  const p = makeProject('persist');
  const before = outsideHash(p.dir);
  const src = fakeSources();
  const s = createStore({ sources: src, readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  const idx = progressPaths(p.dir).index;
  const firstBytes = read(idx);
  const firstReads = src.calls.read;
  const r = s.snapshot(p.dir, { persist: true });
  assert.strictEqual(src.calls.read, firstReads, 'no source re-read');
  assert.ok(read(idx).equals(firstBytes), 'index not rewritten');
  assert.strictEqual(r.complete, true);
  const fast = s.snapshot(p.dir, { fast: true });
  assert.strictEqual(src.calls.read, firstReads);
  assert.strictEqual(fast.complete, true);
  assert.strictEqual(outsideHash(p.dir), before);
});

test('U4 a source changed after indexing: fast marks it old without reading; a full lookup reads only it', () => {
  const p = makeProject('stale');
  const src = fakeSources();
  const s = createStore({ sources: src, readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  fs.appendFileSync(path.join(p.dir, '.crabshell/memory/logbook.md'), '\n' + entry('2026-10-03_1000', 'u-3', ['new work']));
  const reads = src.calls.read;
  const fast = s.snapshot(p.dir, { fast: true });
  assert.strictEqual(src.calls.read, reads);
  assert.strictEqual(fast.complete, false);
  const w = fast.warnings.find(x => x.code === 'stale');
  assert.deepStrictEqual(w.sources, ['.crabshell/memory/logbook.md']);
  assert.ok(byId(fast, 'u-2')[0].stale === true);
  assert.strictEqual(byId(fast, 'u-3').length, 0);
  assert.ok(!byId(fast, 'D001')[0].stale);
  const full = s.snapshot(p.dir, { persist: true });
  assert.deepStrictEqual(src.calls.readPaths.slice(reads), ['.crabshell/memory/logbook.md']);
  assert.strictEqual(full.complete, true);
  assert.strictEqual(byId(full, 'u-3').length, 1);
});

test('U5 logbook rotation: moved entries count once by save marker; same title with other text stays two', () => {
  const p = makeProject('rotation');
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  const mem = path.join(p.dir, '.crabshell/memory');
  const old = fs.readFileSync(path.join(mem, 'logbook.md'), 'utf8');
  fs.writeFileSync(path.join(mem, 'logbook_20261002_120000.md'), old);
  const sameTitle = '## 2026-10-02_1000\n- a different entry under the same heading\n';
  fs.writeFileSync(path.join(mem, 'logbook.md'), entry('2026-10-02_1000', 'u-2', [`changed ${p.word} rule`]) + '\n' + sameTitle + '\n' + entry('2026-10-04_1000', 'u-4', ['after rotation']));
  const before = outsideHash(p.dir);
  const r = s.snapshot(p.dir, { persist: true });
  assert.strictEqual(byId(r, 'u-1').length, 1);
  assert.strictEqual(byId(r, 'u-2').length, 1);
  assert.ok(byId(r, 'u-2')[0].alsoIn && byId(r, 'u-2')[0].alsoIn.length === 1, 'the copy is noted, not counted');
  assert.strictEqual(byId(r, 'u-4').length, 1);
  const titled = r.records.filter(x => x.title === '2026-10-02_1000');
  assert.strictEqual(titled.length, 2, 'same heading, different text: two records');
  assert.strictEqual(outsideHash(p.dir), before);
});

test('U6 interrupted publish: a leftover temp and a torn index are ignored, then replaced by a valid index', () => {
  const p = makeProject('interrupted');
  const paths = progressPaths(p.dir);
  write(p.dir, '.crabshell/progress/index.json', '{"format":1,"entries":{"x":');
  write(p.dir, `.crabshell/progress/index.json.99999.dead.tmp`, '{"partial":');
  const src = fakeSources();
  const s = createStore({ sources: src, readerId: 'fake-1' });
  const ro = s.snapshot(p.dir);
  assert.strictEqual(ro.complete, true);
  assert.strictEqual(fs.readFileSync(paths.index, 'utf8'), '{"format":1,"entries":{"x":', 'read-only leaves it');
  s.snapshot(p.dir, { persist: true });
  const idx = JSON.parse(fs.readFileSync(paths.index, 'utf8'));
  assert.strictEqual(idx.format, store.INDEX_FORMAT);
  assert.ok(Object.keys(idx.entries).length >= 3);
  assert.deepStrictEqual(fs.readdirSync(paths.dir).filter(n => n.endsWith('.tmp')), []);
});

test('U7 a failed rename keeps the previous good index and reports that it was not saved', () => {
  const p = makeProject('rename-fail');
  const paths = progressPaths(p.dir);
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  const good = read(paths.index);
  fs.appendFileSync(path.join(p.dir, '.crabshell/memory/logbook.md'), '\n' + entry('2026-10-05_1000', 'u-5', ['x']));
  const realRename = fs.renameSync;
  fs.renameSync = () => { const e = new Error('EPERM: simulated'); e.code = 'EPERM'; throw e; };
  let r;
  try { r = s.snapshot(p.dir, { persist: true }); } finally { fs.renameSync = realRename; }
  assert.ok(read(paths.index).equals(good));
  assert.ok(r.warnings.some(w => w.code === 'save-failed' && /simulated/.test(w.message)), JSON.stringify(r.warnings));
  assert.strictEqual(byId(r, 'u-5').length, 1, 'the answer itself still has the new record');
  assert.deepStrictEqual(fs.readdirSync(paths.dir).filter(n => n.endsWith('.tmp')), []);
});

test('U8 an index from a newer Crabshell is neither read nor overwritten; a full lookup still answers', () => {
  const p = makeProject('future-index');
  const paths = progressPaths(p.dir);
  const future = JSON.stringify({ format: store.INDEX_FORMAT + 5, entries: { whatever: 1 }, extra: 'kept' });
  write(p.dir, '.crabshell/progress/index.json', future);
  const src = fakeSources();
  const s = createStore({ sources: src, readerId: 'fake-1' });
  const r = s.snapshot(p.dir, { persist: true });
  assert.strictEqual(fs.readFileSync(paths.index, 'utf8'), future);
  assert.ok(codes(r).includes('index-newer'));
  assert.strictEqual(r.complete, true);
  assert.strictEqual(byId(r, 'D001').length, 1);
  const fast = s.snapshot(p.dir, { fast: true });
  assert.strictEqual(fast.complete, false);
});

test('U9 a changed reader re-reads cached sources', () => {
  const p = makeProject('reader-change');
  const src = fakeSources();
  createStore({ sources: src, readerId: 'fake-1' }).snapshot(p.dir, { persist: true });
  const n = src.calls.read;
  createStore({ sources: src, readerId: 'fake-2' }).snapshot(p.dir, { persist: true });
  assert.ok(src.calls.read - n >= 3);
  const fast = createStore({ sources: src, readerId: 'fake-3' }).snapshot(p.dir, { fast: true });
  assert.strictEqual(fast.complete, false);
});

test('U10 appendChange: retry with the same key, or the same content, is stored once', () => {
  const p = makeProject('dedupe');
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  const a = s.appendChange(p.dir, { type: 'observed', target: 'D001_T001', value: { file: 'src/a.txt' }, source: 'session-1', key: 'turn-7' });
  const b = s.appendChange(p.dir, { type: 'observed', target: 'D001_T001', value: { file: 'src/a.txt' }, source: 'session-1', key: 'turn-7' });
  assert.strictEqual(a.id, b.id);
  const c1 = s.appendChange(p.dir, { type: 'alias', target: 'D001', value: 'old name', date: '2026-10-01T00:00:00.000Z' });
  const c2 = s.appendChange(p.dir, { type: 'alias', target: 'D001', value: 'old name', date: '2026-10-01T00:00:00.000Z' });
  assert.strictEqual(c1.id, c2.id);
  const lines = fs.readFileSync(progressPaths(p.dir).changes, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 2);
  assert.ok(a.id && a.type === 'observed' && a.target === 'D001_T001' && a.key === 'turn-7');
  assert.throws(() => s.appendChange(p.dir, { type: 'guess', target: 'D001' }), TypeError);
  assert.throws(() => s.appendChange(p.dir, { type: 'correct', target: '' }), TypeError);
  const r = s.snapshot(p.dir);
  assert.strictEqual(r.changes.length, 2);
});

test('U11 two corrections of the same evidence differ: both kept and flagged; naming both resolves it', () => {
  const p = makeProject('conflict');
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  const a = s.appendChange(p.dir, { type: 'correct', target: 'D001', base: 'u-2', value: 'open to everyone', source: 'session-old' });
  const b = s.appendChange(p.dir, { type: 'correct', target: 'D001', base: 'u-2', value: 'members only', source: 'session-new' });
  const r = s.snapshot(p.dir);
  const ca = r.changes.find(c => c.id === a.id), cb = r.changes.find(c => c.id === b.id);
  assert.deepStrictEqual(ca.conflictWith, [b.id]);
  assert.deepStrictEqual(cb.conflictWith, [a.id]);
  const w = r.warnings.find(x => x.code === 'conflict');
  assert.ok(w && w.target === 'D001' && w.base === 'u-2' && w.ids.length === 2);
  assert.ok(/기록이 서로 다릅니다/.test(w.message));
  assert.strictEqual(a.baseRef.source, '.crabshell/memory/logbook.md');
  const fix = s.appendChange(p.dir, { type: 'correct', target: 'D001', base: [a.id, b.id], value: 'open to everyone' });
  const r2 = s.snapshot(p.dir);
  assert.ok(!codes(r2).includes('conflict'));
  assert.strictEqual(r2.changes.find(c => c.id === a.id).superseded, fix.id);
  assert.strictEqual(r2.changes.length, 3, 'all three kept');
});

test('U12 an old-version cleanup removed the original: the correction stays, the source is reported missing, never verified', () => {
  const p = makeProject('source-gone');
  const mem = path.join(p.dir, '.crabshell/memory');
  fs.renameSync(path.join(mem, 'logbook.md'), path.join(mem, 'logbook_20261002_120000.md'));
  fs.writeFileSync(path.join(mem, 'logbook.md'), entry('2026-10-06_1000', 'u-6', ['later']));
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  const c = s.appendChange(p.dir, { type: 'correct', target: 'D001', base: 'u-1', value: 'the rule was never member-only' });
  fs.unlinkSync(path.join(mem, 'logbook_20261002_120000.md'));
  const r = s.snapshot(p.dir, { persist: true });
  const kept = r.changes.find(x => x.id === c.id);
  assert.ok(kept && kept.value === 'the rule was never member-only');
  assert.strictEqual(kept.baseMissing, true);
  const w = r.warnings.find(x => x.code === 'source-missing');
  assert.ok(w && /원문을 찾을 수 없습니다/.test(w.message) && w.message.includes('logbook_20261002_120000.md'));
  const idx = JSON.parse(fs.readFileSync(progressPaths(p.dir).index, 'utf8'));
  assert.ok(!idx.entries['.crabshell/memory/logbook_20261002_120000.md'], 'rebuilt index drops the deleted source');
  const fast = s.snapshot(p.dir, { fast: true });
  assert.strictEqual(fast.changes.find(x => x.id === c.id).value, kept.value);
});

test('U13 an incomplete lookup never calls a source missing', () => {
  const p = makeProject('incomplete');
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.appendChange(p.dir, { type: 'correct', target: 'D001', base: 'u-1', value: 'v' });
  const r = s.snapshot(p.dir, { fast: true });
  assert.strictEqual(r.complete, false);
  assert.strictEqual(r.changes[0].baseMissing, false);
  assert.ok(!codes(r).includes('source-missing'));
});

test('U14 the original changed after a correction: reported for a re-check', () => {
  const p = makeProject('base-changed');
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  s.appendChange(p.dir, { type: 'correct', target: 'D001', base: 'D001', value: 'v' });
  write(p.dir, '.crabshell/discussion/D001-feature.md', `# D001 - feature ${p.word}\nDecision: open ${p.word} to guests.\n`);
  const r = s.snapshot(p.dir);
  assert.strictEqual(r.changes[0].baseChanged, true);
  assert.ok(codes(r).includes('source-changed'));
});

test('U15 torn and newer-format lines stay byte-for-byte; a new record starts on its own line', () => {
  const p = makeProject('torn');
  const paths = progressPaths(p.dir);
  const future = JSON.stringify({ format: store.CHANGE_FORMAT + 3, id: 'chg-future', type: 'merge', target: 'D001', key: 'k-future' });
  const original = future + '\n{"format":1,"id":"chg-half","ty';
  write(p.dir, '.crabshell/progress/changes.jsonl', original);
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  const c = s.appendChange(p.dir, { type: 'unlink', target: 'D001_T001', value: 'D001', key: 'k-1' });
  const raw = fs.readFileSync(paths.changes, 'utf8');
  assert.ok(raw.startsWith(original + '\n'), 'old bytes kept, new line separated');
  assert.throws(() => s.appendChange(p.dir, { type: 'unlink', target: 'D001', key: 'k-future' }), /newer Crabshell/);
  const r = s.snapshot(p.dir);
  assert.deepStrictEqual(r.changes.map(x => x.id), [c.id]);
  const w = r.warnings.find(x => x.code === 'changes-unread');
  assert.ok(w && w.lines.length === 2 && w.lines.some(l => l.reason === 'newer') && w.lines.some(l => l.reason === 'torn'));
  assert.ok(fs.readFileSync(paths.changes, 'utf8') === raw, 'snapshot never rewrites the changes file');
});

test('U15b an unreadable change file refuses the append instead of storing blind', () => {
  const p = makeProject('unreadable');
  fs.mkdirSync(progressPaths(p.dir).changes, { recursive: true }); // a folder where the file should be: reading fails
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  assert.throws(() => s.appendChange(p.dir, { type: 'observed', target: 'D001', value: 'x', key: 'k' }), /cannot read the change file/);
  const r = s.snapshot(p.dir);
  assert.ok(codes(r).includes('changes-unread'));
});

test('U16 clean-memory never offers the correction file or the index for moving', () => {
  const p = makeProject('clean');
  const s = createStore({ sources: fakeSources(), readerId: 'fake-1' });
  s.snapshot(p.dir, { persist: true });
  s.appendChange(p.dir, { type: 'correct', target: 'D001', base: 'u-1', value: 'v' });
  const { inspectMemory } = require('./clean-memory');
  const result = inspectMemory(p.dir);
  const progressDir = progressPaths(p.dir).dir;
  const named = result.toMove.map(x => `${x.name} ${x.relName}`).join('\n');
  assert.ok(!/progress|changes\.jsonl|index\.json/.test(named), named);
  assert.ok(result.toMove.every(x => !path.resolve(x.fullPath).startsWith(progressDir)), named);
  assert.ok(fs.existsSync(progressPaths(p.dir).changes));
});

test('U17 hook-style use from another process keeps the in-progress save untouched', () => {
  const p = makeProject('child');
  const before = outsideHash(p.dir);
  const code = `const s=require(${JSON.stringify(path.join(__dirname, 'core/progress-store.js'))});
    const r=s.snapshot(process.argv[1],{fast:true});
    process.stdout.write(JSON.stringify({complete:r.complete,codes:r.warnings.map(w=>w.code)}));`;
  const res = spawnSync(process.execPath, ['-e', code, p.dir], { encoding: 'utf8' });
  assert.strictEqual(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.complete, false);
  assert.strictEqual(fs.existsSync(path.join(p.dir, '.crabshell/progress')), false);
  assert.strictEqual(outsideHash(p.dir), before);
});

// Two sessions at once: each appends its own changes plus five shared retries, and each
// publishes the index, at the same time, from separate processes.
testAsync('U18 two sessions saving at once: every change once, no torn line, a valid index', async () => {
  const p = makeProject('race');
  const before = outsideHash(p.dir);
  const storePath = JSON.stringify(path.join(__dirname, 'core/progress-store.js'));
  const child = who => `const {createStore}=require(${storePath});
    const fs=require('fs'),path=require('path');
    const src={listSources(d){const out=[];(function w(r){for(const e of fs.readdirSync(path.join(d,r),{withFileTypes:true})){const q=r+'/'+e.name;if(e.isDirectory()){if(q!=='.crabshell/progress')w(q)}else if(q.endsWith('.md')){const st=fs.statSync(path.join(d,q));out.push({path:q,size:st.size,mtimeMs:st.mtimeMs})}}})('.crabshell');return out},
      readSource(d,s){return [{id:s.path,title:s.path,kind:'doc',text:fs.readFileSync(path.join(d,s.path),'utf8'),source:s.path,line:1}]}};
    const st=createStore({sources:src,readerId:'race'});
    for(let i=0;i<20;i++){st.appendChange(process.argv[1],{type:'observed',target:'D001',value:'${who}-'+i,key:'${who}-'+i});
      if(i<5)st.appendChange(process.argv[1],{type:'observed',target:'D001',value:'shared-'+i,key:'shared-'+i});
      if(i%5===0)st.snapshot(process.argv[1],{persist:true});}`;
  const run = who => new Promise((resolve) => {
    const c = spawn(process.execPath, ['-e', child(who), p.dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    c.stderr.on('data', d => { err += d; });
    c.on('close', status => resolve({ status, err }));
  });
  const results = await Promise.all([run('a'), run('b')]);
  for (const r of results) assert.strictEqual(r.status, 0, r.err);
  const loaded = loadChanges(progressPaths(p.dir).changes);
  assert.strictEqual(loaded.unread.length, 0);
  assert.strictEqual(loaded.changes.length, 45);
  const raw = fs.readFileSync(progressPaths(p.dir).changes, 'utf8').trim().split('\n');
  assert.strictEqual(raw.length, 45, 'no duplicate line on disk either');
  const idx = JSON.parse(fs.readFileSync(progressPaths(p.dir).index, 'utf8'));
  assert.strictEqual(idx.format, store.INDEX_FORMAT);
  assert.deepStrictEqual(fs.readdirSync(progressPaths(p.dir).dir).filter(n => n.endsWith('.tmp')), []);
  assert.strictEqual(outsideHash(p.dir), before);
});

testAsync('U19 the real reader, when T001 has landed', async () => {
  let real = false;
  try { require.resolve('./core/progress-sources'); real = true; } catch (_) {}
  if (!real) { console.log('SKIP: U19 core/progress-sources.js is not in this checkout yet'); return; }
  const p = makeProject('real-reader');
  const before = outsideHash(p.dir);
  const r = store.snapshot(p.dir);
  assert.ok(Array.isArray(r.records) && Array.isArray(r.changes) && Array.isArray(r.warnings));
  assert.strictEqual(typeof r.complete, 'boolean');
  assert.strictEqual(fs.existsSync(path.join(p.dir, '.crabshell/progress')), false);
  store.snapshot(p.dir, { persist: true });
  const fast = store.snapshot(p.dir, { fast: true });
  assert.strictEqual(fast.complete, true, JSON.stringify(fast.warnings));
  assert.strictEqual(outsideHash(p.dir), before);
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); passed++; console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '--', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e); }
  }
  try { fs.rmSync(scratchRoot, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
