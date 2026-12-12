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

function stateFile(projectDir, sessionId, name) {
  const key = sessionKey(sessionId);
  return key ? path.join(statesRoot(projectDir), key, `${name}.json`) : null;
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

function writeSessionState(projectDir, sessionId, name, value) {
  const file = stateFile(projectDir, sessionId, name);
  if (!file) return false;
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

// D222_T004: the task this session works on (a progress item id, core/progress-context).
// Kept per session, so two sessions in one project can work on different tasks; a prompt
// that names another task switches it, and the session's start, compaction and worker
// context read it back to resume that task.
const SELECTION_STATE = 'progress-selection';

function readSelection(projectDir, sessionId) {
  try {
    const stored = readSessionState(projectDir, sessionId, SELECTION_STATE, null);
    return stored && typeof stored.id === 'string' && stored.id ? stored : null;
  } catch {
    return null;
  }
}

// Returns true when the stored selection changed. The same id is not written again.
function writeSelection(projectDir, sessionId, id) {
  if (id === null) return removeSessionState(projectDir, sessionId, SELECTION_STATE);
  if (typeof id !== 'string' || !id) return false;
  try {
    const current = readSelection(projectDir, sessionId);
    if (current && current.id === id) return false;
    return writeSessionState(projectDir, sessionId, SELECTION_STATE, {
      id,
      previousId: current ? current.id : null,
      selectedAt: new Date().toISOString(),
    });
  } catch {
    return false;
  }
}

module.exports = {
  SELECTION_STATE,
  legacySessionKey,
  pruneSessionStates,
  readSelection,
  readSessionState,
  removeSessionState,
  sessionKey,
  stateFile,
  writeSelection,
  writeSessionState,
};
