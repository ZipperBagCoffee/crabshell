'use strict';

// D222 T001: one read of a project's records into work items, shared by the progress board,
// the resume preview and the hooks (D222 "티켓 간 연결 규격").
//
// getProgress(projectDir, { query = '', activeId = '', persist = false, fast = false, includeTerminal = false } = {})
//   -> { items, selected, candidates, complete, warnings, asOf }
//   Reads the snapshot of core/progress-store (T002) when it is installed, otherwise the
//   sources directly (core/progress-sources), then assembles. Read-only unless persist is
//   passed on to the store. fast: hooks; reads the lists, the current logbook and the
//   documents the query or activeId name, and says complete: false when it skipped any.
// assembleProgress(snapshot, { query, activeId }) -> the same result, without any file access.
//
// An item: { id, title, status, decision, result, next, blocker, owner, conflict, history,
//   sources, aliases, files, updatedAt }. status is the record's own word (INDEX.md first, the
//   authoritative status record, then the document header); 'changed' when only observed file
//   changes back the item. A dated, explicit logbook decision can guide work without
//   documents. Other free text stays unconfirmed. history is the item's evidence by date; sources
//   its { source, line } list. Missing text values are ''.
// A warning: { code, message, id, sources }. codes: status-mismatch, conflict, record-mismatch,
//   duplicate, missing-document, missing-index, unverified-done, unlinked-records, partial,
//   unreadable, store-failed.

const path = require('path');
const { MEMORY_FILE } = require('../constants');
const { COMPLETION_STATUSES, TERMINAL_STATUSES } = require('./doc-types');
const { leadingId } = require('./index-rows');
const { listSources, readSource } = require('./progress-sources');
const { PARTICLES, idsIn, queryStems, compactText } = require('../search-docs');

const CHANGED_STATUS = 'changed';
const INDEX_NAME = 'INDEX.md';

const MESSAGES = {
  'status-mismatch': '기록이 서로 다릅니다: 목록과 문서 머리말의 상태가 다릅니다.',
  conflict: '기록이 서로 다릅니다: 같은 결정을 서로 다르게 바꾼 정정이 있습니다.',
  'record-mismatch': '기록이 서로 다릅니다: 일지와 문서의 상태가 다릅니다.',
  duplicate: '같은 작업 ID가 여러 곳에 있습니다.',
  'missing-document': '목록에 있는 작업의 문서를 찾을 수 없습니다.',
  'missing-index': '문서가 목록에 없습니다.',
  'unverified-done': '확인할 근거가 없습니다: 완료로 표시됐지만 검증·결과 기록이 없습니다.',
  'unlinked-records': '관련 기록이 아직 작업에 연결되지 않았습니다. 원문을 함께 확인하세요.',
  partial: '아직 읽지 않은 기록이 있습니다.',
  unreadable: '읽지 못한 기록이 있습니다.',
  'store-failed': '저장된 색인을 읽지 못해 원문에서 직접 불러왔습니다.',
};

function warning(code, { id = '', sources = [], detail = '' } = {}) {
  return { code, message: detail ? `${MESSAGES[code]} ${detail}` : MESSAGES[code], id, sources };
}

const list = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? '' : String(value));
const keyOf = e => `${e.source}:${e.line}`;
const folderOf = source => text(source).split('/').slice(-2, -1)[0] || '';
// Dates compare by their first 16 characters (YYYY-MM-DDTHH:MM); undated evidence sorts first.
const dateKey = e => text(e.date).replace(/Z$/, '');
const byDate = (a, b) => dateKey(a).localeCompare(dateKey(b)) || text(a.source).localeCompare(text(b.source)) || (a.line || 0) - (b.line || 0);

// A document ID is upper-cased; any other work key (a project without documents) is kept as is.
function workId(value) {
  const raw = text(value).trim();
  const ids = idsIn(raw);
  return ids.length === 1 && ids[0] === raw.toUpperCase() ? ids[0] : raw;
}

function normalizeEvidence(e) {
  return {
    id: workId(e && e.id), title: text(e && e.title), kind: text(e && e.kind), text: text(e && e.text),
    source: text(e && e.source), line: Number(e && e.line) || 0, date: text(e && e.date), status: text(e && e.status),
    parent: text(e && e.parent), aliases: list(e && e.aliases).map(text), files: list(e && e.files).map(text),
    ...(e.note ? { note: e.note } : {}),
    ...(e.stale ? { stale: true } : {}),
    ...(e.alsoIn ? { alsoIn: e.alsoIn } : {}),
  };
}

// A change (core/progress-store appendChange) as history evidence.
function changeEvidence(change, target) {
  const value = change.value;
  const files = change.type === 'observed' ? valueList(value) : [];
  const shown = typeof value === 'string' ? value : Array.isArray(value) ? value.join(', ') : value == null ? '' : JSON.stringify(value);
  const location = change.type === 'observed' && change.source ? change.source : `change:${change.id || ''}`;
  return normalizeEvidence({ id: target, kind: change.type, text: shown || baseList(change.base).join(', '), source: location, line: 0, date: change.date, files });
}

function valueList(value) {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  if (value && typeof value === 'object') return [...list(value.files), value.file].map(text).filter(Boolean);
  return value ? [text(value)] : [];
}

// A change's reference to evidence or to another change: "source:line", "source#Lline", a
// change id, or { source, line }.
function refKey(ref) {
  if (ref && typeof ref === 'object') return `${text(ref.source)}:${Number(ref.line) || 0}`;
  const value = text(ref).trim();
  const anchored = value.match(/^(.*)#L?(\d+)$/);
  return anchored ? `${anchored[1]}:${anchored[2]}` : value;
}

// A correction's base: one reference or a list (core/progress-store keeps either). A base that
// is a work ID means that work's decisions as they stood when the correction was made.
function baseList(base) {
  return (Array.isArray(base) ? base : [base]).filter(b => b != null && b !== '').map(b => {
    const key = refKey(b);
    return idsIn(key).length === 1 && idsIn(key)[0] === key.toUpperCase() ? key.toUpperCase() : key;
  });
}

// ---------------------------------------------------------------------------
// Snapshot: core/progress-store when installed, else the sources read directly
// ---------------------------------------------------------------------------
function loadStore() {
  try {
    return require('./progress-store');
  } catch (error) {
    if (error && error.code === 'MODULE_NOT_FOUND' && /progress-store/.test(error.message || '')) return null;
    throw error;
  }
}

function readSnapshot(projectDir, { fast = false, ids = [] } = {}) {
  const sources = listSources(projectDir);
  const names = s => path.posix.basename(s.path).normalize('NFC');
  const chosen = fast
    ? sources.filter(s => names(s) === INDEX_NAME || names(s) === MEMORY_FILE || ids.includes(leadingId(names(s))))
    : sources;
  const records = [];
  const warnings = [];
  for (const source of chosen) {
    try { records.push(...readSource(projectDir, source)); }
    catch (error) { warnings.push(warning('unreadable', { sources: [{ source: source.path, line: 0 }], detail: error.code || '' })); }
  }
  const skipped = sources.length - chosen.length;
  if (skipped > 0) warnings.push(warning('partial', { detail: `${chosen.length}/${sources.length}` }));
  return { records, changes: [], complete: skipped === 0 && warnings.length === 0, warnings, asOf: new Date().toISOString() };
}

function takeSnapshot(projectDir, { persist, fast, ids }) {
  const store = loadStore();
  if (store && typeof store.snapshot === 'function') {
    try {
      return store.snapshot(projectDir, { persist, fast });
    } catch (error) {
      const direct = readSnapshot(projectDir, { fast, ids });
      return { ...direct, complete: false, warnings: [warning('store-failed', { detail: error.message || '' }), ...direct.warnings] };
    }
  }
  return readSnapshot(projectDir, { fast, ids });
}

// wholeNames (D222_T009, the hooks): a title or alias match selects an item only when the query
// holds the whole name; a partial match stays a candidate.
// A file path in a prompt (a word with a file extension, with or without folders).
const FILE_TOKEN = /(?:[\p{L}\p{N}@_.-]+\/)*[\p{L}\p{N}@_-][\p{L}\p{N}@_.-]*\.[a-z][a-z0-9]*/giu;
// On the hook path any word with a slash is a path too (docs/D001/Makefile).
const PATH_TOKEN = /\S*\/\S*|(?:[\p{L}\p{N}@_.-]+\/)*[\p{L}\p{N}@_-][\p{L}\p{N}@_.-]*\.[a-z][a-z0-9]*/giu;

const bareName = value => compactText(value).replace(/[^\p{L}\p{N}]/gu, '');

// A name is whole words ("portable outputs" and "Table outputs" do not hold "Table output");
// spacing or punctuation inside it is allowed, and so are Korean particles after it ("표 출력을",
// "Table output만을") or, after a Korean name, any Korean ending ("표 출력해줘"). `strict` leaves the
// last one out. A name inside a path ("src/Reader.js") or before a file extension does not count.
const particle = words => `(?=(?:${words.join('|')}){1,3}(?![\\p{L}\\p{N}]))`;
const WHOLE_WORD = '(?![\\p{L}\\p{N}/]|\\.[\\p{L}\\p{N}])';
const NAME_END = `(?:${WHOLE_WORD}|(?<=\\p{Script=Hangul})(?=\\p{Script=Hangul})|${particle(PARTICLES)})`;
// "하고" also ends a verb ("D101 조사하고 고쳐줘"), so it does not show that a name ended.
const STRICT_NAME_END = `(?:${WHOLE_WORD}|${particle(PARTICLES.filter(word => word !== '하고'))})`;
function namePattern(name, { strict = false } = {}) {
  const letters = [...bareName(name)].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]*');
  // A name may itself start with a mark ("/status check"), which would otherwise read as a path.
  const lead = /^[^\p{L}\p{N}]*/u.exec(compactText(name))[0].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}/\\\\.])(?:${lead})?${letters}${strict ? STRICT_NAME_END : NAME_END}`, 'giu');
}

// D238: a title or alias may hold another document's ID ("Fixes found by I129"). Where the text
// holds such a name whole, that ID is part of it and names no document by itself. The name of a
// finished work must end there: "D101 조사해줘" asks for work on D101, not for the finished "D101 조사".
// works: { id, names, finished }.
function withoutHeldNames(query, works) {
  if (!idsIn(query).length) return query;
  const names = new Map(); // name -> every work with it is finished
  for (const { id, names: own, finished = false } of works) {
    for (const name of own) {
      if (idsIn(name).some(other => other !== id && bareName(other) !== bareName(name))) names.set(name, finished && names.get(name) !== false);
    }
  }
  return [...names].sort(([a], [b]) => b.length - a.length)
    .reduce((rest, [name, strict]) => (bareName(rest).includes(bareName(name)) ? rest.replace(namePattern(name, { strict }), ' ') : rest), query);
}

// Only a document or its INDEX row gives a title; a logbook line's own ("D101 review") is speech.
const givesTitle = record => record.kind === 'document' || record.kind === 'index';
const titledByDocument = item => item.history.some(e => givesTitle(e) && e.title === item.title);
const isFinished = item => TERMINAL_STATUSES.has(item.status.toLowerCase());

const withoutPaths = value => value.replace(/\\/g, '/').replace(PATH_TOKEN, ' ').replace(/\s+/g, ' ').trim();

function getProgress(projectDir, { query = '', activeId = '', persist = false, fast = false, includeTerminal = false, wholeNames = false } = {}) {
  // wholeNames (the hook path): a file path names no work item, not even through the ID in a
  // document's file name; paths are taken out once, before the snapshot is narrowed by IDs.
  // Names are still matched on the prompt as given (a title may hold "Node.js"), where a path
  // between two words keeps them apart.
  const given = text(query).trim();
  let pathOnly = false;
  if (wholeNames) {
    query = withoutPaths(given);
    pathOnly = Boolean(given) && !/[\p{L}\p{N}]/u.test(query);
  }
  const ids = [...idsIn(query), ...idsIn(activeId)];
  const snapshot = takeSnapshot(projectDir, { persist, fast, ids });
  // A hook resuming by ID needs only this work. Keep the complete snapshot
  // for name matching and cross-work links, which need the other candidates;
  // an ID inside a whole name may be such a name.
  const titled = snapshot.records.filter(givesTitle).map(({ id, title, aliases }) => ({ id, names: [title, ...list(aliases)] }));
  const exact = withoutHeldNames(given, titled) === given ? idsIn(query) : [];
  // The held work (activeId) stays in the snapshot when the query names other IDs (D222_T008).
  const wanted = new Set(exact.length ? [...exact, ...(activeId ? [workId(activeId)] : [])] : (!query || isContinuation(query)) && activeId ? [workId(activeId)] : []);
  if (fast && wanted.size && !snapshot.changes.some(c => c.type === 'alias')) {
    snapshot.records = snapshot.records.filter(r => wanted.has(r.id) || (!r.id && r.note?.topic && wanted.has(`note:${r.note.topic}`)));
    snapshot.changes = snapshot.changes.filter(c => wanted.has(c.target));
  }
  return assembleProgress(snapshot, { query, activeId, includeTerminal, wholeNames, pathOnly, nameQuery: given });
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------
function assembleProgress(snapshot = {}, { query = '', activeId = '', includeTerminal = false, wholeNames = false, pathOnly = false, nameQuery = query } = {}) {
  const snap = snapshot || {};
  const complete = snap.complete !== false;
  const warnings = list(snap.warnings).slice();
  const records = list(snap.records).map(normalizeEvidence);
  const changes = list(snap.changes).filter(c => c && c.type && workId(c.target)).slice().sort(byDate);

  // Links: explicit IDs in the records, then the user's alias and unlink changes in order.
  const groups = new Map();
  const loose = [];
  const group = id => { if (!groups.has(id)) groups.set(id, []); return groups.get(id); };
  const excerpts = new Map();
  for (const record of records) {
    if (record.id) group(record.id).push(record);
    else if (record.note?.topic) {
      const id = `note:${record.note.topic}`;
      group(id).push({ ...record, id, title: record.note.topic });
    } else if (record.kind === 'memory') {
      loose.push(record);
      const key = record.source;
      if (!excerpts.has(key)) excerpts.set(key, []);
      excerpts.get(key).push(record);
    }
  }

  const merged = new Map();     // other ID -> target, from an alias naming an existing ID
  const aliasNames = new Map(); // target -> Set of names
  const unlinked = new Map();   // target -> Set of evidence keys
  const corrections = new Map();
  const observed = new Map();
  const changeLog = new Map();
  const push = (map, id, value) => { if (!map.has(id)) map.set(id, []); map.get(id).push(value); };
  const byChange = new Map(changes.map(change => [change.id, change]));

  for (const change of changes) {
    const target = workId(change.target);
    group(target);
    push(changeLog, target, changeEvidence(change, target));
    if (change.type === 'alias') {
      const other = workId(change.value);
      if (other && other !== target && groups.has(other) && !merged.has(target)) merged.set(other, target);
      else if (text(change.value).trim()) {
        if (!aliasNames.has(target)) aliasNames.set(target, new Set());
        aliasNames.get(target).add(text(change.value).trim());
      }
    } else if (change.type === 'unlink') {
      // What is unlinked: a joined work ID, an alias name, or a piece of evidence ("source:line").
      const refs = change.base != null && change.base !== '' ? change.base : change.value;
      for (const raw of Array.isArray(refs) ? refs : [refs]) {
        let ref = refKey(raw);
        const prior = byChange.get(ref);
        if (prior && workId(prior.target) === target && prior.type === 'alias') ref = prior.value;
        const other = workId(ref);
        if (!ref) continue;
        if (merged.get(other) === target) merged.delete(other);
        else if (aliasNames.has(target) && aliasNames.get(target).has(ref)) aliasNames.get(target).delete(ref);
        else {
          if (!unlinked.has(target)) unlinked.set(target, new Set());
          unlinked.get(target).add(ref);
        }
      }
    } else if (change.type === 'correct') {
      push(corrections, target, {
        id: text(change.id), bases: baseList(change.base || target), superseded: Boolean(change.superseded),
        changed: change.baseChanged, missing: change.baseMissing, rival: list(change.conflictWith).length > 0,
        value: text(change.value), evidence: changeEvidence(change, target),
      });
    } else if (change.type === 'observed' && !change.superseded) {
      push(observed, target, changeEvidence(change, target));
    }
  }
  const joined = new Map();
  for (const [other, target] of merged) {
    push(joined, target, other);
    group(target).push(...groups.get(other));
    groups.delete(other);
    for (const map of [corrections, observed, changeLog]) {
      for (const value of map.get(other) || []) push(map, target, value);
    }
  }
  for (const [target, keys] of unlinked) {
    if (!groups.has(target)) continue;
    const kept = [];
    for (const e of groups.get(target)) (keys.has(keyOf(e)) || list(e.alsoIn).some(s => keys.has(keyOf(s))) ? loose : kept).push(e);
    groups.set(target, kept);
  }

  const folderIndexed = new Set(records.filter(e => e.kind === 'index').map(e => folderOf(e.source)));
  const storeConflicts = new Set(warnings.filter(w => w && w.code === 'conflict').map(w => workId(w.target || w.id)));
  const items = [];
  for (const [id, evs] of groups) {
    items.push(buildItem(id, evs, {
      corrections: corrections.get(id) || [], observed: observed.get(id) || [], changes: changeLog.get(id) || [],
      aliases: [...(aliasNames.get(id) || [])], mergedIds: joined.get(id) || [],
      complete, folderIndexed, storeConflicts, warnings,
    }));
  }
  const pick = select(items, loose, { query, nameQuery, pathOnly, activeId: workId(activeId), merged, warnings, includeTerminal, wholeNames });
  // Group loose lines for browsing only. A shared file is not a work identity.
  if (!query && !activeId) for (const [title, evidence] of excerpts) items.push(unconfirmed(title, evidence));
  items.sort((a, b) => text(b.updatedAt).localeCompare(text(a.updatedAt)) || a.id.localeCompare(b.id));
  return { items, selected: pick.selected, candidates: pick.candidates, complete, warnings, asOf: text(snap.asOf) };
}

function unconfirmed(title, evidence) {
  const history = evidence.slice().sort(byDate);
  return {
    id: '', title, status: '', decision: '', result: '', next: '', blocker: '', owner: '',
    conflict: false, unconfirmed: true, history, sources: history.map(({ source, line }) => ({ source, line })),
    aliases: [], files: [...new Set(history.flatMap(e => e.files))], updatedAt: history.at(-1)?.date || '',
  };
}

function buildItem(id, evs, { corrections, observed, changes, aliases, mergedIds, complete, folderIndexed, storeConflicts, warnings }) {
  const sorted = evs.slice().sort(byDate);
  const of = kind => sorted.filter(e => e.kind === kind);
  const docs = of('document');
  const rows = of('index');
  const latest = arr => arr[arr.length - 1];
  const first = arr => arr[0];
  const src = e => ({ source: e.source, line: e.line });
  let conflict = storeConflicts.has(id);
  let rivals = [];

  // Status: the list first (authoritative), then the document header, then status log entries.
  const indexStatus = rows.length ? latest(rows).status : '';
  const docStatus = docs.length ? text(first(docs).status) : '';
  const statusLogs = of('status').filter(e => e.status);
  let status = indexStatus || docStatus || (statusLogs.length ? latest(statusLogs).status : '');
  if (!status && !docs.length && !rows.length && observed.length) status = CHANGED_STATUS;
  if (indexStatus && docStatus && indexStatus !== docStatus.toLowerCase()) {
    conflict = true;
    rivals = [latest(rows), first(docs)];
    warnings.push(warning('status-mismatch', { id, sources: [src(latest(rows)), src(first(docs))], detail: `${indexStatus} / ${docStatus}` }));
  }
  const terminal = TERMINAL_STATUSES.has(status.toLowerCase());

  // Decision: document decision lines and corrections; a correction replaces what its base
  // names (evidence or an earlier correction); the latest remaining one is current. Corrections
  // that replace the same base differently, with nothing later, are a conflict.
  const notes = of('memory').filter(e => e.note);
  const logDecisions = notes.filter(e => e.date && e.note.decision).map(e => ({ ...e, text: e.note.decision, kind: 'decision' }));
  const decisions = of('decision');
  // Explicit replacements have scope within the named task. A summary alone
  // cannot overrule a document or another differing decision.
  const fromNotes = !decisions.length && logDecisions.length > 0;
  if (fromNotes) decisions.push(...logDecisions);
  const replaced = new Set(corrections.flatMap(c => c.bases));
  for (const c of corrections) if (c.superseded) replaced.add(c.id);
  const coversWork = e => corrections.some(c => c.bases.includes(id) && dateKey(e) <= dateKey(c.evidence));
  const heads = [
    ...decisions.filter(e => !replaced.has(keyOf(e)) && !coversWork(e)).map(e => ({ value: e.text, bases: [], evidence: e })),
    ...corrections.filter(c => !replaced.has(c.id)).map(c => ({ value: c.value, bases: c.bases, evidence: c.evidence })),
  ].sort((a, b) => byDate(a.evidence, b.evidence));
  let decision = heads.length ? latest(heads).value : '';
  const byBase = new Map();
  for (const head of heads) for (const base of head.bases) { if (!byBase.has(base)) byBase.set(base, []); byBase.get(base).push(head); }
  for (const [, competing] of byBase) {
    if (new Set(competing.map(r => r.value)).size < 2) continue;
    rivals = competing.map(r => r.evidence);
    conflict = true;
    if (!storeConflicts.has(id)) warnings.push(warning('conflict', { id, sources: rivals.map(src), detail: competing.map(r => `"${r.value}"`).join(' / ') }));
  }
  const active = corrections.filter(c => !replaced.has(c.id));
  const changed = active.some(c => c.changed);
  const missing = active.some(c => c.missing);
  if (changed || missing || active.some(c => c.rival)) {
    conflict = true;
    rivals = [...(changed ? decisions.slice(-1) : []), ...active.map(c => c.evidence)];
  }
  if (!active.length && fromNotes && decisions.length > 1 && !latest(decisions).note.change && new Set(decisions.map(e => e.text)).size > 1) {
    conflict = true;
    rivals = decisions.slice(-2);
  }

  // Logbook against documents: the newest status a logbook entry pairs with this ID, when it is
  // newer than the document's own dated records and disagrees on finished/unfinished.
  // Logbook headings are UTC ("...Z") while document log times carry no zone, so when only one
  // side is zoned the claim must be on a later day to count as newer.
  const claims = of('memory').filter(e => e.status);
  const docDated = sorted.filter(e => e.kind !== 'memory' && e.kind !== 'index' && e.date);
  if (claims.length && status) {
    const claim = latest(claims);
    const docNewest = docDated.length ? latest(docDated) : null;
    const zoned = e => text(e.date).endsWith('Z');
    const newer = !docNewest
      || (zoned(claim) === zoned(docNewest) ? dateKey(claim) >= dateKey(docNewest) : text(claim.date).slice(0, 10) > text(docNewest.date).slice(0, 10));
    if (newer && TERMINAL_STATUSES.has(claim.status) !== terminal) {
      conflict = true;
      rivals = [docNewest || first(docs) || first(rows), claim].filter(Boolean);
      warnings.push(warning('record-mismatch', { id, sources: [src(claim), ...(docs.length ? [src(first(docs))] : rows.length ? [src(latest(rows))] : [])], detail: `${claim.status} / ${status}` }));
    }
  }

  // Duplicates and missing halves of the list/document pair (only once everything was read).
  if (new Set(docs.map(e => e.source)).size > new Set(docs.map(e => e.id)).size) warnings.push(warning('duplicate', { id, sources: docs.map(src) }));
  if (rows.length > new Set(rows.map(e => e.id)).size) warnings.push(warning('duplicate', { id, sources: rows.map(src) }));
  if (complete && rows.length && !docs.length && !mergedIds.length) warnings.push(warning('missing-document', { id, sources: rows.map(src) }));
  if (complete && docs.length && !rows.length && folderIndexed.has(folderOf(first(docs).source))) warnings.push(warning('missing-index', { id, sources: docs.map(src) }));

  const checks = of('verification').filter(e => e.status && !e.stale);
  const failed = checks.filter(e => e.status === 'fail' && dateKey(e) >= dateKey(latest(checks)));
  const result = latest(failed) || latest(checks) || latest(of('result'));
  if (complete && COMPLETION_STATUSES.has(status.toLowerCase()) && status !== 'concluded' && (docs.length || rows.length) && (!checks.length || failed.length)) {
    warnings.push(warning('unverified-done', { id, sources: (docs.length ? docs : rows).map(src) }));
  }

  const history = [...sorted, ...changes].sort(byDate);
  const sources = [];
  const seen = new Set();
  for (const e of history) for (const ref of [e, ...list(e.alsoIn)]) {
    if (ref.source && !seen.has(keyOf(ref))) { seen.add(keyOf(ref)); sources.push(src(ref)); }
  }
  const unique = values => [...new Set(values.filter(Boolean))];
  const titled = docs.find(e => e.title) || rows.find(e => e.title) || sorted.find(e => e.title);
  const next = first(of('next')) || latest(notes.filter(e => e.note.next && (!fromNotes || byDate(e, latest(decisions)) >= 0)));
  const unconfirmed = !active.length && !docs.length && !rows.length && !decisions.length && notes.length > 0;
  if (conflict) decision = '';
  const facts = [conflict ? null : latest(heads)?.evidence, ...rivals, next, result, latest(of('blocker')), latest(observed), unconfirmed && latest(notes)];
  const relevant = new Map(facts.filter(Boolean).map(e => [keyOf(e), src(e)]));

  return {
    id,
    title: titled ? titled.title : '',
    status,
    decision,
    result: result?.text || '',
    next: terminal ? '' : next?.note?.next || next?.text || '',
    blocker: terminal ? '' : text((latest(of('blocker')) || {}).text),
    owner: text((latest(of('owner')) || {}).text),
    conflict,
    rivals,
    missing,
    unconfirmed,
    recordedDecision: fromNotes && !active.length && !conflict,
    relevant: relevant.size ? [...relevant.values()] : sources.slice(0, 1),
    noteDecisions: fromNotes ? logDecisions : [],
    history,
    sources,
    aliases: unique([...docs.flatMap(e => e.aliases), ...aliases, ...mergedIds]),
    files: unique([...sorted.flatMap(e => e.files), ...observed.flatMap(e => e.files)]),
    updatedAt: latest(history)?.date || '',
  };
}

// ---------------------------------------------------------------------------
// Explicit references and continuations precede title and alias matches.
// ---------------------------------------------------------------------------
function isContinuation(query) {
  const words = text(query).trim().replace(/[.!?]+$/g, '').trim();
  return !words || /^(?:(?:please\s+)?(?:continue|resume|keep going|go on|proceed|what(?:'s| is) (?:left|next)(?: there)?)(?:\s+please)?|(?:그거|그 작업|아까 하던 거|이어서|계속|다음|남은 일|어디까지 했어)(?:\s*(?:계속|진행|해|할까|하자|해줘|줘|해 줘|해 주세요|보여줘|알려줘|뭐야|하던 거))*)$/i.test(words);
}

function select(items, loose, { query, nameQuery = query, pathOnly = false, activeId, merged, warnings, includeTerminal, wholeNames = false }) {
  const byId = new Map(items.map(item => [item.id, item]));
  const resolve = id => byId.get(id) || byId.get(merged.get(id)) || null;
  const active = activeId ? resolve(activeId) : null;

  // wholeNames: getProgress has already taken the paths out of the query.
  const raw = text(query).trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const exact = wholeNames ? null : resolve(workId(raw));
  if (exact) return { selected: exact, candidates: [exact] };
  // Names are read on the prompt as given, paths included ("Fix I129/v2"); an ID left in a path is out.
  const unnamed = withoutHeldNames(text(nameQuery), items.map(item => ({
    id: item.id, finished: isFinished(item), names: [...item.history.filter(givesTitle).map(e => e.title), ...item.aliases],
  })));
  const ids = idsIn(wholeNames ? withoutPaths(unnamed) : unnamed);
  const named = [...new Set(ids.map(resolve).filter(Boolean))];
  if (ids.length) return { selected: named.length === 1 && ids.every(resolve) ? named[0] : null, candidates: named };
  // A prompt that is only a path is not a continuation (its words were taken out).
  if (!pathOnly && isContinuation(raw)) return { selected: active, candidates: [] };
  const bareGiven = bareName(nameQuery);
  const compactGiven = compactText(nameQuery);
  const holds = name => {
    // A cheap containment test first; only the few names it keeps get the word check.
    const letters = bareName(name);
    return Boolean(letters) && bareGiven.includes(letters) && namePattern(name).test(text(nameQuery));
  };
  // A title that only a logbook line gave ("2026-01-13_check") was never chosen as a name: one
  // word of it is ordinary speech, so it names the item only with two words or more.
  const isName = item => (item.title.match(/[\p{L}\p{N}]+/gu) || []).length > 1 || titledByDocument(item);
  const heldNames = item => [...(isName(item) ? [item.title] : []), ...item.aliases].filter(holds);
  // In the CLI a text that is a whole name, or holds one with an ID or a file name in it, calls that
  // work; only then come the files the text names.
  const byName = wholeNames || idsIn(raw).length > 0
    || items.some(item => heldNames(item).some(name => bareName(name) === bareGiven || name.match(FILE_TOKEN)));
  const paths = byName ? [] : raw.match(FILE_TOKEN) || [];
  if (paths.length) {
    const matches = items.filter(item => item.files.some(file => paths.some(p => file === p || (!p.includes('/') && path.posix.basename(file) === p))));
    return { selected: matches.length === 1 ? matches[0] : null, candidates: matches };
  }

  // byName: the item one of whose names (the title or one alias, spacing ignored) the query
  // holds whole; the longest such name wins, between two that differ only in marks ("/status
  // check", "status check") the one written in the query, and a tie selects nothing. Ranking
  // below only gives candidates then.
  const whole = compactText(query);
  if (byName) {
    const written = name => (compactGiven.includes(compactText(name)) ? compactText(name).length : 0);
    // The longest name wins among all items, so naming a finished item never selects a shorter
    // open one; a finished winner stays a candidate unless finished items were asked for.
    const fits = items.flatMap(item => heldNames(item).map(name => ({ item, name, length: bareName(name).length, written: written(name) })))
      .sort((a, b) => b.length - a.length || b.written - a.written);
    const best = fits.filter(fit => fit.length === fits[0].length && fit.written === fits[0].written);
    const winners = [...new Set(best.map(fit => fit.item))];
    if (winners.length === 1 && (includeTerminal || !isFinished(winners[0]))) return { selected: winners[0], candidates: winners };
    // An ID in a finished work's name may still be what the text is about: both are candidates.
    if (winners.length === 1) return { selected: null, candidates: [...new Set([...winners, ...idsIn(best[0].name).map(resolve).filter(Boolean)])] };
    // On the hook path a tie selects nothing; the CLI goes on to the ranking, which knows the open one.
    if (winners.length > 1 && wholeNames) return { selected: null, candidates: winners };
  }

  const stems = queryStems(query).map(compactText);
  if (!stems.length) return { selected: null, candidates: [] };

  // titleHits: query words found in the item's title or aliases (any spacing). coverage: the
  // share of the name's own words the query holds, so "A B" picks the item named "A B" over
  // "C A B D", while "A" alone leaves "A B" and "A E" as separate candidates.
  const scored = items.map(item => {
    const names = [item.title, ...item.aliases].filter(Boolean);
    const compactNames = names.map(compactText);
    const titleHits = stems.filter(stem => compactNames.some(name => name.includes(stem))).length;
    const nameStems = [...new Set(names.flatMap(queryStems).map(compactText))];
    const coverage = nameStems.length ? nameStems.filter(stem => whole.includes(stem)).length / nameStems.length : 0;
    return { item, titleHits, coverage: titleHits ? coverage : 0 };
  }).filter(s => s.titleHits);
  scored.sort((a, b) => b.titleHits - a.titleHits || b.coverage - a.coverage
    || text(b.item.updatedAt).localeCompare(text(a.item.updatedAt)) || a.item.id.localeCompare(b.item.id));

  const best = scored.length ? scored[0] : null;
  const top = best && best.titleHits ? scored.filter(s => s.titleHits === best.titleHits && s.coverage === best.coverage).map(s => s.item) : [];
  let selected = null;
  // Keep historical matches as candidates. A weaker match must not become
  // the current task just because the best match is already finished.
  const eligible = includeTerminal ? top : top.filter(item => !TERMINAL_STATUSES.has(item.status.toLowerCase()));
  // wholeNames: a partial match never selects, not even the held item.
  if (eligible.length === 1 && !wholeNames) selected = eligible[0];
  else if (!wholeNames && active && eligible.includes(active)) selected = active;
  if (top.length) return { selected, candidates: top };
  const candidates = [];

  // Logbook lines that name no work: the raw records, newest last, as one unlinked candidate.
  const hits = loose.map(e => {
    const body = compactText(e.text);
    return { e, n: stems.filter(stem => body.includes(stem)).length };
  }).filter(h => h.n);
  const most = hits.reduce((max, h) => Math.max(max, h.n), 0);
  const matched = hits.filter(h => h.n === most).map(h => h.e).sort(byDate);
  if (matched.length) {
    const candidate = unconfirmed(queryStems(query).join(' '), matched);
    candidates.push(candidate);
    warnings.push(warning('unlinked-records', { sources: candidate.sources }));
  }
  return { selected, candidates };
}

module.exports = { getProgress, assembleProgress, readSnapshot, isContinuation, CHANGED_STATUS };
