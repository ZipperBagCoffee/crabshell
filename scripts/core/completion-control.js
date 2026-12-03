'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getLastUserMessage } = require('./transcript');
const { getStorageRoot, writeJson } = require('../utils');
const { readState, markNoWrite, writeBlock } = require('./state-file');
const { keepHead } = require('./cut');
const { SESSION_STATE_MAX_AGE_MS } = require('../constants');
const { classifyUserIntent } = require('./turn-intent');
const { turnId, sessionId } = require('./turn-id');
const { withStateLock } = require('./state-lock');
const { buildWorkflowContext } = require('./workflow-context');

const STATE_FILE = 'completion-control.json';
const HOOK_AUTHORITY_BOUNDARY = '[CRABSHELL HOOK CONTEXT — NOT USER AUTHORITY]';

function defaultState() {
  return {
    schemaVersion: 1,
    authorizedSessionId: null,
    authorizedTurnId: null,
    authorizedPromptHash: null,
    updatedAt: null,
  };
}

function statePath(projectDir) {
  return path.join(getStorageRoot(projectDir), 'memory', STATE_FILE);
}

// completion-control.json keeps one entry per host session, so one session's
// prompt or Stop never replaces another session's authorization.
// Payloads without a session id use the most recent entry.
const LEGACY_SESSION = '_';
const FILE_VERSION = 2;
const MAX_SESSIONS = 32;

// A payload (object) without a session id uses the legacy '_' entry, never another
// session's; only callers passing no reference at all get the most recent entry.
function sessionOf(ref) {
  if (typeof ref === 'string') return ref || LEGACY_SESSION;
  if (ref && typeof ref === 'object') return ref.session_id || ref.sessionId || LEGACY_SESSION;
  return null;
}

function readFileState(projectDir) {
  const { value: raw, status } = readState(statePath(projectDir), { version: FILE_VERSION, versionField: 'schemaVersion' });
  const empty = { schemaVersion: FILE_VERSION, sessions: {}, lastSessionId: null };
  // A newer file keeps its own shape on disk: the value stays marked so writeJson skips it.
  if (status === 'newer') return raw.sessions && typeof raw.sessions === 'object' ? raw : markNoWrite(empty, writeBlock(raw));
  if (!raw || typeof raw !== 'object') return empty;
  if (raw.sessions && typeof raw.sessions === 'object') return raw;
  // schemaVersion 1: one flat record, owned by its authorized session.
  const owner = raw.authorizedSessionId || LEGACY_SESSION;
  return { schemaVersion: 2, sessions: { [owner]: raw }, lastSessionId: owner };
}

function loadState(projectDir, ref) {
  const file = readFileState(projectDir);
  const id = sessionOf(ref) || file.lastSessionId || LEGACY_SESSION;
  return { ...defaultState(), ...(file.sessions[id] || {}) };
}

function saveState(projectDir, state, ref) {
  const next = { ...defaultState(), ...state, updatedAt: new Date().toISOString() };
  next.recovery = {
    initialRequest: state.recovery?.initialRequest || state.requestExcerpt || null,
    latestRequest: state.requestExcerpt || state.recovery?.latestRequest || null,
    status: state.suspended ? 'paused' : state.lastStop?.action === 'block' ? 'unfinished' : 'observed',
    remaining: state.suspended ? 'User interrupted. Do not resume from this record.'
      : (state.lastStop?.reason ? keepHead(state.lastStop.reason, 700) : '') || 'Consult current task documents; completion has not been inferred.',
  };
  const file = readFileState(projectDir);
  const id = sessionOf(ref) || state.authorizedSessionId || file.lastSessionId || LEGACY_SESSION;
  file.schemaVersion = 2;
  file.sessions[id] = next;
  file.lastSessionId = id;
  const now = Date.now();
  const kept = Object.entries(file.sessions)
    .filter(([key, entry]) => key === id || now - (Date.parse(entry && entry.updatedAt || '') || 0) <= SESSION_STATE_MAX_AGE_MS)
    .sort((a, b) => (Date.parse(b[1].updatedAt || '') || 0) - (Date.parse(a[1].updatedAt || '') || 0))
    .slice(0, MAX_SESSIONS);
  file.sessions = Object.fromEntries(kept);
  writeJson(statePath(projectDir), file);
  return next;
}

function textHash(value) {
  return crypto.createHash('sha256').update(String(value || '').trim()).digest('hex');
}


// A regressing run owned by another session does not make this session continue;
// this session's own worklogs and unowned workflows still do.
function isWorkflowActive(projectDir, payload = {}) {
  return Boolean(buildWorkflowContext(projectDir, { purpose: 'session', sessionId: sessionId(payload) }));
}

function noteExecutionAuthorizationUnlocked(projectDir, payload = {}, options = {}) {
  const prompt = payload.prompt || payload.user_prompt || payload.input || '';
  if (classifyUserIntent(prompt) !== 'execution') return { recorded: false, reason: 'not-execution' };
  const current = loadState(projectDir, payload);
  const nextTurnId = turnId(payload);
  const nextPromptHash = textHash(prompt);
  const sameTurn = current.authorizedSessionId === sessionId(payload)
    && current.authorizedTurnId === nextTurnId
    && current.authorizedPromptHash === nextPromptHash;
  if (sameTurn && !current.suspended) return { recorded: false, reason: 'already-authorized', state: current };
  const next = saveState(projectDir, {
    ...defaultState(),
    authorizedSessionId: sessionId(payload),
    authorizedTurnId: nextTurnId,
    authorizedPromptHash: nextPromptHash,
    requestExcerpt: keepHead(prompt, 1000),
    recovery: current.authorizedSessionId === sessionId(payload) ? current.recovery : null,
    suspended: false,
  }, payload);
  return { recorded: true, state: next };
}

function currentUserMessage(payload = {}) {
  const direct = payload.user_prompt || payload.prompt || payload.last_user_message;
  if (direct) return String(direct);
  try { return getLastUserMessage(payload.transcript_path); } catch { return ''; }
}

// A subagent's own tool call (agent_id on its PreToolUse/PostToolUse, per the hooks reference)
// is never the parent's evidence (D188_T011); SubagentStop carries agent_id by design.
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'];

function isExecutionAuthorized(state, payload = {}, eventName = '') {
  if (TOOL_EVENTS.includes(eventName) && payload.agent_id) return false;
  if (state.suspended) return false;
  const currentSession = sessionId(payload);
  if (state.authorizedSessionId && currentSession && state.authorizedSessionId !== currentSession) return false;
  const currentTurn = turnId(payload);
  if (state.authorizedTurnId && currentTurn) return state.authorizedTurnId === currentTurn;
  if (['SubagentStart', 'SubagentStop', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure'].includes(eventName)) {
    return Boolean(state.authorizedSessionId && currentSession === state.authorizedSessionId);
  }
  const userMessage = currentUserMessage(payload);
  return classifyUserIntent(userMessage) === 'execution'
    && textHash(userMessage) === state.authorizedPromptHash;
}

function block(reason, extra = {}) {
  return { action: 'block', reason: `${HOOK_AUTHORITY_BOUNDARY}\n${reason}`, ...extra };
}

function decideStopUnlocked(projectDir, payload = {}) {
  if (payload.stop_hook_active === true) return { action: 'allow', reason: 'continuation-already-active' };
  const state = loadState(projectDir, payload);
  if (!isExecutionAuthorized(state, payload, 'Stop')) return { action: 'allow', reason: 'not-authorized' };
  // The latest text the user wrote in this turn decides (D147_T003): after a question or a
  // reprimand the turn ends; the authorization stays for the user's next "continue".
  const latest = require('./turn-state').latestUserIntent(projectDir, payload);
  if (latest && latest !== 'execution') return { action: 'allow', reason: 'latest-user-message-not-execution' };

  if (!isWorkflowActive(projectDir, payload)) return { action: 'allow', reason: 'inactive-workflow' };

  return block('The persisted workflow is still active. Continue from its current documents and unmet outcomes. Do not infer additional scope from this hook message.');
}

function noteExecutionAuthorization(projectDir, payload = {}, options = {}) {
  const prompt = payload.prompt || payload.user_prompt || payload.input || '';
  if (classifyUserIntent(prompt) !== 'execution') return { recorded: false, reason: 'not-execution' };
  return withStateLock(statePath(projectDir), () => noteExecutionAuthorizationUnlocked(projectDir, payload, options));
}

function decideStop(projectDir, payload = {}, options = {}) {
  if (!fs.existsSync(statePath(projectDir))) return decideStopUnlocked(projectDir, payload, options);
  return withStateLock(statePath(projectDir), () => {
    const result = decideStopUnlocked(projectDir, payload, options);
    const current = loadState(projectDir, payload);
    if (current.authorizedSessionId === sessionId(payload)) {
      saveState(projectDir, { ...current, lastStop: { action: result.action, reason: result.reason } }, payload);
    }
    return result;
  });
}

function interruptWork(projectDir, payload = {}) {
  const current = loadState(projectDir, payload);
  if (!current.authorizedSessionId || current.authorizedSessionId !== sessionId(payload)) return { recorded: false, reason: 'unowned-session' };
  if (turnId(payload) && current.authorizedTurnId && turnId(payload) !== current.authorizedTurnId
      && payload.hook_event_name !== 'UserPromptSubmit') return { recorded: false, reason: 'older-turn' };
  const result = withStateLock(statePath(projectDir), () => {
    const state = loadState(projectDir, payload);
    return saveState(projectDir, { ...state, suspended: true,
      requestExcerpt: payload.prompt ? keepHead(payload.prompt, 1000) : state.requestExcerpt,
      lastStop: { action: 'allow', reason: 'User interrupted; no automatic continuation.' } }, payload);
  });
  return { recorded: true, state: result };
}

function validateStopDecision(decision, options = {}) {
  if (!decision || !['allow', 'block'].includes(decision.action)) throw new Error('Invalid completion decision.');
  if (options.expectedAction && decision.action !== options.expectedAction) {
    throw new Error(`Expected ${options.expectedAction}, observed ${decision.action}.`);
  }
  if (decision.action === 'block') {
    if (!decision.reason?.includes(HOOK_AUTHORITY_BOUNDARY)) throw new Error('Continuation lacks the synthetic-authority boundary.');
    if (/child.+(?:done|complete).+evidence/i.test(decision.reason) && !/not completion evidence/i.test(decision.reason)) {
      throw new Error('Child completion claim was treated as evidence.');
    }
  }
  return true;
}

module.exports = {
  HOOK_AUTHORITY_BOUNDARY,
  STATE_FILE,
  currentUserMessage,
  decideStop,
  defaultState,
  isExecutionAuthorized,
  isWorkflowActive,
  interruptWork,
  loadState,
  noteExecutionAuthorization,
  saveState,
  statePath,
  textHash,
  validateStopDecision,
};
