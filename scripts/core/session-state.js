'use strict';
// Per-session state under .crabshell/memory/session-state/<sessionKey>/, where
// sessionKey is a SHA-256 hex prefix (constants.SESSION_KEY_LENGTH) of the host
// session_id so time-ordered UUIDv7 ids (Codex) do not collide. Reads fall back
// to legacy 8-character prefix folders when the hashed state file is absent.
// Only the owning session writes its directory, so these files need no shared lock.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getStorageRoot, readJsonOrDefault, writeJson } = require('../utils');
const { MEMORY_DIR, SESSION_KEY_LENGTH, SESSION_STATE_DIR, SESSION_STATE_MAX_AGE_MS } = require('../constants');

const LEGACY_KEY_LENGTH = 8;

function legacySessionKey(sessionId) {
  if (typeof sessionId !== 'string') return null;
  const key = sessionId.slice(0, LEGACY_KEY_LENGTH).replace(/[^A-Za-z0-9_-]/g, '');
  return key.length === LEGACY_KEY_LENGTH ? key : null;
}

function sessionKey(sessionId) {
  if (!legacySessionKey(sessionId)) return null;
  return crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, SESSION_KEY_LENGTH);
}

function statesRoot(projectDir) {
  return path.join(getStorageRoot(projectDir), MEMORY_DIR, SESSION_STATE_DIR);
}

// For a caller that has a session's key and not its id (the memory index keeps keys).
function keyedStateFile(projectDir, key, name) {
  return /^[\w-]+$/.test(key || '') ? path.join(statesRoot(projectDir), key, `${name}.json`) : null;
}

function stateFile(projectDir, sessionId, name) {
  return keyedStateFile(projectDir, sessionKey(sessionId), name);
}

function legacyStateFile(projectDir, sessionId, name) {
  const key = legacySessionKey(sessionId);
  return key ? path.join(statesRoot(projectDir), key, `${name}.json`) : null;
}

function readSessionState(projectDir, sessionId, name, fallback = null) {
  const file = stateFile(projectDir, sessionId, name);
  if (!file) return fallback;
  if (fs.existsSync(file)) return readJsonOrDefault(file, fallback);
  const legacy = legacyStateFile(projectDir, sessionId, name);
  if (legacy && legacy !== file && fs.existsSync(legacy)) return readJsonOrDefault(legacy, fallback);
  return fallback;
}

// The session start and prompt hooks make the project's storage folder (init ensureStorage, D240).
// Where it is missing all the same, only a record of work (an edit, a document, a notice about
// them) passes create: true and makes it.
function writeSessionState(projectDir, sessionId, name, value, { create = false } = {}) {
  const file = stateFile(projectDir, sessionId, name);
  if (!file || !(create || fs.existsSync(getStorageRoot(projectDir)))) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, value);
  return true;
}

function removeSessionState(projectDir, sessionId, name) {
  const file = stateFile(projectDir, sessionId, name);
  if (!file) return false;
  try { fs.unlinkSync(file); return true; } catch { return false; }
}

// Remove session directories untouched for longer than the retention window.
function pruneSessionStates(projectDir, now = Date.now()) {
  const root = statesRoot(projectDir);
  let keys = [];
  try { keys = fs.readdirSync(root); } catch { return 0; }
  let removed = 0;
  for (const key of keys) {
    const dir = path.join(root, key);
    try {
      const newest = fs.readdirSync(dir).reduce((latest, file) => Math.max(latest, fs.statSync(path.join(dir, file)).mtimeMs), fs.statSync(dir).mtimeMs);
      if (now - newest > SESSION_STATE_MAX_AGE_MS) { fs.rmSync(dir, { recursive: true, force: true }); removed++; }
    } catch {}
  }
  return removed;
}

// D222_T004 / T008: the work this session holds (core/held-work): { id, family, previousId,
// selectedAt, held: true }. id is the focus item (a progress item id) and family its
// discussion, so two sessions in one project can hold different work; the session's start,
// compaction and worker context read it back to resume that work. It is set when the
// session's agent writes a discussion or ticket document, never by the user's words.
// A file of the format before T008 (no held mark) was a prompt's lookup, not held work:
// it reads as the last looked-up item (readLooked).
const SELECTION_STATE = 'progress-selection';
// The last item a prompt named (ID or whole title): a "continue" with nothing held holds it.
const LOOKED_STATE = 'progress-looked';

function readSelection(projectDir, sessionId) {
  try {
    const stored = readSessionState(projectDir, sessionId, SELECTION_STATE, null);
    return stored && stored.held === true && typeof stored.id === 'string' && stored.id ? stored : null;
  } catch {
    return null;
  }
}

// Returns true when the stored selection changed. The same id and family are not written again.
function writeSelection(projectDir, sessionId, id, { family = null } = {}) {
  if (id === null) return removeSessionState(projectDir, sessionId, SELECTION_STATE);
  if (typeof id !== 'string' || !id) return false;
  try {
    const current = readSelection(projectDir, sessionId);
    if (current && current.id === id && (current.family || null) === family) return false;
    return writeSessionState(projectDir, sessionId, SELECTION_STATE, {
      id,
      family,
      previousId: current ? current.id : null,
      previousFamily: current ? current.family || null : null,
      selectedAt: new Date().toISOString(),
      held: true,
    });
  } catch {
    return false;
  }
}

function readLooked(projectDir, sessionId) {
  try {
    const looked = readSessionState(projectDir, sessionId, LOOKED_STATE, null);
    if (looked && typeof looked.id === 'string' && looked.id) return looked;
    const old = readSessionState(projectDir, sessionId, SELECTION_STATE, null);
    return old && old.held !== true && typeof old.id === 'string' && old.id ? { id: old.id, at: old.selectedAt || null } : null;
  } catch {
    return null;
  }
}

function writeLooked(projectDir, sessionId, id) {
  if (typeof id !== 'string' || !id) return false;
  try { return writeSessionState(projectDir, sessionId, LOOKED_STATE, { id, at: new Date().toISOString() }); } catch { return false; }
}

module.exports = {
  LOOKED_STATE,
  SELECTION_STATE,
  keyedStateFile,
  legacySessionKey,
  pruneSessionStates,
  readLooked,
  readSelection,
  readSessionState,
  removeSessionState,
  sessionKey,
  stateFile,
  writeLooked,
  writeSelection,
  writeSessionState,
};
