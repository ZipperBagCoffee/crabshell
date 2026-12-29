'use strict';

// D193: the words a person wrote in a Claude session, read from its transcript (JSON lines).
// D249: an agy transcript is read the same way: every input the session received, also one typed
// while it worked. agy does not say who sent an input, so the result is not signed.
// A person's words (shapes recorded on Claude Code 2.1.296-2.1.335, see
// scripts/fixtures/hook-payloads/user-words/):
//   a. a user entry that is not a compact summary, meta text or transcript-only text, that
//      carries promptSource, and whose promptSource is one of core/prompt-origin HUMAN_SOURCES
//      ("typed", "queued", "suggestion_accepted": a suggestion the person chose to send) or
//      whose turnOrigin is HUMAN_ORIGIN ("human": the desktop app records a typed prompt as
//      promptSource "sdk" with turnOrigin "human"): its message.content when a string, else
//      the text parts of the content list. A user entry with turnOrigin "human" and no
//      promptSource is not one: the ones recorded are command output (<bash-stdout>,
//      <local-command-stdout>);
//      a queued_command attachment whose origin.kind is HUMAN_ORIGIN, a message the person
//      typed while a turn ran: its attachment.prompt;
//   b. the answers of an AskUserQuestion call: a user entry whose toolUseResult holds a
//      'questions' list and an 'answers' object and whose tool_result answers a tool_use of
//      ASK_TOOL seen earlier in the same transcript: each value of 'answers' (the keys are the
//      questions, Claude's words). A picked option label is Claude's wording the person chose;
//   c. the note a person typed when denying a tool call: a user entry with a tool_result part
//      marked is_error whose text starts with DENIAL_START and holds DENIAL_SAID, whose
//      toolUseResult is a string and which carries userFeedback (Claude Code sets that field
//      only from the person's answer in the permission dialog): the text after DENIAL_SAID;
//   d. the arguments of a slash command the person typed: a user entry whose content is a
//      string starting with <command-message> or <command-name>, not meta or compact, not made
//      by a tool call (sourceToolUseID: a skill Claude invoked), whose turnOrigin, promptSource
//      and origin are absent or a person's: the text inside <command-args>. When an entry of
//      the same prompt (promptId) carries a turnOrigin, the args count only if it is "human"
//      (a scheduled or peer prompt that runs a command is not the person's).
// b, c and d never count in a session run by a program (PROGRAM_ENTRYPOINTS: claude -p and
// the Agent SDK, where a program answers questions and permission prompts).
// Not a person's words: a compact summary, a worker's or another session's message
// (queued_command origin.kind "peer"), task notifications, scheduled and system turns, other
// tool results, skill text, a subagent's brief, a claude -p or Agent SDK prompt (promptSource
// and turnOrigin "sdk": a person or a program may have sent it), Claude's own text.
//
// The person's texts of a transcript are kept in an index in session state (STATE_NAME): the
// file is read forward from the saved byte offset with one fixed buffer, so a later call reads
// only the bytes appended since. A call stops reading when its time budget is spent (after at
// least one buffer, so every call makes progress) and the next call goes on from there.
// Words are compared in squeeze() form. A quote is found when one person's text holds all its
// pieces in order. A transcript read to its end without one person's message (a claude -p
// session, an older desktop session) cannot tell whose words a quote is: the answer is
// 'unknown'; so is a quote still missing when the time budget ran out.

const fs = require('fs');
const path = require('path');
const { isAgyEntry, isShortening, lastAgyUserMessage } = require('./agy-transcript');
const { HUMAN_ORIGIN, HUMAN_SOURCES } = require('./prompt-origin');
const { readSessionState, writeSessionState } = require('./session-state');

const UNKNOWN = 'unknown';
const STATE_NAME = 'user-words-index';
// Bump whenever the person-words rule (humanText, commandArgs, the turn check in absorb) or
// squeeze() changes: a saved index of another version is rebuilt from the file's start.
const INDEX_VERSION = 3;
// The read buffer: the only memory that a read needs besides one line longer than it.
const DEFAULT_CHUNK_BYTES = 8 * 1024 * 1024;
// Reading stops after this much time in one call (the PreToolUse hook timeout is 90 s).
const DEFAULT_TIME_BUDGET_MS = 20000;
// A line longer than this that holds a marker is skipped instead of parsed.
const MAX_LINE_BYTES = 64 * 1024 * 1024;
const NEWLINE = 0x0a; // never part of a multi-byte UTF-8 character, so lines split safely as bytes

const QUEUED_COMMAND = 'queued_command';
const ATTACHMENT = 'attachment';
const ASK_TOOL = 'AskUserQuestion';
// The entrypoints of sessions a program runs (Claude Code groups them as its SDK entrypoints).
const PROGRAM_ENTRYPOINTS = ['sdk-cli', 'sdk-ts', 'sdk-py'];
// The tool_result text of a denied tool call (Claude Code 2.1.335).
const DENIAL_START = "The user doesn't want to proceed with this tool use.";
const DENIAL_SAID = 'To tell you how to proceed, the user said:';
const COMMAND_STARTS = ['<command-message>', '<command-name>'];
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;

// A line is parsed only when it holds one of these: the fields and texts the sources above are
// told by. A line that only mentions one is parsed and then rejected by its fields.
const LINE_MARKERS = [
  '"promptSource"', // a
  `"${QUEUED_COMMAND}"`, // a
  '"turnOrigin"', // d: the turn of a command's prompt
  '"answers"', // b
  `"name":"${ASK_TOOL}"`, // b: the question a result answers
  '"userFeedback"', // c
  '<command-args>', // d
  '"USER_INPUT"', // agy: an input
  '"CHECKPOINT"', // agy: the conversation was shortened
].map(text => Buffer.from(text));
const MARKER_TAIL = Math.max(...LINE_MARKERS.map(marker => marker.length)) - 1;
// A read buffer holds at least two of the longest marker, so one split between two reads is
// still seen.
const MIN_CHUNK_BYTES = 2 * (MARKER_TAIL + 1);

const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback);
const nonNegative = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const forward = value => String(value).replace(/\\/g, '/');

// Apostrophe-like and double-quote-like marks, compared as ' and ".
const APOSTROPHES = /[‘’‛′]/gu;
const DOUBLE_QUOTES = /[“”„″]/gu;
const unifyMarks = text => text.replace(APOSTROPHES, "'").replace(DOUBLE_QUOTES, '"');

// The comparison form: Unicode NFKC (full-width letters and digits become plain ones), quote
// marks unified, every whitespace character removed. The marks are unified before NFKC too:
// NFKC turns U+2033 into two U+2032, which would no longer compare as ".
function squeeze(text) {
  return unifyMarks(unifyMarks(String(text == null ? '' : text)).normalize('NFKC')).replace(/\s+/gu, '');
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => part && part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n');
}

const toolResults = entry => {
  const content = entry.message && entry.message.content;
  return Array.isArray(content) ? content.filter(part => part && part.type === 'tool_result') : [];
};

const hidden = entry => Boolean(entry.isCompactSummary || entry.isMeta || entry.isVisibleInTranscriptOnly);

// A session run by a program, or an entry another sender started.
const fromProgram = entry => PROGRAM_ENTRYPOINTS.includes(entry.entrypoint)
  || (entry.origin !== undefined && !(isObject(entry.origin) && entry.origin.kind === HUMAN_ORIGIN));

// b: the answers of an AskUserQuestion call whose tool_use id is in askIds.
function answerTexts(entry, askIds) {
  const result = entry.toolUseResult;
  if (!isObject(result) || !Array.isArray(result.questions) || !isObject(result.answers)) return [];
  if (!askIds || !toolResults(entry).some(part => askIds.has(part.tool_use_id))) return [];
  const texts = [];
  for (const value of Object.values(result.answers)) {
    if (typeof value === 'string') texts.push(value);
    else if (Array.isArray(value)) texts.push(...value.filter(item => typeof item === 'string'));
  }
  return texts;
}

// c: the note typed when denying a tool call.
function denialTexts(entry) {
  if (typeof entry.userFeedback !== 'string' || !entry.userFeedback.trim()) return [];
  if (typeof entry.toolUseResult !== 'string') return [];
  const texts = [];
  for (const part of toolResults(entry)) {
    if (part.is_error !== true) continue;
    const text = textOf(part.content);
    if (!text.startsWith(DENIAL_START)) continue;
    const at = text.indexOf(DENIAL_SAID);
    if (at >= 0) texts.push(text.slice(at + DENIAL_SAID.length).trim());
  }
  return texts;
}

// The person's texts one transcript entry carries (sources a, b and c), as a list (possibly
// empty). askIds: the tool_use ids of AskUserQuestion calls seen before the entry; without it
// no answer counts. Slash-command arguments (d) need the entries around them: commandArgs.
function humanText(entry, askIds) {
  if (!isObject(entry)) return [];
  if (isAgyEntry(entry)) return [lastAgyUserMessage(entry)].filter(Boolean);
  if (entry.type === ATTACHMENT) {
    const attachment = entry.attachment;
    if (!isObject(attachment) || attachment.type !== QUEUED_COMMAND || !isObject(attachment.origin) || attachment.origin.kind !== HUMAN_ORIGIN) return [];
    const text = textOf(attachment.prompt);
    return text ? [text] : [];
  }
  if (entry.type !== 'user' || hidden(entry)) return [];
  const texts = [];
  if (entry.promptSource !== undefined && (HUMAN_SOURCES.includes(entry.promptSource) || entry.turnOrigin === HUMAN_ORIGIN)) {
    texts.push(textOf(entry.message && entry.message.content));
  }
  if (!fromProgram(entry)) texts.push(...answerTexts(entry, askIds), ...denialTexts(entry));
  return texts.filter(text => typeof text === 'string' && text);
}

// d: the arguments of a slash command in a user entry that may be the person's, or null.
// Whether its prompt is a person's is checked by the caller (absorb) from the entries around it.
function commandArgs(entry) {
  if (!isObject(entry) || entry.type !== 'user' || hidden(entry)) return null;
  if (entry.sourceToolUseID !== undefined || fromProgram(entry)) return null;
  if (entry.turnOrigin !== undefined && entry.turnOrigin !== HUMAN_ORIGIN) return null;
  if (entry.promptSource !== undefined && !HUMAN_SOURCES.includes(entry.promptSource)) return null;
  const content = entry.message && entry.message.content;
  if (typeof content !== 'string') return null;
  const start = content.trimStart();
  if (!COMMAND_STARTS.some(tag => start.startsWith(tag))) return null;
  const match = COMMAND_ARGS.exec(content);
  const text = match ? match[1].trim() : '';
  return text || null;
}

// The index of one transcript: offset (bytes read as whole lines), people (a person's message
// was read), texts (squeeze form), messages (the same texts as the person wrote them, in file
// order: { at, text }, D246), asks (AskUserQuestion ids not answered yet), pending
// (command args whose prompt shows no turn yet: { prompt, text, at }), turn (the last prompt seen
// with a turnOrigin: { prompt, human }), signed (the transcript says who sent each message),
// shortened (the step at which the host last replaced the conversation with a summary; agy only).
const freshEntry = () => ({ offset: 0, people: false, texts: [], messages: [], asks: [], pending: [], turn: null, signed: true, shortened: null });
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
function validEntry(value) {
  return isObject(value)
    && Number.isInteger(value.offset) && value.offset >= 0
    && typeof value.people === 'boolean'
    && strings(value.texts) && strings(value.asks)
    && Array.isArray(value.messages) && value.messages.every(item => isObject(item) && typeof item.text === 'string')
    && Array.isArray(value.pending) && value.pending.every(item => isObject(item) && typeof item.prompt === 'string' && typeof item.text === 'string')
    && (value.turn === null || (isObject(value.turn) && typeof value.turn.prompt === 'string' && typeof value.turn.human === 'boolean'));
}

function keep(scan, text, at) {
  if (typeof text !== 'string' || !text) return;
  scan.people = true;
  const key = squeeze(text);
  if (!key) return;
  scan.texts.add(key);
  scan.messages.push(messageOf(text, at));
}

const messageOf = (text, at) => ({ at: typeof at === 'string' ? at : null, text });
const timeOf = entry => entry.timestamp || entry.created_at;

// Takes one parsed entry into the scan.
function absorb(entry, scan) {
  if (!isObject(entry)) return;
  if (entry.type === 'assistant') {
    const content = entry.message && entry.message.content;
    for (const part of Array.isArray(content) ? content : []) {
      if (part && part.type === 'tool_use' && part.name === ASK_TOOL && typeof part.id === 'string') scan.asks.add(part.id);
    }
    return;
  }
  const at = timeOf(entry);
  if (isAgyEntry(entry)) scan.signed = false;
  if (isShortening(entry)) scan.shortened = entry.step_index;
  for (const text of humanText(entry, scan.asks)) keep(scan, text, at);
  if (entry.type !== 'user') return;
  for (const part of toolResults(entry)) scan.asks.delete(part.tool_use_id); // a call is answered once
  const prompt = typeof entry.promptId === 'string' ? entry.promptId : null;
  const args = commandArgs(entry);
  if (args) {
    if (entry.turnOrigin === HUMAN_ORIGIN || !prompt) keep(scan, args, at);
    else if (scan.turn && scan.turn.prompt === prompt) { if (scan.turn.human) keep(scan, args, at); }
    else scan.pending.push({ prompt, text: args, at });
  }
  if (prompt && typeof entry.turnOrigin === 'string') {
    const human = entry.turnOrigin === HUMAN_ORIGIN;
    scan.pending = scan.pending.filter(item => {
      if (item.prompt !== prompt) return true;
      if (human) keep(scan, item.text, item.at);
      return false;
    });
    scan.turn = { prompt, human };
  }
}

const hasMarker = buffer => LINE_MARKERS.some(marker => buffer.includes(marker));

function parse(line) {
  try { return JSON.parse(line.toString('utf8')); } catch { return null; } // a line still being written
}

// [start, end] of each line in view[from, to) that holds a marker, in file order; view[to - 1]
// is a newline.
function markedLines(view, from, to) {
  const region = view.subarray(from, to);
  const lines = new Map();
  for (const marker of LINE_MARKERS) {
    let at = region.indexOf(marker);
    while (at !== -1) {
      const start = region.lastIndexOf(NEWLINE, at) + 1;
      const end = region.indexOf(NEWLINE, at);
      lines.set(start, end);
      at = region.indexOf(marker, end + 1);
    }
  }
  return [...lines].sort((a, b) => a[0] - b[0]).map(([start, end]) => [from + start, from + end]);
}

function readRange(fd, start, length) {
  const line = Buffer.allocUnsafe(length);
  let done = 0;
  while (done < length) {
    const n = fs.readSync(fd, line, done, length - done, start + done);
    if (n === 0) break;
    done += n;
  }
  return line.subarray(0, done);
}

// Reads the transcript forward from saved.offset into a scan. Returns { scan, offset, ended,
// tail, bytesRead }: offset is just past the last whole line read, ended is true when the read
// reached the file's end, tail holds the person's messages of an unfinished last line (not saved:
// the next call reads that line again).
function readForward(fd, saved, chunkBytes, budgetMs) {
  const scan = {
    people: saved.people,
    texts: new Set(saved.texts),
    messages: [...saved.messages],
    asks: new Set(saved.asks),
    pending: saved.pending.map(item => ({ ...item })),
    turn: saved.turn ? { ...saved.turn } : null,
    signed: saved.signed,
    shortened: saved.shortened,
  };
  const size = fs.fstatSync(fd).size;
  const buffer = Buffer.allocUnsafe(chunkBytes);
  const began = Date.now();
  let position = saved.offset; // the file offset of buffer[0]
  let filled = 0;
  let offset = saved.offset;
  let long = null; // a line longer than the buffer: { start, marked, tail }
  let bytesRead = 0;
  let atEnd = false;
  for (;;) {
    const n = fs.readSync(fd, buffer, filled, chunkBytes - filled, position + filled);
    bytesRead += n;
    if (n === 0) { atEnd = true; break; }
    filled += n;
    const view = buffer.subarray(0, filled);
    let from = 0;
    if (long) {
      const newline = view.indexOf(NEWLINE);
      const piece = newline === -1 ? view : view.subarray(0, newline);
      const joined = Buffer.concat([long.tail, piece]);
      long.marked = long.marked || hasMarker(joined);
      if (newline === -1) {
        long.tail = Buffer.from(joined.subarray(Math.max(0, joined.length - MARKER_TAIL)));
        position += filled;
        filled = 0;
      } else {
        const end = position + newline;
        if (long.marked && end - long.start <= MAX_LINE_BYTES) absorb(parse(readRange(fd, long.start, end - long.start)), scan);
        long = null;
        from = newline + 1;
        offset = position + from;
      }
    }
    if (!long) {
      const last = view.lastIndexOf(NEWLINE);
      if (last >= from) {
        for (const [start, end] of markedLines(view, from, last + 1)) absorb(parse(view.subarray(start, end)), scan);
        from = last + 1;
        offset = position + from;
      }
      const rest = filled - from;
      if (rest === chunkBytes) { // the whole buffer is the start of one line
        long = { start: position, marked: hasMarker(view), tail: Buffer.from(view.subarray(Math.max(0, filled - MARKER_TAIL))) };
        position += filled;
        filled = 0;
      } else {
        buffer.copy(buffer, 0, from, filled);
        position += from;
        filled = rest;
      }
    }
    if (Date.now() - began >= budgetMs) break;
  }
  const ended = atEnd || position + filled >= size;
  const tail = [];
  if (ended && !long && filled > 0 && hasMarker(buffer.subarray(0, filled))) {
    const entry = parse(buffer.subarray(0, filled));
    if (isObject(entry)) {
      const args = commandArgs(entry);
      for (const text of [...humanText(entry, scan.asks), ...(args ? [args] : [])]) tail.push(messageOf(text, timeOf(entry)));
    }
  }
  return { scan, offset, ended, tail, bytesRead };
}

// The person's texts of a transcript after reading what is new: { texts (squeeze form),
// messages ({ at, text } as written, oldest first), people, ended, signed, shortened }, or
// UNKNOWN when the file cannot be read.
function personTexts(transcriptPath, options) {
  const projectDir = typeof options.projectDir === 'string' && options.projectDir ? options.projectDir : null;
  const sessionId = typeof options.sessionId === 'string' && options.sessionId ? options.sessionId : null;
  const saving = Boolean(projectDir && sessionId);
  const debug = isObject(options.debug) ? options.debug : {};
  const key = forward(path.resolve(transcriptPath));
  let state = null;
  if (saving) {
    try { state = readSessionState(projectDir, sessionId, STATE_NAME, null); } catch { state = null; }
  }
  if (!isObject(state) || state.version !== INDEX_VERSION || !isObject(state.files)) state = { version: INDEX_VERSION, files: {} };

  let fd;
  try { fd = fs.openSync(transcriptPath, 'r'); } catch { return UNKNOWN; }
  let read;
  let saved;
  try {
    saved = validEntry(state.files[key]) ? state.files[key] : null;
    if (saved && fs.fstatSync(fd).size < saved.offset) saved = null; // the file was cut or replaced
    debug.rebuilt = !saved;
    const chunkBytes = Math.max(positive(options.chunkBytes, DEFAULT_CHUNK_BYTES), MIN_CHUNK_BYTES);
    read = readForward(fd, saved || freshEntry(), chunkBytes, nonNegative(options.timeBudgetMs, DEFAULT_TIME_BUDGET_MS));
  } finally {
    fs.closeSync(fd);
  }
  const { scan } = read;
  const next = {
    offset: read.offset,
    people: scan.people,
    texts: [...scan.texts],
    messages: scan.messages,
    asks: [...scan.asks],
    pending: scan.pending,
    turn: scan.turn,
    signed: scan.signed,
    shortened: scan.shortened,
  };
  debug.bytesRead = read.bytesRead;
  debug.ended = read.ended;
  debug.offset = read.offset;
  debug.saved = false;
  if (saving && (!saved || read.offset !== saved.offset)) {
    state.files[key] = next;
    try { debug.saved = writeSessionState(projectDir, sessionId, STATE_NAME, state) === true; } catch {} // unsaved: the next call reads again
  }
  // A command whose prompt showed no turn counts as the person's (the person typed it).
  const pendingTexts = next.pending.map(item => squeeze(item.text)).filter(Boolean);
  const tailTexts = read.tail.map(item => squeeze(item.text)).filter(Boolean);
  return {
    texts: [...next.texts, ...pendingTexts, ...tailTexts],
    messages: [...next.messages, ...next.pending.map(item => messageOf(item.text, item.at)), ...read.tail],
    people: next.people || next.pending.length > 0 || read.tail.length > 0,
    ended: read.ended,
    signed: next.signed,
    shortened: next.shortened,
  };
}

// Whether text holds every piece, each starting at or after the end of the one before.
function inOrder(text, pieces) {
  let from = 0;
  for (const piece of pieces) {
    const at = text.indexOf(piece, from);
    if (at === -1) return false;
    from = at + piece.length;
  }
  return true;
}

// transcriptPath: a Claude session transcript. quotes: a list of quotes, each a list of string
// pieces (a piece with nothing left after squeeze() is ignored; a quote with no piece left is
// neither found nor missing). options: { projectDir, sessionId (both needed to keep the index
// in session state; without them the file is read once and nothing is kept), timeBudgetMs
// (DEFAULT_TIME_BUDGET_MS), chunkBytes (DEFAULT_CHUNK_BYTES), debug (an object this call fills
// with bytesRead, rebuilt, ended, offset, saved) }.
// Returns { found: Set of the indexes of the quotes found, complete: true when every quote was
// found }, or 'unknown' when the file cannot be read, when the time budget ran out before the
// file's end while a quote is missing, or when a quote is missing and the whole file held no
// person's message. Never throws.
function findUserQuotes(transcriptPath, quotes, options = {}) {
  try {
    if (typeof transcriptPath !== 'string' || !transcriptPath) return UNKNOWN;
    const wanted = [];
    (Array.isArray(quotes) ? quotes : []).forEach((quote, index) => {
      const pieces = (Array.isArray(quote) ? quote : []).filter(piece => typeof piece === 'string').map(squeeze).filter(Boolean);
      if (pieces.length) wanted.push({ index, pieces });
    });
    const found = new Set();
    if (!wanted.length) return { found, complete: true };
    const index = personTexts(transcriptPath, isObject(options) ? options : {});
    if (index === UNKNOWN) return UNKNOWN;
    for (const quote of wanted) {
      if (index.texts.some(text => inOrder(text, quote.pieces))) found.add(quote.index);
    }
    const missing = found.size < wanted.length;
    if (missing && (!index.ended || !index.people)) return UNKNOWN;
    return { found, complete: !missing };
  } catch {
    return UNKNOWN;
  }
}

module.exports = {
  ASK_TOOL,
  DEFAULT_CHUNK_BYTES,
  DEFAULT_TIME_BUDGET_MS,
  DENIAL_SAID,
  DENIAL_START,
  INDEX_VERSION,
  MAX_LINE_BYTES,
  PROGRAM_ENTRYPOINTS,
  STATE_NAME,
  UNKNOWN,
  commandArgs,
  findUserQuotes,
  hidden,
  humanText,
  personTexts,
  squeeze,
};
