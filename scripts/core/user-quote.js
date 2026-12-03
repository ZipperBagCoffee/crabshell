'use strict';

// D193 IA-4: a [User] line in a Crabshell document holds only the user's own words. Later
// sessions follow a document's [User] lines as the user's constraints, so a standard Claude
// set itself must not be recorded there as the user's. Checked on every write of a .md file
// in a document folder (core/doc-types) that adds a [User] line the file did not hold before
// the write (a line equal to one already there is not checked):
//   1. the line holds at least one quote in 「」 or “” with words in it (quote marks are read in
//      matched pairs, so a person's words that hold quote marks can be quoted whole);
//   2. with the quotes and an optional source in parentheses removed (Crabshell document IDs,
//      "session <id>", YYYY-MM-DD; several joined by commas), no letter or digit is left:
//      Claude's reading of the words goes on its own [Inferred] line;
//   3. each quote, split where the user's lines were joined ('/') or a part was skipped ('…',
//      '...', '(…)', '[…]'), is found when ONE text holds all its pieces in order: one of the
//      file's [User] quotes before the write, one person's message in this session's
//      transcript (core/user-words findUserQuotes), one [User] quote of a cited document
//      (never the file being written), or one person's message in a cited session's
//      transcript (the same folder, a file name starting with the id). Pieces are compared in
//      core/user-words squeeze form, once as written and once without markdown backslash
//      escapes and a final period (marks a copy may add); either form found is enough.
// A transcript read that runs out of time, or a transcript that holds no person's message (a
// `claude -p` session: core/user-words 'unknown'), lets the quotes it was asked about pass.
// Rules 1 and 2 need no transcript. Fails open: any error allows the write.
// A [User] line starts with the tag, after optional indentation, '>' and a list marker, in
// bold (**[User]**) or not, or is a table row whose first cell starts with it (the rest of
// the row is its body); a line inside a fenced code block is an example, not a record, and
// is not checked. A part cut from a longer sentence of the person's still passes: text
// matching cannot tell a fair excerpt from one that changes the meaning.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('../constants');
const { DOC_TYPES, TICKET_ID_SOURCE, docDirsPattern } = require('./doc-types');
const { findDocument } = require('./doc-lookup');
const { fileWrites } = require('./tool-shape');
const { DEFAULT_TIME_BUDGET_MS, UNKNOWN, findUserQuotes, squeeze } = require('./user-words');

const USER_TAG = '[User]';
const QUOTE_PAIRS = [['「', '」'], ['“', '”']];
// Where the user's lines were joined or a part was skipped (D193 Plan, Values; Plan revision
// 2026-12-02 21:39 added the bracketed skips and '/' without spaces).
const PIECE_SEPARATORS = ['(…)', '[…]', '(...)', '[...]', '/', '…', '...'];
const HEAD_CHARS = 80;

const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LINE_START = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/;
const TABLE_ROW = /^\s*(?:>\s*)*\|/;
const BOLD = '**';
const FENCE = /^\s*(```|~~~)/;
const WORDY = /[\p{L}\p{N}]/u;
const PIECE_SPLIT = new RegExp(PIECE_SEPARATORS.map(separator => `\\s*${escape(separator)}\\s*`).join('|'), 'u');
// Marks a copy may add to the person's words: a markdown backslash before punctuation, and a
// final period.
const MARKDOWN_ESCAPE = /\\(?=[\p{P}\p{S}])/gu;
const FINAL_PERIOD = /[.。]+$/u;

// Source notes: a document ID (a core/doc-types prefix and three digits, or a ticket ID), an
// earlier session id (at least its first eight hex digits), a date.
const DOC_ID_SOURCE = `(?:${TICKET_ID_SOURCE}|(?:${DOC_TYPES.map(type => escape(type.prefix)).join('|')})\\d{3})`;
const SESSION_SOURCE = '[Ss](?:ession|ESSION)\\s+[0-9a-fA-F]{8}[0-9a-fA-F-]*';
const DATE_SOURCE = '\\d{4}-\\d{2}-\\d{2}(?:[ T]\\d{1,2}:\\d{2}(?::\\d{2})?)?';
const NOTE_TOKEN = `(?:${DOC_ID_SOURCE}|${SESSION_SOURCE}|${DATE_SOURCE})`;
const SOURCE_NOTE = new RegExp(`\\(\\s*${NOTE_TOKEN}(?:\\s*,\\s*${NOTE_TOKEN})*\\s*\\)`, 'gu');
const DOC_ID = new RegExp(`^${DOC_ID_SOURCE}$`);
const SESSION_ID = /^session\s+([0-9a-fA-F]{8}[0-9a-fA-F-]*)$/i;

// "<before>.crabshell/<document folder>/": group 1 the text before the storage root, group 3
// the folder.
const DOC_PATH = new RegExp(`(^|/)(${docDirsPattern(() => true)})/`);

// Why a line is blocked: the cause part of the block text (the wording approved in D193).
const PROBLEMS = {
  noQuote: () => 'It has no quote in 「」 or “”',
  outside: text => `It has words outside the quotes and the source: ${text}`,
  notFound: quotes => `${quotes.length > 1 ? 'These quotes are' : 'This quote is'} not in one user message of this session (its parts in the order written), this file's [User] lines before the write or a cited source: ${quotes.map(quote => `「${quote}」`).join(' ')}`,
};

function blockText(head, problem) {
  return `[User] line blocked: ${head}. A [User] line holds only the user's own words in 「」 or “” quotes, copied from their message (join their lines with ' / ', mark a skipped part with '…'; each quote's parts in the order the user wrote them, from one message), plus an optional source in parentheses: a Crabshell document ID whose [User] lines hold the same words (D185), an earlier session id (session 1a2b3c4d) or a date. ${problem}. Your reading of their words goes on its own [Inferred] line; with no user constraint, leave the [User] line out.`;
}

const forward = value => String(value).replace(/\\/g, '/');
const linesOf = text => String(text).replace(/\r\n?/g, '\n').split('\n');
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// The document a path is in: { storageRoot, folder } (forward slashes), or null.
function documentPath(filePath) {
  const normalized = forward(filePath);
  if (!/\.md$/i.test(normalized)) return null;
  const match = DOC_PATH.exec(normalized);
  if (!match) return null;
  return { storageRoot: normalized.slice(0, match.index + match[1].length) + STORAGE_ROOT, folder: match[3] };
}

// The text after tag at the start of text, bare or in bold (**[User]**), or null.
function taggedStart(text, tag) {
  if (text.startsWith(tag)) return text.slice(tag.length);
  const bold = BOLD + tag;
  if (!text.startsWith(bold)) return null;
  const after = text.slice(bold.length);
  return after.startsWith(BOLD) ? after.slice(BOLD.length) : after;
}

// The body of a tagged line, or null: a line that starts with the tag after indentation, '>'
// and a list marker, or a table row whose first cell starts with it (the body is the rest of
// the row, its cell bars read as spaces).
function tagBody(raw, tag) {
  if (TABLE_ROW.test(raw)) {
    const cells = raw.slice(raw.indexOf('|') + 1).split('|');
    const rest = taggedStart(cells[0].trimStart(), tag);
    return rest === null ? null : [rest, ...cells.slice(1)].join(' ');
  }
  return taggedStart(raw.slice(LINE_START.exec(raw)[0].length), tag);
}

// The lines of text that carry tag (outside fenced code): [{ line, body }], where line is the
// whole line trimmed and body the text after the tag.
function taggedLines(text, tag) {
  const found = [];
  let fenced = false;
  for (const raw of linesOf(text)) {
    if (FENCE.test(raw)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const body = tagBody(raw, tag);
    if (body !== null) found.push({ line: raw.trim(), body });
  }
  return found;
}

// The quotes of a text, read in matched pairs: an opening mark starts a quote, marks of the
// same pair inside it nest, and the quote ends at the closing mark that matches the opening
// one; marks of the other pair inside are plain text. An opening mark with no matching close
// is plain text. Returns { quotes, outside }: outside is the text with each quote replaced by
// a space.
function readQuotes(text) {
  const quotes = [];
  let outside = '';
  let at = 0;
  while (at < text.length) {
    const pair = QUOTE_PAIRS.find(([open]) => text.startsWith(open, at));
    if (pair) {
      const [open, close] = pair;
      let depth = 1;
      let end = at + open.length;
      while (end < text.length && depth) {
        if (text.startsWith(open, end)) { depth++; end += open.length; }
        else if (text.startsWith(close, end)) { depth--; end += close.length; }
        else end++;
      }
      if (!depth) {
        quotes.push(text.slice(at + open.length, end - close.length));
        outside += ' ';
        at = end;
        continue;
      }
    }
    outside += text[at];
    at++;
  }
  return { quotes, outside };
}

const piecesOf = text => text.split(PIECE_SPLIT).map(piece => piece.trim()).filter(piece => WORDY.test(piece));

// A [User] line read: its quotes (each with its wordy pieces), the text left outside the
// quotes and source notes, and the document and session ids it cites.
function parseUserLine(body) {
  const read = readQuotes(body);
  const quotes = [];
  for (const text of read.quotes) {
    const pieces = piecesOf(text);
    if (pieces.length) quotes.push({ text, pieces });
  }
  const docIds = [];
  const sessionIds = [];
  for (const note of read.outside.matchAll(SOURCE_NOTE)) {
    for (const token of note[0].slice(1, -1).split(',').map(part => part.trim())) {
      if (DOC_ID.test(token)) docIds.push(token);
      const session = SESSION_ID.exec(token);
      if (session) sessionIds.push(session[1].toLowerCase());
    }
  }
  const leftover = read.outside.replace(SOURCE_NOTE, ' ').replace(/\s+/g, ' ').trim();
  return { quotes, leftover: WORDY.test(leftover) ? leftover : '', docIds, sessionIds };
}

// Every quote of the [User] lines of a text, in comparison form.
function userQuotes(text) {
  const quotes = [];
  for (const { body } of taggedLines(text, USER_TAG)) {
    for (const quote of readQuotes(body).quotes) quotes.push(squeeze(quote));
  }
  return quotes.filter(Boolean);
}

// The forms a quote is looked up in, each its pieces in comparison form: as written, and
// without markdown backslash escapes and final periods when that differs.
function quoteForms(pieces) {
  const written = pieces.map(squeeze).filter(Boolean);
  const cleaned = pieces.map(piece => squeeze(piece.replace(MARKDOWN_ESCAPE, '').replace(FINAL_PERIOD, ''))).filter(Boolean);
  const forms = [written];
  if (cleaned.length && cleaned.join('\n') !== written.join('\n')) forms.push(cleaned);
  return forms.filter(form => form.length);
}

// Whether text holds the keys in order, each starting at or after the end of the one before.
function holdsInOrder(text, keys) {
  let at = 0;
  for (const key of keys) {
    const found = text.indexOf(key, at);
    if (found === -1) return false;
    at = found + key.length;
  }
  return true;
}

const foundInQuotes = (forms, quotes) => forms.some(form => quotes.some(quote => holdsInOrder(quote, form)));

const readText = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// The text a write leaves in the file, or null when it cannot be known (an Edit whose old
// text is not in the file fails, so nothing is written).
function resultText(write, before) {
  if (write.kind === 'whole') return linesOf(write.content).join('\n');
  if (write.kind !== 'edit') return null;
  const oldText = linesOf(write.oldString).join('\n');
  const newText = linesOf(write.newString).join('\n');
  if (!oldText) return before === '' ? newText : null;
  if (!before.includes(oldText)) return null;
  return write.replaceAll ? before.split(oldText).join(newText) : before.replace(oldText, () => newText);
}

// The [User] quotes of the cited documents, except the file being written.
function citedDocumentQuotes(docIds, storageRoot, currentFile) {
  const quotes = [];
  for (const id of new Set(docIds)) {
    const prefix = id.includes('_') ? id.split('_').pop()[0] : id[0];
    const type = DOC_TYPES.find(row => row.prefix === prefix);
    if (!type) continue;
    const file = findDocument(storageRoot, type.dir, id);
    if (!file || comparable(file) === comparable(currentFile)) continue;
    const text = readText(file);
    if (text) quotes.push(...userQuotes(text));
  }
  return quotes;
}

const comparable = file => {
  const normalized = forward(path.resolve(file));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
};

// The transcripts of cited sessions: files in the session transcript's folder whose name
// starts with the cited id.
function citedTranscripts(sessionIds, transcriptPath) {
  if (!sessionIds.length || typeof transcriptPath !== 'string' || !transcriptPath) return [];
  let names;
  try { names = fs.readdirSync(path.dirname(transcriptPath)); } catch { return []; }
  const files = [];
  for (const id of new Set(sessionIds)) {
    for (const name of names) {
      if (name.toLowerCase().startsWith(id) && name.endsWith('.jsonl')) files.push(path.join(path.dirname(transcriptPath), name));
    }
  }
  return [...new Set(files)];
}

// Looks quotes up in a transcript. items: [{ forms }]. Returns, per item, true when one of its
// forms is in one person's message, or when the answer is 'unknown'.
function lookUp(items, transcriptPath, options) {
  const flat = [];
  const owner = [];
  items.forEach((item, index) => item.forms.forEach(form => { flat.push(form); owner.push(index); }));
  if (!flat.length) return items.map(() => true);
  // Every read of one hook call shares its time budget: a lookup gets what the ones before it left.
  const timeBudgetMs = Number.isFinite(options.deadline) ? Math.max(0, options.deadline - Date.now()) : options.timeBudgetMs;
  const result = findUserQuotes(transcriptPath, flat, { ...options, timeBudgetMs });
  if (result === UNKNOWN) return items.map(() => true);
  const found = items.map(() => false);
  for (const index of result.found) found[owner[index]] = true;
  return found;
}

// The check of one write: an array of { line, problem } for its blocked lines.
function checkWrite(payload, write, projectDir, options) {
  if (write.kind !== 'whole' && write.kind !== 'edit') return [];
  const base = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : projectDir;
  const file = path.resolve(base || '.', write.path);
  const doc = documentPath(file);
  if (!doc) return [];
  const before = linesOf(readText(file) || '').join('\n');
  const after = resultText(write, before);
  if (after === null) return [];
  const old = new Set(linesOf(before).map(line => line.trim()));
  const added = taggedLines(after, USER_TAG).filter(({ line }) => !old.has(line));
  if (!added.length) return [];

  const beforeQuotes = userQuotes(before);
  const blocked = [];
  const pending = []; // lines with quotes left for the transcripts
  for (const { line, body } of added) {
    const parsed = parseUserLine(body);
    if (!parsed.quotes.length) { blocked.push({ line, problem: PROBLEMS.noQuote() }); continue; }
    if (parsed.leftover) { blocked.push({ line, problem: PROBLEMS.outside(cut(parsed.leftover, HEAD_CHARS)) }); continue; }
    const cited = citedDocumentQuotes(parsed.docIds, doc.storageRoot, file);
    const missing = parsed.quotes.map(quote => ({ quote, forms: quoteForms(quote.pieces) }))
      .filter(item => !foundInQuotes(item.forms, beforeQuotes) && !foundInQuotes(item.forms, cited));
    if (missing.length) pending.push({ line, parsed, missing });
  }
  if (!pending.length) return blocked;

  // One lookup in this session's transcript for every line; its index is kept per session.
  const lookupOptions = { ...options, projectDir: options.projectDir || projectDir };
  if (typeof payload.session_id === 'string' && payload.session_id) lookupOptions.sessionId = payload.session_id;
  const all = pending.flatMap(item => item.missing);
  lookUp(all, payload.transcript_path, lookupOptions).forEach((found, index) => { all[index].found = found; });
  for (const item of pending) {
    let missing = item.missing.filter(entry => !entry.found);
    for (const transcript of citedTranscripts(item.parsed.sessionIds, payload.transcript_path)) {
      if (!missing.length) break;
      const found = lookUp(missing, transcript, lookupOptions);
      missing = missing.filter((entry, index) => !found[index]);
    }
    if (missing.length) blocked.push({ line: item.line, problem: PROBLEMS.notFound(missing.map(entry => entry.quote.text)) });
  }
  return blocked;
}

// payload: a PreToolUse payload. options: core/user-words findUserQuotes options for the
// transcript reads ({ timeBudgetMs, chunkBytes }; projectDir and sessionId are filled in here).
// timeBudgetMs (default DEFAULT_TIME_BUDGET_MS) is the budget of the whole call, shared by
// every transcript it reads, so a write citing several sessions stays inside the hook timeout.
// Returns { reason, log } when a write adds a [User] line that breaks the rules, else null.
function userQuoteDecision(payload, projectDir, options = {}) {
  try {
    if (!payload || typeof payload !== 'object') return null;
    const budget = Number.isFinite(options.timeBudgetMs) && options.timeBudgetMs >= 0 ? options.timeBudgetMs : DEFAULT_TIME_BUDGET_MS;
    const shared = { ...options, deadline: Date.now() + budget };
    const reasons = [];
    const files = [];
    for (const write of fileWrites(payload)) {
      const blocked = checkWrite(payload, write, projectDir, shared);
      if (!blocked.length) continue;
      files.push(`${forward(write.path)} (${blocked.length})`);
      for (const { line, problem } of blocked) reasons.push(blockText(cut(line, HEAD_CHARS), problem));
    }
    if (!reasons.length) return null;
    return {
      reason: reasons.join('\n\n'),
      log: `[USER_QUOTE_GUARD] Blocked ${payload.tool_name} — [User] lines without the user's quoted words: ${files.join(', ')}`,
    };
  } catch {
    return null;
  }
}

module.exports = {
  PIECE_SEPARATORS,
  PROBLEMS,
  QUOTE_PAIRS,
  USER_TAG,
  blockText,
  documentPath,
  parseUserLine,
  taggedLines,
  userQuoteDecision,
};
