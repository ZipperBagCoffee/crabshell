'use strict';
// D222 T001 tests: core/progress-sources.js, core/progress.js and the shared search in
// search-docs.js / search.js. Every case builds its own scratch project; the same scenario
// runs over differently named projects (Korean and English), so nothing passes on one name.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { STORAGE_ROOT, MEMORY_DIR, MEMORY_FILE, ARCHIVE_PREFIX } = require('./constants');
const { listSources, readSource } = require('./core/progress-sources');
const { getProgress, assembleProgress, readSnapshot } = require('./core/progress');
const { idsIn, stemToken, queryStems, searchDocs, scanDocs } = require('./search-docs');
const { createMatcher, listMemoryFiles, searchL2Archives } = require('./search');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '--', e.message); }
}

const scratch = [];
function project(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-progress-'));
  scratch.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, STORAGE_ROOT, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  }
  return dir;
}
const storage = (dir, rel) => path.join(dir, STORAGE_ROOT, rel);
const lineOf = (dir, rel, needle) => fs.readFileSync(storage(dir, rel), 'utf8').split('\n').findIndex(l => l.includes(needle)) + 1;
const memoryPath = name => `${MEMORY_DIR}/${name}`;
const find = (result, id) => result.items.find(item => item.id === id);
const codes = (result, id) => result.warnings.filter(w => !id || w.id === id).map(w => w.code);
function listing(dir) {
  const out = [];
  const walk = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); fs.statSync(p).isDirectory() ? walk(p) : out.push(`${path.relative(dir, p)}:${fs.statSync(p).mtimeMs}`); } };
  walk(dir);
  return out.sort();
}

// One scenario, several vocabularies. w: feature word, second: a sibling feature with a
// similar name, guest/member: the old and new condition, check: the next action.
const VOCABS = [
  { w: '책갈피', save: '저장', sync: '동기화', old: '로그인한 사람만 책갈피를 저장한다', now: '비회원도 기기에 책갈피를 저장한다', check: '앱을 다시 열었을 때 책갈피가 남는다', alias: '북마크',
    asks: ['책갈피는 어떻게 됐어?', '책갈피를 어떻게 했지', '책갈피 이어서'], picks: ['책갈피 저장은?', '책갈피는 저장 어떻게?', '책갈피저장 이어서'] },
  { w: '레시피', save: '즐겨찾기', sync: '공유', old: '회원만 레시피를 즐겨찾기한다', now: '누구나 레시피를 즐겨찾기한다', check: '목록을 새로 고쳐도 즐겨찾기가 남는다', alias: '찜',
    asks: ['레시피는?', '레시피가 어떻게 됐더라', '레시피 계속'], picks: ['레시피 즐겨찾기는?', '레시피의 즐겨찾기 상태', '레시피즐겨찾기'] },
  { w: 'Reading list', save: 'export', sync: 'sync', old: 'only signed-in users export the reading list', now: 'anyone exports the reading list as a file', check: 'the file opens in a spreadsheet', alias: 'booklist',
    asks: ['reading list?', 'what happened to the reading list', 'continue reading list'], picks: ['reading list export status', 'Reading list export?', 'the export of the reading list'] },
];

// D238: a discussion titled after another one ("… found by D101").
test('a title that holds another document\'s ID names its own document, on the hook path and in the CLI', () => {
  const title = 'D101에서 찾은 결함 고치기';
  const works = [['D101', '안내서 조사'], ['D102', title], ['D103', 'D103 정리 작업'], ['D104', 'D101']];
  const dir = project({
    'discussion/INDEX.md': '| ID | Title | Status | Created | Related |\n|----|-------|--------|---------|---------|\n' + works.map(([id, name]) => `| [[${id}-x|${id}]] | ${name} | open | 2026-10-01 | |\n`).join(''),
    ...Object.fromEntries(works.map(([id, name]) => [`discussion/${id}-x.md`, `---\ntype: discussion\nid: ${id}\ntitle: "${name}"\nstatus: open\ncreated: 2026-10-01\ntags: []\n---\n\n# ${id} - ${name}\n`])),
  });
  getProgress(dir, { persist: true }); // fast lookups read the saved index only
  for (const fast of [true, false]) for (const wholeNames of [true, false]) {
    const picked = query => { const { selected } = getProgress(dir, { query, fast, wholeNames }); return selected && selected.id; };
    assert.strictEqual(picked(`${title} 이어서 해줘`), 'D102');
    assert.strictEqual(picked('D101 이어서 해줘'), 'D101');
    assert.strictEqual(picked('D101에서 찾은 것부터 해줘'), 'D101', 'part of the title is not the title');
    assert.strictEqual(picked('D103 정리 작업 이어서'), 'D103');
    assert.strictEqual(picked(`D103에서 "${title}" 참고해`), 'D103');
  }
});

test('an ID beside a logbook line or a file name in a title still opens the right document (D238)', () => {
  const works = [['D101', '안내서 조사'], ['D102', 'D101 hooks.json 수정'], ['D103', 'Review'], ['D104', '설정 정리'], ['D105', 'D101 (1)'], ['D106', 'D101 (2)']];
  const dir = project({
    ...Object.fromEntries(works.map(([id, name]) => [`discussion/${id}-x.md`, `---\ntype: discussion\nid: ${id}\ntitle: "${name}"\nstatus: open\ncreated: 2026-10-01\ntags: []\n---\n\n# ${id} - ${name}\n${id === 'D104' ? '\n## Plan\nChange config/hooks.json.\n' : ''}`])),
    [memoryPath(MEMORY_FILE)]: '## 2026-10-02_1200 (local 10-02_0500)\n### D101 review\n- Checked D102 progress alongside D101\n',
  });
  getProgress(dir, { persist: true });
  for (const fast of [true, false]) for (const wholeNames of [true, false]) {
    const picked = query => { const { selected } = getProgress(dir, { query, fast, wholeNames }); return selected && selected.id; };
    assert.strictEqual(picked('D101 review'), 'D101');
    assert.strictEqual(picked('D101 hooks.json 수정'), 'D102');
    assert.strictEqual(picked('D101 (1)'), 'D105');
  }
});

test('an alias, a Korean particle or a finished document does not send an ID to the wrong document (D238)', () => {
  const works = [['D101', '안내서 조사', 'open'], ['D102', 'Cleanup tasks', 'open', 'aliases: ["D101 follow-up"]\n'], ['D103', 'Fix for D101', 'open'], ['D104', 'D101 조사', 'concluded'], ['D105', 'Table output', 'open'], ['D106', '/status 점검 (D101 1차)', 'open'], ['D107', 'D101 오류 수정', 'open'], ['D108', 'Fix D101/v2 closed', 'concluded']];
  const dir = project({
    'discussion/INDEX.md': '| ID | Title | Status | Created | Related |\n|----|-------|--------|---------|---------|\n' + works.map(([id, name, status]) => `| [[${id}-x|${id}]] | ${name} | ${status} | 2026-10-01 | |\n`).join(''),
    ...Object.fromEntries(works.map(([id, name, status, more = '']) => [`discussion/${id}-x.md`, `---\ntype: discussion\nid: ${id}\ntitle: "${name}"\nstatus: ${status}\n${more}created: 2026-10-01\ntags: []\n---\n\n# ${id} - ${name}\n`])),
  });
  getProgress(dir, { persist: true });
  for (const fast of [true, false]) for (const wholeNames of [true, false]) {
    const look = query => getProgress(dir, { query, fast, wholeNames });
    const picked = query => { const { selected } = look(query); return selected && selected.id; };
    assert.strictEqual(picked('D101 follow-up 이어서'), 'D102');
    assert.strictEqual(picked('Fix for D101을 이어서 해줘'), 'D103');
    assert.strictEqual(picked('D101 조사해줘'), 'D101', 'a verb ending is not the title');
    assert.strictEqual(picked('D101 조사하고 고쳐줘'), 'D101');
    if (wholeNames) for (const particle of ['을', '만을', '에서만은']) assert.strictEqual(picked(`Table output${particle} 고쳐줘`), 'D105', particle);
    for (const rest of ['', ' 이어서 해줘', '만을 이어서 해줘']) assert.strictEqual(picked(`/status 점검 (D101 1차)${rest}`), 'D106', 'a title that starts with a mark');
    for (const ending of ['해줘', '하고 테스트해줘', '입니다']) assert.strictEqual(picked(`D101 오류 수정${ending}`), 'D107', `an open title and ${ending}`);
    assert.strictEqual(picked('Fix for D101하고 관련 파일 봐줘'), 'D103');
    for (const [query, id] of [['D101 조사 이어서', 'D104'], ['Fix D101/v2 closed', 'D108']]) {
      const finished = look(query);
      assert.deepStrictEqual([finished.selected, finished.candidates.map(item => item.id).sort()], [null, ['D101', id]]);
    }
  }
});

test('a title with a file name in it, or one that differs from another only in a mark, opens its own document (D238)', () => {
  const works = [['D101', 'Fix app.js'], ['D102', 'Unrelated cleanup'], ['D103', '/status check'], ['D104', 'status check']];
  const dir = project(Object.fromEntries(works.map(([id, name]) => [`discussion/${id}-x.md`, `---\ntype: discussion\nid: ${id}\ntitle: "${name}"\nstatus: open\ncreated: 2026-10-01\ntags: []\n---\n\n# ${id} - ${name}\n${id === 'D102' ? '\n## Plan\nChange src/app.js.\n' : ''}`])));
  getProgress(dir, { persist: true });
  for (const fast of [true, false]) for (const wholeNames of [true, false]) {
    const picked = query => { const { selected } = getProgress(dir, { query, fast, wholeNames }); return selected && selected.id; };
    for (const [id, name] of works) assert.strictEqual(picked(name), id, name);
    assert.strictEqual(picked('Fix app.js 이어서 해줘'), 'D101');
    if (!wholeNames) assert.strictEqual(picked('src/app.js'), 'D102', 'a file name alone still finds the document that names the file');
  }
});

function fixture(v) {
  const title = `${v.w} ${v.save}`;
  const sibling = `${v.w} ${v.sync}`;
  return {
    'discussion/INDEX.md': `| ID | Title | Status | Created | Related |\n|----|-------|--------|---------|---------|\n| [[D101-a|D101]] | ${title} | open | 2026-10-01 | |\n| [[D102-b|D102]] | ${sibling} | open | 2026-10-03 | |\n`,
    'discussion/D101-a.md': `---\ntype: discussion\nid: D101\ntitle: "${title}"\nstatus: open\ncreated: 2026-10-01\ntags: []\n---\n\n# D101 - ${title}\n\n## Intent\n${v.check}.\n\n## Plan\n~~**Decision:** 2026-10-01 ${v.old}.~~\n**Decision:** 2026-10-02 ${v.now}.\nThe work touches \`src/store/local.js\`.\n\n## Discussion Log\n\n---\n### [2026-10-01 09:00] Started\nOpened.\n`,
    'discussion/D102-b.md': `---\ntype: discussion\nid: D102\ntitle: "${sibling}"\nstatus: open\ncreated: 2026-10-03\ntags: []\n---\n\n# D102 - ${sibling}\n\n## Plan\n**Decision:** 2026-10-03 ${v.sync} with the server nightly.\n`,
    'ticket/INDEX.md': `| ID | Ticket | Status | Date | Parent |\n|----|--------|--------|------|--------|\n| [[D101_T001-x|D101_T001]] | ${v.now} | in-progress | 2026-10-02 | [[D101-a|D101]] |\n| [[D101_T002-y|D101_T002]] | cover | verified | 2026-10-02 | [[D101-a|D101]] |\n| [[D101_T003-z|D101_T003]] | layout | verified | 2026-10-02 | [[D101-a|D101]] |\n`,
    'ticket/D101_T001-x.md': `---\ntype: ticket\nid: D101_T001\ntitle: "${v.now}"\nstatus: in-progress\ncreated: 2026-10-02\n---\n\n# D101_T001 - ${v.now}\n\n## Parent\n- Parent: D101\n\n## Acceptance Criteria\n- [ ] AC1: ${v.check}.\n- [x] AC2: build passes.\n\n## Verification Results\n(placeholder — one line per criterion)\n\n## Log\n\n---\n### [2026-10-02 10:00] Started\nWork began.\n`,
    'ticket/D101_T002-y.md': `---\ntype: ticket\nid: D101_T002\ntitle: "cover"\nstatus: in-progress\ncreated: 2026-10-02\n---\n\n# D101_T002 - cover\n\n## Verification Results\n(placeholder — none yet)\n`,
    'ticket/D101_T003-z.md': `---\ntype: ticket\nid: D101_T003\ntitle: "layout"\nstatus: verified\ncreated: 2026-10-02\n---\n\n# D101_T003 - layout\n\n## Verification Results\nAC1: opened the screen in landscape → covers not cut → pass\n`,
    [memoryPath(MEMORY_FILE)]: `## 2026-10-05_1200 (local 10-05_0400)\n- D101_T001 verified after the reopen check.\n- Tidied the shelf screen.\n`,
  };
}

// ---------------------------------------------------------------------------
// Shared search pieces
// ---------------------------------------------------------------------------
test('S1 Korean particles come off, short stems stay whole', () => {
  assert.strictEqual(stemToken('책갈피는'), '책갈피');
  assert.strictEqual(stemToken('책갈피를'), '책갈피');
  assert.strictEqual(stemToken('화면에서는'), '화면');
  assert.strictEqual(stemToken('추가'), '추가');
  assert.deepStrictEqual(queryStems('책갈피는 어떻게 됐어?').slice(0, 1), ['책갈피']);
});
test('S2 document IDs in text: full ticket IDs, any case, no bare ticket numbers', () => {
  assert.deepStrictEqual(idsIn('see d222_t001, I118 and T001; D3 is not one; D222_T001 again'), ['D222_T001', 'I118']);
  assert.deepStrictEqual(idsIn('[[D101-a|D101]]'), ['D101']);
});
test('S3 search.js terms matcher ignores particles and spacing; default matcher unchanged', () => {
  const m = createMatcher('책갈피는 저장', { terms: true });
  assert.ok(m.test('비회원도 기기에 책갈피를 저장한다'));
  assert.ok(m.test('책갈피저장 완료'));
  assert.ok(!m.test('책갈피 동기화'));
  assert.ok(!createMatcher('는', { terms: true }).test('책갈피는'));
  assert.ok(!createMatcher('책갈피는').test('책갈피를 저장'));
});
test('S4 memory files: current logbook first, archives newest first; missing folder is empty', () => {
  const dir = project({
    [memoryPath(MEMORY_FILE)]: 'x\n', [memoryPath(`${ARCHIVE_PREFIX}20260101_000000.md`)]: 'a\n',
    [memoryPath(`${ARCHIVE_PREFIX}20260201_000000.md`)]: 'b\n', [memoryPath(`${ARCHIVE_PREFIX}20260201_000000.summary.json`)]: '{}',
  });
  assert.deepStrictEqual(listMemoryFiles(storage(dir, MEMORY_DIR)), [MEMORY_FILE, `${ARCHIVE_PREFIX}20260201_000000.md`, `${ARCHIVE_PREFIX}20260101_000000.md`]);
  assert.deepStrictEqual(listMemoryFiles(path.join(dir, 'none')), []);
  assert.deepStrictEqual(searchL2Archives(path.join(dir, 'none'), 'x'), []);
});
test('S5 search-docs: a named document ID comes first whatever the word scores', () => {
  const dir = project(fixture(VOCABS[0]));
  const results = searchDocs(dir, `D101_T003 ${VOCABS[0].w} ${VOCABS[0].save}`, { top: 3 });
  assert.strictEqual(results[0].doc.id, 'D101_T003');
  assert.strictEqual(results[0].exact, true);
  const status = scanDocs(dir).find(d => d.id === 'D101_T002');
  assert.strictEqual(status.indexStatus, 'verified');
  assert.strictEqual(status.status, 'in-progress');
});

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------
test('R1 listSources: documents, lists and logbooks with forward-slash paths; other files left out', () => {
  const files = fixture(VOCABS[0]);
  files['ticket/D101_T001-x.md.bak'] = 'old';
  files['progress/index.json'] = '{}';
  const dir = project(files);
  const paths = listSources(dir).map(s => s.path);
  assert.ok(paths.includes(`${STORAGE_ROOT}/discussion/D101-a.md`));
  assert.ok(paths.includes(`${STORAGE_ROOT}/ticket/INDEX.md`));
  assert.ok(paths.includes(`${STORAGE_ROOT}/${MEMORY_DIR}/${MEMORY_FILE}`));
  assert.ok(!paths.some(p => p.endsWith('.bak') || p.includes('/progress/') || p.includes('\\')));
  for (const s of listSources(dir)) assert.ok(s.size > 0 && s.mtimeMs > 0);
});
test('R2 readSource: evidence shape, 1-based lines, decision dates, superseded text', () => {
  const dir = project(fixture(VOCABS[0]));
  const rel = `${STORAGE_ROOT}/discussion/D101-a.md`;
  const ev = readSource(dir, rel);
  for (const e of ev) assert.deepStrictEqual(Object.keys(e).sort(), ['aliases', 'date', 'files', 'id', 'kind', 'line', 'parent', 'source', 'status', 'text', 'title'].sort());
  const decision = ev.find(e => e.kind === 'decision');
  assert.strictEqual(decision.line, lineOf(dir, 'discussion/D101-a.md', '**Decision:** 2026-10-02'));
  assert.strictEqual(decision.date, '2026-10-02');
  assert.ok(decision.text.includes(VOCABS[0].now));
  assert.ok(ev.some(e => e.kind === 'superseded' && e.text.includes(VOCABS[0].old)));
  assert.ok(ev.find(e => e.kind === 'document').files.includes('src/store/local.js'));
  assert.ok(ev.some(e => e.kind === 'log' && e.date === '2026-10-01T09:00'));
});
test('R3 readSource: list rows, logbook entries with UTC dates, ticket parent', () => {
  const dir = project(fixture(VOCABS[0]));
  const rows = readSource(dir, { path: `${STORAGE_ROOT}/ticket/INDEX.md` });
  assert.deepStrictEqual(rows.map(r => [r.id, r.status, r.parent]), [['D101_T001', 'in-progress', 'D101'], ['D101_T002', 'verified', 'D101'], ['D101_T003', 'verified', 'D101']]);
  const mem = readSource(dir, `${STORAGE_ROOT}/${MEMORY_DIR}/${MEMORY_FILE}`);
  assert.deepStrictEqual(mem.map(e => [e.id, e.status, e.date, e.line]), [['D101_T001', 'verified', '2026-10-05T12:00Z', 2], ['', '', '2026-10-05T12:00Z', 3]]);
  assert.deepStrictEqual(readSource(dir, '../outside.md'), []);
});
test('R4 decomposed (NFD) Hangul file names are listed and read', () => {
  const name = 'D103-한글-이름.md'.normalize('NFD');
  const dir = project({ [`discussion/${name}`]: '---\nid: D103\ntitle: "한글 이름"\nstatus: open\n---\n# D103\n' });
  const src = listSources(dir).find(s => s.path.normalize('NFC').endsWith('D103-한글-이름.md'));
  assert.ok(src, 'listed');
  assert.strictEqual(readSource(dir, src)[0].id, 'D103');
});

// ---------------------------------------------------------------------------
// AC1: the current decision of the right work, whatever the wording
// ---------------------------------------------------------------------------
VOCABS.forEach((v, n) => {
  test(`A1.${n} replaced decision stays history; similar names stay separate work (${v.w})`, () => {
    const dir = project(fixture(v));
    const r = getProgress(dir);
    const main = find(r, 'D101');
    const sib = find(r, 'D102');
    assert.ok(main.decision.includes(v.now), main.decision);
    assert.ok(!main.decision.includes(v.old));
    assert.ok(main.history.some(e => e.kind === 'superseded' && e.text.includes(v.old)));
    assert.ok(!sib.decision.includes(v.now));
    assert.ok(!sib.history.some(e => e.source.includes('D101')));
    assert.ok(main.files.includes('src/store/local.js'));
  });
  test(`A1.${n} short and particle-varied asks find the feature's work, not a merge (${v.w})`, () => {
    const dir = project(fixture(v));
    for (const ask of v.asks) {
      const r = getProgress(dir, { query: ask });
      const ids = r.candidates.map(c => c.id);
      assert.ok(ids.includes('D101') && ids.includes('D102'), `${ask}: ${ids}`);
      assert.strictEqual(r.selected, null, `${ask}: two works share the name, so none is picked`);
      const withActive = getProgress(dir, { query: ask, activeId: 'D101' });
      assert.strictEqual(withActive.selected && withActive.selected.id, 'D101', `${ask} with the active work`);
    }
    for (const ask of v.picks) {
      const r = getProgress(dir, { query: ask });
      assert.strictEqual(r.selected && r.selected.id, 'D101', `${ask}: ${r.candidates.map(c => c.id)}`);
      assert.ok(r.selected.decision.includes(v.now));
    }
  });
});
test('A1.n the ticket gives the next action; finished tickets give none', () => {
  const r = getProgress(project(fixture(VOCABS[0])));
  assert.ok(find(r, 'D101_T001').next.includes(VOCABS[0].check));
  assert.strictEqual(find(r, 'D101_T003').next, '');
  assert.strictEqual(find(r, 'D101_T001').result, '');
  assert.ok(find(r, 'D101_T003').result.includes('pass'));
});
test('A1.c corrections replace their base; rival corrections are a conflict until one is replaced', () => {
  const dir = project(fixture(VOCABS[0]));
  const base = `${STORAGE_ROOT}/discussion/D101-a.md:${lineOf(dir, 'discussion/D101-a.md', '**Decision:** 2026-10-02')}`;
  const snap = { records: listSources(dir).flatMap(s => readSource(dir, s)), complete: true, warnings: [], asOf: 'x' };
  const one = assembleProgress({ ...snap, changes: [{ id: 'c1', type: 'correct', target: 'D101', value: 'members and guests both sync', base, date: '2026-10-06T00:00Z' }] });
  assert.strictEqual(find(one, 'D101').decision, 'members and guests both sync');
  assert.ok(find(one, 'D101').history.some(e => e.kind === 'correct'));
  const rivals = [
    { id: 'c1', type: 'correct', target: 'D101', value: 'A', base, date: '2026-10-06T00:00Z' },
    { id: 'c2', type: 'correct', target: 'd101', value: 'B', base, date: '2026-10-06T01:00Z' },
  ];
  const two = assembleProgress({ ...snap, changes: rivals });
  assert.strictEqual(find(two, 'D101').conflict, true);
  assert.strictEqual(find(two, 'D101').decision, '');
  assert.ok(codes(two, 'D101').includes('conflict'));
  const settled = assembleProgress({ ...snap, changes: [...rivals, { id: 'c3', type: 'correct', target: 'D101', value: 'B', base: 'c1', date: '2026-10-07T00:00Z' }] });
  assert.strictEqual(find(settled, 'D101').conflict, false);
  assert.strictEqual(find(settled, 'D101').decision, 'B');
  // The store's forms: a base list, a work ID as base, a change the store marked superseded.
  const byWork = assembleProgress({ ...snap, changes: [{ id: 'c4', type: 'correct', target: 'D101', value: 'W', base: ['d101'], date: '2026-10-06T00:00Z' }] });
  assert.strictEqual(find(byWork, 'D101').decision, 'W');
  const marked = assembleProgress({ ...snap, changes: [
    { id: 'c5', type: 'correct', target: 'D101', value: 'old', base: 'D101', date: '2026-10-06T00:00Z', superseded: 'c6' },
    { id: 'c6', type: 'correct', target: 'D101', value: 'new', base: ['c5'], date: '2026-10-06T00:00Z' },
  ] });
  assert.strictEqual(find(marked, 'D101').decision, 'new');
  assert.strictEqual(find(marked, 'D101').conflict, false);
  const laterDoc = assembleProgress({ ...snap, changes: [{ id: 'c7', type: 'correct', target: 'D101', value: 'early', base: 'D101', date: '2026-10-01T12:00' }] });
  assert.ok(find(laterDoc, 'D101').decision.includes(VOCABS[0].now), 'a document decision dated after the correction stays current');
});
test('A1.a alias names find the work; unlink removes the alias and a wrong link', () => {
  const dir = project(fixture(VOCABS[0]));
  const snap = { records: listSources(dir).flatMap(s => readSource(dir, s)), complete: true, warnings: [], asOf: 'x' };
  const alias = { id: 'a1', type: 'alias', target: 'D101', value: VOCABS[0].alias, date: '2026-10-06' };
  assert.strictEqual(assembleProgress({ ...snap, changes: [alias] }, { query: `${VOCABS[0].alias}는?` }).selected.id, 'D101');
  const undone = assembleProgress({ ...snap, changes: [alias, { id: 'u1', type: 'unlink', target: 'D101', value: VOCABS[0].alias, date: '2026-10-07' }] }, { query: `${VOCABS[0].alias}는?` });
  assert.strictEqual(undone.selected, null);
  const memo = `${STORAGE_ROOT}/${MEMORY_DIR}/${MEMORY_FILE}:2`;
  const cut = assembleProgress({ ...snap, changes: [{ id: 'u2', type: 'unlink', target: 'D101_T001', base: memo, date: '2026-10-07' }] });
  assert.ok(!find(cut, 'D101_T001').history.some(e => e.kind === 'memory'));
  assert.strictEqual(find(cut, 'D101_T001').conflict, false);
});
test('A1.m an alias naming another ID joins that work; unlinking it splits them again', () => {
  const dir = project(fixture(VOCABS[0]));
  const snap = { records: listSources(dir).flatMap(s => readSource(dir, s)), complete: true, warnings: [], asOf: 'x' };
  const join = { id: 'a2', type: 'alias', target: 'D101', value: 'D102', date: '2026-10-06' };
  const joined = assembleProgress({ ...snap, changes: [join] }, { query: 'D102' });
  assert.strictEqual(joined.selected.id, 'D101');
  assert.ok(!find(joined, 'D102'));
  const split = assembleProgress({ ...snap, changes: [join, { id: 'u3', type: 'unlink', target: 'D101', value: 'D102', date: '2026-10-07' }] });
  assert.ok(find(split, 'D102'));
});
test('A1.l a logbook without documents returns both dated records, newest last, unconfirmed', () => {
  for (const v of VOCABS) {
    const filler = Array.from({ length: 60 }, (_, i) => `- shelf screen tweak ${i}`).join('\n');
    const dir = project({ [memoryPath(MEMORY_FILE)]: `## 2026-10-01_0900 (local)\n- ${v.old}.\n## 2026-10-02_0900 (local)\n- ${v.now}. Next: ${v.check}.\n## 2026-12-01_0900 (local)\n${filler}\n` });
    for (const ask of v.asks) {
      const r = getProgress(dir, { query: ask });
      const loose = r.candidates.find(c => c.id === '');
      assert.ok(loose, `${ask}: unlinked candidate`);
      assert.deepStrictEqual(loose.history.map(e => e.date), ['2026-10-01T09:00Z', '2026-10-02T09:00Z'], ask);
      assert.ok(loose.history[1].text.includes(v.now) && loose.history[1].text.includes(v.check));
      assert.strictEqual(loose.decision, '');
      assert.ok(codes(r).includes('unlinked-records'));
    }
  }
});

// ---------------------------------------------------------------------------
// AC2: exact IDs, contradictions, dated history, missing/duplicate, completion without proof
// ---------------------------------------------------------------------------
test('A2.1 a named ID is selected exactly even among similar titles', () => {
  const dir = project(fixture(VOCABS[0]));
  const r = getProgress(dir, { query: `d101_t001 ${VOCABS[0].w} 진행 상황 정리해 줘` });
  assert.strictEqual(r.selected.id, 'D101_T001');
  assert.strictEqual(getProgress(dir, { query: 'D101 그리고 D102' }).selected, null);
});
test('Finished titles and aliases stay candidates without becoming the current task', () => {
  const doc = { kind: 'document', id: 'D101', title: 'Harbor lantern', aliases: ['Beacon'], files: ['src/light.js'] };
  for (const status of ['done', 'verified', 'concluded', 'abandoned', 'closed']) {
    const finished = { ...doc, status };
    const lookup = query => assembleProgress({ records: [finished] }, { query, activeId: doc.id });
    for (const query of ['How bright is the lantern?', 'What powers the beacon?']) {
      const result = lookup(query);
      assert.strictEqual(result.selected, null, status);
      assert.deepStrictEqual(result.candidates.map(c => c.id), [doc.id]);
    }
    for (const query of ['D101 details', 'continue', 'src/light.js']) {
      assert.strictEqual(lookup(query).selected.id, doc.id);
    }
    const open = { ...doc, id: 'D102', status: 'open' };
    const tied = assembleProgress({ records: [finished, open] }, { query: 'Beacon', activeId: doc.id });
    assert.strictEqual(tied.selected.id, open.id);
  }
});
test('progress show can still retrieve a finished ticket by title', () => {
  const dir = project(fixture(VOCABS[0]));
  let out = '';
  const code = require('./progress').main(['show', 'layout', '--project-dir=' + dir], {
    stdout: { write: chunk => { out += chunk; } },
  });
  assert.strictEqual(code, 0);
  assert.ok(out.includes('D101_T003') && out.includes('verified'), out);
});
test('A2.2 a newer logbook claim that disagrees with the document is a conflict with both sources', () => {
  const r = getProgress(project(fixture(VOCABS[0])));
  const t = find(r, 'D101_T001');
  assert.strictEqual(t.status, 'in-progress');
  assert.strictEqual(t.conflict, true);
  const w = r.warnings.find(x => x.id === 'D101_T001' && x.code === 'record-mismatch');
  assert.ok(w.sources.some(s => s.source.endsWith(MEMORY_FILE)) && w.sources.some(s => s.source.includes('D101_T001')));
});
test('A2.3 list and header disagree: the list status, both sources named', () => {
  const r = getProgress(project(fixture(VOCABS[0])));
  assert.strictEqual(find(r, 'D101_T002').status, 'verified');
  const w = r.warnings.find(x => x.id === 'D101_T002' && x.code === 'status-mismatch');
  assert.strictEqual(w.sources.length, 2);
});
test('A2.4 history is in date order', () => {
  const t = find(getProgress(project(fixture(VOCABS[0]))), 'D101_T001');
  const dates = t.history.map(e => e.date.slice(0, 16));
  assert.deepStrictEqual(dates, dates.slice().sort());
  assert.strictEqual(t.updatedAt, '2026-10-05T12:00Z');
  assert.ok(t.sources.every(s => typeof s.source === 'string' && Number.isInteger(s.line)));
});
test('A2.5 missing document, missing list row, duplicate ID, completion without proof', () => {
  const files = fixture(VOCABS[0]);
  files['discussion/INDEX.md'] += '| [[D109-gone|D109]] | gone | open | 2026-10-04 | |\n';
  files['discussion/D110-unlisted.md'] = '---\nid: D110\ntitle: "unlisted"\nstatus: open\n---\n# D110\n';
  files['discussion/D101-copy.md'] = files['discussion/D101-a.md'];
  const r = getProgress(project(files));
  assert.ok(codes(r, 'D109').includes('missing-document'));
  assert.ok(codes(r, 'D110').includes('missing-index'));
  assert.ok(codes(r, 'D101').includes('duplicate'));
  assert.ok(codes(r, 'D101_T002').includes('unverified-done'));
  assert.ok(!codes(r, 'D101_T003').includes('unverified-done'));
});
test('A2.6 changing the source text changes the answer', () => {
  const v = VOCABS[0];
  const dir = project(fixture(v));
  assert.ok(getProgress(dir, { query: 'D101' }).selected.decision.includes(v.now));
  const file = storage(dir, 'discussion/D101-a.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`**Decision:** 2026-10-02 ${v.now}.`, `~~**Decision:** 2026-10-02 ${v.now}.~~\n**Decision:** 2026-10-08 ${v.sync} only.`), 'utf8');
  const after = getProgress(dir, { query: 'D101' }).selected;
  assert.ok(after.decision.includes(`${v.sync} only`), after.decision);
  assert.ok(after.history.some(e => e.kind === 'superseded' && e.text.includes(v.now)));
  const t = storage(dir, 'ticket/D101_T001-x.md');
  fs.writeFileSync(t, fs.readFileSync(t, 'utf8').replace('- [ ] AC1', '- [x] AC1'), 'utf8');
  assert.strictEqual(find(getProgress(dir), 'D101_T001').next, '');
});

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------
test('M1 reading writes nothing', () => {
  const dir = project(fixture(VOCABS[0]));
  const before = listing(dir);
  getProgress(dir, { query: VOCABS[0].asks[0] });
  getProgress(dir, { fast: true, activeId: 'D101_T001' });
  assert.deepStrictEqual(listing(dir), before);
});
test('M2 fast reads lists, the logbook and the named documents, and says it is partial', () => {
  const r = assembleProgress(readSnapshot(project(fixture(VOCABS[0])), { fast: true, ids: ['D101_T001'] }), { query: 'D101_T001' });
  assert.strictEqual(r.complete, false);
  assert.ok(codes(r).includes('partial'));
  assert.ok(r.selected.next.includes(VOCABS[0].check));
  assert.ok(!codes(r).includes('missing-document'), 'unread documents are not called missing');
});
test('M3 observed file changes alone make a changed item', () => {
  const r = assembleProgress({ records: [], changes: [{ id: 'o1', type: 'observed', target: 'first-task', value: ['src/app.js'], date: '2026-10-09T00:00Z' }], complete: true, warnings: [], asOf: 'x' });
  const item = find(r, 'first-task');
  assert.strictEqual(item.status, 'changed');
  assert.deepStrictEqual(item.files, ['src/app.js']);
  assert.strictEqual(item.decision, '');
});
test('M4 empty project and empty snapshot give an empty, complete result', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-progress-'));
  scratch.push(dir);
  const r = getProgress(dir);
  assert.deepStrictEqual([r.items, r.selected, r.candidates, r.complete], [[], null, [], true]);
  assert.deepStrictEqual(assembleProgress().items, []);
});

test('Dated notes and natural decisions work without documents and keep the pending check', () => {
  const view = require('./core/progress-view');
  for (const title of ['보관함', '여행 일정']) for (const headed of [true, false]) {
    const heading = headed ? `### ${title}\n` : '- ';
    const dir = project({ [memoryPath(MEMORY_FILE)]: `## 2026-09-01_0100\n${heading}${title}는 로그인한 사람만 보도록 정했다.\n## 2026-09-02_0100\n${heading}${title} 결정을 변경했다. 누구나 기기에서 열 수 있다. 재시작 후에도 남는지 확인해야 한다.\n## 2026-10-01_1030\n### 색상 조정\n배경을 바꿨다.` });
    const p = getProgress(dir, { query: `${title}는 어떻게 됐어?` });
    assert.ok(p.selected?.decision.includes('누구나') && p.selected.next.includes('재시작'));
    const resume = view.renderResume(p);
    assert.ok(resume.includes('2026-09-02') && resume.includes('logbook.md#L') && !/로그인한|배경/.test(resume), resume);
    const board = view.renderBoard(p);
    assert.ok(board.includes('로그인한') && board.includes('미확인 일지'), board);
  }
});
test('Select an observed filename, clear the choice for an unknown ID, path or topic', () => {
  const snapshot = { changes: [{ id: 'changed', type: 'observed', target: 'D101', value: 'views/report.ts' }] };
  for (const query of ['views/report.ts', 'report.ts', 'report.ts 고쳐줘', '계속']) {
    assert.strictEqual(assembleProgress(snapshot, { query, activeId: 'D101' }).selected?.id, 'D101');
  }
  for (const query of ['D299', 'other/report.ts', 'unrelated newsletter']) {
    assert.strictEqual(assembleProgress(snapshot, { query, activeId: 'D101' }).selected, null);
  }
});
test('A failed check supersedes a real release, and planned releases or unchecked lines prove nothing', () => {
  const view = require('./core/progress-view');
  const dir = project({ 'ticket/D101_T001-x.md': '# D101_T001 - Charts\n## Verification Results\nAC1: not verified\n## Log\n### [2026-10-08 12:01] Released 2.4.0\n### [2026-10-09 12:01] Planned release 2.5.0\n### [2026-10-10 13:01] Verification\nAC1: labels overlap → fail' });
  const p = getProgress(dir, { query: 'D101_T001' });
  assert.strictEqual(view.findRelease(p, '2.4.0'), '2026-10-08');
  assert.strictEqual(view.findRelease(p, '2.5.0'), '');
  assert.strictEqual(view.stageOf(p.selected).label, 'failed');
  assert.strictEqual(p.selected.history.filter(e => e.kind === 'verification').length, 1);
});
test('A correction records its source without an index. Diverging edits and both sides stay visible until resolved', () => {
  const dir = project(fixture(VOCABS[0]));
  const store = require('./core/progress-store');
  const view = require('./core/progress-view');
  const correct = (value, base) => store.appendChange(dir, { type: 'correct', target: 'D101', value, base, source: 'user' });
  const first = correct('choice one', 'D101');
  assert.ok(first.baseRef.source.endsWith('D101-a.md') && first.baseRef.line > 1);
  const second = correct('choice two', 'D101');
  const query = () => getProgress(dir, { query: 'D101' });
  assert.strictEqual(query().selected.conflict, true);
  assert.ok(!view.renderResume(query()).includes('](user)'));
  const bases = require('./progress').parseArgs(['correct', 'D101', `--base=${first.id}`, `--base=${second.id}`]).flags.base;
  assert.deepStrictEqual(bases, [first.id, second.id]);
  correct('joint decision', bases);
  assert.strictEqual(query().selected.decision, 'joint decision');
});
test('Editing an original decision after a correction asks for resolution and preserves both records', () => {
  const dir = project(fixture(VOCABS[1]));
  const store = require('./core/progress-store');
  const change = store.appendChange(dir, { type: 'correct', target: 'D101', value: 'keep both', base: 'D101' });
  const original = path.join(dir, change.baseRef.source);
  fs.writeFileSync(original, fs.readFileSync(original, 'utf8').replace(VOCABS[1].now, 'archive the recipe'));
  const p = getProgress(dir, { query: 'D101' });
  const resume = require('./core/progress-view').renderResume(p);
  assert.ok(p.selected.conflict && !p.selected.decision && resume.includes('keep both') && resume.includes('archive the recipe'), resume);
});

for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
