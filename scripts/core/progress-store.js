'use strict';

// D222_T002: the progress store under <project>/.crabshell/progress/.
//
// Two files with different lifetimes:
//   index.json     derived cache of the evidence records read from the project's own
//                  documents and logbooks (core/progress-sources.js). It can always be
//                  rebuilt from the originals, so a corrupt one is simply rebuilt; one
//                  written by a newer format is never overwritten.
//   changes.jsonl  the only original data this store owns: corrections, aliases, unlinks
//                  and observed file changes, one JSON record per line, append-only. It is
//                  never rewritten or regenerated; a torn or newer-format line is left
//                  byte-for-byte as it is and reported.
//
// snapshot() reads both; persist=false (the default) writes nothing at all: no folder,
// no lock, no corrupt-copy. fast=true never reads a source file, only the cached index
// and the source listing, and reports what it did not read. Nothing here touches the
// memory index, session deltas, delta jobs or the logbook (D222 plan step 2).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getStorageRoot } = require('../utils');
const { createStateLock } = require('./state-lock');
const { memoryCopyKey } = require('./progress-sources');

const PROGRESS_DIR = 'progress';
const INDEX_FILE = 'index.json';
const CHANGES_FILE = 'changes.jsonl';
// Format numbers of what this code writes; a larger number on disk means a newer Crabshell.
const INDEX_FORMAT = 1;
const CHANGE_FORMAT = 1;
const CHANGE_TYPES = Object.freeze(['correct', 'alias', 'unlink', 'observed']);
// Windows rename can fail while another process or a virus scanner holds the target open.
const PUBLISH_ATTEMPTS = 4;

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const digest = text => crypto.createHash('sha256').update(String(text)).digest('hex');
const withoutBom = text => (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
const toList = v => (Array.isArray(v) ? v : (v === undefined || v === null || v === '' ? [] : [v])).map(String);
const str = v => (v === undefined || v === null ? '' : String(v));

function progressPaths(projectDir) {
  if (!projectDir || typeof projectDir !== 'string') throw new TypeError('progress-store: projectDir is required');
  const dir = path.join(getStorageRoot(projectDir), PROGRESS_DIR);
  return { dir, index: path.join(dir, INDEX_FILE), changes: path.join(dir, CHANGES_FILE) };
}

// ---------- reading (never writes) ----------

function loadIndex(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    return { status: e && e.code === 'ENOENT' ? 'missing' : 'unreadable', error: e && e.code };
  }
  let value;
  try { value = JSON.parse(withoutBom(raw)); } catch (_) { return { status: 'corrupt' }; }
  if (!isPlainObject(value) || typeof value.format !== 'number') return { status: 'corrupt' };
  if (value.format > INDEX_FORMAT) return { status: 'newer', format: value.format };
  if (value.format !== INDEX_FORMAT || !isPlainObject(value.entries)) return { status: 'corrupt' };
  return { status: 'ok', value };
}

// Every line of changes.jsonl. Known records come back deduplicated by id and key (first
// one wins); torn and newer-format lines are counted, kept on disk, and their keys still
// block a duplicate append.
function loadChanges(file) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (!e || e.code !== 'ENOENT') return { changes: [], unread: [{ line: 0, reason: 'unreadable', error: e && e.code }], keys: new Map(), ids: new Set(), raw: '' };
  }
  raw = withoutBom(raw);
  const changes = [];
  const unread = [];
  const keys = new Map();
  const ids = new Set();
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].replace(/\r$/, '');
    if (!text.trim()) continue;
    let rec;
    try { rec = JSON.parse(text); } catch (_) { unread.push({ line: i + 1, reason: 'torn' }); continue; }
    if (!isPlainObject(rec) || typeof rec.id !== 'string' || !rec.id) { unread.push({ line: i + 1, reason: 'torn' }); continue; }
    if (typeof rec.format === 'number' && rec.format > CHANGE_FORMAT) {
      unread.push({ line: i + 1, reason: 'newer', format: rec.format });
      ids.add(rec.id);
      if (rec.key) keys.set(String(rec.key), null);
      continue;
    }
    if (ids.has(rec.id) || (rec.key && keys.has(String(rec.key)))) continue;
    ids.add(rec.id);
    const change = publicChange(rec);
    if (change.key) keys.set(change.key, change);
    changes.push(change);
  }
  return { changes, unread, keys, ids, raw };
}

function publicChange(rec) {
  const out = {
    id: str(rec.id), type: str(rec.type), target: str(rec.target),
    value: rec.value === undefined ? '' : rec.value,
    base: Array.isArray(rec.base) ? rec.base.map(String) : str(rec.base),
    source: str(rec.source), date: str(rec.date), key: str(rec.key),
  };
  if (rec.baseRef !== undefined) out.baseRef = rec.baseRef;
  return out;
}

// The interface record shape of progress-sources.readSource, with defaults filled in.
function normalizeRecord(rec, sourcePath) {
  const r = isPlainObject(rec) ? rec : {};
  return {
    id: str(r.id), title: str(r.title), kind: str(r.kind), text: str(r.text),
    source: str(r.source) || sourcePath, line: Number.isFinite(r.line) ? r.line : 0,
    date: str(r.date), status: str(r.status), parent: str(r.parent),
    aliases: Array.isArray(r.aliases) ? r.aliases.map(String) : [],
    files: Array.isArray(r.files) ? r.files.map(String) : [],
    ...(r.note ? { note: r.note } : {}),
    ...(r.marker ? { marker: r.marker } : {}),
  };
}

function defaultSources() {
  let file;
  try { file = require.resolve('./progress-sources'); } catch (e) { return { mod: null, error: 'module not installed' }; }
  try {
    const mod = require(file);
    const readerId = mod.READER_VERSION ? `v:${mod.READER_VERSION}` : `sha:${digest(fs.readFileSync(file)).slice(0, 16)}`;
    return { mod, readerId };
  } catch (e) { return { mod: null, error: e && e.message ? e.message : String(e) }; }
}

// ---------- the store ----------

// sources: { listSources, readSource } (tests inject fakes); readerId: changes whenever the
// way sources are parsed changes, so cached records from an older reader are read again.
// lock: a withStateLock-shaped function; by default a fresh one per write, so a long-lived
// caller (the board CLI) does not use up state-lock's per-process waiting budget.
function createStore({ sources = null, readerId = '', lock: injectedLock = null, now = () => new Date() } = {}) {
  const lock = (file, action) => (injectedLock || createStateLock())(file, action);
  function getSources() {
    if (sources) return { mod: sources, readerId: readerId || 'injected' };
    return defaultSources();
  }

  function snapshot(projectDir, { persist = false, fast = false } = {}) {
    const paths = progressPaths(projectDir);
    const warnings = [];
    const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });

    const idx = loadIndex(paths.index);
    const cached = idx.status === 'ok' ? idx.value.entries : {};
    if (idx.status === 'newer') {
      warn('index-newer', `진행 색인이 더 새 버전의 Crabshell 형식(${idx.format})이라 읽지 않았고 덮어쓰지 않습니다.`, { file: paths.index });
    }

    const src = getSources();
    let listing = null;
    if (!src.mod) {
      warn('reader-missing', `기록을 읽는 모듈을 불러오지 못해 저장된 색인만 보여 줍니다 (${src.error}).`);
    } else {
      try {
        const list = src.mod.listSources(projectDir);
        listing = (Array.isArray(list) ? list : []).filter(s => s && s.path)
          .map(s => ({ path: String(s.path), size: Number(s.size) || 0, mtimeMs: Number(s.mtimeMs) || 0 }))
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      } catch (e) {
        warn('list-failed', `기록 목록을 읽지 못해 저장된 색인만 보여 줍니다 (${e && e.message ? e.message : e}).`);
      }
    }

    const entries = {};
    const stale = [];
    const unread = [];
    const failed = [];
    let read = 0;
    let reused = 0;
    let removed = 0;
    if (listing) {
      const listed = new Set(listing.map(s => s.path));
      for (const p of Object.keys(cached)) if (!listed.has(p)) removed++;
      for (const s of listing) {
        const c = cached[s.path];
        const current = c && c.size === s.size && c.mtimeMs === s.mtimeMs && c.reader === src.readerId && Array.isArray(c.records);
        if (current) { entries[s.path] = c; reused++; continue; }
        if (fast) {
          if (c && Array.isArray(c.records)) { entries[s.path] = { ...c, stale: true }; stale.push(s.path); }
          else unread.push(s.path);
          continue;
        }
        try {
          const recs = src.mod.readSource(projectDir, s);
          entries[s.path] = {
            size: s.size, mtimeMs: s.mtimeMs, reader: src.readerId,
            records: (Array.isArray(recs) ? recs : []).map(r => normalizeRecord(r, s.path)),
          };
          read++;
        } catch (e) {
          failed.push(s.path);
          if (c && Array.isArray(c.records)) { entries[s.path] = { ...c, stale: true }; stale.push(s.path); }
          else unread.push(s.path);
        }
      }
    } else {
      for (const [p, c] of Object.entries(cached)) {
        if (Array.isArray(c.records)) { entries[p] = { ...c, stale: true }; stale.push(p); }
      }
    }

    if (stale.length) warn('stale', `예전에 읽은 내용으로 보여 주는 원문이 ${stale.length}개 있습니다. 그 뒤 바뀐 부분은 아직 반영되지 않았습니다.`, { sources: stale });
    if (unread.length) warn('unread', `아직 읽지 않은 기록이 있습니다: 원문 ${unread.length}개를 이번 조회에서 읽지 않았습니다.`, { sources: unread });
    if (!listing && !Object.keys(cached).length) warn('unread', '아직 읽지 않은 기록이 있습니다: 저장된 색인이 없고 원문 목록도 읽지 못했습니다.', { sources: [] });
    if (failed.length) warn('read-failed', `원문 ${failed.length}개를 읽지 못했습니다.`, { sources: failed });

    // Records, one per piece of evidence even when a rotation copied it into an archive.
    const records = [];
    const seen = new Map();
    for (const p of Object.keys(entries).sort()) {
      const entry = entries[p];
      const occurrences = new Map();
      for (const raw of entry.records) {
        const r = normalizeRecord(raw, p);
        if (entry.stale) r.stale = true;
        const key = memoryCopyKey(r);
        if (!key) { records.push(r); continue; }
        // Match the nth occurrence in another file, never a second line in the same note.
        const position = occurrences.get(key) || 0;
        occurrences.set(key, position + 1);
        const identity = `${position}\0${key}`;
        const first = seen.get(identity);
        if (first) {
          const [main, copy] = first.stale && !r.stale ? [r, first] : [first, r];
          const alsoIn = [...(first.alsoIn || []), { source: copy.source, line: copy.line, ...(copy.stale ? { stale: true } : {}) }];
          if (main !== first) { delete first.stale; Object.assign(first, r); }
          first.alsoIn = alsoIn;
          continue;
        }
        seen.set(identity, r);
        records.push(r);
      }
    }

    const loaded = loadChanges(paths.changes);
    const complete = Boolean(listing) && !stale.length && !unread.length && !failed.length && !loaded.unread.length;
    if (loaded.unread.length) {
      const newer = loaded.unread.filter(u => u.reason === 'newer').length;
      const torn = loaded.unread.length - newer;
      warn('changes-unread', `읽지 못한 정정 기록 ${loaded.unread.length}줄이 있습니다 (새 형식 ${newer}줄, 손상 ${torn}줄). 파일은 그대로 두었습니다.`, { lines: loaded.unread });
    }
    const changes = evaluateChanges(loaded.changes, records, complete, warn);

    if (persist && listing && idx.status !== 'newer' && (read > 0 || removed > 0 || idx.status !== 'ok')
      && (Object.keys(entries).length > 0 || idx.status === 'ok')) {
      try {
        publishIndex(projectDir, paths, entries, idx.status === 'ok' ? idx.value.generation : null, src.readerId, now());
      } catch (e) {
        warn('save-failed', `저장하지 못했습니다: 진행 색인을 저장하지 못해 다음 조회에서 원문을 다시 읽습니다 (${e && e.message ? e.message : e}).`);
      }
    }

    let asOf = '';
    if (complete) asOf = now().toISOString();
    else if (idx.status === 'ok' && idx.value.builtAt) asOf = String(idx.value.builtAt);

    return {
      records, changes, complete, warnings, asOf,
      coverage: { total: listing ? listing.length : 0, reused, read, stale, unread, failed },
    };
  }

  // Under the index lock: re-read the index another session may have published meanwhile,
  // keep for each source whichever entry still matches the file on disk, write a temp file,
  // parse it back, and rename it over the old one. Any failure leaves the old index as it was.
  function publishIndex(projectDir, paths, entries, loadedGeneration, reader, at) {
    fs.mkdirSync(paths.dir, { recursive: true });
    lock(paths.index, () => {
      const disk = loadIndex(paths.index);
      if (disk.status === 'newer') throw new Error(`a newer Crabshell wrote the index (format ${disk.format})`);
      const final = {};
      const theirs = disk.status === 'ok' ? disk.value.entries : {};
      const raced = disk.status === 'ok' && disk.value.generation !== loadedGeneration;
      const statOf = p => { try { return fs.statSync(path.join(projectDir, p)); } catch (_) { return null; } };
      const matches = (e, st) => Boolean(e && st && e.size === st.size && e.mtimeMs === st.mtimeMs && e.reader === reader && Array.isArray(e.records));
      for (const [p, ours] of Object.entries(entries)) {
        let pick = ours.stale ? null : ours;
        if (raced || ours.stale) {
          const st = statOf(p);
          if (!matches(pick, st) && matches(theirs[p], st)) pick = theirs[p];
          if (!pick && ours.stale) { const { stale, ...rest } = ours; pick = rest; }
        }
        if (pick) final[p] = pick;
      }
      // A source another session read after our listing was taken: keep it while it still matches the file.
      if (raced) {
        for (const [p, other] of Object.entries(theirs)) {
          if (!final[p] && matches(other, statOf(p))) final[p] = other;
        }
      }
      const generation = (disk.status === 'ok' && Number.isFinite(disk.value.generation) ? disk.value.generation : 0) + 1;
      const value = { format: INDEX_FORMAT, generation, builtAt: at.toISOString(), reader, entries: final };
      const text = JSON.stringify(value);

      // Temps left by an interrupted publish: only the lock holder writes them, so any found now is orphaned.
      try {
        for (const name of fs.readdirSync(paths.dir)) {
          if (name.startsWith(INDEX_FILE + '.') && name.endsWith('.tmp')) { try { fs.unlinkSync(path.join(paths.dir, name)); } catch (_) {} }
        }
      } catch (_) {}

      const temp = `${paths.index}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      let lastError = null;
      for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt++) {
        try {
          fs.writeFileSync(temp, text, 'utf8');
          const back = JSON.parse(fs.readFileSync(temp, 'utf8'));
          if (back.format !== INDEX_FORMAT || back.generation !== generation) throw new Error('temp index did not read back');
          fs.renameSync(temp, paths.index);
          return;
        } catch (e) {
          lastError = e;
          try { fs.unlinkSync(temp); } catch (_) {}
          try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * (attempt + 1)); } catch (_) {}
        }
      }
      throw lastError || new Error('index publish failed');
    });
  }

  // Appends one change record. A retry with the same key returns the record already stored
  // instead of writing a second one. Without a key the content is the key, date included, so
  // a keyless retry dedupes only when it passes the same date: callers that retry pass a key.
  function appendChange(projectDir, change = {}) {
    const paths = progressPaths(projectDir);
    const type = str(change.type);
    const target = str(change.target).trim();
    if (!CHANGE_TYPES.includes(type)) throw new TypeError(`progress-store: change type must be one of ${CHANGE_TYPES.join(', ')}`);
    if (!target) throw new TypeError('progress-store: change target is required');
    const base = Array.isArray(change.base) ? change.base.map(String).filter(Boolean) : str(change.base) || (type === 'correct' ? target : '');
    const value = change.value === undefined ? '' : change.value;
    const source = str(change.source);
    const date = str(change.date) || now().toISOString();
    const key = str(change.key) || `auto:${digest(JSON.stringify([type, target, value, base, source, date]))}`;

    // A correction can be the very first write in the project. Capture what it
    // replaces before taking the append lock, even if there is no saved index.
    const originals = type === 'correct' ? evidenceByKey(snapshot(projectDir).records) : null;
    fs.mkdirSync(paths.dir, { recursive: true });
    return lock(paths.changes, () => {
      const loaded = loadChanges(paths.changes);
      // Without the existing records there is no duplicate or id check: refuse rather than append blind.
      const blocked = loaded.unread.find(u => u.reason === 'unreadable');
      if (blocked) throw new Error(`progress-store: cannot read the change file (${blocked.error || 'unknown error'}); nothing was stored`);
      if (loaded.keys.has(key)) {
        const existing = loaded.keys.get(key);
        if (existing) return existing;
        throw new Error('progress-store: a newer Crabshell already stored a change with this key');
      }
      let id = `chg-${digest(key).slice(0, 16)}`;
      for (let n = 2; loaded.ids.has(id); n++) id = `chg-${digest(`${key}\0${n}`).slice(0, 16)}`;
      const baseRef = originals && locateBase(originals, toList(base), loaded);
      const rec = { format: CHANGE_FORMAT, id, type, target, value, base, source, date, key };
      if (baseRef) rec.baseRef = baseRef;
      const line = JSON.stringify(rec) + '\n';
      // A line torn by an interrupted append stays as it is; the new record starts on its own line.
      const prefix = loaded.raw && !loaded.raw.endsWith('\n') ? '\n' : '';
      const fd = fs.openSync(paths.changes, 'a');
      try {
        fs.writeSync(fd, prefix + line);
        try { fs.fsyncSync(fd); } catch (_) {}
      } finally { fs.closeSync(fd); }
      return publicChange(rec);
    });
  }

  return { snapshot, appendChange };
}

// A work ID refers to its latest decision. Also accept physical lines, rotation
// copies and change IDs. Ignore a summary when a document states the decision.
function evidenceByKey(records) {
  const refs = new Map();
  const rank = r => r.kind === 'decision' ? 4 : r.note?.decision ? 3 : r.kind === 'document' ? 2 : r.kind === 'index' ? 0 : 1;
  for (const record of records) {
    const id = record.id || (record.note?.topic && `note:${record.note.topic}`);
    for (const r of [record, ...(record.alsoIn || [])]) refs.set(`${r.source}:${r.line}`, record);
    if (!id) continue;
    const prior = refs.get(id);
    if (!prior || rank(record) > rank(prior) || (rank(record) === rank(prior) && record.date >= prior.date)) refs.set(id, record);
  }
  return refs;
}

function locateBase(originals, bases, loaded) {
  if (!bases.length) return null;
  const refs = [];
  for (const b of bases) {
    if (loaded.ids.has(b)) { refs.push({ base: b, change: b }); continue; }
    const r = originals.get(b.replace(/#L?(\d+)$/, ':$1'));
    refs.push(r ? { base: b, source: r.source, line: r.line, title: r.title, kind: r.kind, digest: digest(r.text) } : { base: b, unresolved: true });
  }
  return refs.length === 1 ? refs[0] : refs;
}

// Marks on each change (added fields; the stored record is unchanged):
//   superseded     id of a later change whose base names this one, else ''
//   baseMissing    a base names no record in a complete snapshot (the original is gone)
//   baseChanged    the base record's text differs from when the change was made
//   conflictWith   other active corrections that replaced the same evidence differently
function evaluateChanges(changes, records, complete, warn) {
  if (!changes.length) return [];
  const recordById = changes.some(c => c.type === 'correct') ? evidenceByKey(records) : new Map();
  const changeById = new Map(changes.map(c => [c.id, c]));
  const supersededBy = new Map();
  for (const c of changes) for (const b of toList(c.base)) {
    const prev = changeById.get(b);
    if (prev && prev.target === c.target && b !== c.id && (prev.type === c.type || c.type === 'unlink')) supersededBy.set(b, c.id);
  }

  const out = changes.map(c => {
    const o = { ...c, superseded: supersededBy.get(c.id) || '', baseMissing: false, baseChanged: false, conflictWith: [] };
    if (c.type !== 'correct' || o.superseded) return o;
    const refs = Array.isArray(c.baseRef) ? c.baseRef : (c.baseRef ? [c.baseRef] : []);
    for (const b of toList(c.base)) {
      if (changeById.has(b)) continue;
      const rec = recordById.get(b.replace(/#L?(\d+)$/, ':$1'));
      const ref = refs.find(x => x && x.base === b);
      if (rec) {
        if (ref && ref.digest && ref.digest !== digest(rec.text)) {
          if (ref.kind && ref.kind !== rec.kind && !recordById.has(`${ref.source}:${ref.line}`)) o.baseMissing = complete;
          else if (rec.text !== c.value) o.baseChanged = true;
        }
      } else if (changes.some(other => other.type === 'observed' && other.target === b)) {
        continue;
      } else if (complete) {
        o.baseMissing = true;
      }
    }
    return o;
  });

  // Root evidence of a correction: follow bases through earlier changes.
  const rootsOf = (c, guard = new Set()) => {
    const roots = [];
    for (const b of toList(c.base)) {
      const prev = changeById.get(b);
      if (prev && !guard.has(b)) { guard.add(b); roots.push(...rootsOf(prev, guard)); }
      else if (!prev) {
        const rec = recordById.get(b.replace(/#L?(\d+)$/, ':$1'));
        roots.push(rec && rec.id && recordById.get(rec.id) === rec ? rec.id : rec ? `${rec.source}:${rec.line}` : b);
      }
    }
    return roots;
  };
  const groups = new Map();
  for (const o of out) {
    if (o.type !== 'correct' || o.superseded) continue;
    for (const root of new Set(rootsOf(o))) {
      const k = `${o.target}\0${root}`;
      if (!groups.has(k)) groups.set(k, { target: o.target, base: root, items: [] });
      groups.get(k).items.push(o);
    }
  }
  for (const g of groups.values()) {
    const values = new Set(g.items.map(o => JSON.stringify(o.value)));
    if (values.size < 2) continue;
    const ids = g.items.map(o => o.id);
    for (const o of g.items) for (const id of ids) if (id !== o.id && !o.conflictWith.includes(id)) o.conflictWith.push(id);
    warn('conflict', `기록이 서로 다릅니다: ${g.target}의 같은 근거(${g.base})를 정정 ${ids.length}건이 서로 다르게 바꿨습니다. 어느 쪽을 쓸지 정해야 합니다.`, { target: g.target, base: g.base, ids });
  }

  for (const o of out) {
    if (o.baseMissing) {
      const refs = Array.isArray(o.baseRef) ? o.baseRef : (o.baseRef ? [o.baseRef] : []);
      const where = refs.filter(r => r && r.source).map(r => `${r.source}:${r.line}`).join(', ');
      warn('source-missing', `원문을 찾을 수 없습니다: ${o.target}의 정정 내용은 남아 있지만 원래 근거(${where || toList(o.base).join(', ')})는 확인되지 않았습니다.`, { target: o.target, id: o.id, base: o.base, baseRef: o.baseRef || null });
    }
    if (o.baseChanged) {
      warn('source-changed', `${o.target}을 정정한 뒤 원래 근거의 내용이 바뀌었습니다. 정정이 아직 맞는지 확인해야 합니다.`, { target: o.target, id: o.id, base: o.base });
    }
  }
  return out;
}

const defaultStore = createStore();

module.exports = {
  snapshot: defaultStore.snapshot,
  appendChange: defaultStore.appendChange,
  createStore,
  progressPaths,
  loadChanges,
  PROGRESS_DIR,
  INDEX_FILE,
  CHANGES_FILE,
  INDEX_FORMAT,
  CHANGE_FORMAT,
  CHANGE_TYPES,
};
