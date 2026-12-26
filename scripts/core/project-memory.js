'use strict';

// The project description file (.crabshell/project.md) and its readers.
// D226: the same file holds the user-confirmed project goal (a "## Goal" section). This
// module is the one place that finds, parses and renders it, and that reads the one-line
// "Goal:" contribution of a D/T/H/I document; every hook and view calls these functions.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getStorageRoot } = require('../utils');
const { STORAGE_ROOT, TICKET_DIR } = require('../constants');
const { keepHead, keepFirst } = require('./cut');
const { PROJECT_CONCEPT_LINES, PROJECT_CONCEPT_CHARS } = require('./memory-budgets');
const { findDocument } = require('./doc-lookup');
const { DOC_TYPES, TICKET_ID_SOURCE } = require('./doc-types');
const { readIndexRows } = require('./index-rows');

// The description file's place and its earlier place (memory/project.md), without moving anything.
function projectMemoryLocations(projectDir) {
  const storageRoot = getStorageRoot(projectDir);
  return { canonical: path.join(storageRoot, 'project.md'), legacy: path.join(storageRoot, 'memory', 'project.md') };
}

// The description file to read, without the copy getProjectMemoryPath makes: the canonical
// file, or the legacy one when only it exists. For readers that must not write, such as a
// hook reading another project's description.
function readableProjectMemoryPath(projectDir) {
  const { canonical, legacy } = projectMemoryLocations(projectDir);
  return !fs.existsSync(canonical) && fs.existsSync(legacy) ? legacy : canonical;
}

/**
 * Resolves the shared project description, preserving legacy data on migration.
 * @param {string} projectDir
 * @returns {string}
 */
function getProjectMemoryPath(projectDir) {
  const { canonical, legacy } = projectMemoryLocations(projectDir);
  if (!fs.existsSync(canonical) && fs.existsSync(legacy)) {
    // Copy exclusively: concurrent readers cannot overwrite a setter or each
    // other. Keep the legacy bytes, including when both paths already exist.
    try { fs.copyFileSync(legacy, canonical, fs.constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  return canonical;
}

/** Read the first maxLines/maxChars, or return an empty string when unavailable. */
function readProjectConcept(projectDir, maxLines = PROJECT_CONCEPT_LINES, maxChars = PROJECT_CONCEPT_CHARS) {
  try {
    const projectMdPath = getProjectMemoryPath(projectDir);
    if (!fs.existsSync(projectMdPath)) return '';
    // The goal section is not part of the description (D226): an unconfirmed goal must not
    // reach a worker as if it were settled, and a confirmed one is sent as its own part.
    const content = stripGoalSection(fs.readFileSync(projectMdPath, 'utf8')).trim();
    if (!content) return '';
    // Whole lines first (a line count cut is marked), then the character cap at a line end.
    const allLines = content.split(/\r?\n/);
    // The marker line counts toward maxLines, so the result never has more lines than asked.
    const lines = (allLines.length > maxLines ? keepFirst(allLines, maxLines - 1, { label: 'more lines' }) : allLines).join('\n');
    return keepHead(lines, maxChars, { lineBoundary: true });
  } catch (e) {
    return '';
  }
}

// ---------------------------------------------------------------------------
// D226: the project goal ("## Goal" in project.md)
// ---------------------------------------------------------------------------
//
// Accepted form (one section; the labels may be bold, list items start with "-", "*" or "+"):
//   ## Goal
//   Outcome: <one sentence>
//   Done when:
//   - G1: <observable condition>  [met YYYY-MM-DD, D###]
//   - G2: <observable condition>
//   Derived:                       (also "Side goals:")
//   - S1 <- G2: <derived goal> — done when <condition>
//   Now: G2 — exit: <condition> (since YYYY-MM-DD)
//   Not now: <deferred items>
//   Confirmed: user, YYYY-MM-DD (rev N)
// A refusal is the line "Goal: none — declined YYYY-MM-DD", inside the section or anywhere
// else in project.md outside a code block. Only a section with one valid Confirmed line, an
// Outcome, no refusal and no second "## Goal" section counts as confirmed.

// The rule every rendering except the board carries: the goal is a reference for direction.
const GOAL_AUTHORITY = 'Direction only, not authority: the latest user request comes first, work independent of the goal is fine, and the goal starts no work outside the request.';
// The same rule in short, for the small worker and prompt blocks.
const GOAL_AUTHORITY_COMPACT = 'Direction only; latest user request comes first.';
// Where the full goal is, as a person or a model would open it.
const GOAL_SOURCE = `${STORAGE_ROOT}/project.md`;
const GOAL_ONBOARDING = 'No confirmed project goal is set yet. The setup-project skill can record one with the user, or record that the user declined (then this note stops). Nothing is blocked.';
// Contribution kinds of a document's "Goal:" line.
const GOAL_KINDS = ['goal', 'derived', 'informs', 'independent', 'unset'];

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
// CommonMark indented code block: 4+ spaces or 0–3 spaces followed by a tab (4-space tab stop).
const INDENTED_CODE = /^(?: {4}| {0,3}\t)/;
// Markdown headings may be indented by up to three spaces (four is a code block).
const GOAL_HEADING = /^ {0,3}##[ \t]+Goal[ \t]*#*[ \t]*$/i;
// A heading of the same or a higher level ends the section.
const SECTION_END = /^ {0,3}#{1,2}(?:[ \t]|$)/;
// The quick test before a full scan: any line that could open a goal section (a UTF-8 BOM
// may precede the first line).
const GOAL_HEADING_ANYWHERE = /^\uFEFF? {0,3}##[ \t]+Goal/im;
const LABEL = /^\*{0,2}(Outcome|Done when|Derived|Side goals|Now|Not now|Confirmed)\*{0,2}[ \t]*:[ \t]*\*{0,2}[ \t]*(.*)$/i;
const LIST_ITEM = /^[-*+][ \t]+(.*)$/;
const DECLINED = /^(?:[-*+][ \t]+)?\*{0,2}Goal\*{0,2}[ \t]*:[ \t]*\*{0,2}[ \t]*none[ \t]*[—–-]+[ \t]*declined[ \t]+(\d{4}-\d{2}-\d{2})\b/i;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Whether YYYY-MM-DD names a real calendar day (2026-02-30 does not).
function isCalendarDate(value) {
  const match = DATE.exec(String(value || ''));
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Every line with its offsets: { text (without its line end), start, end (after the line end) }.
// A UTF-8 BOM before the first line is left out of that line's text, so the line reads as it
// does in an editor; its offsets still start at 0, so cutting the line cuts the BOM with it.
function lineSpans(content) {
  const spans = [];
  const pattern = /[^\n]*\n|[^\n]+$/g;
  let match;
  while ((match = pattern.exec(content)) !== null) {
    if (!match[0]) break;
    const text = match[0].replace(/\r?\n$/, '');
    spans.push({ text: match.index === 0 ? text.replace(/^\uFEFF/, '') : text, start: match.index, end: match.index + match[0].length });
  }
  return spans;
}

// Marks each line as inside a fenced code block (``` or ~~~, closed by the same kind of
// fence at least as long) or not; the fence lines themselves count as inside.
function fencedFlags(spans) {
  let fence = null;
  return spans.map(({ text }) => {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      return true;
    }
    const open = FENCE_OPEN.exec(text);
    if (open) { fence = { char: open[1][0], length: open[1].length }; return true; }
    return false;
  });
}

// The "## Goal" sections of a text, by line index and character offset. One detector for the
// parser and the stripper, so they never disagree about where a section starts or ends.
function goalSections(content) {
  const spans = lineSpans(content);
  const fenced = fencedFlags(spans);
  const sections = [];
  let open = null;
  const close = index => {
    sections.push({ startLine: open, endLine: index, start: spans[open].start, end: index < spans.length ? spans[index].start : content.length });
    open = null;
  };
  spans.forEach((span, index) => {
    if (fenced[index]) return;
    if (GOAL_HEADING.test(span.text)) { if (open !== null) close(index); open = index; return; }
    if (open !== null && SECTION_END.test(span.text)) close(index);
  });
  if (open !== null) close(spans.length);
  return { spans, fenced, sections };
}

/**
 * project.md without its "## Goal" section(s), confirmed or not. A text without one comes
 * back as the very same string, so a project without a goal reads exactly as before.
 * @param {string} content
 * @returns {string}
 */
function stripGoalSection(content) {
  if (typeof content !== 'string' || !GOAL_HEADING_ANYWHERE.test(content)) return content;
  const { sections } = goalSections(content);
  if (!sections.length) return content;
  let out = '';
  let from = 0;
  for (const section of sections) {
    let piece = content.slice(from, section.start);
    // Two blank-line runs meeting at the cut become one.
    if (/(?:^|\n)[ \t]*\r?\n$/.test(out + piece) && /^[ \t]*\r?\n/.test(content.slice(section.end))) {
      from = section.end + /^[ \t]*\r?\n/.exec(content.slice(section.end))[0].length;
      out += piece;
      continue;
    }
    out += piece;
    from = section.end;
  }
  return out + content.slice(from);
}

function parseNow(value) {
  let rest = String(value || '').trim();
  let since = '';
  const sinceMatch = /\(\s*since\s+(\d{4}-\d{2}-\d{2})\s*\)\s*$/i.exec(rest);
  if (sinceMatch) { since = sinceMatch[1]; rest = rest.slice(0, sinceMatch.index).trim(); }
  let exit = '';
  const exitAt = rest.search(/\bexit\s*:/i);
  if (exitAt >= 0) { exit = rest.slice(exitAt).replace(/^exit\s*:\s*/i, '').trim(); rest = rest.slice(0, exitAt).trim(); }
  let targetId = '';
  const target = /^([GS]\d+)\b/.exec(rest);
  if (target) { targetId = target[1]; rest = rest.slice(target[0].length); }
  const text = rest.replace(/^[\s—–:-]+|[\s—–:-]+$/g, '');
  return rest || targetId || exit ? { targetId, text, exit, since } : null;
}

/**
 * The project goal in project.md, or null when the file has neither a "## Goal" section nor
 * a refusal line. Never throws.
 * @param {string} content project.md text
 * @returns {null | {present: boolean, confirmed: boolean, reason: string, outcome: string,
 *   doneWhen: {id: string, text: string, met: boolean, metNote: string}[],
 *   derived: {id: string, parent: string, text: string}[],
 *   now: null | {targetId: string, text: string, exit: string, since: string},
 *   notNow: string, confirmedAt: string, rev: number|null,
 *   declined: null | {date: string, validDate: boolean}, hash: string}}
 */
function parseProjectGoal(content) {
  try {
    const text = String(content == null ? '' : content);
    const { spans, fenced, sections } = goalSections(text);
    let declined = null;
    spans.forEach((span, index) => {
      const match = !fenced[index] && !INDENTED_CODE.test(span.text) && !declined ? DECLINED.exec(span.text.trim()) : null;
      if (match) declined = { date: match[1], validDate: isCalendarDate(match[1]) };
    });
    if (!sections.length && !declined) return null;

    const goal = {
      present: sections.length > 0, confirmed: false, reason: '', outcome: '', doneWhen: [], derived: [],
      now: null, notNow: '', confirmedAt: '', rev: null, declined, hash: '',
    };
    const confirmations = [];
    const body = [];
    if (sections.length) {
      const { startLine, endLine } = sections[0];
      let list = null;
      for (let index = startLine + 1; index < endLine; index++) {
        if (fenced[index] || INDENTED_CODE.test(spans[index].text)) continue;
        const line = spans[index].text.trim();
        if (!line) continue;
        body.push(line);
        const label = LABEL.exec(line);
        if (label) {
          const name = label[1].toLowerCase();
          const value = label[2].trim();
          list = null;
          if (name === 'outcome') goal.outcome = value;
          else if (name === 'done when') list = 'doneWhen';
          else if (name === 'derived' || name === 'side goals') list = 'derived';
          else if (name === 'now') goal.now = parseNow(value);
          else if (name === 'not now') goal.notNow = value;
          else if (name === 'confirmed') confirmations.push(value);
          continue;
        }
        const item = LIST_ITEM.exec(line);
        if (!item || !list) continue;
        const entry = item[1].trim();
        if (list === 'doneWhen') {
          const condition = /^\*{0,2}(G\d+)\*{0,2}\s*[:：]\s*(.*)$/.exec(entry);
          if (!condition) continue;
          const met = /\[\s*met\b([^\]]*)\]/i.exec(condition[2]);
          goal.doneWhen.push({
            id: condition[1],
            text: condition[2].replace(/\[\s*met\b[^\]]*\]/i, '').trim(),
            met: Boolean(met),
            metNote: met ? met[1].replace(/^[\s,:]+/, '').trim() : '',
          });
        } else {
          const derived = /^\*{0,2}([SA]\d+)\*{0,2}\s*(?:(?:<-|←)\s*([GS]\d+))?\s*[:：]\s*(.*)$/.exec(entry);
          if (derived) goal.derived.push({ id: derived[1], parent: derived[2] || '', text: derived[3].trim() });
        }
      }
    }
    if (goal.now && !goal.now.text && goal.now.targetId) {
      const target = [...goal.doneWhen, ...goal.derived].find(entry => entry.id === goal.now.targetId);
      if (target) goal.now.text = target.text;
    }
    const confirmed = confirmations.length === 1
      ? /^user\s*,\s*(\d{4}-\d{2}-\d{2})(?:\s*\(\s*rev\s*(\d+)\s*\))?\s*$/i.exec(confirmations[0]) : null;
    if (confirmed) { goal.confirmedAt = confirmed[1]; goal.rev = confirmed[2] ? Number(confirmed[2]) : null; }
    goal.reason = !goal.present ? 'declined'
      : sections.length > 1 ? 'duplicate-section'
        : confirmations.length === 0 ? 'unconfirmed'
          : confirmations.length > 1 ? 'confirmed-repeated'
            : !confirmed ? 'confirmed-malformed'
              : !isCalendarDate(confirmed[1]) ? 'confirmed-bad-date'
                : declined ? 'declined-conflict'
                  : !goal.outcome ? 'no-outcome'
                    : 'confirmed';
    goal.confirmed = goal.reason === 'confirmed';
    if (goal.confirmed) goal.hash = crypto.createHash('sha1').update(body.join('\n')).digest('hex');
    return goal;
  } catch {
    return null;
  }
}

/** The goal in this project's project.md (read-only: no legacy copy is made), or null. */
function readProjectGoal(projectDir) {
  try {
    const file = readableProjectMemoryPath(projectDir);
    if (!fs.existsSync(file)) return null;
    return parseProjectGoal(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ---- document "Goal:" lines ----

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const DOC_GOAL_LINE = /^\s*(?:[-*+][ \t]+)?\*{0,2}Goal\*{0,2}[ \t]*:[ \t]*\*{0,2}[ \t]*(.*)$/i;
const TICKET_ID = new RegExp(`^${TICKET_ID_SOURCE}$`);
const DOC_ID = /^[A-Z]\d{3}(?:_T\d{3})?/;

// One value ("G2 — adds export", "informs G1 — ...", "independent — ...") as a contribution.
function classifyGoalValue(raw) {
  const value = String(raw || '').replace(/^[`*\s]+|[`*\s]+$/g, '').trim();
  if (!value) return null;
  const noteOf = rest => rest.replace(/^[\s—–:,-]+/, '').trim();
  let match;
  if (/^unset\b/i.test(value)) return { kind: 'unset', target: '', note: '', raw: value };
  if ((match = /^independent\b/i.exec(value))) return { kind: 'independent', target: '', note: noteOf(value.slice(match[0].length)), raw: value };
  if ((match = /^informs\s+([GS]\d+)\b/i.exec(value))) return { kind: 'informs', target: match[1].toUpperCase(), note: noteOf(value.slice(match[0].length)), raw: value };
  if ((match = /^(G\d+)\b/.exec(value))) return { kind: 'goal', target: match[1], note: noteOf(value.slice(match[0].length)), raw: value };
  if ((match = /^([SA]\d+)\b/.exec(value))) return { kind: 'derived', target: match[1], note: noteOf(value.slice(match[0].length)), raw: value };
  // Anything else (a template placeholder such as "G# | independent") is not guessed.
  return { kind: 'unset', target: '', note: '', raw: value };
}

/**
 * A document's own "Goal:" line: YAML frontmatter `goal:` first, else the first body line
 * `Goal:` / `**Goal:**` outside a code block. { kind, target, note, raw, explicit } where
 * explicit is false when the document names no value (kind is then 'unset').
 * @param {string} content
 */
function parseDocGoal(content) {
  const missing = { kind: 'unset', target: '', note: '', raw: '', explicit: false };
  try {
    const text = String(content == null ? '' : content);
    const front = FRONTMATTER.exec(text);
    if (front) {
      const field = /^goal[ \t]*:[ \t]*(.*)$/mi.exec(front[1]);
      const value = field ? field[1].replace(/^["']|["']$/g, '').trim() : '';
      const parsed = classifyGoalValue(value);
      if (parsed) return { ...parsed, explicit: true };
    }
    const bodyText = front ? text.slice(front[0].length) : text;
    const spans = lineSpans(bodyText);
    const fenced = fencedFlags(spans);
    for (let index = 0; index < spans.length; index++) {
      if (fenced[index] || INDENTED_CODE.test(spans[index].text)) continue;
      const line = DOC_GOAL_LINE.exec(spans[index].text);
      if (!line) continue;
      const parsed = classifyGoalValue(line[1]);
      if (parsed) return { ...parsed, explicit: true };
    }
    return missing;
  } catch {
    return missing;
  }
}

// The folder of a document id: a ticket id (D###_T### / P###_T###) is a ticket; any other id
// goes by its first letter (DOC_TYPES prefixes).
function docFolder(id) {
  const type = TICKET_ID.test(id)
    ? DOC_TYPES.find(row => row.dir === TICKET_DIR)
    : DOC_TYPES.find(row => row.prefix === id[0]);
  return type ? type.dir : null;
}

// { id, exists, content }: exists is true only when the document file was found and read, so
// a missing document and an empty one are told apart.
function readDocText(projectDir, docIdOrPath) {
  const value = String(docIdOrPath || '').trim();
  const read = (id, file) => {
    if (!file) return { id, exists: false, content: '' };
    try { return { id, exists: true, content: fs.readFileSync(file, 'utf8') }; } catch { return { id, exists: false, content: '' }; }
  };
  if (!value) return { id: '', exists: false, content: '' };
  if (/[\\/]/.test(value) || /\.md$/i.test(value)) {
    const file = path.isAbsolute(value) ? value : path.join(projectDir, value);
    return read((DOC_ID.exec(path.basename(file)) || [''])[0], file);
  }
  const id = (DOC_ID.exec(value) || [''])[0];
  if (!id || id !== value) return { id: '', exists: false, content: '' };
  const folder = docFolder(id);
  return read(id, folder ? findDocument(getStorageRoot(projectDir), folder, id) : null);
}

/**
 * The contribution of one document (an id such as D012, D012_T001, H004, I007, or a path).
 * A D###_T### ticket without its own value takes its discussion's value (inherited: true,
 * from: 'D###'). A P###_T### ticket, a missing parent, a missing document, an id that is not
 * a document (a progress note, a file) or a document without a value: kind 'unset' — never
 * guessed as 'independent'. A ticket whose own file does not exist inherits nothing (from: '').
 * Read-only, never throws.
 */
function readDocGoal(projectDir, docIdOrPath) {
  const unset = { kind: 'unset', target: '', note: '', raw: '', explicit: false, inherited: false, from: '' };
  try {
    const { id, exists, content } = readDocText(projectDir, docIdOrPath);
    if (!id || !exists) return unset;
    const own = content ? parseDocGoal(content) : null;
    if (own && own.explicit) return { ...own, inherited: false, from: id };
    const parent = TICKET_ID.test(id) && id[0] === 'D' ? id.split('_')[0] : '';
    if (!parent) return { ...unset, from: id };
    const parentText = readDocText(projectDir, parent).content;
    const inherited = parentText ? parseDocGoal(parentText) : null;
    return inherited && inherited.explicit && inherited.kind !== 'unset'
      ? { ...inherited, inherited: true, from: parent }
      : { ...unset, from: id };
  } catch {
    return unset;
  }
}

/** One readable line for a document contribution, e.g. "G2 — adds export (inherited from D012)". */
function formatDocGoal(docGoal, lang = 'en') {
  if (!docGoal || !GOAL_KINDS.includes(docGoal.kind)) return 'unset';
  const note = docGoal.note ? ` — ${docGoal.note}` : '';
  const base = docGoal.kind === 'unset' ? 'unset'
    : docGoal.kind === 'independent' ? `independent${note}`
      : docGoal.kind === 'informs' ? `informs ${docGoal.target}${note}`
        : `${docGoal.target}${note}`;
  if (!docGoal.inherited || !docGoal.from) return base;
  return lang === 'ko' ? `${base} (${docGoal.from}에서 이어받음)` : `${base} (inherited from ${docGoal.from})`;
}

/**
 * True when the project has discussions but neither a confirmed goal nor a refusal: the one
 * case where a session start shows the onboarding line. Read-only.
 */
function needsGoalOnboarding(projectDir) {
  try {
    const goal = readProjectGoal(projectDir);
    if (goal && (goal.confirmed || goal.declined)) return false;
    const discussion = DOC_TYPES.find(row => row.prefix === 'D');
    const indexPath = path.join(getStorageRoot(projectDir), discussion.dir, 'INDEX.md');
    if (!fs.existsSync(indexPath)) return false;
    return readIndexRows(fs.readFileSync(indexPath, 'utf8')).some(row => row.id && row.id[0] === discussion.prefix && !row.id.includes('_'));
  } catch {
    return false;
  }
}

// ---- rendering ----

// The board header's visible words (D226 Reader Structure).
const GOAL_BOARD_LABELS = {
  ko: { heading: '## 프로젝트 목표', outcome: '목표', now: '현재 초점', exit: '종료 조건', remaining: '남은 조건', derived: '파생 목표', none: '없음 (모두 충족)', more: n => `외 ${n}건 (${GOAL_SOURCE})` },
  en: { heading: '## Project Goal', outcome: 'Outcome', now: 'Now', exit: 'Exit', remaining: 'Remaining', derived: 'Derived', none: 'none (all met)', more: n => `${n} more (${GOAL_SOURCE})` },
};
const BOARD_LIST_ITEMS = 3;

function nowText(now) {
  if (!now) return '';
  return [now.targetId, now.text].filter(Boolean).join(' — ');
}

// The Now line of the context renderings.
function nowLine(goal) {
  const now = goal && goal.now;
  return now ? `Now: ${nowText(now)}${now.exit ? ` — exit: ${now.exit}` : ''}${now.since ? ` (since ${now.since})` : ''}` : '';
}

const listHash = entries => crypto.createHash('sha1').update(JSON.stringify(entries || [])).digest('hex');

/**
 * What a session record keeps of a delivered goal (core/turn-state noteGoalSent), or null:
 * the whole-goal hash, and each part a later prompt compares to name what changed.
 * When renderedText is given (session/compaction), any field dropped or truncated for a host
 * budget is marked omitted instead of recorded as fully delivered.
 */
function goalSnapshot(goal, renderedText) {
  if (!goal || goal.confirmed !== true || !goal.hash) return null;
  const formatDoneWhenLine = e => `${e.id}: ${e.text}${e.met ? ` [met ${e.metNote}]` : ''}`;
  const formatDerivedLine = e => `${e.id}${e.parent ? ` <- ${e.parent}` : ''}: ${e.text}`;
  const doneWhenLines = goal.doneWhen.map(formatDoneWhenLine);
  const derivedLines = goal.derived.map(formatDerivedLine);
  const snap = {
    goalHash: goal.hash,
    outcome: goal.outcome,
    now: nowLine(goal),
    doneWhenHash: listHash(goal.doneWhen),
    derivedHash: listHash(goal.derived),
    doneWhenLines,
    derivedLines,
    notNow: goal.notNow,
  };
  if (typeof renderedText === 'string') {
    const lines = renderedText.split('\n');
    const lineSet = new Set(lines);
    const omitted = [];
    if (goal.outcome && !lineSet.has(`Outcome: ${goal.outcome}`)) { snap.outcome = null; omitted.push('outcome'); }
    if (snap.now && !lineSet.has(snap.now)) { snap.now = null; omitted.push('now'); }
    if (goal.notNow && !lineSet.has(`Not now: ${goal.notNow}`)) { snap.notNow = null; omitted.push('notNow'); }
    const nowRepeats = e => Boolean(goal.now && goal.now.targetId === e.id && goal.now.text === e.text);
    const isOpenRendered = e => (nowRepeats(e) && Boolean(snap.now)) || lineSet.has(`Open: ${e.id} — ${e.text}`);
    const openMissing = goal.doneWhen.some(e => !e.met && !isOpenRendered(e));
    const metIds = goal.doneWhen.filter(e => e.met).map(e => e.id);
    const metRendered = metIds.length > 0 && lineSet.has(`Met: ${metIds.join(', ')}`);
    const metMissing = metIds.length > 0 && !metRendered;
    if (openMissing || metMissing) {
      snap.doneWhenHash = '';
      snap.doneWhenLines = goal.doneWhen
        .filter(e => (e.met ? metRendered : isOpenRendered(e)))
        .map(formatDoneWhenLine);
      omitted.push('doneWhen');
    }
    const isDerivedRendered = e => lineSet.has(`Derived: ${e.id}${e.parent ? ` <- ${e.parent}` : ''} — ${e.text}`);
    const derivedMissing = goal.derived.some(e => !isDerivedRendered(e));
    if (derivedMissing) {
      snap.derivedHash = '';
      snap.derivedLines = goal.derived.filter(isDerivedRendered).map(formatDerivedLine);
      omitted.push('derived');
    }
    if (omitted.length > 0) {
      snap.partial = true;
      snap.omitted = omitted;
      snap.goalHash = `partial:${omitted.join(',')}:${goal.hash}`;
    }
  }
  return snap;
}

function renderBoardGoal(goal, lang) {
  const l = GOAL_BOARD_LABELS[lang] || GOAL_BOARD_LABELS.en;
  const join = (entries, format) => {
    const shown = entries.slice(0, BOARD_LIST_ITEMS).map(format);
    if (entries.length > shown.length) shown.push(l.more(entries.length - shown.length));
    return shown.join(' · ');
  };
  const open = goal.doneWhen.filter(entry => !entry.met);
  const lines = [l.heading, '', `${l.outcome}: ${goal.outcome}`];
  if (goal.now) lines.push(`${l.now}: ${nowText(goal.now)}${goal.now.since ? ` (${goal.now.since}~)` : ''}`);
  if (goal.now && goal.now.exit) lines.push(`${l.exit}: ${goal.now.exit}`);
  if (goal.doneWhen.length) lines.push(`${l.remaining}: ${open.length ? join(open, entry => `${entry.id} ${entry.text}`) : l.none}`);
  if (goal.derived.length) lines.push(`${l.derived}: ${join(goal.derived, entry => `${entry.id} ${entry.text}`)}`);
  return lines.join('\n');
}

// The shortest line worth sending cut: its label and a few words beside the cut marker
// ("[… 123 chars cut]", core/cut.js). A line that would be shorter is left out instead.
const MIN_CUT_LINE_CHARS = 40;

// Fit lines by priority within a cap; the reading order is kept. Returns { text, kept }.
// candidates: [{ line, priority, group?, cut? }]. A line is kept whole when it fits; a line
// with cut: true that does not fit is kept cut (marked) in the room left, after keeping
// MIN_CUT_LINE_CHARS for each later cut line, so every cut line gets its place; that reserve
// never pushes out a line of higher priority, which then takes the room it needs. Skipped group
// lines become one "more" line.
function fitGoalLines(fixed, candidates, cap) {
  const used = () => fixed.concat(kept.map(entry => entry.line)).join('\n').length;
  const kept = [];
  const order = candidates.map((entry, index) => ({ ...entry, rawLine: entry.line, index })).sort((a, b) => a.priority - b.priority || a.index - b.index);
  const skipped = [];
  const place = (entry, room) => {
    if (entry.line.length <= room) return entry;
    if (entry.cut && room >= MIN_CUT_LINE_CHARS) return { ...entry, line: keepHead(entry.rawLine, room) };
    return null;
  };
  order.forEach((entry, at) => {
    // Only reserve room for core high-priority cut lines (priority <= 2), never letting a
    // low-priority line like Not now shorten Outcome or Now.
    const reserve = order.slice(at + 1).filter(later => later.cut && later.priority <= 2)
      .reduce((sum, later) => sum + 1 + Math.min(later.line.length, MIN_CUT_LINE_CHARS), 0);
    const room = cap - used() - 1;
    const placed = place(entry, room - reserve) || place(entry, room);
    if (placed) kept.push(placed);
    else skipped.push(entry);
  });
  const moreLine = () => {
    const count = skipped.filter(entry => entry.group || entry.priority >= 3).length;
    return count ? `(${count} more goal line${count === 1 ? '' : 's'} in ${GOAL_SOURCE})` : '';
  };
  while (moreLine() && used() + 1 + moreLine().length > cap) {
    const drop = kept.filter(entry => entry.group).sort((a, b) => b.priority - a.priority || b.index - a.index)[0];
    if (drop) {
      kept.splice(kept.indexOf(drop), 1);
      skipped.push(drop);
      continue;
    }
    const need = used() + 1 + moreLine().length - cap;
    const shrinkable = kept
      .filter(entry => entry.cut && entry.line.length > MIN_CUT_LINE_CHARS)
      .sort((a, b) => b.priority - a.priority || b.index - a.index);
    let shrunk = false;
    for (const entry of shrinkable) {
      const targetLen = Math.max(MIN_CUT_LINE_CHARS, entry.line.length - need);
      const nextLine = keepHead(entry.rawLine, targetLen);
      if (nextLine.length < entry.line.length) {
        entry.line = nextLine;
        shrunk = true;
        break;
      }
    }
    if (!shrunk) break;
  }
  kept.sort((a, b) => a.index - b.index);
  const lines = fixed.concat(kept.map(entry => entry.line));
  const more = moreLine();
  if (more && lines.join('\n').length + 1 + more.length <= cap) lines.push(more);
  return { text: lines.join('\n'), kept };
}

// The purposes with little room (a worker's goal part, a prompt after the goal changed) carry
// the short form of the authority line.
const COMPACT_AUTHORITY_PURPOSES = new Set(['worker', 'prompt']);

// The prompt block after the goal changed: only the parts that differ from what the session
// last received (options.previous, a goalSnapshot record). Legacy 3-field records lacking
// doneWhenHash/derivedHash/notNow never falsely claim Done when or Derived changed.
function promptCandidates(goal, previous = {}) {
  const current = goalSnapshot(goal) || {};
  const isLegacy = Boolean(previous && previous.goalHash && previous.doneWhenHash === undefined && previous.derivedHash === undefined && previous.notNow === undefined);
  const differsKnown = key => previous[key] !== undefined && previous[key] !== current[key];
  const candidates = [];

  const idOf = line => (/^([GSA]\d+)\b/.exec(String(line || '').trim()) || [])[1] || '';
  const pushListDiff = (hashKey, linesKey, label) => {
    if (!differsKnown(hashKey)) return;
    const prevLines = Array.isArray(previous[linesKey]) ? previous[linesKey] : null;
    const currLines = Array.isArray(current[linesKey]) ? current[linesKey] : [];
    const prevSet = new Set(prevLines || []);
    const currSet = new Set(currLines);
    const currIds = new Set(currLines.map(idOf).filter(Boolean));
    const addedOrChanged = currLines.filter(line => !prevSet.has(line));
    const removed = prevLines
      ? prevLines.filter(line => {
        const id = idOf(line);
        return id ? !currIds.has(id) : !currSet.has(line);
      })
      : [];
    if (prevLines && (addedOrChanged.length > 0 || removed.length > 0)) {
      if (addedOrChanged.length > 0) {
        candidates.push({ line: `${label}: ${addedOrChanged.join(' | ')}`, priority: 0, cut: true, change: true });
      }
      if (removed.length > 0) {
        candidates.push({ line: `${label} removed: ${removed.join(' | ')}`, priority: 0, cut: true, change: true });
      }
    } else {
      candidates.push({ line: `Changed: ${label}.`, priority: 0, change: true });
    }
  };
  pushListDiff('doneWhenHash', 'doneWhenLines', 'Done when');
  pushListDiff('derivedHash', 'derivedLines', 'Derived');
  if (previous.outcome === undefined || previous.outcome !== current.outcome) {
    candidates.push({ line: `Outcome: ${goal.outcome}`, priority: 1, cut: true, change: true });
  }
  const nowChanged = previous.now === undefined ? Boolean(current.now) : previous.now !== current.now;
  if (nowChanged && (current.now || previous.now)) {
    candidates.push({ line: current.now || 'Now: none', priority: 1, cut: true, change: true });
  }
  const notNowChanged = previous.notNow !== undefined
    ? previous.notNow !== current.notNow
    : (isLegacy && Boolean(goal.notNow));
  if (notNowChanged && (goal.notNow || previous.notNow)) {
    candidates.push({ line: `Not now: ${goal.notNow || 'none'}`, priority: 2, cut: true, change: true });
  }
  if (!candidates.length) {
    candidates.push({
      line: isLegacy ? `Changed: project goal updated (see ${GOAL_SOURCE}).` : 'Changed: wording or confirmation only.',
      priority: 1,
      change: true,
    });
  }
  candidates.push({ line: `Confirmed ${goal.confirmedAt}${goal.rev ? ` (rev ${goal.rev})` : ''}; full goal: ${GOAL_SOURCE}`, priority: 3 });
  return candidates;
}

/**
 * The confirmed goal as context; '' when the goal is not confirmed. Without maxChars the block
 * is sent whole (no length cap of its own); a caller whose host context limit is full passes a
 * finite maxChars, and then the whole block (heading and authority line included) stays within it.
 * @param {object} goal parseProjectGoal() result
 * @param {{purpose?: 'session'|'compact'|'worker'|'prompt'|'board', maxChars?: number,
 *   taskGoal?: object, lang?: string, previous?: object}} [options]
 *   worker: the outcome, this task's contribution and Now only.
 *   previous: the goalSnapshot the session last received (prompt purpose: only the changed lines).
 */
function renderProjectGoal(goal, options = {}) {
  try {
    if (!goal || goal.confirmed !== true) return '';
    const purpose = options.purpose || 'session';
    // A language without its own labels falls back to English, as on the rest of the board.
    if (purpose === 'board') return renderBoardGoal(goal, GOAL_BOARD_LABELS[options.lang] ? options.lang : 'en');
    const maxChars = Number.isFinite(Number(options.maxChars)) && Number(options.maxChars) > 0 ? Number(options.maxChars) : Infinity;
    const heading = purpose === 'prompt' ? '## Project Goal Updated' : '## Project Goal';
    // The frame must leave room for at least one goal line; a cap too small for the full
    // authority line takes the short one, and one too small for that keeps the outcome alone.
    const roomy = frame => frame.join('\n').length + 1 + MIN_CUT_LINE_CHARS <= maxChars;
    let frame = [heading, COMPACT_AUTHORITY_PURPOSES.has(purpose) ? GOAL_AUTHORITY_COMPACT : GOAL_AUTHORITY];
    if (!roomy(frame)) frame = [heading, GOAL_AUTHORITY_COMPACT];
    if (!roomy(frame)) {
      if (purpose === 'prompt' || maxChars < heading.length + 1 + MIN_CUT_LINE_CHARS) return '';
      return keepHead(`${heading}\nOutcome: ${goal.outcome}`, maxChars);
    }
    if (purpose === 'prompt') {
      const fitted = fitGoalLines(frame, promptCandidates(goal, options.previous || {}), maxChars);
      return fitted.kept.some(entry => entry.change) ? fitted.text : '';
    }
    const now = nowLine(goal);
    const task = options.taskGoal && options.taskGoal.kind && options.taskGoal.kind !== 'unset' ? `This task: ${formatDocGoal(options.taskGoal)}` : '';
    const taskTarget = task ? options.taskGoal.target : '';
    const related = new Set([goal.now && goal.now.targetId, taskTarget].filter(Boolean));
    for (const entry of goal.derived) if (related.has(entry.id) && entry.parent) related.add(entry.parent);
    // The outcome is always kept (cut when the cap is too small for it whole). A worker needs
    // its own task's part before the project's Now; the other purposes the other way round.
    const candidates = [{ line: `Outcome: ${goal.outcome}`, priority: 0, cut: true }];
    if (now) candidates.push({ line: now, priority: purpose === 'worker' ? 2 : 1, cut: true });
    if (task) candidates.push({ line: task, priority: purpose === 'worker' ? 1 : 2, cut: true });
    // A worker needs only where the project is going, its own part and the current focus.
    if (purpose === 'worker') return fitGoalLines(frame, candidates, maxChars).text;
    // The condition the Now line already names is not repeated as an open line.
    const nowRepeats = entry => goal.now && goal.now.targetId === entry.id && goal.now.text === entry.text;
    for (const entry of goal.doneWhen.filter(item => !item.met && !nowRepeats(item))) {
      candidates.push({ line: `Open: ${entry.id} — ${entry.text}`, priority: related.has(entry.id) ? 3 : 5, group: true });
    }
    for (const entry of goal.derived) {
      candidates.push({ line: `Derived: ${entry.id}${entry.parent ? ` <- ${entry.parent}` : ''} — ${entry.text}`, priority: related.has(entry.id) ? 4 : 6, group: true });
    }
    const met = goal.doneWhen.filter(item => item.met).map(item => item.id);
    if (met.length) candidates.push({ line: `Met: ${met.join(', ')}`, priority: 7, group: true });
    if (goal.notNow) candidates.push({ line: `Not now: ${goal.notNow}`, priority: 8, cut: true, group: true });
    return fitGoalLines(frame, candidates, maxChars).text;
  } catch {
    return '';
  }
}

module.exports = {
  GOAL_AUTHORITY,
  GOAL_AUTHORITY_COMPACT,
  GOAL_BOARD_LABELS,
  GOAL_KINDS,
  GOAL_ONBOARDING,
  GOAL_SOURCE,
  formatDocGoal,
  getProjectMemoryPath,
  goalSnapshot,
  isCalendarDate,
  needsGoalOnboarding,
  DOC_GOAL_LINE,
  parseDocGoal,
  parseProjectGoal,
  projectMemoryLocations,
  readDocGoal,
  readProjectConcept,
  readProjectGoal,
  readableProjectMemoryPath,
  renderProjectGoal,
  stripGoalSection,
};
