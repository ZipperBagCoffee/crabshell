'use strict';

const fs = require('fs');
const path = require('path');
const { getStorageRoot, readJsonOrDefault } = require('../utils');
const { REGRESSING_STATE_FILE } = require('../constants');
const { DOC_TYPES, TERMINAL_STATUSES } = require('./doc-types');
const { isRegressingStale } = require('../regressing-state');
const { buildMemoryContext } = require('./memory-context');
const { getPostCompactWarning } = require('./first-turn-context');
const { readIndexRows } = require('./index-rows');
const { buildTaskContext } = require('./workflow-context');
const { RECOVERY_CONTEXT_CHARS } = require('./memory-budgets');
const { goalSnapshot, readProjectGoal, renderProjectGoal } = require('./project-memory');

const MAX_CONTEXT_CHARS = 9000;
const TERMINAL_DOC_STATUSES = TERMINAL_STATUSES;

function getActiveDocs(projectDir) {
  const storageRoot = getStorageRoot(projectDir);
  const active = [];
  for (const { dir, title: label } of DOC_TYPES.filter(type => type.tracked)) {
    const indexPath = path.join(storageRoot, dir, 'INDEX.md');
    let content;
    try { content = fs.readFileSync(indexPath, 'utf8'); } catch { continue; }
    for (const { id, status, cells } of readIndexRows(content)) {
      if (cells.length < 3 || TERMINAL_DOC_STATUSES.has(status)) continue;
      active.push({ type: label, id, title: cells[1], status });
    }
  }
  return active;
}

function getRegressingSnapshot(projectDir, now = Date.now()) {
  const statePath = path.join(getStorageRoot(projectDir), 'memory', REGRESSING_STATE_FILE);
  const state = readJsonOrDefault(statePath, null);
  if (!state || state.active !== true) return null;
  const updatedAt = state.lastUpdatedAt || null;
  return {
    phase: state.phase || null,
    cycle: state.cycle ?? null,
    totalCycles: state.totalCycles ?? null,
    discussion: state.discussion || null,
    planId: state.planId || null,
    ticketIds: Array.isArray(state.ticketIds) ? state.ticketIds : state.ticketId ? [state.ticketId] : [],
    lastUpdatedAt: updatedAt,
    stale: isRegressingStale(updatedAt, { now, unknown: true }),
    statePath,
  };
}

function boundContext(context, maxChars = MAX_CONTEXT_CHARS) {
  if (maxChars <= 0) return '';
  if (context.length <= maxChars) return context;
  const marker = '\n\n[... compaction context bounded ...]\n\n';
  if (maxChars <= marker.length) return context.slice(0, maxChars);
  const half = Math.floor((maxChars - marker.length) / 2);
  // slice(-0) is the whole text: with no room for two halves, keep the head only.
  if (half <= 0) return context.slice(0, maxChars);
  return context.slice(0, half) + marker + context.slice(-half);
}

// D222_T004: the session's selected task resume, pinned before the document list so the
// bounded middle cut never drops it (I118: the current investigation fell out of that cut).
// Within `room` and the recovery block's own cap; null when the lookup is not ready or it
// does not fit. Records what was carried (core/turn-state) so the next prompt does not
// repeat it, or forgets it so the next ready prompt sends it again.
function compactionTask(projectDir, sessionId, room) {
  if (!sessionId) return null;
  let task = null;
  try {
    const progressContext = require('./progress-context');
    const found = progressContext.taskForSession(projectDir, sessionId);
    if (found.ready) {
      const frame = buildTaskContext('.', { purpose: 'compact' }).length - 1 + 2;
      const cap = Math.min(RECOVERY_CONTEXT_CHARS, room) - frame;
      // D226: the same contribution and fingerprint as the session start and the prompt hook.
      const taskGoal = progressContext.taskGoalOf(projectDir, found.id);
      const resume = cap > 0 ? progressContext.resumeText(found.found.progress, { maxChars: cap, taskGoal }) : '';
      const text = buildTaskContext(resume, { purpose: 'compact' });
      if (text) task = { id: found.id, fingerprint: progressContext.fingerprint(found.found, { taskGoal }), text: text + '\n\n' };
    }
  } catch {
    task = null;
  }
  try {
    const turnState = require('./turn-state');
    if (task) turnState.noteEvidence(projectDir, sessionId, { id: task.id, fingerprint: task.fingerprint });
    else turnState.forgetEvidence(projectDir, sessionId);
  } catch {}
  return task;
}

// A document the selected task belongs to: the task itself or a parent whose id it extends
// (a ticket D1_T2 belongs to discussion D1).
function belongsToTask(docId, taskId) {
  return Boolean(taskId) && (docId === taskId || taskId.startsWith(`${docId}_`));
}

// D226: the confirmed project goal, pinned with the working rules (before the task and the
// bounded middle cut), whole when it fits the room and shortened by whole lines when it does
// not; '' when not even that fits. Records what was carried for the session.
function compactionGoal(projectDir, sessionId, room) {
  const goal = readProjectGoal(projectDir);
  if (!goal || !goal.confirmed) return '';
  const full = renderProjectGoal(goal, { purpose: 'compact' });
  const text = full && full.length + 2 > room
    ? renderProjectGoal(goal, { purpose: 'compact', maxChars: Math.max(0, room - 2) })
    : full;
  const fits = Boolean(text) && text.length + 2 <= room;
  if (sessionId) {
    try {
      const turnState = require('./turn-state');
      if (fits) turnState.noteGoalSent(projectDir, sessionId, goalSnapshot(goal, text));
      else turnState.forgetGoalSent(projectDir, sessionId);
    } catch {}
  }
  return fits ? text + '\n\n' : '';
}

function buildCompactionContext(projectDir, options = {}) {
  // Both Codex PreCompact and PostCompact enter here. An earlier restore must
  // not suppress fallback if this compaction never reaches PostCompact.
  if (options.sessionId) {
    const turnState = require('./turn-state');
    turnState.forgetPromptDedup(projectDir, options.sessionId);
    turnState.forgetCompactionRestored(projectDir, options.sessionId);
  }
  const regressing = getRegressingSnapshot(projectDir, options.now || Date.now());
  const rules = '## Crabshell Compaction Recovery Context\n\n' + getPostCompactWarning(projectDir).trim() + '\n\n';
  const recovery = require('./recovery-context').buildRecoveryContext(projectDir, options.sessionId);
  const maxChars = options.maxChars || MAX_CONTEXT_CHARS;
  if ((rules + recovery).length > maxChars) throw new Error('Compaction context limit is smaller than the pinned working rules.');
  const pinnedBase = rules + compactionGoal(projectDir, options.sessionId, maxChars - (rules + recovery).length) + recovery;
  const task = compactionTask(projectDir, options.sessionId, maxChars - pinnedBase.length);
  const pinned = pinnedBase + (task ? task.text : '');
  // Restrict the document list to the selected work and its parent.
  const allDocs = getActiveDocs(projectDir);
  const activeDocs = task
    ? allDocs.filter(doc => belongsToTask(doc.id, task.id))
    : allDocs;
  const parts = [];

  if (regressing) {
    parts.push('### Active Regressing State');
    parts.push(`Freshness: ${regressing.stale ? `STALE (last updated ${regressing.lastUpdatedAt || 'unknown'}): read the discussion's latest log before continuing` : 'current'}`);
    parts.push(`Phase: ${regressing.phase || '<unknown>'}`);
    parts.push(`Cycle: ${regressing.cycle ?? '<unknown>'}/${regressing.totalCycles ?? '<unknown>'}`);
    if (regressing.discussion) parts.push(`Discussion: ${regressing.discussion}`);
    if (regressing.planId) parts.push(`Plan: ${regressing.planId}`);
    if (regressing.ticketIds.length > 0) parts.push(`Tickets: ${regressing.ticketIds.join(', ')}`);
    parts.push(`State source: ${regressing.statePath}`);
  } else {
    parts.push('### Active Regressing State\nNone observed.');
  }

  if (activeDocs.length > 0) {
    parts.push('### Active Documents');
    for (const doc of activeDocs) parts.push(`- [${doc.type}] ${doc.id}: ${doc.title} (${doc.status})`);
  } else {
    parts.push('### Active Documents\nNone observed.');
  }

  // skipGoal: the goal is already pinned above; no sessionId, so this inner build records nothing.
  parts.push(buildMemoryContext(projectDir, { source: 'compact', taskLoaded: Boolean(task), tailLines: 30, includeRecovery: false, includeCheckpoint: false, skipGoal: true }).trim());
  return pinned + boundContext(parts.join('\n\n') + '\n', maxChars - pinned.length);
}

function createCompactionOutput(eventName, context) {
  if (!['PreCompact', 'PostCompact'].includes(eventName)) throw new Error(`Unsupported compaction event: ${eventName}`);
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: context,
    },
  };
}

function validateCompactionOutput(output, eventName) {
  const specific = output && output.hookSpecificOutput;
  if (!specific || specific.hookEventName !== eventName) throw new Error(`Expected ${eventName} hook output.`);
  if (typeof specific.additionalContext !== 'string' || !specific.additionalContext.includes('Crabshell Compaction Recovery Context')) {
    throw new Error('Compaction output is missing recovery context.');
  }
  return true;
}

module.exports = {
  MAX_CONTEXT_CHARS,
  TERMINAL_DOC_STATUSES,
  boundContext,
  buildCompactionContext,
  createCompactionOutput,
  getActiveDocs,
  getRegressingSnapshot,
  validateCompactionOutput,
};
