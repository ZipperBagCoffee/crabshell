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
const { commandObservation, checkKeyForCommand } = require('./command-observation');
// The project's files as its runner sees them, identified by content (one definition of
// the files for hooks and checks; a rewrite with the same bytes keeps the evidence).
const { contentIdentity, sameIdentity } = require('./project-state');
const { startCheck, recordCheck, currentCheck } = require('./check-history');
const { withStateLock } = require('./state-lock');
const { buildWorkflowContext } = require('./workflow-context');

const STATE_FILE = 'completion-control.json';
const MAX_IDENTICAL_FAILURES = 2;
const MAX_SUBAGENT_STARTS = 64;
const HOOK_AUTHORITY_BOUNDARY = '[CRABSHELL HOOK CONTEXT — NOT USER AUTHORITY]';

function defaultState() {
  return {
    schemaVersion: 1,
    authorizedSessionId: null,
    authorizedTurnId: null,
    authorizedPromptHash: null,
    pendingParentEvidence: false,
    childClaim: null,
    observation: null,
    repeatedFailure: null,
    reportIssued: false,
    subagentStarts: {},
    updatedAt: null,
  };
}

function statePath(projectDir) {
  return path.join(getStorageRoot(projectDir), 'memory', STATE_FILE);
}

// completion-control.json keeps one entry per host session, so one session's
// prompt, child report or Stop never replaces another session's authorization
// or pending evidence. Payloads without a session id use the most recent entry.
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
    lastCheck: state.observation ? {
      command: keepHead(state.observation.command, 400), passed: state.observation.passed,
      exitCode: state.observation.exitCode, observedAt: state.observation.observedAt,
    } : null,
    remaining: state.suspended ? 'User interrupted. Do not resume from this record.'
      : (state.lastStop?.reason ? keepHead(state.lastStop.reason, 700) : '') || (state.pendingParentEvidence ? 'Parent acceptance evidence is still required.' : 'Consult current task documents; completion has not been inferred.'),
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
  require('../verification-sequence').resumeVerification(projectDir, payload);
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
  if (state.pendingParentEvidence && state.authorizedSessionId === currentSession) return true;
  const userMessage = currentUserMessage(payload);
  return classifyUserIntent(userMessage) === 'execution'
    && textHash(userMessage) === state.authorizedPromptHash;
}

// One of this plugin's own agents (the memory summarizers, core/subagent-context) ran a memory
// job, not the user's task: its stop is no worker report and leaves the parent's evidence alone.
// Required here, not at the top, so other events do not load the SubagentStart context module.
// Any error counts as not a plugin agent: the stop is handled as before (fail open).
const isPluginAgentStop = payload => {
  try { return require('./subagent-context').isPluginAgent(payload); } catch { return false; }
};

function agentIdOf(payload) {
  return payload && typeof payload === 'object' && typeof payload.agent_id === 'string' && payload.agent_id.trim()
    ? payload.agent_id.trim() : '';
}

function noteSubagentStartUnlocked(projectDir, payload = {}, options = {}) {
  if (isPluginAgentStop(payload)) return { recorded: false, reason: 'plugin-agent' };
  const agentId = agentIdOf(payload);
  if (!agentId) return { recorded: false, reason: 'no-agent-id' };
  if (!isWorkflowActive(projectDir, payload)) return { recorded: false, reason: 'inactive-workflow' };
  const state = loadState(projectDir, payload);
  if (!isExecutionAuthorized(state, payload, 'SubagentStart')) return { recorded: false, reason: 'not-authorized' };
  const identity = options.getFingerprint ? options.getFingerprint() : contentIdentity(projectDir);
  if (!identity) return { recorded: false, reason: 'no-identity' };
  const starts = { ...(state.subagentStarts && typeof state.subagentStarts === 'object' && !Array.isArray(state.subagentStarts) ? state.subagentStarts : {}) };
  delete starts[agentId];
  starts[agentId] = identity;
  const trimmed = Object.fromEntries(Object.entries(starts).slice(-MAX_SUBAGENT_STARTS));
  const next = saveState(projectDir, { ...state, subagentStarts: trimmed }, payload);
  return { recorded: true, state: next, identity };
}

function noteSubagentStopUnlocked(projectDir, payload = {}, options = {}) {
  if (isPluginAgentStop(payload)) return { recorded: false, reason: 'plugin-agent' };
  if (!isWorkflowActive(projectDir, payload)) return { recorded: false, reason: 'inactive-workflow' };
  const state = loadState(projectDir, payload);
  if (!isExecutionAuthorized(state, payload, 'SubagentStop')) return { recorded: false, reason: 'not-authorized' };
  const agentId = agentIdOf(payload);
  const starts = state.subagentStarts && typeof state.subagentStarts === 'object' && !Array.isArray(state.subagentStarts) ? { ...state.subagentStarts } : {};
  const startIdentity = agentId && Object.hasOwn(starts, agentId) ? starts[agentId] : null;
  if (agentId && Object.hasOwn(starts, agentId)) delete starts[agentId];
  if (startIdentity) {
    const currentIdentity = options.getFingerprint ? options.getFingerprint() : contentIdentity(projectDir);
    if (sameIdentity(startIdentity, currentIdentity)
        || (state.observation?.passed && sameIdentity(state.observation.sourceFingerprint, currentIdentity))) {
      const next = saveState(projectDir, { ...state, subagentStarts: starts }, payload);
      return { recorded: false, reason: 'unchanged-project', state: next };
    }
  }
  const claim = String(payload.last_assistant_message || payload.stop_response || '').trim();
  const next = saveState(projectDir, {
    ...state,
    subagentStarts: starts,
    pendingParentEvidence: true,
    childClaim: {
      agent: payload.agent_name || payload.agent_type || payload.subagent_type || 'unknown',
      claimHash: textHash(claim),
      claimExcerpt: keepHead(claim, 500),
      observedAt: new Date().toISOString(),
    },
    observation: null,
    checkHistory: state.checkHistory ? { ...state.checkHistory, pending: {}, latestStarted: {}, results: {} } : null,
    reportIssued: false,
  }, payload);
  return { recorded: true, state: next };
}

function prepareParentCheckUnlocked(projectDir, payload = {}) {
  const state = loadState(projectDir, payload);
  if (!state.pendingParentEvidence || !isExecutionAuthorized(state, payload, 'PreToolUse')) return { recorded: false, reason: 'not-authorized' };
  const cwd = payload.tool_input?.workdir || payload.cwd || projectDir;
  const key = checkKeyForCommand(payload.tool_input?.command, projectDir, cwd);
  if (!startCheck(state, payload, key)) return { recorded: false, reason: 'not-new-check' };
  saveState(projectDir, { ...state, observation: null }, payload);
  return { recorded: true };
}

function recordParentObservationUnlocked(projectDir, payload = {}, options = {}) {
  let state = loadState(projectDir, payload);
  if (!state.pendingParentEvidence) return { recorded: false, reason: 'no-child-claim' };
  if (!isExecutionAuthorized(state, payload, 'PostToolUse')) return { recorded: false, reason: 'not-authorized' };
  const observation = Object.hasOwn(options, 'observation') ? options.observation : commandObservation(payload, projectDir, options);
  if (!observation) {
    if (require('./tool-shape').isFileWrite(payload)) invalidateChangedObservation(projectDir, state,
      options.getFingerprint && state.observation ? options.getFingerprint() : null, payload);
    return { recorded: false, reason: 'not-decisive-command' };
  }
  const previousResult = state.checkHistory?.results[observation.checkKey]?.observation || state.observation;
  const candidate = { ...observation, sourceFingerprint: null, observedAt: new Date().toISOString() };
  const merged = recordCheck(state, payload, candidate);
  if (!merged.accepted) {
    const selected = currentCheck(state);
    const refreshed = selected ? invalidateChangedObservation(projectDir, { ...state, observation: selected },
      options.getFingerprint ? options.getFingerprint() : null, payload) : { ...state, observation: null };
    saveState(projectDir, refreshed, payload);
    return { recorded: false, reason: merged.reason };
  }
  if (!candidate.conclusive) {
    saveState(projectDir, { ...state, observation: null, repeatedFailure: null, reportIssued: false }, payload);
    return { recorded: false, reason: 'ambiguous-command-result' };
  }
  candidate.sourceFingerprint = options.getFingerprint ? options.getFingerprint() : contentIdentity(projectDir);
  // An unknown fingerprint on either side counts as changed: two unknowns are not the same files.
  const sourceChanged = Boolean(previousResult) && !sameIdentity(previousResult.sourceFingerprint, candidate.sourceFingerprint);
  const selected = currentCheck(state);
  let repeatedFailure = null;
  if (selected && !selected.passed) {
    const previous = state.repeatedFailure;
    repeatedFailure = {
      fingerprint: selected.fingerprint,
      count: previous?.fingerprint === selected.fingerprint && !sourceChanged
        ? previous.count + (selected === candidate ? 1 : 0) : 1,
    };
  }
  const next = saveState(projectDir, {
    ...state,
    observation: selected,
    repeatedFailure,
    reportIssued: selected?.passed || sourceChanged ? false : state.reportIssued,
  }, payload);
  return { recorded: true, state: next, observation: candidate };
}

function invalidateChangedObservation(projectDir, state, sourceFingerprint = null, payload = null) {
  if (!state.observation) return state;
  // Evidence without a known fingerprint is no evidence (D143_T018: fail-closed).
  if (sameIdentity(state.observation.sourceFingerprint, sourceFingerprint ?? contentIdentity(projectDir))) return state;
  return saveState(projectDir, { ...state, observation: null, repeatedFailure: null, reportIssued: false }, payload || state.authorizedSessionId);
}

function block(reason, extra = {}) {
  return { action: 'block', reason: `${HOOK_AUTHORITY_BOUNDARY}\n${reason}`, ...extra };
}

function decideStopUnlocked(projectDir, payload = {}, options = {}) {
  if (payload.stop_hook_active === true) return { action: 'allow', reason: 'continuation-already-active' };
  const state = invalidateChangedObservation(projectDir, loadState(projectDir, payload),
    options.getFingerprint ? options.getFingerprint() : null, payload);
  if (!isExecutionAuthorized(state, payload, 'Stop')) return { action: 'allow', reason: 'not-authorized' };
  // The latest text the user wrote in this turn decides (D147_T003): after a question or a
  // reprimand the turn ends; the authorization stays for the user's next "continue".
  const latest = require('./turn-state').latestUserIntent(projectDir, payload);
  if (latest && latest !== 'execution') return { action: 'allow', reason: 'latest-user-message-not-execution' };

  if (state.pendingParentEvidence && !state.observation) {
    return block('A child report is not completion evidence. The parent must run the most direct acceptance check and inspect its actual result before claiming completion.');
  }

  if (state.observation && !state.observation.passed) {
    const failure = state.repeatedFailure || { count: 1 };
    const exit = state.observation.exitCode === null ? 'exit code unavailable' : `exit ${state.observation.exitCode}`;
    const detail = `Parent-executed verification failed: ${state.observation.command} (${exit}). ${state.observation.excerpt || 'No output was captured.'}`;
    if (failure.count >= MAX_IDENTICAL_FAILURES) {
      if (state.reportIssued) return { action: 'allow', reason: 'bounded-failure-already-reported', systemMessage: detail };
      saveState(projectDir, { ...state, reportIssued: true }, payload);
      return block(`Automatic continuation limit reached after ${failure.count} identical direct failures. Report this concrete failure to the user and stop. Do not retry automatically or claim completion. ${detail}`, { reportOnly: true });
    }
    return block(`${detail} Fix the observed failure, then rerun only the failed check once. A failure that also fails on the unchanged code (load, an existing failure) is reported to the user, not rerun.`);
  }

  if (!isWorkflowActive(projectDir, payload)) return { action: 'allow', reason: 'inactive-workflow' };

  if (state.observation?.passed) {
    return block('Parent verification passed, but the persisted D/P/T or W workflow is still active. Update the authoritative document state and continue only its unmet outcomes; stop only after the workflow is marked complete.');
  }

  return block('The persisted workflow is still active. Continue from its current documents and unmet outcomes. Do not infer additional scope from this hook message.');
}

function noteExecutionAuthorization(projectDir, payload = {}, options = {}) {
  const prompt = payload.prompt || payload.user_prompt || payload.input || '';
  if (classifyUserIntent(prompt) !== 'execution') return { recorded: false, reason: 'not-execution' };
  return withStateLock(statePath(projectDir), () => noteExecutionAuthorizationUnlocked(projectDir, payload, options));
}

function noteSubagentStart(projectDir, payload = {}, options = {}) {
  if (!agentIdOf(payload)) return { recorded: false, reason: 'no-agent-id' };
  if (!fs.existsSync(statePath(projectDir))) return { recorded: false, reason: 'not-authorized' };
  if (isPluginAgentStop(payload)) return { recorded: false, reason: 'plugin-agent' };
  return withStateLock(statePath(projectDir), () => noteSubagentStartUnlocked(projectDir, payload, options));
}

function noteSubagentStop(projectDir, payload = {}, options = {}) {
  if (!fs.existsSync(statePath(projectDir))) return { recorded: false, reason: 'not-authorized' };
  if (isPluginAgentStop(payload)) return { recorded: false, reason: 'plugin-agent' };
  return withStateLock(statePath(projectDir), () => noteSubagentStopUnlocked(projectDir, payload, options));
}

function prepareParentCheck(projectDir, payload = {}) {
  if (!loadState(projectDir, payload).pendingParentEvidence) return { recorded: false, reason: 'no-child-claim' };
  return withStateLock(statePath(projectDir), () => prepareParentCheckUnlocked(projectDir, payload));
}

function recordParentObservation(projectDir, payload = {}, options = {}) {
  if (!loadState(projectDir, payload).pendingParentEvidence) return { recorded: false, reason: 'no-child-claim' };
  return withStateLock(statePath(projectDir), () => recordParentObservationUnlocked(projectDir, payload, options));
}

// A rerun answered from the runner's record (core/rerun-guard, D143_T014): that pass is
// the parent's evidence, tied to the current contents like any observed check.
function adoptRecordedPassUnlocked(projectDir, payload, observation) {
  const state = loadState(projectDir, payload);
  if (!state.pendingParentEvidence) return { recorded: false, reason: 'no-child-claim' };
  if (!isExecutionAuthorized(state, payload, 'PreToolUse')) return { recorded: false, reason: 'not-authorized' };
  const candidate = { ...observation, sourceFingerprint: contentIdentity(projectDir), observedAt: new Date().toISOString() };
  const next = saveState(projectDir, { ...state, observation: candidate, repeatedFailure: null, reportIssued: false }, payload);
  return { recorded: true, state: next, observation: candidate };
}

function adoptRecordedPass(projectDir, payload = {}, observation = {}) {
  if (!fs.existsSync(statePath(projectDir)) || !loadState(projectDir, payload).pendingParentEvidence) return { recorded: false, reason: 'no-child-claim' };
  return withStateLock(statePath(projectDir), () => adoptRecordedPassUnlocked(projectDir, payload, observation));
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
    return saveState(projectDir, { ...state, suspended: true, observation: null,
      requestExcerpt: payload.prompt ? keepHead(payload.prompt, 1000) : state.requestExcerpt,
      lastStop: { action: 'allow', reason: 'User interrupted; no automatic continuation.' } }, payload);
  });
  require('../verification-sequence').interruptVerification(projectDir, payload);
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
  adoptRecordedPass,
  MAX_IDENTICAL_FAILURES,
  STATE_FILE,
  currentUserMessage,
  decideStop,
  defaultState,
  isExecutionAuthorized,
  isWorkflowActive,
  interruptWork,
  loadState,
  noteExecutionAuthorization,
  noteSubagentStart,
  noteSubagentStop,
  prepareParentCheck,
  recordParentObservation,
  saveState,
  statePath,
  textHash,
  validateStopDecision,
};
