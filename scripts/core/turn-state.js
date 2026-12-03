'use strict';
// What one host turn has seen so far (D147_T002): whether the fixed rule block was already
// added, and the intent of the latest text the user wrote. Kept per session
// (core/session-state), so sessions in one project never share it. A payload without a
// session or turn number has no turn state: callers fall back to their old behavior.
// The memory notices (core/memory-notice) go on the turn's first prompt only (D149).

const { readSessionState, writeSessionState } = require('./session-state');
const { turnId, sessionId } = require('./turn-id');
const crypto = require('crypto');

const STATE_NAME = 'turn';

// Records one prompt of the current turn. `injecting`: this prompt is the one that may add
// the block (the injection frequency did not skip it). `userAuthored`: the prompt holds
// text the user wrote (core/turn-intent userAuthoredText). `userTyped`: optional boolean
// from UserPromptSubmit (isUserTypedPrompt); once true in a turn, later non-user prompts
// under the same turnId do not overwrite it. Returns { sameTurn, newTurn }:
// sameTurn — the block was already added earlier in this turn; newTurn — this is the
// turn's first prompt (always true without a session or turn number).
function notePrompt(projectDir, payload = {}, { intent = 'default', userAuthored = false, injecting = true, userTyped } = {}) {
  try {
    const session = sessionId(payload);
    const turn = turnId(payload);
    if (!session || !turn) return { sameTurn: false, newTurn: true };
    const stored = readSessionState(projectDir, session, STATE_NAME, null);
    const continuing = Boolean(stored && stored.turnId === turn);
    const sameTurn = continuing && stored.rulesInjected === true;
    const next = {
      ...(continuing ? stored : {}),
      turnId: turn,
      rulesInjected: sameTurn || Boolean(injecting),
      lastUserIntent: continuing ? stored.lastUserIntent || null : null,
      lastUserAt: continuing ? stored.lastUserAt || null : null,
    };
    if (userAuthored) {
      next.lastUserIntent = intent;
      next.lastUserAt = new Date().toISOString();
    }
    if (typeof userTyped === 'boolean') {
      next.userTyped = continuing && stored.userTyped === true ? true : userTyped;
    }
    writeSessionState(projectDir, session, STATE_NAME, next);
    return { sameTurn, newTurn: !continuing };
  } catch (_) {
    return { sameTurn: false, newTurn: true };
  }
}

// The intent of the latest text the user wrote in this turn, or null when this turn has
// no record (another turn, or no session/turn number).
function latestUserIntent(projectDir, payload = {}) {
  try {
    const session = sessionId(payload);
    const turn = turnId(payload);
    if (!session || !turn) return null;
    const stored = readSessionState(projectDir, session, STATE_NAME, null);
    return stored && stored.turnId === turn ? stored.lastUserIntent || null : null;
  } catch (_) {
    return null;
  }
}

// Whether UserPromptSubmit recorded this turn as user-typed (true/false), or null when
// this turn has no stored boolean (another turn, older record, or no session/turn number).
function promptUserTyped(projectDir, payload = {}) {
  try {
    const session = sessionId(payload);
    const turn = turnId(payload);
    if (!session || !turn) return null;
    const stored = readSessionState(projectDir, session, STATE_NAME, null);
    return stored && stored.turnId === turn && typeof stored.userTyped === 'boolean' ? stored.userTyped : null;
  } catch (_) {
    return null;
  }
}

// Leaves out of a later prompt's context every section whose text the turn already
// received (D194_T002): the queued messages of one turn (same prompt_id) re-ran the
// workflow, ticket-status and memory-snippet builders and added the same text again.
// `sections` is { name: text | null }; the result has the same names with a repeated text
// replaced by ''. Only a text different from the one last added in this turn passes, so a
// section that changed (another snippet matched, a ticket changed status) is still added.
// The hash of each added text is kept in the turn state, which a new turn starts empty.
// Without a session or turn number, or on any error, every section passes unchanged.
function filterRepeatedSections(projectDir, payload = {}, sections = {}, { sameTurn = false } = {}) {
  try {
    const session = sessionId(payload);
    const turn = turnId(payload);
    if (!session || !turn) return sections;
    const stored = readSessionState(projectDir, session, STATE_NAME, null);
    if (!stored || stored.turnId !== turn) return sections;
    const hashes = { ...(stored.sectionHashes || {}) };
    const result = {};
    let changed = false;
    for (const [name, text] of Object.entries(sections)) {
      if (!text) { result[name] = text; continue; }
      const hash = crypto.createHash('sha1').update(text).digest('hex');
      if (sameTurn && hashes[name] === hash) { result[name] = ''; continue; }
      result[name] = text;
      if (hashes[name] !== hash) { hashes[name] = hash; changed = true; }
    }
    if (changed) writeSessionState(projectDir, session, STATE_NAME, { ...stored, sectionHashes: hashes });
    return result;
  } catch (_) {
    return sections;
  }
}

module.exports = { notePrompt, latestUserIntent, promptUserTyped, filterRepeatedSections, STATE_NAME };
