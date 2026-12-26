'use strict';
// D222_T004: the one place the hooks reach the task-progress modules (D222 shared interfaces:
// core/progress getProgress, core/progress-view renderResume, core/progress-store snapshot and
// appendChange). Everything here fails soft: a missing module, a throw or an incomplete lookup
// returns "not ready", and the caller keeps its existing memory output unchanged.
//
// - lookup / taskForSession: read-only (persist:false, fast:true), so a prompt or a session
//   start never reads every source or writes progress data. The task path is used only when
//   the lookup is complete, one task is selected and that task names its sources; otherwise
//   the old memory path stays as it was (D222 plan: switch only with enough evidence).
// - refresh: after a save is committed (Claude delta finalize, Codex memory save, agy Stop
//   record), the index is updated with snapshot(persist:true). The store re-reads only the
//   sources whose size or time changed, so a save does not read the whole archive again;
//   the first refresh of an existing project builds the index once.
// - noteObserved / flushObserved: a Codex file change that succeeded is kept per session and
//   stored as an "observed" change only when that session's Stop is allowed, so a failed,
//   interrupted or retried turn is not recorded as finished work, and a question-only turn
//   writes nothing.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { keepHead } = require('./cut');
const { getStorageRoot } = require('../utils');
const { readSelection, readSessionState, writeSessionState, removeSessionState, sessionKey } = require('./session-state');

const OBSERVED_STATE = 'progress-observed';
// Folders whose contents are not product changes of the project (version control data).
const NOT_PROJECT_CHANGE = new Set(['.git']);

// The sibling modules, loaded only when called. Tests replace them with setModules().
let injected = null;
function setModules(replacements) { injected = replacements || null; }
function modules(options = {}) {
  return {
    getProgress: (...args) => require('./progress').getProgress(...args),
    renderResume: (...args) => require('./progress-view').renderResume(...args),
    snapshot: (...args) => require('./progress-store').snapshot(...args),
    appendChange: (...args) => require('./progress-store').appendChange(...args),
    progressPaths: (...args) => require('./progress-store').progressPaths(...args),
    // Whether the project has any progress data yet (an index or a change file). Without it a
    // fast lookup can select nothing, so a prompt skips listing every source for no result.
    hasData: projectDir => {
      const paths = require('./progress-store').progressPaths(projectDir);
      return fs.existsSync(paths.index) || fs.existsSync(paths.changes);
    },
    ...(injected || {}),
    ...(options.modules || {}),
  };
}

function failure(error) {
  const missing = error && error.code === 'MODULE_NOT_FOUND';
  return { reason: missing ? 'unavailable' : 'error', error: error && error.message ? error.message : String(error) };
}

const isItem = value => Boolean(value) && typeof value === 'object' && typeof value.id === 'string' && value.id !== '';

// One read-only lookup. { ready, reason, progress, selected, candidates }.
// reason: ready | no-data | incomplete | ambiguous | no-task | no-source | unavailable | error | empty.
function lookup(projectDir, { query = '', activeId = '', modules: override } = {}) {
  let progress;
  try {
    const m = modules({ modules: override });
    if (!m.hasData(projectDir)) return { ready: false, reason: 'no-data', progress: null, selected: null, candidates: [] };
    progress = m.getProgress(projectDir, {
      query: String(query || ''), activeId: String(activeId || ''), persist: false, fast: true, wholeNames: true,
    });
  } catch (error) {
    return { ready: false, ...failure(error), progress: null, selected: null, candidates: [] };
  }
  if (!progress || typeof progress !== 'object') return { ready: false, reason: 'empty', progress: null, selected: null, candidates: [] };
  const selected = isItem(progress.selected) ? progress.selected : null;
  const candidates = Array.isArray(progress.candidates) ? progress.candidates.filter(isItem) : [];
  const base = { progress, selected, candidates };
  if (progress.complete !== true) return { ready: false, reason: 'incomplete', ...base };
  if (!selected) return { ready: false, reason: candidates.length > 1 ? 'ambiguous' : 'no-task', ...base };
  if (!Array.isArray(selected.sources) || selected.sources.length === 0) return { ready: false, reason: 'no-source', ...base };
  return { ready: true, reason: 'ready', ...base };
}

// The resume text for a lookup, never longer than maxChars; '' when nothing renders.
// taskGoal (D226): the task's contribution to the project goal, shown as one line.
function resumeText(progress, { maxChars, taskGoal, modules: override } = {}) {
  try {
    const text = String(modules({ modules: override }).renderResume(progress, { maxChars, taskGoal }) || '').trim();
    return maxChars > 0 ? keepHead(text, maxChars) : text;
  } catch {
    return '';
  }
}

// What a lookup said about the work, so the same evidence is not sent twice in a row while
// a correction or a switch (which changes the selected item or its evidence) is sent again.
// D226: the session start, the compaction and the prompt hook all call this with the same
// taskGoal (taskGoalOf), so a resume carried at the start is not repeated by the next prompt.
// Without a contribution (none, or 'unset') the hash is the one it always was.
// extra (D222_T008): text sent with the record that is read elsewhere (the held family's
// discussion body), so a change there is sent again too.
function fingerprint(found, { taskGoal, extra } = {}) {
  const subject = found && found.selected
    ? { selected: found.selected, complete: Boolean(found.progress && found.progress.complete === true) }
    : { candidates: ((found && found.candidates) || []).map(item => item.id) };
  if (extra) subject.extra = String(extra);
  if (taskGoal && taskGoal.kind && taskGoal.kind !== 'unset') {
    subject.goal = { kind: taskGoal.kind, target: taskGoal.target || '', note: taskGoal.note || '', from: taskGoal.from || '' };
  }
  let text;
  try { text = JSON.stringify(subject); } catch { text = String(Date.now()); }
  return crypto.createHash('sha1').update(text).digest('hex');
}

// D226: the contribution of a work item to the project goal (core/project-memory readDocGoal),
// read-only; null when it cannot be read. An id that is not a document reads as 'unset'.
function taskGoalOf(projectDir, id) {
  try {
    return require('./project-memory').readDocGoal(projectDir, id);
  } catch {
    return null;
  }
}

// The session's selected task, looked up again: { ready, id, previousId, found } — ready only
// when the lookup is ready and still selects the task this session chose.
function taskForSession(projectDir, sessionId, options = {}) {
  const selection = readSelection(projectDir, sessionId);
  if (!selection) return { ready: false, reason: 'no-selection' };
  const found = lookup(projectDir, { activeId: selection.id, modules: options.modules });
  if (!found.ready || found.selected.id !== selection.id) return { ready: false, reason: found.ready ? 'moved' : found.reason, found };
  return { ready: true, id: selection.id, previousId: selection.previousId || null, found };
}

// D222_T008: the work a session holds (core/held-work), looked up once with the prompt's
// query: { held, found, id, family, body, fingerprint } or null when nothing is held.
// body: the held family's text (core/held-work familyBrief), read from the discussion file;
// for work outside a discussion, or without that file, its progress record, which needs a
// complete lookup. Both within maxChars. The fingerprint does not depend on maxChars, so the session
// start, a compaction and a prompt agree on what was already sent.
function heldTask(projectDir, sessionId, { query = '', maxChars, projectGoal, modules: override } = {}) {
  const heldWork = require('./held-work');
  const held = heldWork.readHeld(projectDir, sessionId);
  if (!held) return null;
  const found = lookup(projectDir, { query, activeId: held.id, modules: override });
  const items = found.progress && found.progress.complete === true && Array.isArray(found.progress.items) ? found.progress.items : [];
  const focusItem = items.find(item => item.id === held.id) || null;
  const focusProgress = focusItem ? { ...found.progress, selected: focusItem, candidates: [focusItem] } : null;
  const decision = String((focusItem && focusItem.decision) || '').replace(/\s+/g, ' ').trim();
  const whole = held.family ? heldWork.familyBrief(projectDir, held.family, { item: held.id, decision }) : '';
  if (whole) {
    const body = heldWork.familyBrief(projectDir, held.family, { item: held.id, maxChars, projectGoal, decision });
    return { held, found, id: held.id, family: held.family, body, fingerprint: fingerprint({ selected: { id: held.id } }, { extra: whole }) };
  }
  const taskGoal = taskGoalOf(projectDir, held.id);
  const body = focusProgress ? resumeText(focusProgress, { maxChars, taskGoal, modules: override }) : '';
  const print = fingerprint(focusProgress ? { selected: focusItem, progress: focusProgress } : { selected: { id: held.id } }, { taskGoal });
  return { held, found, id: held.id, family: held.family, body, fingerprint: print };
}

// After a committed save. build=false skips a project that has no index yet.
// { refreshed, reason, complete, warnings }. Never throws.
function refresh(projectDir, { build = true, modules: override } = {}) {
  try {
    const m = modules({ modules: override });
    if (!build && !fs.existsSync(m.progressPaths(projectDir).index)) return { refreshed: false, reason: 'no-index' };
    const snap = m.snapshot(projectDir, { persist: true, fast: false }) || {};
    const warnings = Array.isArray(snap.warnings) ? snap.warnings : [];
    const saveFailed = warnings.find(warning => warning && warning.code === 'save-failed');
    return { refreshed: !saveFailed, reason: saveFailed ? 'save-failed' : 'ok', complete: snap.complete === true, warnings };
  } catch (error) {
    return { refreshed: false, ...failure(error) };
  }
}

// refresh() for the save paths: a failure other than a missing module is named on stderr
// (the save itself already succeeded and its output is unchanged).
function refreshAfterSave(projectDir, options = {}) {
  const result = refresh(projectDir, options);
  if (!result.refreshed && !['unavailable', 'no-index'].includes(result.reason)) {
    try { process.stderr.write(`[CRABSHELL] task progress was not updated after the save (${result.reason}${result.error ? `: ${result.error}` : ''}); the board reads the sources again next time.\n`); } catch {}
  }
  return result;
}

// --- Observed file changes (Codex) ---

// A project-relative path with forward slashes, or null for a path outside the project,
// inside Crabshell's own storage or in version-control data.
function projectRelative(projectDir, filePath, baseDir) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null;
  const root = path.resolve(projectDir);
  const absolute = path.resolve(baseDir || root, filePath.trim());
  const rel = path.relative(root, absolute);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const storage = path.relative(root, getStorageRoot(projectDir));
  if (storage && !storage.startsWith('..') && (rel === storage || rel.startsWith(storage + path.sep))) return null;
  if (NOT_PROJECT_CHANGE.has(rel.split(path.sep)[0])) return null;
  return rel.split(path.sep).join('/');
}

// Keeps the given changed paths for this session until its Stop is allowed. Returns the
// project-relative paths kept (none for a session without an id).
function noteObserved(projectDir, sessionId, filePaths, { baseDir, now = new Date() } = {}) {
  if (!sessionKey(sessionId)) return [];
  const files = [...new Set((filePaths || []).map(file => projectRelative(projectDir, file, baseDir)).filter(Boolean))];
  if (files.length === 0) return [];
  const stored = readSessionState(projectDir, sessionId, OBSERVED_STATE, null);
  const at = now.toISOString();
  const kept = stored && Array.isArray(stored.files) ? stored.files : [];
  // D222_T008: the held work is the target only in a turn about it (core/held-work heldInTurn).
  let selection = null;
  try {
    const heldWork = require('./held-work');
    const held = heldWork.readHeld(projectDir, sessionId);
    selection = heldWork.heldInTurn(projectDir, sessionId, held) ? held : null;
  } catch { selection = null; }
  const entries = stored?.entries || kept.map(file => ({ file, target: file, date: stored.lastAt }));
  for (const file of files) {
    const target = selection?.id || file;
    const prior = entries.find(entry => entry.file === file && entry.target === target);
    if (prior) prior.date = at;
    else entries.push({ file, target, date: at });
  }
  writeSessionState(projectDir, sessionId, OBSERVED_STATE, {
    entries,
    files: [...new Set([...kept, ...files])],
    firstAt: (stored && stored.firstAt) || at,
    lastAt: at,
  }, { create: true });
  return files;
}

function pendingObserved(projectDir, sessionId) {
  const stored = readSessionState(projectDir, sessionId, OBSERVED_STATE, null);
  return stored && Array.isArray(stored.files) && stored.files.length ? stored : null;
}

// Stores each kept path as one observed change (target: the held work when the turn was about it, else the
// path; source and value: the path) and clears the list. The key names the session, the path
// and when the list started, so a retried Stop after a partial flush stores nothing twice.
// { stored, failed, reason }. Never throws; what failed stays kept for the next allowed Stop.
function flushObserved(projectDir, sessionId, { modules: override } = {}) {
  try {
    const pending = sessionKey(sessionId) ? pendingObserved(projectDir, sessionId) : null;
    if (!pending) return { stored: 0, failed: 0, reason: 'none' };
    const key = sessionKey(sessionId);
    const append = modules({ modules: override }).appendChange;
    const left = [];
    let stored = 0;
    let lastError = null;
    for (const entry of pending.entries || pending.files.map(file => ({ file, target: file }))) {
      const { file, target } = entry;
      try {
        append(projectDir, {
          type: 'observed',
          target,
          value: file,
          base: '',
          source: file,
          date: entry.date || pending.lastAt || pending.firstAt,
          key: `observed:${key}:${pending.firstAt}:${target}:${file}`,
        });
        stored++;
      } catch (error) {
        left.push(entry);
        lastError = failure(error);
      }
    }
    if (left.length === 0) removeSessionState(projectDir, sessionId, OBSERVED_STATE);
    else writeSessionState(projectDir, sessionId, OBSERVED_STATE, { ...pending, entries: left, files: left.map(e => e.file) });
    return { stored, failed: left.length, reason: left.length ? lastError.reason : 'ok', error: lastError ? lastError.error : undefined };
  } catch (error) {
    return { stored: 0, failed: 0, ...failure(error) };
  }
}

module.exports = {
  OBSERVED_STATE,
  fingerprint,
  flushObserved,
  lookup,
  noteObserved,
  pendingObserved,
  projectRelative,
  refresh,
  refreshAfterSave,
  resumeText,
  heldTask,
  setModules,
  taskForSession,
  taskGoalOf,
};
