'use strict';
// What one host turn has seen so far (D147_T002): whether the fixed rule block was already
// added, and the intent of the latest text the user wrote. Kept per session
// (core/session-state), so sessions in one project never share it. A payload without a
// session or turn number has no turn state: callers fall back to their old behavior.
// The memory notices (core/memory-notice) go on the turn's first prompt only (D149).

const { readSessionState, writeSessionState, removeSessionState } = require('./session-state');
const { turnId, sessionId } = require('./turn-id');
const crypto = require('crypto');

const STATE_NAME = 'turn';
const PROMPT_DEDUP_STATE = 'prompt-dedup';
const COMPACT_RESTORED_STATE = 'compact-restored';
const COMPACT_RESTORE_WINDOW_MS = 60000; // D230: PostCompact followed by SessionStart(compact).
const sessionOf = from => (typeof from === 'string' ? from : sessionId(from || {}));
const sha1 = text => crypto.createHash('sha1').update(text).digest('hex');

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
    // A request for work makes the storage folder, so the session's memory is counted from its
    // first tool call; a question does not (D238).
    writeSessionState(projectDir, session, STATE_NAME, next, { create: userAuthored && intent === 'execution' });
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

// A missing section leaves the last delivery intact.
function filterSections(projectDir, session, stateName, stored, sections, suppress) {
  const hashes = { ...stored.sectionHashes };
  const result = { ...sections };
  let changed = false;
  for (const [name, text] of Object.entries(sections)) {
    if (!text) continue;
    const hash = sha1(text);
    if (hashes[name] === hash) {
      if (suppress) result[name] = '';
    } else {
      hashes[name] = hash;
      changed = true;
    }
  }
  if (changed) writeSessionState(projectDir, session, stateName, { ...stored, sectionHashes: hashes });
  return result;
}

// D194_T002: queued messages of one turn share progress and snippets.
function filterRepeatedSections(projectDir, payload = {}, sections = {}, { sameTurn = false } = {}) {
  try {
    const session = sessionId(payload);
    const turn = turnId(payload);
    if (!session || !turn) return sections;
    const stored = readSessionState(projectDir, session, STATE_NAME, null);
    if (!stored || stored.turnId !== turn) return sections;
    return filterSections(projectDir, session, STATE_NAME, stored, sections, sameTurn);
  } catch (_) {
    return sections;
  }
}

// D230: the anchor survives turn changes until compaction.
function filterAnchor(projectDir, from, anchorText) {
  try {
    const session = sessionOf(from);
    if (!session || !anchorText) return anchorText;
    const stored = readSessionState(projectDir, session, PROMPT_DEDUP_STATE, {});
    const anchorHash = sha1(anchorText);
    if (stored && stored.anchorHash === anchorHash) return '';
    writeSessionState(projectDir, session, PROMPT_DEDUP_STATE, { ...stored, anchorHash });
  } catch {}
  return anchorText;
}

function forgetSessionRecord(projectDir, from, name) {
  try {
    const session = sessionOf(from);
    return !!session && removeSessionState(projectDir, session, name);
  } catch {
    return false;
  }
}

const forgetPromptDedup = (projectDir, from) => forgetSessionRecord(projectDir, from, PROMPT_DEDUP_STATE);
const forgetCompactionRestored = (projectDir, from) => forgetSessionRecord(projectDir, from, COMPACT_RESTORED_STATE);

function noteCompactionRestored(projectDir, from, { now = Date.now() } = {}) {
  try {
    const session = sessionOf(from);
    return !!session && writeSessionState(projectDir, session, COMPACT_RESTORED_STATE, { restoredAt: now });
  } catch {
    return false;
  }
}

function wasCompactionRecentlyRestored(projectDir, from, { now = Date.now(), windowMs = COMPACT_RESTORE_WINDOW_MS } = {}) {
  try {
    const session = sessionOf(from);
    if (!session) return false;
    const stored = readSessionState(projectDir, session, COMPACT_RESTORED_STATE);
    if (!stored || !Number.isFinite(stored.restoredAt)) return false;
    const age = now - stored.restoredAt;
    return age >= 0 && age <= windowMs;
  } catch {
    return false;
  }
}

// D222_T004: the task evidence this session already received, across turns (the turn state
// above starts empty each turn). A prompt sends the task resume only when its task or its
// evidence differs from what was last sent, so the same record is not repeated every prompt
// while a correction (new evidence) or a switch (another task) is sent again. The session's
// start and compaction context record what they carried, or forget it when they carried
// none, so a conversation shortened by compaction gets the task again.
const EVIDENCE_STATE = 'progress-sent';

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
    return removeSessionState(projectDir, session, EVIDENCE_STATE);
  } catch (_) {
    return false;
  }
}

// D222_T008: the last item a prompt named and sent as a reference, so the same record is not
// repeated in a row. Forgotten on a prompt that names nothing, and wherever the task evidence is
// recorded or forgotten (session start, compaction), since the conversation may have lost it.
const NAMED_STATE = 'progress-named';
function readNamed(projectDir, from) {
  try { const session = sessionOf(from); return session ? readSessionState(projectDir, session, NAMED_STATE, null) : null; } catch { return null; }
}
function noteNamed(projectDir, from, value) {
  try { const session = sessionOf(from); return session ? writeSessionState(projectDir, session, NAMED_STATE, value) : false; } catch { return false; }
}
function forgetNamed(projectDir, from) {
  try { const session = sessionOf(from); return session ? removeSessionState(projectDir, session, NAMED_STATE) : false; } catch { return false; }
}

// D222_T008: the work items the latest prompt put in its context (held work it sent or kept,
// an item it named). A worker started in that turn gets the held work only when it is listed,
// and a compaction narrows its document list to the held work only then.
const TURN_ITEMS_STATE = 'progress-turn';
function noteTurnItems(projectDir, from, ids) {
  try {
    const session = sessionOf(from);
    if (!session) return false;
    return writeSessionState(projectDir, session, TURN_ITEMS_STATE, { ids: [...new Set((ids || []).filter(Boolean))], at: new Date().toISOString() });
  } catch {
    return false;
  }
}
function readTurnItems(projectDir, from) {
  try {
    const session = sessionOf(from);
    const stored = session ? readSessionState(projectDir, session, TURN_ITEMS_STATE, null) : null;
    return stored && Array.isArray(stored.ids) ? stored.ids : [];
  } catch {
    return [];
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
    return removeSessionState(projectDir, session, GOAL_STATE);
  } catch (_) {
    return false;
  }
}

module.exports = {
  notePrompt, latestUserIntent, promptUserTyped, filterRepeatedSections, STATE_NAME,
  PROMPT_DEDUP_STATE, filterAnchor, forgetPromptDedup,
  COMPACT_RESTORED_STATE, COMPACT_RESTORE_WINDOW_MS, noteCompactionRestored, wasCompactionRecentlyRestored, forgetCompactionRestored,
  EVIDENCE_STATE, readEvidence, noteEvidence, forgetEvidence,
  TURN_ITEMS_STATE, noteTurnItems, readTurnItems,
  NAMED_STATE, readNamed, noteNamed, forgetNamed,
  GOAL_STATE, readGoalSent, sameGoalSnapshot, noteGoalSent, forgetGoalSent,
};
