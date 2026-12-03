'use strict';

// D193: the words a person wrote in a Claude session, read from its transcript (JSON lines).
// A person's words are (recorded on Claude Code 2.1.330-2.1.334, see
// scripts/fixtures/hook-payloads/user-words/claude-transcript-human-words.json):
//   - a user entry that is not a compact summary, meta text or transcript-only text, and whose
//     promptSource is one of core/prompt-origin HUMAN_SOURCES ("typed", "queued",
//     "suggestion_accepted": a suggestion the person chose to send as their message) or whose
//     turnOrigin is HUMAN_ORIGIN ("human": the desktop app records a typed prompt as
//     promptSource "sdk" with turnOrigin "human"): its message.content when a string, else the
//     text parts of the content list;
//   - a queued_command attachment whose origin.kind is HUMAN_ORIGIN ("human"), a message the
//     person typed while a turn ran: its attachment.prompt.
// Not a person's words, although some start or join a human turn: a compact summary
// (isCompactSummary, turnOrigin "human"), a worker's or another session's message
// (queued_command origin.kind "peer"), task notifications, tool results, skill text, a
// subagent's brief (no promptSource), a `claude -p` or Agent SDK prompt (promptSource and
// turnOrigin "sdk": a person or a program may have sent it).
// Words are compared with every whitespace character removed: a piece is found when one
// person's text contains it. A transcript read to its start without one person's message
// (a `claude -p` session, an older desktop session) cannot tell whose words a piece is:
// the answer is 'unknown'.

const { HUMAN_ORIGIN, HUMAN_SOURCES, scanBackward } = require('./prompt-origin');

const UNKNOWN = 'unknown';
// At most this much of the transcript's end is read; a piece not found by then is 'unknown'.
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
// The read step backwards from the end (core/prompt-origin scanBackward).
const DEFAULT_CHUNK_BYTES = 1024 * 1024;
const QUEUED_COMMAND = 'queued_command';
const ATTACHMENT = 'attachment';
// A line is parsed only when it holds one of these: the field user entries carry their
// source in, or the attachment type. A tool result that only mentions them is parsed and
// then rejected by its fields.
const LINE_MARKERS = ['"promptSource"', `"${QUEUED_COMMAND}"`].map(text => Buffer.from(text));

const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback);

// The comparison form: Unicode NFC, every whitespace character removed.
function squeeze(text) {
  return String(text == null ? '' : text).normalize('NFC').replace(/\s+/gu, '');
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => part && part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n');
}

// The person's text a transcript entry carries, or null.
function humanText(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.type === 'user') {
    if (entry.isCompactSummary || entry.isMeta || entry.isVisibleInTranscriptOnly) return null;
    if (!HUMAN_SOURCES.includes(entry.promptSource) && entry.turnOrigin !== HUMAN_ORIGIN) return null;
    return textOf(entry.message && entry.message.content) || null;
  }
  const attachment = entry.type === ATTACHMENT ? entry.attachment : null;
  if (attachment && attachment.type === QUEUED_COMMAND && attachment.origin && attachment.origin.kind === HUMAN_ORIGIN) {
    return textOf(attachment.prompt) || null;
  }
  return null;
}

// transcriptPath: a Claude session transcript. pieces: the strings to look for (a piece with
// nothing left after squeeze() is ignored). options: { maxBytes, chunkBytes }.
// Reads from the end backwards and stops once every piece is found. Returns
// { found: Set of the given pieces found, complete: true when every piece was found }, or
// 'unknown' when the file cannot be read, when the read limit came before the file's start
// while a piece was still missing, or when a piece is missing and the whole file held no
// person's message. Never throws.
function findUserWords(transcriptPath, pieces, options = {}) {
  try {
    if (typeof transcriptPath !== 'string' || !transcriptPath) return UNKNOWN;
    const wanted = new Map(); // squeezed piece -> the given pieces with that form
    for (const piece of pieces || []) {
      const key = squeeze(piece);
      if (!key) continue;
      if (!wanted.has(key)) wanted.set(key, []);
      wanted.get(key).push(piece);
    }
    const found = new Set();
    if (!wanted.size) return { found, complete: true };
    let people = false; // a person's message was read
    const maxBytes = positive(options.maxBytes, DEFAULT_MAX_BYTES);
    const chunkBytes = positive(options.chunkBytes, DEFAULT_CHUNK_BYTES);
    const outcome = scanBackward(transcriptPath, maxBytes, chunkBytes, line => {
      if (!LINE_MARKERS.some(marker => line.includes(marker))) return null;
      let entry;
      try { entry = JSON.parse(line.toString('utf8')); } catch { return null; } // a line still being written
      const text = humanText(entry);
      if (!text) return null;
      people = true;
      const haystack = squeeze(text);
      for (const [key, given] of wanted) {
        if (!haystack.includes(key)) continue;
        for (const piece of given) found.add(piece);
        wanted.delete(key);
      }
      return wanted.size ? null : 'all';
    });
    if (outcome === 'limit' && wanted.size) return UNKNOWN;
    if (wanted.size && !people) return UNKNOWN;
    return { found, complete: wanted.size === 0 };
  } catch {
    return UNKNOWN;
  }
}

module.exports = { DEFAULT_MAX_BYTES, UNKNOWN, findUserWords, humanText, squeeze };
