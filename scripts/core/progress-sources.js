'use strict';

// D222 T001: a project's Crabshell records read as evidence for the progress board and the
// per-work resume. Read-only: nothing here writes, moves or migrates a file.
//
// listSources(projectDir) -> [{ path, size, mtimeMs }]
//   Every input file: the documents and INDEX.md of each document folder (core/doc-types,
//   current D/T/H/I/K and the existing P/W), the current logbook and its archives (current and
//   legacy names). path is project-relative with forward slashes. The progress index and the
//   correction records are not inputs: only the folders above are listed.
// readSource(projectDir, source) -> [evidence]
//   One file's evidence, each { id, title, kind, text, source, line, date, status, parent,
//   aliases, files }. id is the work the evidence is about ('' when the text names none: a
//   free-form logbook line is a search candidate, never a linked fact). line is 1-based; date
//   is ISO ("YYYY-MM-DD", "YYYY-MM-DDTHH:MM", "...Z" when the record says UTC) or ''. Throws
//   when the file cannot be read, so the caller can say what it did not read.
//
// kinds: index (an INDEX.md row: link and work status), document (the header), decision,
//   superseded (struck-through text: an earlier value the document replaced), result,
//   verification (a check line with a verdict: status pass or fail), note (a line in a check
//   section with no verdict: a placeholder, "left" or "not checked" is never a passed check),
//   next (an open acceptance criterion or a labelled next action), criterion (a checked
//   criterion), blocker, owner, status (a "Status change" log entry; status is the new value),
//   release (a dated log entry that says a version was released, not one that plans it), log
//   (other log entries), memory (one logbook line; title is the note title the line sits under,
//   date the nearest timestamp heading above it; status is a status word the line pairs with
//   the ID, if any).
// READER_VERSION changes whenever what readSource returns for the same file changes, so the
// progress index (core/progress-store) reads every cached source again.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, MEMORY_DIR } = require('../constants');
const { DOC_TYPES, TERMINAL_STATUSES, ACTIVE_TICKET_STATUSES } = require('./doc-types');
const { splitIndexRow, cellId, leadingId } = require('./index-rows');
const { idsIn, parseFrontmatter, documentBody } = require('../search-docs');
const { listMemoryFiles } = require('../search');

const INDEX_NAME = 'INDEX.md';
const READER_VERSION = 5;

// Section headings and line labels of the Crabshell document templates (English and the
// Korean wording documents use), mapped to evidence kinds.
const SECTION_KINDS = [
  [/verification results?|closing check|^check$|검증 결과|확인 결과/i, 'verification'],
  [/execution results?|^results?$|^conclusions?$|결론|실행 결과/i, 'result'],
  [/acceptance criteria|완료 조건|수락 기준/i, 'criteria'],
  [/^decisions?$|결정/i, 'decision'],
  [/^blockers?$|막힌|막힘/i, 'blocker'],
  [/^next( actions?| steps?)?$|다음 행동|다음 할 일/i, 'next'],
];
const LABEL_KINDS = [
  [/^(decision|user confirmation|결정|확정|사용자 확인)/i, 'decision'],
  [/^(blocker|blocked|막힌 이유|막힘)/i, 'blocker'],
  [/^(next|다음 행동|다음 확인|다음 할 일)/i, 'next'],
  [/^(result|결과)/i, 'result'],
  [/^(owner|담당|결정할 사람)/i, 'owner'],
];
// A check line's verdict. A line that says it was not checked has none, whatever else it says.
const NO_VERDICT = /not (?:yet )?(?:checked|verified|run|tried|passed)|unverified|untested|미확인|미검증|확인 ?안 ?(?:됨|했)|확인하지 못|검증하지 못|\b(?:tbd|placeholder|pending|left:)\b/i;
const VERDICTS = [
  [/\bfail(?:ed|s|ure)?\b|실패|안 ?됨|(?:→|->|:)\s*broken\b/i, 'fail'],
  [/(?:→|->|:|^)\s*(?:pass(?:ed|es)?\b|ok\b|works\b|통과|확인됨|정상)|\bpass(?:ed)?\s*\.?\s*$|통과\s*\.?\s*$/i, 'pass'],
];
// A log entry title that reports a release already made; planned ones are not releases.
const RELEASED = /^(?:released|deployed|shipped|published)\b|\b(?:released|deployed|shipped)\s+v?\d|배포(?:했|함|됨|완료)|출시(?:했|함|됨)/i;
const PLANNED = /\b(?:plan(?:ned|s)?|will|to be|upcoming|next|not|never|pending|failed)\b|예정|계획|준비|실패|\?/i;
const LOG_KINDS = [
  [text => RELEASED.test(text) && !PLANNED.test(text), 'release'],
  [/status\s*change/i, 'status'],
  [/decision|결정|conclusion|결론|confirm|승인/i, 'decision'],
  [/block|막힘|막혔/i, 'blocker'],
  [/verif|검증/i, 'verification'],
];
// Status words a logbook line may pair with a document ID ("D101_T002 verified").
const STATUS_WORDS = [...new Set([...TERMINAL_STATUSES, ...ACTIVE_TICKET_STATUSES, 'open', 'draft', 'approved'])];

const toSlash = value => String(value).split(path.sep).join('/');

function evidence(fields) {
  return { id: '', title: '', kind: '', text: '', source: '', line: 0, date: '', status: '', parent: '', aliases: [], files: [], ...fields };
}

// "2026-12-12 00:38", "2026-12-11_1758", "2026-12-12T00:38" -> "2026-12-12T00:38"; a date alone
// stays a date; '' when the text holds none.
function isoDate(text) {
  const match = String(text || '').match(/(\d{4})-(\d{2})-(\d{2})(?:[ T_](\d{2}):?(\d{2}))?/);
  if (!match) return '';
  return match[4] ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}` : `${match[1]}-${match[2]}-${match[3]}`;
}

// Logbook session headings ("## 2026-12-11_1758 (local 12-11_0958)") give UTC first.
function memoryHeadingDate(text) {
  const date = isoDate(text);
  return /^\s*\d{4}-\d{2}-\d{2}_\d{4}\b/.test(text) && date.includes('T') ? `${date}Z` : date;
}

// Markdown cell or line as plain text: [[target|alias]] -> alias, [[target]] -> target,
// [text](link) -> text, emphasis and code marks removed.
function plain(text) {
  return String(text || '')
    .replace(/\[\[([^\]|]*)(?:\\?\|([^\]]*))?\]\]/g, (_, target, alias) => (alias || target).trim())
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*[-*]\s+(\[[ xX]\]\s+)?/, '')
    .trim();
}

// Project file paths a text names (backticks, links, plain words): "a/b.js", "../../a/b.js#L3"
// -> "a/b.js". URLs, document links and the Crabshell storage folder are left out.
function filesIn(text) {
  const found = [];
  const withoutUrls = String(text || '').replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ');
  for (const match of withoutUrls.matchAll(/(?:\.{1,2}\/)*([A-Za-z0-9_@][\w@.-]*(?:\/[\w@.-]+)+\.[A-Za-z][A-Za-z0-9]*)(?:#L?\d+)?/g)) {
    const file = match[1];
    const first = file.split('/')[0];
    if (first === STORAGE_ROOT || DOC_TYPES.some(type => type.dir === first) || leadingId(path.basename(file))) continue;
    if (!found.includes(file)) found.push(file);
  }
  return found;
}

const listField = value => {
  const inner = String(value || '').match(/^\[([^\]]*)\]$/);
  return inner ? inner[1].split(',').map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : (value ? [String(value).trim()] : []);
};

// The status word a logbook text pairs with an ID right after it ("D1_T2 verified",
// "D1_T2 (done)", "D1_T2: in-progress"), or ''.
function statusClaim(text, id) {
  const words = STATUS_WORDS.map(word => word.replace(/[-]/g, '\\-')).join('|');
  const match = String(text).match(new RegExp(`${id}(?![\\w])[\\s:(\\-–—→]*(?:is |was |now |→ )?(${words})(?![\\w-])`, 'i'));
  return match ? match[1].toLowerCase() : '';
}

function kindOf(table, text) {
  const value = String(text || '').trim();
  const hit = table.find(([pattern]) => (typeof pattern === 'function' ? pattern(value) : pattern.test(value)));
  return hit ? hit[1] : '';
}

function verdictOf(text) {
  if (NO_VERDICT.test(text)) return '';
  return kindOf(VERDICTS, text);
}

// Whether a record is a logbook line (current logbook or an archive).
function isMemorySource(source) {
  return String(source || '').split('/').slice(-2, -1)[0] === MEMORY_DIR;
}

// The same logbook line copied by a rotation into an archive: same work, note title, date and
// text in another memory file. null for any other record: a document line is never folded into
// another, so a duplicated document or two records with equal text stay separate evidence.
function memoryCopyKey(record) {
  if (!record || !isMemorySource(record.source)) return null;
  return ['memory', record.marker, record.id, record.kind, record.title, record.date, record.text].join('\0');
}

// ---------------------------------------------------------------------------
// listSources
// ---------------------------------------------------------------------------
function listSources(projectDir) {
  const root = path.resolve(projectDir);
  const storage = path.join(root, STORAGE_ROOT);
  const found = [];
  const add = absolute => {
    try {
      const stat = fs.statSync(absolute);
      if (stat.isFile()) found.push({ path: toSlash(path.relative(root, absolute)), size: stat.size, mtimeMs: stat.mtimeMs });
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
  for (const type of DOC_TYPES) {
    const dir = path.join(storage, type.dir);
    let names;
    try { names = fs.readdirSync(dir); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const name of names.filter(n => n.endsWith('.md')).sort()) add(path.join(dir, name));
  }
  const memoryDir = path.join(storage, MEMORY_DIR);
  for (const name of listMemoryFiles(memoryDir, { strict: true })) add(path.join(memoryDir, name));
  return found;
}

// ---------------------------------------------------------------------------
// readSource
// ---------------------------------------------------------------------------
function readSource(projectDir, source) {
  const relative = typeof source === 'string' ? source : source && source.path;
  if (!relative) return [];
  const root = path.resolve(projectDir);
  const storage = path.join(root, STORAGE_ROOT);
  const absolute = path.resolve(root, relative);
  const inStorage = path.relative(storage, absolute);
  if (!inStorage || inStorage.startsWith('..') || path.isAbsolute(inStorage)) return [];
  const content = fs.readFileSync(absolute, 'utf8').normalize('NFC');
  const rel = toSlash(path.relative(root, absolute));
  const parts = toSlash(inStorage).split('/');
  if (parts[0] === MEMORY_DIR && parts.length === 2) return readMemory(rel, content);
  const type = DOC_TYPES.find(t => t.dir === parts[0]);
  if (!type || parts.length !== 2 || !parts[1].endsWith('.md')) return [];
  if (parts[1] === INDEX_NAME) return readIndex(rel, content, type);
  return readDocument(rel, content, parts[1].normalize('NFC'));
}

// A ticket's parent is the part of its ID before "_T" (core/doc-types TICKET_ID_SOURCE).
const parentOfId = id => (String(id).includes('_') ? String(id).split('_')[0] : '');

function readIndex(rel, content, type) {
  let columns = type.indexColumns.map(c => c.toLowerCase());
  const out = [];
  content.split(/\r?\n/).forEach((line, i) => {
    const cells = splitIndexRow(line);
    if (!cells || !cells.length) return;
    if (cells[0].toLowerCase() === 'id') { columns = cells.map(c => c.toLowerCase()); return; }
    const id = cellId(cells[0]);
    if (!id) return;
    const col = name => { const k = columns.indexOf(name); return k >= 0 ? (cells[k] || '') : ''; };
    out.push(evidence({
      id,
      title: plain(cells[1] || ''),
      kind: 'index',
      text: cells.map(plain).join(' | '),
      source: rel,
      line: i + 1,
      date: isoDate(col('date') || col('created')),
      status: col('status').trim().toLowerCase(),
      parent: idsIn(col('parent'))[0] || parentOfId(id),
    }));
  });
  return out;
}

function readDocument(rel, content, filename) {
  const fm = parseFrontmatter(content);
  const id = (idsIn(fm.id)[0] || leadingId(filename) || '').toUpperCase();
  const created = isoDate(fm.fields.created || fm.fields.date || '');
  const { body, firstLine } = documentBody(content);
  const lines = body.split(/\r?\n/);
  const heading = lines.find(line => /^#\s+/.test(line)) || '';
  const title = fm.title || plain(heading.replace(/^#\s+/, '').replace(new RegExp(`^${id}\\s*[-—:]\\s*`), ''));
  const out = [];
  const base = { id, title, source: rel };
  let parent = idsIn(fm.fields.parent)[0] || '';

  let section = '';
  let sectionKind = '';
  let entry = null;
  const flushEntry = () => {
    if (!entry) return;
    let kind = kindOf(LOG_KINDS, entry.title) || 'log';
    const statusMatch = kind === 'status' ? entry.title.match(/(?:→|->)\s*([\w-]+)/) : null;
    const text = [entry.title, ...entry.body].join('\n').trim();
    const verdict = kind === 'verification' ? verdictOf(text) : '';
    if (kind === 'verification' && !verdict) kind = 'note';
    out.push(evidence({ ...base, kind, text, line: entry.line, date: entry.date || created,
      status: statusMatch ? statusMatch[1].toLowerCase() : verdict, files: filesIn(text) }));
    entry = null;
  };

  lines.forEach((line, k) => {
    const lineNo = firstLine + k;
    const h2 = line.match(/^##\s+(.*)$/);
    if (h2) { flushEntry(); section = h2[1].trim(); sectionKind = kindOf(SECTION_KINDS, section); return; }
    const dated = line.match(/^###\s+\[([^\]]+)\]\s*(.*)$/);
    if (dated && isoDate(dated[1])) { flushEntry(); entry = { title: dated[2].trim(), date: isoDate(dated[1]), line: lineNo, body: [] }; return; }
    if (/^---\s*$/.test(line) || /^#{1,6}\s/.test(line)) { flushEntry(); return; }
    if (entry) { if (line.trim()) entry.body.push(line.trim()); return; }
    if (!line.trim() || /^\s*\((?:placeholder|none|n\/a|tbd)\b/i.test(line)) return;

    if (/^parent$/i.test(section)) parent = parent || idsIn(line)[0] || '';

    // Struck-through text is an earlier value the document replaced (discussing skill).
    let rest = line;
    for (const struck of line.matchAll(/~~(.+?)~~/g)) {
      out.push(evidence({ ...base, kind: 'superseded', text: plain(struck[1]), line: lineNo, date: isoDate(struck[1]) || created }));
      rest = rest.replace(struck[0], ' ');
    }
    if (rest !== line && !/[\p{L}\p{N}]/u.test(plain(rest).replace(/^\*\*[^*]*\*\*:?/, ''))) return;

    const label = rest.match(/^\s*(?:[-*]\s+)?\*\*([^*]+?):?\*\*:?\s*(.*)$/)
      || rest.match(/^\s*(?:[-*]\s+)?(Decision|Next|Result|결정|다음 확인|결과):\s*(.*)$/i);
    const labelKind = label ? kindOf(LABEL_KINDS, label[1]) : '';
    if (labelKind) {
      const text = plain(label[2]);
      out.push(evidence({ ...base, kind: labelKind, text, line: lineNo, date: isoDate(text) || created, files: filesIn(label[2]) }));
      return;
    }
    if (!sectionKind) return;
    const text = plain(rest);
    if (!text) return;
    if (sectionKind === 'criteria') {
      const box = rest.match(/^\s*[-*]\s+\[([ xX])\]/);
      if (!box) return;
      const done = box[1].toLowerCase() === 'x';
      out.push(evidence({ ...base, kind: done ? 'criterion' : 'next', text, line: lineNo, date: created, status: done ? 'done' : '' }));
      return;
    }
    const verdict = sectionKind === 'verification' ? verdictOf(text) : '';
    const kind = sectionKind === 'verification' && !verdict ? 'note' : sectionKind;
    out.push(evidence({ ...base, kind, text, line: lineNo, date: isoDate(text) || created, status: verdict, files: filesIn(rest) }));
  });
  flushEntry();

  parent = parent || parentOfId(id);
  const intro = lines.map(l => l.trim()).filter(l => l && !/^(#|---|\[|>)/.test(l))[0] || '';
  const header = evidence({
    id, title, kind: 'document', text: plain(intro), source: rel, line: 1, date: created,
    status: String(fm.status || '').trim(), parent, aliases: listField(fm.fields.aliases),
    files: filesIn(body),
  });
  const owner = fm.fields.owner ? [evidence({ ...base, kind: 'owner', text: fm.fields.owner, line: 1, date: created })] : [];
  return [header, ...owner, ...out.map(e => ({ ...e, parent }))];
}

// The words of a timestamp heading after the timestamp and its "(local ...)" part: the note
// title when the heading carries one ("[2026-10-08 12:01] Released 2.4.0"), else ''.
function headingTitle(words) {
  return plain(String(words)
    .replace(/^\[?\d{4}-\d{2}-\d{2}(?:[ T_]\d{2}:?\d{2}(?::\d{2})?Z?)?\]?\s*/, '')
    .replace(/^\([^)]*\)\s*/, '')
    .replace(/^[-—:·]\s*/, ''));
}

// Keep the original line intact. A title or an explicit subject can name the work.
// Free prose stays an excerpt. Only explicit decisions can displace a previous condition.
function memoryNote(title, text) {
  // D222_T009: the words of a code span or a command option ("--changed") say nothing about a
  // decision or a next step. Spans are held aside while the text is split and judged (a "." in
  // a span splits nothing) and come back in what is shown.
  const spans = [];
  const masked = text.replace(/`[^`]*`/g, span => { spans.push(span); return `\x01${spans.length - 1}\x01`; });
  const shown = value => value.replace(/\x01(\d+)\x01/g, (_, index) => spans[Number(index)]);
  // An option's value ends before trailing sentence punctuation, so "--mode=fast?" keeps its
  // question mark while "--file=src.changed" stays one value.
  const withoutOptions = value => value.replace(/(^|[\s(\[{"'])--?[A-Za-z][\w-]*(?:=\S*?(?=[?!.,;:)\]}"']*(?:\s|$)))?/g, '$1');
  const judged = value => withoutOptions(value.replace(/\x01\d+\x01/g, ' '));
  const sentences = masked.split(/(?<=[.!?。])\s+|(?=(?:Next(?: step)?|다음 확인|다음 행동):)/i);
  const pending = sentences.findIndex(s => /^(?:next(?: step)?|todo|다음 확인|다음 행동)\s*:|(?:확인|검증|테스트)(?:이|은|을|해|해야|할|이 아직|은 아직)?\s*(?:해야|필요|남|예정|대기|한다|할 것)|\b(?:need(?:s)? to check|still to (?:test|check)|pending check)\b/i.test(judged(s)));
  const next = pending < 0 ? '' : shown(sentences.slice(pending).join(' ').replace(/^(?:next(?: step)?|다음 확인|다음 행동)\s*:\s*/i, ''));
  const maskedBody = (pending < 0 ? sentences : sentences.slice(0, pending)).join(' ').trim();
  const body = shown(maskedBody);
  const prose = judged(maskedBody);
  // The subject may be a code span ("`cache` 정책 변경"): it is found on the text with spans
  // still held aside (a "." in a span ends nothing) and shown with them back.
  const readable = withoutOptions(maskedBody);
  const change = /(?:결정|조건|방침|정책)(?:을|를)?\s*(?:변경|번복|대체|취소|바꾸|바꿨)|\b(?:replaced|changed|reversed|supersedes?)\b/i.test(prose);
  const explicit = /(?:결정|확정|승인|(?:^|\s)정)(?:했다|함|됐다|됨)|기로 (?:했|함)|(?:결정|확정)\s*:|\b(?:decided|decision:|confirmed)\b/i.test(prose);
  const uncertain = /\?|미확정|보류|논의 중|(?:변경|결정|확정)(?:할|하지|될)|검토 중|예정|\b(?:uncertain|proposed|not yet|pending|might)\b/i.test(prose);
  const subject = readable.match(/^(.+?)\s+(?:결정|조건|방침|정책)(?:을|를)?\s*(?:변경|번복|대체|취소|바꾸|바꿨)/)
    || readable.match(/^([^.!?。]+?)(?:은|는|을|를|의)\s+/);
  const topic = title || (subject && (change || explicit || (next && /^(?:[^.!?]+?)(?:은|는|의)\s+/.test(readable))) ? shown(subject[1]).trim() : '');
  const decision = topic && !uncertain && (change || explicit) ? body : '';
  return { topic, decision, next, change: Boolean(decision && change) };
}

// Logbook lines as evidence. A heading that holds a timestamp sets the date for the lines
// under it (and its own trailing words, if any, the note title); a deeper heading without a
// timestamp names the note under that date (CLI notes: "## <time>", "### <title>", body); an
// undated heading at the timestamp's level or above ends the dated part. Each physical line
// is one record; only an indented continuation of a bullet joins it.
function readMemory(rel, content) {
  const out = [];
  let date = '';
  let dateLevel = 0;
  let title = '';
  let current = null;
  let sectionStart = 0;
  const flush = () => {
    if (!current) return;
    const text = current.text.join(' ').replace(/\s+/g, ' ').trim();
    current.text = [];
    if (text) {
      const ids = idsIn(`${current.title} ${text}`);
      const note = memoryNote(current.title, text);
      const files = filesIn(text);
      for (const id of ids.length ? ids : ['']) {
        out.push(evidence({ id, title: current.title, note, kind: 'memory', text, source: rel, line: current.line, date: current.date,
          status: id ? statusClaim(text, id) : '', parent: parentOfId(id), files }));
      }
    }
    current = null;
  };
  const start = (lineNo, text) => { current = { line: lineNo, text: [text], date, title }; };
  content.split(/\r?\n/).forEach((line, i) => {
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      const words = heading[2].trim();
      const stamp = /^\[?\d{4}-\d{2}-\d{2}/.test(words) ? memoryHeadingDate(words.replace(/^\[/, '')) : '';
      if (stamp) { date = stamp; dateLevel = level; title = headingTitle(words); sectionStart = out.length; }
      else if (dateLevel && level > dateLevel) title = plain(words);
      else { date = ''; dateLevel = 0; title = level > 1 ? plain(words) : ''; sectionStart = out.length; }
      return;
    }
    const marker = line.match(/^\s*<!--\s*crabshell-delta:([^\s]+)\s*-->/);
    if (marker) {
      flush();
      for (let j = sectionStart; j < out.length; j++) out[j].marker = marker[1];
      sectionStart = out.length;
      return;
    }
    if (!line.trim() || /^\s*<!--.*-->\s*$/.test(line) || /^\s*\[…/.test(line) || /^---\s*$/.test(line)) { flush(); return; }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) { flush(); start(i + 1, bullet[1]); return; }
    if (current && /^\s{2,}\S/.test(line)) { current.text.push(line.trim()); return; }
    flush();
    start(i + 1, line.trim());
  });
  flush();
  return out;
}

module.exports = { listSources, readSource, isoDate, filesIn, statusClaim, memoryCopyKey, isMemorySource, memoryNote, READER_VERSION };
