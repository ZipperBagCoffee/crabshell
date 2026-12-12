'use strict';
// D222_T003: the progress board, detail, history, evidence and resume renderers
// (core/progress-view.js) and the progress command (progress.js). Fixtures follow the D222
// shared getProgress() shape in two different projects and both languages; the lookup and
// the store are injected, so this test does not depend on T001/T002 being present. A last
// part runs the real command files (Claude path and Codex wrapper) as separate processes.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const view = require('./core/progress-view');
const cli = require('./progress');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${String(error.message).split('\n')[0]}`); }
}

function item(fields) {
  return { id: '', title: '', status: '', decision: '', result: '', next: '', blocker: '', owner: '', conflict: false, history: [], sources: [], aliases: [], files: [], updatedAt: '', ...fields };
}
function ev(fields) {
  return { id: '', title: '', kind: '', text: '', source: '', line: 1, date: '', status: '', parent: '', aliases: [], files: [], ...fields };
}

// Project one: Korean names, discussion/ticket IDs, a changed decision and a disagreement.
function projectOne() {
  const earlier = ev({ id: 'D010', kind: 'decision', text: '가입한 사람만 메모를 남긴다', source: '.crabshell/discussion/D010-memo.md', line: 12, date: '2026-10-01' });
  const later = ev({ id: 'D010-c1', kind: 'correction', text: '가입하지 않아도 기기에 메모를 남긴다', source: '.crabshell/discussion/D010-memo.md', line: 40, date: '2026-10-02' });
  return {
    asOf: '2026-12-12T09:30:00Z', complete: true, warnings: [],
    selected: null, candidates: [],
    items: [
      item({ id: 'D010_T002', title: '메모 저장', status: 'in-progress', decision: '가입하지 않아도 기기에 메모를 남긴다', next: '앱을 다시 열어도 메모가 남는지 확인', history: [earlier, later], sources: [{ source: later.source, line: 40 }], updatedAt: '2026-10-02' }),
      item({ id: 'D011_T001', title: '목록 화면', status: 'verified', result: '가로 화면에서 표지가 잘리지 않는다', history: [ev({ kind: 'verification', text: '가로 화면 확인', source: '.crabshell/ticket/D011_T001-list.md', line: 30, date: '2026-11-03' })], sources: [{ source: '.crabshell/ticket/D011_T001-list.md', line: 30 }], updatedAt: '2026-11-03' }),
      item({ id: 'D012_T001', title: '알림 시간', status: 'done', result: '시간을 바꿀 수 있다', sources: [{ source: '.crabshell/ticket/D012_T001-alarm.md', line: 8 }], updatedAt: '2026-11-20' }),
      item({ id: 'D013', title: '정렬 기준', status: 'open', conflict: true, history: [ev({ kind: 'decision', text: '최근 읽은 순', source: '.crabshell/discussion/D013-sort.md', line: 5, date: '2026-11-01' }), ev({ kind: 'decision', text: '제목 순', source: '.crabshell/memory/logbook.md', line: 220, date: '2026-11-02' })], sources: [{ source: '.crabshell/discussion/D013-sort.md', line: 5 }], updatedAt: '2026-11-02' }),
      item({ id: 'D014_T001', title: '버려진 시도', status: 'abandoned', sources: [{ source: '.crabshell/ticket/D014_T001-x.md', line: 1 }], updatedAt: '2026-09-01' }),
      item({ id: 'obs-1', title: 'src/export.js', status: 'changed', files: ['src/export.js'], updatedAt: '2026-12-01' }),
      item({ id: 'D015_T001', title: '내보내기 형식', status: 'todo', blocker: '어떤 형식을 쓸지 정해야 한다', owner: '사용자', sources: [{ source: '.crabshell/ticket/D015_T001-export.md', line: 9 }], updatedAt: '2026-12-02' }),
    ],
  };
}

// Project two: English names, hotfix-style IDs, a release record, unread records.
function projectTwo() {
  return {
    asOf: '2026-12-10T08:00:00Z', complete: false, warnings: ['logbook_20261101.md not read yet', { message: 'two records name the same item' }],
    selected: null, candidates: [],
    items: [
      item({ id: 'H021', title: 'Login retry', status: 'done', result: 'Retries three times', history: [ev({ kind: 'release', text: 'Shipped in v2.4.0', source: 'CHANGELOG.md', line: 3, date: '2026-12-05' })], sources: [{ source: 'CHANGELOG.md', line: 3 }], updatedAt: '2026-12-05' }),
      item({ id: 'H022', title: 'Cache size', status: 'in-progress', result: 'Limit raised', sources: [{ source: 'docs/notes on cache.md', line: 2 }], updatedAt: '2026-12-08' }),
    ],
  };
}

const index = (text, needle) => { const at = text.indexOf(needle); assert.ok(at >= 0, `missing: ${needle}\n${text}`); return at; };

// ---------- board ----------

test('board: Korean sections in reading order, empty groups left out, footer once', () => {
  const out = view.renderBoard(projectOne(), { lang: 'ko', projectName: 'notes-app' });
  assert.ok(out.startsWith('# 프로젝트 진행 상황 · notes-app · 확인 시점 2026-12-12 09:30'), out.split('\n')[0]);
  const order = ['## 결정이 필요한 일', '## 현재 작업', '## 지금 가능한 일', '## 달라진 점'].map(h => index(out, h));
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b));
  assert.strictEqual(out.split('작업 이름이나 번호로').length - 1, 1);
  assert.ok(!/%/.test(out), 'no completion percentage');
});

test('board: checked, waiting for a check and changed-only are told apart; done alone is never released', () => {
  const out = view.renderBoard(projectOne(), { lang: 'ko' });
  const current = out.slice(index(out, '## 현재 작업'), index(out, '## 지금 가능한 일'));
  assert.ok(/목록 화면\*\* \(`D011_T001`\) · 확인 완료/.test(out.slice(index(out, '## 지금 가능한 일'))), out);
  assert.ok(/알림 시간\*\* \(`D012_T001`\) · 확인 대기/.test(current), 'done without a check stays current work');
  assert.ok(!/배포됨/.test(out), 'nothing in project one has a release record');
  assert.ok(/src\/export\.js\*\* \(`obs-1`\) · 변경 확인/.test(out), out);
  assert.ok(!out.includes('버려진 시도'), 'abandoned work is left off');
});

test('board: decisions needed list the blocker and who decides; disagreements show both sources', () => {
  const out = view.renderBoard(projectOne(), { lang: 'ko' });
  const decide = out.slice(index(out, '## 결정이 필요한 일'), index(out, '## 현재 작업'));
  assert.ok(decide.includes('내보내기 형식') && decide.includes('결정할 사람: 사용자'), decide);
  assert.ok(decide.includes('정렬 기준') && decide.includes('최근 읽은 순') && decide.includes('제목 순'), decide);
  assert.ok(decide.includes('.crabshell/memory/logbook.md#L220'), decide);
  assert.ok(out.includes('**기록이 서로 다릅니다:** 정렬 기준'), out);
});

test('board: what changed names the earlier and current decision with dates and source', () => {
  const out = view.renderBoard(projectOne(), { lang: 'ko' });
  const changes = out.slice(index(out, '## 달라진 점'));
  assert.ok(changes.includes('이전 결정: 가입한 사람만 메모를 남긴다 (2026-10-01)'), changes);
  assert.ok(changes.includes('현재 결정: 가입하지 않아도 기기에 메모를 남긴다 (2026-10-02)'), changes);
  assert.ok(changes.includes('변경 근거: 정정 [원문](.crabshell/discussion/D010-memo.md#L40)'), changes);
});

test('board: unread records, warnings, missing evidence and released work in English', () => {
  const out = view.renderBoard(projectTwo(), { lang: 'en', projectName: 'shop' });
  assert.ok(out.startsWith('# Project progress · shop · checked 2026-12-10 08:00'), out);
  assert.ok(out.includes('**What was read:** Some records have not been read yet.'), out);
  assert.ok(out.includes('- logbook_20261101.md not read yet') && out.includes('- two records name the same item'), out);
  assert.ok(/Login retry\*\* \(`H021`\) · Released · Retries three times/.test(out), out);
  assert.ok(/Cache size\*\* \(`H022`\) · Waiting for a check/.test(out), out);
  assert.ok(out.includes('[source](<docs/notes on cache.md#L2>)'), 'a path with spaces stays one link');
  assert.ok(!/[가-힣]/.test(out), 'no Korean text on an English board');
});

test('board: a source-less item is flagged; an empty project says so with no sections', () => {
  const one = view.renderBoard(projectOne(), { lang: 'ko' });
  assert.ok(one.includes('**확인할 근거가 없습니다:** src/export.js'), one);
  const empty = view.renderBoard({ items: [], complete: true, warnings: [], asOf: '' }, { lang: 'ko', projectName: 'blank' });
  assert.ok(empty.includes('아직 기록된 작업이 없습니다.') && !empty.includes('## '), empty);
  assert.ok(view.renderBoard(null, { lang: 'en' }).includes('No work has been recorded yet.'));
});

test('board: a date basis keeps only work and changes inside it', () => {
  const out = view.renderBoard(projectOne(), { lang: 'ko', since: '2026-11-15' });
  assert.ok(out.includes('기준: 2026-11-15 이후'), out);
  assert.ok(out.includes('알림 시간') && out.includes('내보내기 형식'));
  assert.ok(!out.includes('메모 저장') && !out.includes('목록 화면') && !out.includes('## 달라진 점'), out);
  const none = view.renderBoard(projectOne(), { lang: 'ko', since: '2027-01-01' });
  assert.ok(none.includes('이 기준에 해당하는 작업이 없습니다.'), none);
});

test('release basis: a release record gives its date; other versions and unknown ones do not match', () => {
  assert.strictEqual(view.findRelease(projectTwo(), 'v2.4.0'), '2026-12-05');
  assert.strictEqual(view.findRelease(projectTwo(), '2.4.0'), '2026-12-05');
  assert.strictEqual(view.findRelease(projectTwo(), '2.4'), '');
  assert.strictEqual(view.findRelease(projectTwo(), '9.9.9'), '');
  assert.strictEqual(view.findRelease(projectOne(), '2.4.0'), '');
});

test('kinds outside the table count as plain records, never as a decision or release', () => {
  assert.strictEqual(view.kindGroup('note'), 'record');
  assert.strictEqual(view.kindGroup(''), 'record');
  assert.strictEqual(view.kindGroup('decision'), 'decision');
  assert.strictEqual(view.kindGroup('deploy'), 'release');
  const p = { complete: true, items: [
    item({ id: 'X1', title: 'odd', status: 'done', history: [ev({ kind: 'note', text: 'shipped?' })], sources: [{ source: 'a.md', line: 1 }] }),
    item({ id: 'X2', title: 'half', status: 'in-progress', history: [ev({ kind: 'verification', text: 'first screen checked' })], sources: [{ source: 'b.md', line: 2 }] }),
  ] };
  const out = view.renderBoard(p, { lang: 'ko' });
  assert.ok(/odd\*\* \(`X1`\) · 확인 대기/.test(out), out);
  assert.ok(/half\*\* \(`X2`\) · 일부만 가능/.test(out), out);
  assert.ok(!out.includes('배포됨') && !out.includes('확인 완료'), out);
});

test('only a lookup that says it is complete is shown as fully read', () => {
  assert.ok(view.renderBoard({ items: [] }, { lang: 'en' }).includes('Some records have not been read yet.'));
  assert.ok(view.renderBoard({ items: [], complete: null }, { lang: 'en' }).includes('Some records have not been read yet.'));
  const p = { selected: item({ id: 'Z', title: 'z', decision: 'd', sources: [{ source: 'z.md', line: 1 }] }) };
  assert.ok(view.renderDetail(p, { lang: 'en' }).includes('Some records have not been read yet.'));
  assert.ok(view.renderResume(p, { lang: 'en' }).includes('Some records are unread'));
});

// ---------- detail, history, evidence ----------

test('detail: full fields, status as written, links with line numbers under linkBase', () => {
  const p = projectOne();
  p.selected = p.items[0];
  const out = view.renderDetail(p, { lang: 'ko', linkBase: 'C:/work/notes-app' });
  assert.ok(out.startsWith('# 메모 저장 (`D010_T002`)'), out);
  assert.ok(out.includes('- 상태: in-progress') && out.includes('- 다음 행동: 앱을 다시 열어도 메모가 남는지 확인'), out);
  assert.ok(out.includes('[.crabshell/discussion/D010-memo.md:40](C:/work/notes-app/.crabshell/discussion/D010-memo.md#L40)'), out);
  assert.ok(out.includes('2026-10-01 · 결정 · 가입한 사람만 메모를 남긴다'), out);
});

test('detail: no match and several matches are explained, not rendered as an item', () => {
  assert.strictEqual(view.renderDetail({ items: [], selected: null, candidates: [] }, { lang: 'ko', query: '없는 작업' }), '"없는 작업"에 해당하는 작업을 찾지 못했습니다.');
  const p = projectTwo();
  p.candidates = p.items;
  const out = view.renderDetail(p, { lang: 'en', query: 'cache' });
  assert.ok(out.startsWith('More than one work item may match.') && out.includes('Login retry') && out.includes('Cache size'), out);
});

test('history and evidence: dated, filtered by range, quote the recorded text', () => {
  const p = projectOne();
  p.selected = p.items[0];
  const history = view.renderHistory(p, { lang: 'ko' });
  assert.ok(index(history, '2026-10-01') < index(history, '2026-10-02'), history);
  assert.ok(view.renderHistory(p, { lang: 'ko', since: '2026-12-01' }).includes('이 범위에 기록된 이력이 없습니다.'));
  const evidence = view.renderEvidence(p, { lang: 'ko' });
  assert.ok(evidence.includes('D010-memo.md:40') && evidence.includes('정정 · 가입하지 않아도 기기에 메모를 남긴다'), evidence);
  p.selected = p.items[5];
  assert.ok(view.renderEvidence(p, { lang: 'ko' }).includes('**확인할 근거가 없습니다**'));
});

// ---------- resume ----------

test('resume: current decision first, earlier decision left out, authority line, sources', () => {
  const p = projectOne();
  p.selected = p.items[0];
  const out = view.renderResume(p, { lang: 'ko' });
  assert.ok(out.startsWith('**메모 저장 작업 재개** (`D010_T002`) · 상태 in-progress'), out);
  assert.ok(index(out, '현재 결정: 가입하지 않아도') < index(out, '다음 행동:'), out);
  assert.ok(!out.includes('가입한 사람만'), 'the replaced decision is not handed to the AI');
  assert.ok(out.includes('작업 선택은 수정·배포 권한이 아니다.'), out);
});

test('resume: disagreement and unread records are stated; English works', () => {
  const p = projectOne();
  p.selected = p.items[3];
  p.complete = false;
  const out = view.renderResume(p, { lang: 'ko' });
  assert.ok(out.includes('기록이 서로 다르다') && out.includes('최근 읽은 순') && out.includes('제목 순'), out);
  assert.ok(out.includes('아직 읽지 않은 기록이 있어'), out);
  const two = projectTwo();
  two.selected = two.items[1];
  const en = view.renderResume(two, { lang: 'en' });
  assert.ok(en.startsWith('**Resuming Cache size**') && en.includes('Some records are unread'), en);
});

test('resume: candidates ask which one; nothing applies gives an empty string; bad input never throws', () => {
  const p = projectTwo();
  p.candidates = p.items;
  assert.ok(view.renderResume(p, { lang: 'en' }).includes('Login retry (`H021`), Cache size (`H022`)'));
  assert.strictEqual(view.renderResume({ selected: null, candidates: [] }), '');
  assert.strictEqual(view.renderResume(null), '');
  assert.strictEqual(view.renderResume(undefined, undefined), '');
  assert.strictEqual(typeof view.renderResume({ selected: { history: 'x', sources: 5 } }), 'string');
});

test('resume: maxChars is kept and the cut is marked', () => {
  const p = projectOne();
  p.selected = { ...p.items[0], next: 'x'.repeat(5000) };
  const out = view.renderResume(p, { lang: 'ko', maxChars: 300 });
  assert.ok(out.length <= 300, String(out.length));
  assert.ok(/다음 행동: x+\[… \d+ chars cut\]/.test(out), out);
  assert.ok(out.endsWith('권한은 현재 요청에서 확인한다.'), 'lines after the long one are kept');
  const defaultCap = view.renderResume(p, { lang: 'ko' });
  assert.ok(defaultCap.length <= require('./core/memory-budgets').SNIPPET_CAP_CHARS);
});

test('resume: a long decision cannot push out the disagreement, unread note or evidence', () => {
  const p = projectOne();
  p.complete = false;
  p.selected = { ...p.items[3], decision: 'y'.repeat(4000) };
  const out = view.renderResume(p, { lang: 'en', maxChars: 600 });
  assert.ok(out.length <= 600, String(out.length));
  assert.ok(out.includes('Records disagree'), out);
  assert.ok(out.includes('Some records are unread'), out);
  assert.ok(out.includes('Current decision: yyy') && /chars cut\]/.test(out), out);
  assert.ok(out.includes('Evidence: '), out);
  assert.ok(index(out, 'Records disagree') < index(out, 'Current decision'), 'caveats come before the decision');
});

// ---------- the command ----------

function harness(progressFor, options = {}) {
  const calls = { reads: [], writes: [] };
  const out = [];
  const err = [];
  const deps = {
    getProgress: (dir, opts) => { calls.reads.push({ dir, opts }); return progressFor(opts.query || ''); },
    appendChange: (dir, change) => {
      calls.writes.push({ dir, change });
      if (options.saveError) throw new Error(options.saveError);
      return { ...change, id: 'chg-1' };
    },
    stdout: { write: s => out.push(s) },
    stderr: { write: s => err.push(s) },
    now: () => new Date('2026-12-12T10:00:00Z'),
  };
  return { calls, deps, out: () => out.join(''), err: () => err.join('') };
}

function selecting(base, id) {
  return query => {
    const p = base();
    const hit = p.items.find(i => i.id === id);
    if (query) p.selected = hit;
    return p;
  };
}

const DIR = path.join(os.tmpdir(), 'progress-view-cli-project');

test('command: board reads without persisting and never writes', () => {
  const h = harness(() => projectOne());
  const code = cli.main(['board', `--project-dir=${DIR}`, '--lang=ko'], h.deps);
  assert.strictEqual(code, 0, h.err());
  assert.strictEqual(h.calls.writes.length, 0);
  assert.deepStrictEqual(h.calls.reads.map(r => r.opts.persist), [false]);
  assert.strictEqual(h.calls.reads[0].dir, path.resolve(DIR));
  assert.ok(h.out().includes(`# 프로젝트 진행 상황 · ${path.basename(DIR)}`), h.out());
});

test('command: show, history, evidence and resume read one item; none of them writes', () => {
  for (const command of ['show', 'history', 'evidence', 'resume']) {
    const h = harness(selecting(projectOne, 'D010_T002'));
    const code = cli.main([command, '메모', `--project-dir=${DIR}`, '--lang=ko'], h.deps);
    assert.strictEqual(code, 0, `${command}: ${h.err()}`);
    assert.strictEqual(h.calls.writes.length, 0, command);
    assert.strictEqual(h.calls.reads[0].opts.query, '메모', command);
    assert.ok(h.out().includes('메모 저장'), `${command}: ${h.out()}`);
  }
});

test('command: release basis applied, unknown release fails with a hint, bad input is usage error', () => {
  let h = harness(() => projectTwo());
  assert.strictEqual(cli.main(['board', '--release=2.4.0', '--lang=en', `--project-dir=${DIR}`], h.deps), 0, h.err());
  assert.ok(h.out().includes('basis: since release 2.4.0, 2026-12-05 onward'), h.out());
  h = harness(() => projectTwo());
  assert.strictEqual(cli.main(['board', '--release=7.0.0', '--lang=en', `--project-dir=${DIR}`], h.deps), 1);
  assert.ok(h.err().includes('No release record names 7.0.0') && h.err().includes('--since'), h.err());
  h = harness(() => projectTwo());
  assert.strictEqual(cli.main(['board', '--since=last week', '--lang=en'], h.deps), 2);
  assert.ok(h.err().includes('Cannot read the --since date'), h.err());
  assert.strictEqual(cli.main(['board', '--colour=red'], harness(() => projectTwo()).deps), 2);
  assert.strictEqual(cli.main(['dance'], harness(() => projectTwo()).deps), 2);
  assert.strictEqual(cli.main(['show', '--lang=en'], harness(() => projectTwo()).deps), 2);
  assert.ok(cli.parseArgs(['board', '--__unknown__']).error, 'the parser rejects unknown flags');
  assert.ok(!cli.parseArgs(['board', '--lang=fr']).error, 'an unsupported language falls back, not fails');
});

test('command: correct saves one change for the named item, then reads it again', () => {
  let corrected = false;
  const h = harness(query => {
    const p = projectOne();
    if (query) p.selected = { ...p.items[0], decision: corrected ? '로그인 없이 저장한다' : p.items[0].decision };
    return p;
  });
  const save = h.deps.appendChange;
  h.deps.appendChange = (dir, change) => { corrected = true; return save(dir, change); };
  const code = cli.main(['correct', '메모', '--value=로그인 없이 저장한다', '--base=D010-c1', `--project-dir=${DIR}`, '--lang=ko'], h.deps);
  assert.strictEqual(code, 0, h.err());
  assert.strictEqual(h.calls.writes.length, 1);
  const { change } = h.calls.writes[0];
  assert.deepStrictEqual({ type: change.type, target: change.target, value: change.value, base: change.base, source: change.source, date: change.date },
    { type: 'correct', target: 'D010_T002', value: '로그인 없이 저장한다', base: 'D010-c1', source: 'user', date: '2026-12-12T10:00:00.000Z' });
  assert.ok(!('key' in change), 'no retry key unless the caller gives one');
  assert.deepStrictEqual(h.calls.reads.map(r => r.opts.query), ['메모', 'D010_T002']);
  assert.ok(h.out().includes('정정 기록을 저장했습니다 (chg-1)') && h.out().includes('- 결정: 로그인 없이 저장한다'), h.out());
});

test('command: --key is passed for a retry, and a record the store already had is reported as such', () => {
  let h = harness(selecting(projectTwo, 'H022'));
  assert.strictEqual(cli.main(['unlink', 'cache', '--base=H021', '--key=retry-7', '--lang=en'], h.deps), 0, h.err());
  assert.strictEqual(h.calls.writes[0].change.key, 'retry-7');
  assert.strictEqual(h.calls.writes[0].change.type, 'unlink');
  assert.ok(h.out().includes('Saved the unlink record (chg-1)'), h.out());
  h = harness(selecting(projectTwo, 'H022'));
  h.deps.appendChange = (dir, change) => ({ ...change, id: 'chg-old', date: '2026-12-01T00:00:00.000Z' });
  assert.strictEqual(cli.main(['alias', 'cache', '--value=Memory cap', '--key=retry-7', '--lang=en'], h.deps), 0, h.err());
  assert.ok(h.out().includes('The same other-name record was already saved on 2026-12-01, so nothing new was written (chg-old)'), h.out());
});

test('command: resume with no matching work says so and fails', () => {
  const h = harness(() => projectTwo());
  assert.strictEqual(cli.main(['resume', 'nothing like this', '--lang=en'], h.deps), 1);
  assert.ok(h.out().includes('No work matches "nothing like this".'), h.out());
});

test('command: an unclear target, a missing value or a failed save writes nothing it should not', () => {
  let h = harness(query => { const p = projectTwo(); if (query) p.candidates = p.items; return p; });
  assert.strictEqual(cli.main(['correct', 'e', '--value=x', '--lang=en'], h.deps), 1);
  assert.strictEqual(h.calls.writes.length, 0);
  assert.ok(h.err().includes('nothing was saved') && h.err().includes('Login retry'), h.err());
  h = harness(selecting(projectTwo, 'H022'));
  assert.strictEqual(cli.main(['correct', 'cache', '--lang=en'], h.deps), 2);
  assert.strictEqual(h.calls.writes.length, 0);
  h = harness(selecting(projectTwo, 'H022'), { saveError: 'disk is read-only' });
  assert.strictEqual(cli.main(['alias', 'cache', '--value=y', '--lang=ko'], h.deps), 1);
  assert.ok(h.err().includes('저장하지 못했습니다: disk is read-only'), h.err());
  h = harness(selecting(projectTwo, 'H022'));
  assert.strictEqual(cli.main(['correct', 'cache', '--value=not stored', '--lang=en'], h.deps), 1);
  assert.ok(h.err().includes('does not show the correction'), h.err());
});

test('command: a lookup that throws is reported, not crashed', () => {
  const h = harness(() => { throw new Error('index is from a newer version'); });
  assert.strictEqual(cli.main(['board', '--lang=en'], h.deps), 1);
  assert.ok(h.err().includes('Could not read progress: index is from a newer version'), h.err());
});

test('the status skill is still the plugin health check', () => {
  const status = fs.readFileSync(path.join(__dirname, '..', 'skills', 'status', 'SKILL.md'), 'utf8');
  assert.ok(/^name: status\r?$/m.test(status) && status.includes('healthcheck'));
});

// ---------- real command files ----------

function runReal(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 30000 });
  return { code: result.status, out: result.stdout || '', err: result.stderr || '' };
}

test('real command files: Claude path and Codex wrapper run in a scratch project and write nothing', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'progress-view-real-'));
  try {
    const claude = runReal(path.join(__dirname, 'progress.js'), ['board', `--project-dir=${project}`, '--lang=en']);
    const codex = runReal(path.join(__dirname, '..', 'codex-skills', 'progress', 'scripts', 'progress.js'), ['board', `--project-dir=${project}`, '--lang=en']);
    const lookupPresent = ['progress.js', 'progress-store.js', 'progress-sources.js'].every(file => fs.existsSync(path.join(__dirname, 'core', file)));
    for (const [label, run] of [['claude', claude], ['codex', codex]]) {
      if (lookupPresent) {
        assert.strictEqual(run.code, 0, `${label}: ${run.err}`);
        assert.ok(run.out.startsWith('# Project progress · '), `${label}: ${run.out}`);
      } else {
        assert.strictEqual(run.code, 1, `${label}: ${run.out}${run.err}`);
        assert.ok(run.err.includes('The progress lookup is not available in this install'), `${label}: ${run.err}`);
      }
    }
    console.log(`  (lookup module ${lookupPresent ? 'present: real board rendered' : 'absent: unavailable message checked'})`);
    assert.deepStrictEqual(fs.readdirSync(project), [], 'reading the board created files');
    const help = runReal(path.join(__dirname, '..', 'codex-skills', 'progress', 'scripts', 'progress.js'), ['--help', '--lang=ko']);
    assert.strictEqual(help.code, 0);
    assert.ok(help.out.startsWith('사용법: progress.js'), help.out);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
