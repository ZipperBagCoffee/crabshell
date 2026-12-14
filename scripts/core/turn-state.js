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

// D222_T004: the task evidence this session already received, across turns (the turn state
// above starts empty each turn). A prompt sends the task resume only when its task or its
// evidence differs from what was last sent, so the same record is not repeated every prompt
// while a correction (new evidence) or a switch (another task) is sent again. The session's
// start and compaction context record what they carried, or forget it when they carried
// none, so a conversation shortened by compaction gets the task again.
const EVIDENCE_STATE = 'progress-sent';

const sessionOf = from => (typeof from === 'string' ? from : sessionId(from || {}));

function readEvidence(projectDir, from) {
  try {
    const session = sessionOf(from);
    return session ? readSessionState(projectDir, session, EVIDENCE_STATE, null) : null;
  } catch (_) {
    return null;
  }
}

// { send, switched, previousId }. `extra` fields are stored beside the record (the session
// start keeps how much logbook it loaded). Without a session id every call sends.
function noteEvidence(projectDir, from, { id, fingerprint, ...extra } = {}) {
  try {
    const session = sessionOf(from);
    if (!session || !id) return { send: true, switched: false, previousId: null };
    const stored = readSessionState(projectDir, session, EVIDENCE_STATE, null);
    const previousId = stored && stored.id ? stored.id : null;
    if (stored && stored.id === id && stored.fingerprint === fingerprint && Object.keys(extra).length === 0) {
      return { send: false, switched: false, previousId };
    }
    writeSessionState(projectDir, session, EVIDENCE_STATE, {
      ...(stored || {}), ...extra, id, fingerprint, sentAt: new Date().toISOString(),
    });
    return { send: true, switched: Boolean(previousId && previousId !== id), previousId };
  } catch (_) {
    return { send: true, switched: false, previousId: null };
  }
}

function forgetEvidence(projectDir, from) {
  try {
    const session = sessionOf(from);
    if (!session) return false;
    const { removeSessionState } = require('./session-state');
    return removeSessionState(projectDir, session, EVIDENCE_STATE);
  } catch (_) {
    return false;
  }
}

// D226: the confirmed project goal this session last received (session start, compaction or a
// prompt that carried "## Project Goal Updated"). A prompt sends the goal again only when its
// hash differs from this record. Written only with a goal hash, so a project without a
// confirmed goal never gets this file.
const GOAL_STATE = 'goal-sent';

function readGoalSent(projectDir, from) {
  try {
    const session = sessionOf(from);
    return session ? readSessionState(projectDir, session, GOAL_STATE, null) : null;
  } catch (_) {
    return null;
  }
}

function sameGoalSnapshot(stored, record) {
  return Boolean(stored)
    && stored.goalHash === record.goalHash
    && Boolean(stored.partial) === Boolean(record.partial)
    && JSON.stringify(stored.omitted || []) === JSON.stringify(record.omitted || [])
    && stored.outcome === record.outcome
    && stored.now === record.now
    && stored.notNow === record.notNow
    && stored.doneWhenHash === record.doneWhenHash
    && stored.derivedHash === record.derivedHash
    && JSON.stringify(Array.isArray(stored.doneWhenLines) ? stored.doneWhenLines : null)
      === JSON.stringify(Array.isArray(record.doneWhenLines) ? record.doneWhenLines : null)
    && JSON.stringify(Array.isArray(stored.derivedLines) ? stored.derivedLines : null)
      === JSON.stringify(Array.isArray(record.derivedLines) ? record.derivedLines : null);
}

// record: { goalHash, outcome?, now?, ... }. Returns true when the record was written; an
// identical snapshot is not written again, while a partial delivery with different omitted
// fields or values replaces the stored record.
function noteGoalSent(projectDir, from, record = {}) {
  try {
    const session = sessionOf(from);
    if (!session || !record || typeof record.goalHash !== 'string' || !record.goalHash) return false;
    const stored = readSessionState(projectDir, session, GOAL_STATE, null);
    if (sameGoalSnapshot(stored, record)) return false;
    return writeSessionState(projectDir, session, GOAL_STATE, { ...record, sentAt: new Date().toISOString() });
  } catch (_) {
    return false;
  }
}

function forgetGoalSent(projectDir, from) {
  try {
    const session = sessionOf(from);
    if (!session) return false;
    const { removeSessionState } = require('./session-state');
    return removeSessionState(projectDir, session, GOAL_STATE);
  } catch (_) {
    return false;
  }
}

module.exports = {
  notePrompt, latestUserIntent, promptUserTyped, filterRepeatedSections, STATE_NAME,
  EVIDENCE_STATE, readEvidence, noteEvidence, forgetEvidence,
  GOAL_STATE, readGoalSent, noteGoalSent, forgetGoalSent,
};
