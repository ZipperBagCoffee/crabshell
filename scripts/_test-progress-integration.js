'use strict';
// D222_T005: the progress board and the per-task resume end to end, on scratch projects shaped
// like one an earlier Crabshell left behind (documents with INDEX lists, a logbook with
// archives, a memory save still in progress, session state, settings). Only the real modules
// run: the progress command (scripts/progress.js, in process and as separate processes), the
// store, the source reader, the lookup, the view, the hook bridge (core/progress-context),
// session selection and the session-start memory context. Nothing is faked.
//
// One project goes through the whole upgrade in order: first open on the new version (read
// only) → index built as after a committed save → board and resume → a correction → back on
// the old version (simulated: the old code knows nothing of .crabshell/progress/, so it is
// played by plain file edits; it adds records and its cleanup deletes one original) → the new
// version again → two sessions correcting the same decision at once → resolving it → two
// sessions on different work. A second, logbook-heavy project measures input size and time
// for the old start, the first request and the full board, and kills a rebuild.
// The fixture records are dated 2026-10; corrections carry the real clock, so they count as
// newer only while the clock is past those dates.
//
// What this cannot show: a real host session, a real model resuming the work, or the released
// 21.221.1 code running in between; those are run on the real hosts.
//
// Run: node scripts/_test-progress-integration.js
// Exit: 0 every case ran and passed, 1 a case failed, 2 a case could not run (module missing).

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { performance } = require('perf_hooks');

const SCRIPTS = __dirname;
const CLI = path.join(SCRIPTS, 'progress.js');

// ---------- modules: a missing one skips the cases that need it, never fakes it ----------
const missing = new Set();
function need(rel) {
  try { return require(path.join(SCRIPTS, rel)); } catch (error) {
    if (error && error.code === 'MODULE_NOT_FOUND') { missing.add(rel); return null; }
    throw error;
  }
}
// Long-standing modules every Crabshell install has: required directly.
const { STORAGE_ROOT: STORAGE, MEMORY_DIR: MEMORY, MEMORY_FILE: LOGBOOK, ARCHIVE_PREFIX: ARCHIVE } = require('./constants');
const budgets = require('./core/memory-budgets');
const cli = need('progress');
const store = need('core/progress-store');
const lookupModule = need('core/progress');
const view = need('core/progress-view');
const bridge = need('core/progress-context');
const sessionState = need('core/session-state');
const memoryContext = need('core/memory-context');

let passed = 0, failed = 0, skipped = 0;
const measurements = [];
function measure(label, value, unit) { measurements.push({ label, value, unit }); }
function canRun(name, mods) {
  const absent = mods.filter(m => !m);
  if (!absent.length) return true;
  skipped++;
  console.log('SKIP:', name, '-- module missing:', [...missing].join(', '));
  return false;
}
async function test(name, mods, fn) {
  if (!canRun(name, mods)) return;
  try { await fn(); passed++; console.log('PASS:', name); } catch (e) {
    failed++;
    console.log('FAIL:', name, '--', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e);
  }
}

// ---------- scratch projects ----------
const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-progress-it-'));
// Only used by cases that run, and those need the store.
const PROGRESS_REL = store ? `${STORAGE}/${store.PROGRESS_DIR}` : '';

function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const word = () => crypto.randomBytes(3).toString('hex');

// Hash of every file under dir except the given project-relative prefixes.
function treeHash(dir, skip = []) {
  const h = crypto.createHash('sha256');
  (function walk(rel) {
    const abs = rel ? path.join(dir, rel) : dir;
    for (const d of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (skip.some(p => r === p || r.startsWith(`${p}/`))) continue;
      if (d.isDirectory()) walk(r); else { h.update(r); h.update(fs.readFileSync(path.join(dir, r))); }
    }
  })('');
  return h.digest('hex');
}
const outsideProgress = dir => treeHash(dir, [PROGRESS_REL]);
// What an in-progress memory save and the old recovery path read: never touched by progress code.
const savePoint = dir => treeHash(path.join(dir, STORAGE, MEMORY), ['session-state', LOGBOOK]
  .concat(fs.readdirSync(path.join(dir, STORAGE, MEMORY)).filter(n => n.startsWith(ARCHIVE))));

function logEntry(stamp, uuid, lines) {
  return `## ${stamp} (local ${stamp.slice(5)})\n${lines.map(l => `- ${l}`).join('\n')}\n<!-- crabshell-delta:${uuid}:${'cd'.repeat(32)} -->\n`;
}

// A project as an earlier Crabshell left it. Names are generated per run, so nothing can pass
// on one product's words; the IDs follow the document system's own ID format.
function oldProject(label) {
  const dir = path.join(scratchRoot, label);
  const v = { feature: `feature-${word()}`, sibling: `feature-${word()}`, old: `only members ${word()}`, now: `everyone ${word()}`,
    check: `reopen keeps ${word()}`, other: `server sync ${word()}`, step: `step ${word()}` };
  const title = `${v.feature} save`;
  const sibling = `${v.sibling} sync`;
  write(dir, `${STORAGE}/discussion/INDEX.md`, `| ID | Title | Status | Created | Related |\n|----|-------|--------|---------|---------|\n| [[D101-a|D101]] | ${title} | open | 2026-10-01 | |\n| [[D102-b|D102]] | ${sibling} | open | 2026-10-03 | |\n`);
  write(dir, `${STORAGE}/discussion/D101-a.md`, `---\ntype: discussion\nid: D101\ntitle: "${title}"\nstatus: open\ncreated: 2026-10-01\ntags: []\n---\n\n# D101 - ${title}\n\n## Intent\n${v.check}.\n\n## Plan\n~~**Decision:** 2026-10-01 ${v.old}.~~\n**Decision:** 2026-10-02 ${v.now}.\n\n## Discussion Log\n\n---\n### [2026-10-01 09:00] Started\nOpened.\n`);
  write(dir, `${STORAGE}/discussion/D102-b.md`, `---\ntype: discussion\nid: D102\ntitle: "${sibling}"\nstatus: open\ncreated: 2026-10-03\ntags: []\n---\n\n# D102 - ${sibling}\n\n## Plan\n**Decision:** 2026-10-03 ${v.other}.\n`);
  write(dir, `${STORAGE}/ticket/INDEX.md`, `| ID | Ticket | Status | Date | Parent |\n|----|--------|--------|------|--------|\n| [[D101_T001-x|D101_T001]] | ${v.step} | in-progress | 2026-10-02 | [[D101-a|D101]] |\n`);
  write(dir, `${STORAGE}/ticket/D101_T001-x.md`, `---\ntype: ticket\nid: D101_T001\ntitle: "${v.step}"\nstatus: in-progress\ncreated: 2026-10-02\n---\n\n# D101_T001 - ${v.step}\n\n## Parent\n- Parent: D101\n\n## Acceptance Criteria\n- [ ] AC1: ${v.check}.\n\n## Log\n\n---\n### [2026-10-02 10:00] Started\nWork began.\n`);
  write(dir, `${STORAGE}/${MEMORY}/${LOGBOOK}`, logEntry('2026-10-02_1000', `u-${word()}`, [`D101 decided: ${v.now}.`, 'Tidied an unrelated screen.']));
  write(dir, `${STORAGE}/${MEMORY}/${ARCHIVE}20261001_000000.md`, logEntry('2026-10-01_0900', `u-${word()}`, [`D101 opened: ${v.old}.`]));
  // A memory save still in progress and per-session state: the progress code must not touch them.
  write(dir, `${STORAGE}/${MEMORY}/memory-index.json`, JSON.stringify({ deltaJob: { id: 'job-1', status: 'summarizing' }, sessionDelta: { abcdef123456: { committedL1: { offset: 42 } } } }));
  write(dir, `${STORAGE}/${MEMORY}/delta-jobs/job-1/input.txt`, 'pending conversation');
  write(dir, `${STORAGE}/${MEMORY}/session-state/abcdef123456/counter.json`, '{"count":3}');
  write(dir, `${STORAGE}/${MEMORY}/config.json`, '{"saveInterval":30}');
  write(dir, `${STORAGE}/project.md`, `Project ${word()}\n`);
  return { dir, v, title, sibling };
}

// ---------- running the command ----------
function capture() {
  let text = '';
  return { write: chunk => { text += chunk; return true; }, get text() { return text; } };
}
function run(dir, args) {
  const stdout = capture(), stderr = capture();
  const t0 = performance.now();
  const code = cli.main([...args, `--project-dir=${dir}`, '--lang=ko'], { stdout, stderr });
  return { code, out: stdout.text, err: stderr.text, ms: performance.now() - t0 };
}
// The command as its own process, as a skill or a second session starts it.
function runProcess(dir, args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI, ...args, `--project-dir=${dir}`, '--lang=ko'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => resolve({ code, out, err }));
  });
}
function changeLines(dir) {
  const file = path.join(dir, PROGRESS_REL, store.CHANGES_FILE);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
}
const S = view ? view.STRINGS.ko : {};
const item = (progress, id) => progress.items.find(i => i.id === id);

// ---------- the upgrade, in order, on one project ----------
async function upgradeCases() {
  const mods = [cli, store, lookupModule, view, bridge];
  if (mods.some(m => !m)) { canRun('upgrade sequence', mods); return; }
  const p = oldProject('upgrade');
  const before = outsideProgress(p.dir);
  const saveBefore = savePoint(p.dir);
  let changeAfterCorrection = '';
  let correctionId = '';

  await test('I1 first open on the new version reads only: board and resume shown, nothing written, old start path kept', mods, () => {
    const board = run(p.dir, ['board']);
    assert.strictEqual(board.code, 0, board.err);
    assert.ok(board.out.includes(S.title), 'board title');
    assert.ok(board.out.includes(p.title), 'existing discussion on the first board');
    assert.ok(board.out.includes(S.current), 'current work group');
    const resume = run(p.dir, ['resume', 'D101']);
    assert.strictEqual(resume.code, 0, resume.err);
    assert.ok(resume.out.includes(p.v.now), 'resume carries the current decision');
    assert.ok(!resume.out.includes(p.v.old), 'the replaced decision is not offered as current');
    assert.ok(!resume.out.includes(p.v.other), 'another work item stays out of this resume');
    assert.strictEqual(fs.existsSync(path.join(p.dir, PROGRESS_REL)), false, 'no progress folder after reads');
    assert.strictEqual(outsideProgress(p.dir), before, 'nothing else changed');
    // No progress files means the hook skips the lookup and preserves the old path.
    const found = bridge.lookup(p.dir, { activeId: 'D101' });
    assert.strictEqual(found.ready, false);
    assert.strictEqual(found.reason, 'no-data');
    assert.strictEqual(found.progress, null);
    measure('first board, read only (in process)', Math.round(board.ms), 'ms');
  });

  await test('I2 index built as after a committed save: only .crabshell/progress/ written; hook lookup then ready', mods, () => {
    const r = bridge.refresh(p.dir);
    assert.strictEqual(r.refreshed, true, JSON.stringify(r));
    assert.strictEqual(r.complete, true, JSON.stringify(r.warnings));
    assert.ok(fs.existsSync(store.progressPaths(p.dir).index));
    assert.strictEqual(outsideProgress(p.dir), before, 'outside progress unchanged');
    assert.strictEqual(savePoint(p.dir), saveBefore, 'in-progress save untouched');
    const found = bridge.lookup(p.dir, { activeId: 'D101' });
    assert.strictEqual(found.ready, true, found.reason);
    assert.strictEqual(found.selected.id, 'D101');
    const text = bridge.resumeText(found.progress, { maxChars: budgets.SNIPPET_CAP_CHARS });
    assert.ok(text.includes(p.v.now) && !text.includes(p.v.other), text);
  });

  await test('I3 correction through the command: saved once, retry with the same key stored once, read back as current', mods, () => {
    const value = `guests too ${word()}`;
    const first = run(p.dir, ['correct', 'D101', `--value=${value}`, '--base=D101', '--key=retry-1']);
    assert.strictEqual(first.code, 0, first.err + first.out);
    const again = run(p.dir, ['correct', 'D101', `--value=${value}`, '--base=D101', '--key=retry-1']);
    assert.strictEqual(again.code, 0, again.err);
    const lines = changeLines(p.dir);
    assert.strictEqual(lines.filter(c => c.value === value).length, 1, 'stored once');
    correctionId = lines.find(c => c.value === value).id;
    const now = lookupModule.getProgress(p.dir, { query: 'D101' });
    assert.strictEqual(now.selected.decision, value);
    assert.strictEqual(outsideProgress(p.dir), before, 'a correction writes only under progress/');
    changeAfterCorrection = read(p.dir, `${PROGRESS_REL}/${store.CHANGES_FILE}`);
    p.v.corrected = value;
  });

  await test('I4 back on the old version (simulated): new records added, an original deleted by its cleanup; progress files untouched', mods, () => {
    // The old version writes its own files only: a logbook entry, a new ticket and its INDEX row,
    // and deletes discussion D102 (document and row). D102 gets a correction first, on the new version.
    const fix = run(p.dir, ['correct', 'D102', `--value=nightly ${word()}`, '--base=D102']);
    assert.strictEqual(fix.code, 0, fix.err + fix.out);
    const progressBefore = treeHash(path.join(p.dir, PROGRESS_REL));
    fs.appendFileSync(path.join(p.dir, STORAGE, MEMORY, LOGBOOK), '\n' + logEntry('2026-10-06_1000', `u-${word()}`, [`D101_T002 started on the old version: ${p.v.check}.`]));
    write(p.dir, `${STORAGE}/ticket/D101_T002-y.md`, `---\ntype: ticket\nid: D101_T002\ntitle: "rollback step"\nstatus: todo\ncreated: 2026-10-06\n---\n\n# D101_T002 - rollback step\n\n## Parent\n- Parent: D101\n`);
    fs.appendFileSync(path.join(p.dir, STORAGE, 'ticket/INDEX.md'), '| [[D101_T002-y|D101_T002]] | rollback step | todo | 2026-10-06 | [[D101-a|D101]] |\n');
    fs.unlinkSync(path.join(p.dir, STORAGE, 'discussion/D102-b.md'));
    const index = read(p.dir, `${STORAGE}/discussion/INDEX.md`).split('\n').filter(l => !l.includes('D102')).join('\n');
    write(p.dir, `${STORAGE}/discussion/INDEX.md`, index);
    assert.strictEqual(treeHash(path.join(p.dir, PROGRESS_REL)), progressBefore);
  });

  await test('I5 new version again: records added meanwhile appear, corrections kept, the deleted original reported missing', mods, () => {
    const stale = bridge.lookup(p.dir, { activeId: 'D101' });
    assert.strictEqual(stale.ready, false, 'sources changed since the index: old path until the next save');
    assert.strictEqual(stale.reason, 'incomplete');
    const r = bridge.refresh(p.dir);
    assert.strictEqual(r.refreshed, true, JSON.stringify(r));
    assert.ok(read(p.dir, `${PROGRESS_REL}/${store.CHANGES_FILE}`).startsWith(changeAfterCorrection), 'earlier change lines kept byte for byte');
    const now = lookupModule.getProgress(p.dir, {});
    assert.ok(item(now, 'D101_T002'), 'ticket added on the old version is on the board');
    assert.strictEqual(item(now, 'D101').decision, p.v.corrected, 'correction still current');
    assert.ok(now.warnings.some(w => w.code === 'source-missing'), JSON.stringify(now.warnings.map(w => w.code)));
    const board = run(p.dir, ['board']);
    assert.strictEqual(board.code, 0, board.err);
    assert.ok(board.out.includes('원문을 찾을 수 없습니다'), 'board shows the missing original');
    assert.ok(board.out.includes('D101_T002'), 'board shows the new ticket');
    const show = run(p.dir, ['show', 'D102']);
    assert.ok(show.out.includes('nightly'), 'the correction of the deleted work is still shown');
    assert.strictEqual(bridge.lookup(p.dir, { activeId: 'D101' }).ready, true);
  });

  let rivals = [];
  await test('I6 two sessions correct the same decision at once: both kept, board and resume both say records disagree', mods, async () => {
    const a = `choice-a ${word()}`, b = `choice-b ${word()}`;
    const [ra, rb] = await Promise.all([
      runProcess(p.dir, ['correct', 'D101_T001', `--value=${a}`, '--base=D101_T001']),
      runProcess(p.dir, ['correct', 'D101_T001', `--value=${b}`, '--base=D101_T001']),
    ]);
    measure('concurrent corrections exit codes (1 = saved but not the single current decision)', `${ra.code}/${rb.code}`, '');
    const lines = changeLines(p.dir).filter(c => c.target === 'D101_T001');
    assert.strictEqual(lines.filter(c => c.value === a).length, 1, ra.err);
    assert.strictEqual(lines.filter(c => c.value === b).length, 1, rb.err);
    rivals = [lines.find(c => c.value === a), lines.find(c => c.value === b)];
    const now = lookupModule.getProgress(p.dir, { query: 'D101_T001' });
    assert.strictEqual(now.selected.conflict, true);
    assert.strictEqual(now.selected.decision, '', 'neither side is offered as current');
    const board = run(p.dir, ['board']);
    assert.ok(board.out.includes(`**${S.conflictNotice}:**`), 'board conflict notice');
    const resume = run(p.dir, ['resume', 'D101_T001']);
    assert.ok(resume.out.includes(S.resumeConflict), 'resume conflict line');
    const hook = bridge.lookup(p.dir, { activeId: 'D101_T001' });
    assert.strictEqual(hook.ready, true, hook.reason);
    assert.ok(bridge.resumeText(hook.progress, {}).includes(S.resumeConflict), 'the hook resume says the same');
  });

  await test('I7 resolving it (keep one side by replacing the other): board, command and hook resume agree', mods, () => {
    assert.strictEqual(rivals.length, 2, 'needs I6');
    const [a, b] = rivals;
    const fix = run(p.dir, ['correct', 'D101_T001', `--value=${b.value}`, `--base=${a.id}`]);
    assert.strictEqual(fix.code, 0, fix.err + fix.out);
    const now = lookupModule.getProgress(p.dir, { query: 'D101_T001' });
    assert.strictEqual(now.selected.conflict, false);
    assert.strictEqual(now.selected.decision, b.value);
    assert.ok(!now.warnings.some(w => w.code === 'conflict' && (w.target === 'D101_T001' || w.id === 'D101_T001')), JSON.stringify(now.warnings));
    const resume = run(p.dir, ['resume', 'D101_T001']);
    assert.ok(!resume.out.includes(S.resumeConflict) && resume.out.includes(b.value), resume.out);
    const hook = bridge.lookup(p.dir, { activeId: 'D101_T001' });
    const text = bridge.resumeText(hook.progress, {});
    assert.ok(!text.includes(S.resumeConflict) && text.includes(b.value), text);
  });

  await test('I8 two sessions on different work: each start resumes its own task; a fresh start (/clear) and a session without one keep the old context', [...mods, sessionState, memoryContext], () => {
    const sidA = `sessionA-${word()}-${word()}`, sidB = `sessionB-${word()}-${word()}`, sidC = `sessionC-${word()}-${word()}`;
    assert.ok(sessionState.writeSelection(p.dir, sidA, 'D101'));
    assert.ok(sessionState.writeSelection(p.dir, sidB, 'D101_T001'));
    const ta = bridge.taskForSession(p.dir, sidA), tb = bridge.taskForSession(p.dir, sidB);
    assert.ok(ta.ready && tb.ready, `${ta.reason} ${tb.reason}`);
    assert.strictEqual(ta.id, 'D101');
    assert.strictEqual(tb.id, 'D101_T001');
    const ctxA = memoryContext.buildMemoryContext(p.dir, { sessionId: sidA, source: 'resume' });
    const ctxB = memoryContext.buildMemoryContext(p.dir, { sessionId: sidB, source: 'compact' });
    const ctxClear = memoryContext.buildMemoryContext(p.dir, { sessionId: sidA, source: 'clear' });
    const ctxNone = memoryContext.buildMemoryContext(p.dir, { sessionId: sidC, source: 'resume' });
    const titleA = S.resumeTitle(p.title), titleB = S.resumeTitle(p.v.step);
    const textOf = c => (typeof c === 'string' ? c : JSON.stringify(c));
    assert.ok(textOf(ctxA).includes(p.v.corrected), 'session A start carries its task decision');
    assert.ok(!textOf(ctxA).includes(titleB), 'session A does not get session B task');
    assert.ok(textOf(ctxB).includes(rivals[1].value), 'session B (after compaction) carries its task decision');
    assert.ok(!textOf(ctxClear).includes(titleA), 'a fresh start does not resume the task');
    assert.ok(!textOf(ctxNone).includes(titleA) && !textOf(ctxNone).includes(titleB), 'no selection, no task resume');
    assert.strictEqual(savePoint(p.dir), saveBefore, 'in-progress save untouched through the whole sequence');
    measure('session start context with task (chars)', textOf(ctxA).length, 'chars');
    measure('session start context without task (chars)', textOf(ctxNone).length, 'chars');
  });
}

// ---------- a logbook-heavy project: size, time, and a rebuild stopped halfway ----------
// Bytes per archive: the rotation threshold (core/memory-budgets) at about 4 bytes per token,
// the ratio memory rotation uses; archive count: a parameter, default 5.
const BYTES_PER_TOKEN = 4;
const ARCHIVES = Number(process.env.CRABSHELL_IT_ARCHIVES) > 0 ? Number(process.env.CRABSHELL_IT_ARCHIVES) : 5;

function heavyProject() {
  const p = oldProject('heavy');
  const target = budgets.ROTATION_THRESHOLD_TOKENS * BYTES_PER_TOKEN;
  const fill = (stamp, id) => {
    let text = '';
    for (let n = 0; text.length < target * 0.9; n++) {
      const day = String(1 + (n % 28)).padStart(2, '0');
      text += logEntry(`${stamp}-${day}_${String(n % 24).padStart(2, '0')}00`, `u-${id}-${n}`,
        [`D101_T001 note ${word()} ${word()} ${word()}.`, `Unlinked work on ${word()} ${word()} with a longer line of detail ${word()} ${word()} ${word()} ${word()}.`]) + '\n';
    }
    return text;
  };
  write(p.dir, `${STORAGE}/${MEMORY}/${LOGBOOK}`, fill('2026-11', 'now'));
  for (let i = 0; i < ARCHIVES; i++) write(p.dir, `${STORAGE}/${MEMORY}/${ARCHIVE}2026${String(i + 1).padStart(2, '0')}01_000000.md`, fill(`2026-${String(i + 1).padStart(2, '0')}`, `a${i}`));
  return p;
}

async function heavyCases() {
  const mods = [cli, store, lookupModule, view, bridge, memoryContext];
  if (mods.some(m => !m)) { canRun('logbook-heavy project', mods); return; }
  const p = heavyProject();
  const saveBefore = savePoint(p.dir);
  const memoryBytes = fs.readdirSync(path.join(p.dir, STORAGE, MEMORY)).filter(n => n.endsWith('.md'))
    .reduce((sum, n) => sum + fs.statSync(path.join(p.dir, STORAGE, MEMORY, n)).size, 0);
  measure('logbook and archives on disk', memoryBytes, 'bytes');

  await test('I9 first request does not wait for the whole history: fast lookup reads no source, old start path stays', mods, () => {
    let t0 = performance.now();
    const old = memoryContext.buildMemoryContext(p.dir, {});
    measure('old session start (no task): time', Math.round(performance.now() - t0), 'ms');
    measure('old session start (no task): size', String(old).length, 'chars');
    t0 = performance.now();
    const snap = store.snapshot(p.dir, { fast: true });
    measure('first request lookup before any index (fast): time', Math.round(performance.now() - t0), 'ms');
    assert.strictEqual(snap.coverage.read, 0, 'fast reads no source');
    assert.strictEqual(snap.complete, false);
    assert.strictEqual(bridge.lookup(p.dir, { query: 'D101_T001' }).ready, false);
    const board = run(p.dir, ['board']);
    assert.strictEqual(board.code, 0, board.err);
    measure('full board, first open, read only: time', Math.round(board.ms), 'ms');
    measure('full board: size', board.out.length, 'chars');
    assert.strictEqual(fs.existsSync(path.join(p.dir, PROGRESS_REL)), false);
  });

  // Where the kill lands (before the modules load, while reading, or inside the publish lock)
  // is not controlled; a lock left by the killed process is taken over (core/state-lock: dead
  // owners are taken over). The measurement line says whether an index was published.
  await test('I10 a rebuild killed at an uncontrolled point keeps the save point and leaves no torn index; the next one finishes', mods, async () => {
    const code = `require(${JSON.stringify(path.join(SCRIPTS, 'core/progress-context.js'))}).refresh(${JSON.stringify(p.dir)});`;
    const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
    const closed = new Promise(resolve => child.on('close', resolve));
    // Stop it partway: the delay is a parameter (CRABSHELL_IT_STOP_MS); whether the stop lands
    // before, during or after the publish, the assertions below must hold.
    await new Promise(resolve => setTimeout(resolve, Number(process.env.CRABSHELL_IT_STOP_MS) > 0 ? Number(process.env.CRABSHELL_IT_STOP_MS) : 40));
    child.kill();
    await closed;
    assert.strictEqual(savePoint(p.dir), saveBefore, 'memory save point unchanged');
    const indexFile = store.progressPaths(p.dir).index;
    if (fs.existsSync(indexFile)) assert.strictEqual(JSON.parse(fs.readFileSync(indexFile, 'utf8')).format, store.INDEX_FORMAT, 'a published index is whole');
    measure('index present after the stopped rebuild', fs.existsSync(indexFile) ? 'yes' : 'no', '');
    const t0 = performance.now();
    const r = bridge.refresh(p.dir);
    measure('index build (as after a save): time', Math.round(performance.now() - t0), 'ms');
    assert.strictEqual(r.refreshed, true, JSON.stringify(r));
    measure('index size', fs.statSync(indexFile).size, 'bytes');
  });

  await test('I11 after the index: hook lookup time and resume size against the old start', [...mods, sessionState], () => {
    let t0 = performance.now();
    const found = bridge.lookup(p.dir, { activeId: 'D101_T001' });
    measure('hook lookup with index (fast): time', Math.round(performance.now() - t0), 'ms');
    assert.strictEqual(found.ready, true, found.reason);
    const resume = bridge.resumeText(found.progress, {});
    measure('task resume text: size', resume.length, 'chars');
    const sid = `sessionH-${word()}-${word()}`;
    sessionState.writeSelection(p.dir, sid, 'D101_T001');
    t0 = performance.now();
    const ctx = String(memoryContext.buildMemoryContext(p.dir, { sessionId: sid, source: 'resume' }));
    measure('session start with task: time', Math.round(performance.now() - t0), 'ms');
    measure('session start with task: size', ctx.length, 'chars');
    assert.ok(ctx.includes(S.resumeTitle(p.v.step)), 'task resume present at start');
  });
}

(async () => {
  try {
    await upgradeCases();
    await heavyCases();
  } finally {
    try { fs.rmSync(scratchRoot, { recursive: true, force: true }); } catch (_) {}
  }
  if (measurements.length) {
    console.log('\nMeasurements (recorded, not judged):');
    for (const m of measurements) console.log(`  ${m.label}: ${m.value}${m.unit ? ` ${m.unit}` : ''}`);
  }
  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exitCode = failed ? 1 : skipped ? 2 : 0;
})();
