'use strict';

// D193 IA-4: a [User] line in a Crabshell document holds only the user's own words. Later
// sessions follow a document's [User] lines as the user's constraints, so a standard Claude
// set itself must not be recorded there as the user's. Checked on every write of a .md file
// in a document folder (core/doc-types) that adds a [User] line the file did not hold before
// the write (a line equal to one already there is not checked):
//   1. the line holds at least one quote in 「」 or “” with words in it;
//   2. with the quotes and an optional source in parentheses removed (Crabshell document IDs,
//      "session <id>", YYYY-MM-DD; several joined by commas), no letter or digit is left:
//      Claude's reading of the words goes on its own [Inferred] line;
//   3. each quote, split where the user's lines were joined (' / ') or a part was skipped
//      ('…', '...'), is found piece by piece in the file's [User] quotes before the write, in
//      the person's words in this session's transcript (core/user-words), in the [User]
//      quotes of a cited document (never the file being written), or in the person's words
//      in a cited session's transcript (the same folder, a file name starting with the id).
// A transcript that cannot be read whole within the limit, or that holds no person's message
// (a `claude -p` session: core/user-words 'unknown'), lets the quotes it was asked about pass. Rules 1 and 2 need no transcript. Fails open: any error allows the write.
// A [User] line starts with the tag, after optional indentation, '>' and a list marker; a
// line inside a fenced code block is an example, not a record, and is not checked.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('../constants');
const { DOC_TYPES, TICKET_ID_SOURCE, docDirsPattern } = require('./doc-types');
const { findDocument } = require('./doc-lookup');
const { fileWrites } = require('./tool-shape');
const { UNKNOWN, findUserWords, squeeze } = require('./user-words');

const USER_TAG = '[User]';
const QUOTE_PAIRS = [['「', '」'], ['“', '”']];
// Where the user's lines were joined or a part was skipped (D193 Plan, Values).
const PIECE_SEPARATORS = [' / ', '…', '...'];
const HEAD_CHARS = 80;

const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LINE_START = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/;
const FENCE = /^\s*(```|~~~)/;
const WORDY = /[\p{L}\p{N}]/u;
const QUOTE = new RegExp(QUOTE_PAIRS.map(([open, close]) => `${escape(open)}([^${escape(close)}]*)${escape(close)}`).join('|'), 'gu');
const PIECE_SPLIT = new RegExp(PIECE_SEPARATORS.map(escape).join('|'), 'u');

// Source notes: a document ID (a core/doc-types prefix and three digits, or a ticket ID), an
// earlier session id (at least its first eight hex digits), a date.
const DOC_ID_SOURCE = `(?:${TICKET_ID_SOURCE}|(?:${DOC_TYPES.map(type => escape(type.prefix)).join('|')})\\d{3})`;
const SESSION_SOURCE = 'session\\s+[0-9a-fA-F]{8}[0-9a-fA-F-]*';
const DATE_SOURCE = '\\d{4}-\\d{2}-\\d{2}';
const NOTE_TOKEN = `(?:${DOC_ID_SOURCE}|${SESSION_SOURCE}|${DATE_SOURCE})`;
const SOURCE_NOTE = new RegExp(`\\(\\s*${NOTE_TOKEN}(?:\\s*,\\s*${NOTE_TOKEN})*\\s*\\)`, 'gu');
const DOC_ID = new RegExp(`^${DOC_ID_SOURCE}$`);
const SESSION_ID = /^session\s+([0-9a-fA-F]{8}[0-9a-fA-F-]*)$/;

// "<before>.crabshell/<document folder>/": group 1 the text before the storage root, group 3
// the folder.
const DOC_PATH = new RegExp(`(^|/)(${docDirsPattern(() => true)})/`);

// Why a line is blocked: the cause part of the block text (the wording approved in D193).
const PROBLEMS = {
  noQuote: () => 'It has no quote in 「」 or “”',
  outside: text => `It has words outside the quotes and the source: ${text}`,
  notFound: pieces => `This quote is not in the user's messages of this session, this file's [User] lines before the write or a cited source: 「${pieces.join(' / ')}」`,
};

function blockText(head, problem) {
  return `[User] line blocked: ${head}. A [User] line holds only the user's own words in 「」 or “” quotes, copied from their message (join their lines with ' / ', mark a skipped part with '…'), plus an optional source in parentheses: a Crabshell document ID whose [User] lines hold the same words (D185), an earlier session id (session 1a2b3c4d) or a date. ${problem}. Your reading of their words goes on its own [Inferred] line; with no user constraint, leave the [User] line out.`;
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

// The lines of text that start with tag (outside fenced code): [{ line, body }], where line
// is the whole line trimmed and body the text after the tag.
function taggedLines(text, tag) {
  const found = [];
  let fenced = false;
  for (const raw of linesOf(text)) {
    if (FENCE.test(raw)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const start = LINE_START.exec(raw)[0].length;
    if (!raw.startsWith(tag, start)) continue;
    found.push({ line: raw.trim(), body: raw.slice(start + tag.length) });
  }
  return found;
}

// A [User] line read: its quotes (each with its wordy pieces), the text left outside the
// quotes and source notes, and the document and session ids it cites.
function parseUserLine(body) {
  const quotes = [];
  for (const match of body.matchAll(QUOTE)) {
    const text = match.slice(1).find(group => group !== undefined) || '';
    const pieces = text.split(PIECE_SPLIT).map(piece => piece.trim()).filter(piece => WORDY.test(piece));
    if (pieces.length) quotes.push({ text, pieces });
  }
  const withoutQuotes = body.replace(QUOTE, ' ');
  const docIds = [];
  const sessionIds = [];
  for (const note of withoutQuotes.matchAll(SOURCE_NOTE)) {
    for (const token of note[0].slice(1, -1).split(',').map(part => part.trim())) {
      if (DOC_ID.test(token)) docIds.push(token);
      const session = SESSION_ID.exec(token);
      if (session) sessionIds.push(session[1].toLowerCase());
    }
  }
  const leftover = withoutQuotes.replace(SOURCE_NOTE, ' ').replace(/\s+/g, ' ').trim();
  return { quotes, leftover: WORDY.test(leftover) ? leftover : '', docIds, sessionIds };
}

// Every quote of the [User] lines of a text, in comparison form.
function userQuotes(text) {
  const quotes = [];
  for (const { body } of taggedLines(text, USER_TAG)) {
    for (const match of body.matchAll(QUOTE)) quotes.push(squeeze(match.slice(1).find(group => group !== undefined) || ''));
  }
  return quotes.filter(Boolean);
}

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

// Looks pieces up in a transcript: the pieces not found, or [] when the answer is 'unknown'.
function stillMissing(pieces, transcriptPath, options) {
  if (!pieces.length) return [];
  const result = findUserWords(transcriptPath, pieces, options);
  if (result === UNKNOWN) return [];
  return pieces.filter(piece => !result.found.has(piece));
}

const foundIn = (piece, quotes) => {
  const key = squeeze(piece);
  return quotes.some(quote => quote.includes(key));
};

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
  const pending = []; // lines whose quotes need a transcript
  for (const { line, body } of added) {
    const parsed = parseUserLine(body);
    if (!parsed.quotes.length) { blocked.push({ line, problem: PROBLEMS.noQuote() }); continue; }
    if (parsed.leftover) { blocked.push({ line, problem: PROBLEMS.outside(cut(parsed.leftover, HEAD_CHARS)) }); continue; }
    const cited = citedDocumentQuotes(parsed.docIds, doc.storageRoot, file);
    const missing = parsed.quotes.flatMap(quote => quote.pieces).filter(piece => !foundIn(piece, beforeQuotes) && !foundIn(piece, cited));
    if (missing.length) pending.push({ line, parsed, missing });
  }
  if (!pending.length) return blocked;

  // One read of this session's transcript for every line.
  const sessionMissing = new Set(stillMissing([...new Set(pending.flatMap(item => item.missing))], payload.transcript_path, options));
  for (const item of pending) {
    let missing = item.missing.filter(piece => sessionMissing.has(piece));
    for (const transcript of citedTranscripts(item.parsed.sessionIds, payload.transcript_path)) {
      if (!missing.length) break;
      missing = stillMissing(missing, transcript, options);
    }
    if (missing.length) blocked.push({ line: item.line, problem: PROBLEMS.notFound(missing) });
  }
  return blocked;
}

// payload: a PreToolUse payload. options: { maxBytes, chunkBytes } for the transcript reads.
// Returns { reason, log } when a write adds a [User] line that breaks the rules, else null.
function userQuoteDecision(payload, projectDir, options = {}) {
  try {
    if (!payload || typeof payload !== 'object') return null;
    const reasons = [];
    const files = [];
    for (const write of fileWrites(payload)) {
      const blocked = checkWrite(payload, write, projectDir, options);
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
