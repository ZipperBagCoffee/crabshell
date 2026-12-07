'use strict';
// D215: tells the working model, once per prompt, that an edit fixed one case (core/special-case).
// PostToolUse records the edits' candidates in a session queue (record); the hook that runs
// before the next model call shows them in one line (flush): Claude PostToolBatch, Codex
// PreToolUse, agy PreInvocation. Claude's PostToolUse runs per call and Codex's and agy's
// cannot reach the model, so the line waits for that hook. A subagent's edit (agent_id) is
// not recorded: its parent reads the result. When the active ticket or hotfix has a filled
// "**Kind:**" line, the model has already named the assumption, and nothing is shown.
// No model calls; never throws; CRABSHELL_GUARDS_OFF=special-case-notice turns off both halves.

const fs = require('fs');
const path = require('path');
const { findSpecialCases, writeChanges } = require('./special-case');
const { fileWrites } = require('./tool-shape');
const { readSessionState, writeSessionState, removeSessionState } = require('./session-state');
const { sessionId, turnId } = require('./turn-id');
const { saveShownKeys, shownKeys } = require('./once-notice');

const GUARD = 'special-case-notice';
const QUEUE_STATE = 'special-case-queue';
const SHOWN_KEY = 'notice';
const DEFAULTS = Object.freeze({ maxQueued: 20, maxShown: 5 });

const isOff = () => { try { return require('./guards-off').isGuardOff(GUARD); } catch { return false; } };
const forward = value => String(value).replace(/\\/g, '/');

function displayPath(file, projectDir) {
  const relative = path.relative(projectDir || '.', file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? forward(relative) : forward(file);
}

// PostToolUse of a file write: queue its candidates. Returns how many were queued.
// Only Claude's structuredPatch carries line numbers; other writes (agy edits, Codex apply_patch)
// have already landed when PostToolUse runs, so the line is read back from the file.
function withLineNumbers(hits, absolute) {
  if (!hits.some(hit => !hit.line)) return hits;
  let lines;
  try { lines = fs.readFileSync(absolute, 'utf8').split(/\r?\n/).map(text => text.trim()); } catch { return hits; }
  return hits.map(hit => {
    if (hit.line) return hit;
    const index = lines.indexOf(hit.text);
    return index < 0 ? hit : { ...hit, line: index + 1 };
  });
}

function record(payload, projectDir, options = {}) {
  try {
    if (!payload || typeof payload !== 'object' || payload.agent_id || isOff()) return 0;
    const session = sessionId(payload);
    if (!session) return 0;
    const base = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : projectDir;
    const writes = fileWrites(payload);
    const hits = [];
    for (const write of writes) {
      const absolute = path.resolve(base || '.', write.path);
      const file = displayPath(absolute, projectDir);
      hits.push(...withLineNumbers(findSpecialCases({ file, ...writeChanges(write, payload, writes.length === 1) }, { mode: 'diff', skipTests: true }), absolute));
    }
    if (!hits.length) return 0;
    const saved = readSessionState(projectDir, session, QUEUE_STATE, null);
    const queued = saved && Array.isArray(saved.items) ? saved.items : [];
    const items = [...queued, ...hits.map(({ file, line, literal }) => ({ file, line, literal }))].slice(-(options.maxQueued || DEFAULTS.maxQueued));
    writeSessionState(projectDir, session, QUEUE_STATE, { items, updatedAt: new Date().toISOString() });
    return hits.length;
  } catch {
    return 0;
  }
}

// True when the session's active ticket or hotfix has a filled Kind line.
function kindNamed(projectDir, session) {
  try {
    const doc = require('./work-gate').activeDocument(projectDir, session);
    if (!doc) return false;
    return require('./plan-entry').planFieldFilled(require('fs').readFileSync(doc.file, 'utf8'), 'Kind');
  } catch {
    return false;
  }
}

function noticeText(items, maxShown = DEFAULTS.maxShown) {
  const seen = new Set();
  const unique = items.filter(item => {
    const key = `${item.file}:${item.line}:${item.literal}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const shown = unique.slice(0, maxShown).map(item => `${item.file}${item.line ? ':' + item.line : ''} ('${item.literal}')`);
  const more = unique.length > maxShown ? `, +${unique.length - maxShown} more` : '';
  return `[CRABSHELL] Special-case edit: ${shown.join(', ')}${more}. If it fixes one case of a broken assumption, name the assumption and fix every place it holds (note it in the active ticket or hotfix); if it is an intended branch, go on.`;
}

// Before the next model call: the one line, or null. The queue is emptied either way; in a
// prompt that already had its line, later candidates are dropped. turnKey: the prompt's key
// when the payload carries none (agy).
function flush(payload, projectDir, turnKey) {
  try {
    // A subagent's batch shares the parent's session id; the line belongs to the parent.
    if (!payload || typeof payload !== 'object' || payload.agent_id || isOff()) return null;
    const session = sessionId(payload);
    if (!session) return null;
    const saved = readSessionState(projectDir, session, QUEUE_STATE, null);
    const items = saved && Array.isArray(saved.items) ? saved.items : [];
    if (!items.length) return null;
    removeSessionState(projectDir, session, QUEUE_STATE);
    const prompt = turnKey || turnId(payload);
    const shown = shownKeys(projectDir, session, GUARD, prompt);
    if (shown.has(SHOWN_KEY) || kindNamed(projectDir, session)) return null;
    shown.add(SHOWN_KEY);
    saveShownKeys(projectDir, session, GUARD, prompt, shown);
    return noticeText(items);
  } catch {
    return null;
  }
}

module.exports = { DEFAULTS, GUARD, QUEUE_STATE, flush, noticeText, record };
