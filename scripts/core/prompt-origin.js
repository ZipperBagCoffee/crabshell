'use strict';

// D189: who started a prompt. Claude Code writes every user entry of a prompt to the session
// transcript with the prompt's promptId (the hook payload's prompt_id), and the entry that
// starts the prompt also carries promptSource and turnOrigin; the prompt's tool results and
// skill text carry neither (recorded on Claude Code 2.1.319 and 2.1.332, see
// scripts/fixtures/hook-payloads/skill-check/claude-transcript-prompt-origins.json).
// A prompt the user typed, queued or accepted as a suggestion has turnOrigin "human"; a
// scheduled heartbeat, a task notification or another session's message has other values.
// Only the two values that mean a person are named here; any other value is "not typed".
//   'typed'   an entry of this prompt has promptSource "typed" or turnOrigin "human";
//   'other'   the whole prompt was read, its entries carry the fields, none of them those values;
//   'unknown' no transcript, no entry, no field, or the prompt's start lies beyond the read
//             limit. Callers treat it as typed, so a check that cannot tell keeps running.
// Only 'typed' is kept per prompt in session state; 'other' and 'unknown' are not kept, so a
// human message arriving later under the same promptId (or a transcript written later) is still seen.

const fs = require('fs');
const { readSessionState, writeSessionState } = require('./session-state');
const { sessionId, turnId } = require('./turn-id');

const TYPED = 'typed';
const OTHER = 'other';
const UNKNOWN = 'unknown';
const STATE_NAME = 'prompt-origin';
// The recorded values that mean a person started the prompt.
const TYPED_SOURCE = 'typed';
const HUMAN_ORIGIN = 'human';
// promptSource of a prompt the user typed while a turn was running (D193, core/user-words).
// classify() below keeps reading only TYPED_SOURCE and HUMAN_ORIGIN.
const QUEUED_SOURCE = 'queued';
// promptSource of a prompt suggestion the person accepted and sent as their message: Claude
// Code proposed the text, the person chose to send it (D193_T003: a user's plan approval
// was recorded this way).
const SUGGESTION_SOURCE = 'suggestion_accepted';
// The promptSource values whose text a person sent as their own message.
const HUMAN_SOURCES = [TYPED_SOURCE, QUEUED_SOURCE, SUGGESTION_SOURCE];
// At most this much of the transcript's end is read (the same limit as currentTurn in
// core/transcript.js), in steps of chunkBytes from the end backwards.
const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a; // never part of a multi-byte UTF-8 character, so lines split safely as bytes

const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback);

// Calls visit(lineBuffer) for each whole line, newest first, until it returns a value.
// Returns that value, 'start' when the read reached the file's first byte, or 'limit'.
// The oldest line of a read that stops before the file's start may be cut, so it is skipped.
function scanBackward(file, maxBytes, chunkBytes, visit) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const floor = Math.max(0, size - maxBytes);
    let position = size;
    let carry = Buffer.alloc(0); // the start of a line whose beginning is not read yet
    while (position > floor) {
      const length = Math.min(chunkBytes, position - floor);
      position -= length;
      const chunk = Buffer.alloc(length);
      fs.readSync(fd, chunk, 0, length, position);
      const buffer = carry.length ? Buffer.concat([chunk, carry]) : chunk;
      let end = buffer.length;
      for (let i = buffer.length - 1; i >= 0; i--) {
        if (buffer[i] !== NEWLINE) continue;
        const found = visit(buffer.subarray(i + 1, end));
        if (found) return found;
        end = i;
      }
      carry = buffer.subarray(0, end);
    }
    if (floor > 0) return 'limit';
    return (carry.length && visit(carry)) || 'start';
  } finally {
    fs.closeSync(fd);
  }
}

function classify(file, prompt, maxBytes, chunkBytes) {
  let seen = false; // an entry of this prompt was read
  let fields = false; // one of them carries promptSource or turnOrigin
  const outcome = scanBackward(file, maxBytes, chunkBytes, line => {
    const text = line.toString('utf8');
    if (!text.includes('"promptId"')) return null; // only user entries carry it
    let entry;
    try { entry = JSON.parse(text); } catch { return null; } // a line still being written
    if (!entry || entry.type !== 'user' || typeof entry.promptId !== 'string') return null;
    // An older prompt's entry: this prompt's entries all lie after it (one prompt's entries
    // are written together; checked on two real transcripts).
    if (entry.promptId !== prompt) return seen ? 'boundary' : null;
    seen = true;
    if (entry.promptSource === TYPED_SOURCE || entry.turnOrigin === HUMAN_ORIGIN) return TYPED;
    if (entry.promptSource !== undefined || entry.turnOrigin !== undefined) fields = true;
    return null;
  });
  if (outcome === TYPED) return TYPED;
  return fields && (outcome === 'boundary' || outcome === 'start') ? OTHER : UNKNOWN;
}

// payload: a Claude hook payload with transcript_path and prompt_id. options: { maxBytes, chunkBytes }.
// Never throws: anything it cannot read gives 'unknown'.
function promptOrigin(payload, projectDir, options = {}) {
  try {
    const prompt = turnId(payload || {});
    const file = payload && payload.transcript_path;
    if (!prompt || typeof file !== 'string' || !file) return UNKNOWN;
    const session = sessionId(payload);
    const saved = session ? readSessionState(projectDir, session, STATE_NAME, null) : null;
    if (saved && saved.promptId === prompt && saved.origin === TYPED) return TYPED;
    const origin = classify(file, prompt, positive(options.maxBytes, DEFAULT_MAX_BYTES), positive(options.chunkBytes, DEFAULT_CHUNK_BYTES));
    if (origin === TYPED && session) {
      try {
        writeSessionState(projectDir, session, STATE_NAME, { promptId: prompt, origin, updatedAt: new Date().toISOString() });
      } catch {} // unsaved: the next call reads the transcript again
    }
    return origin;
  } catch {
    return UNKNOWN;
  }
}

module.exports = { HUMAN_ORIGIN, HUMAN_SOURCES, OTHER, QUEUED_SOURCE, STATE_NAME, SUGGESTION_SOURCE, TYPED, TYPED_SOURCE, UNKNOWN, promptOrigin, scanBackward };
