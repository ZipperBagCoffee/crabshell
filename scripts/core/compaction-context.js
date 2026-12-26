'use strict';

const fs = require('fs');
const path = require('path');
const { getStorageRoot } = require('../utils');
const { DOC_TYPES, TERMINAL_STATUSES } = require('./doc-types');
const { composeMemoryContext } = require('./memory-context');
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
// does not fit. Forgets what was sent before (core/turn-state), so the next prompt sends the task
// unless this context is built: buildCompactionContext records it then.
function compactionTask(projectDir, sessionId, room) {
  if (!sessionId) return null;
  let task = null;
  try {
    // D222_T008: the work the session holds (its family's discussion body and focus record),
    // with the same fingerprint as the session start and the prompt hook.
    const progressContext = require('./progress-context');
    const frame = buildTaskContext('.', { purpose: 'compact' }).length - 1 + 2;
    const cap = Math.min(RECOVERY_CONTEXT_CHARS, room) - frame;
    const held = cap > 0 ? progressContext.heldTask(projectDir, sessionId, { maxChars: cap }) : null;
    const text = held ? buildTaskContext(held.body, { purpose: 'compact' }) : '';
    if (text) task = { id: held.id, held: held.held, fingerprint: held.fingerprint, text: text + '\n\n' };
  } catch {
    task = null;
  }
  try {
    const turnState = require('./turn-state');
    turnState.forgetEvidence(projectDir, sessionId);
    turnState.forgetNamed(projectDir, sessionId);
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
  const rules = '## Crabshell Compaction Recovery Context\n\n' + getPostCompactWarning(projectDir).trim() + '\n\n';
  const recovery = require('./recovery-context').buildRecoveryContext(projectDir, options.sessionId);
  const maxChars = options.maxChars || MAX_CONTEXT_CHARS;
  if ((rules + recovery).length > maxChars) throw new Error('Compaction context limit is smaller than the pinned working rules.');
  const pinnedBase = rules + compactionGoal(projectDir, options.sessionId, maxChars - (rules + recovery).length) + recovery;
  const task = compactionTask(projectDir, options.sessionId, maxChars - pinnedBase.length);
  const pinned = pinnedBase + (task ? task.text : '');
  // Restrict the document list to the held work's family, when the last turn was about it
  // (D222_T008: a turn on something else keeps the whole list).
  const allDocs = getActiveDocs(projectDir);
  const narrow = Boolean(task) && require('./held-work').heldInTurn(projectDir, options.sessionId, task.held);
  const activeDocs = narrow
    ? allDocs.filter(doc => belongsToTask(doc.id, task.id))
    : allDocs;
  const documents = ['### Active Documents', ...(activeDocs.length
    ? activeDocs.map(doc => `- [${doc.type}] ${doc.id}: ${doc.title} (${doc.status})`)
    : ['None observed.'])].join('\n');

  // The memory is built for the room that is left, so its own caps share that room and its
  // "Left out" line names what did not fit. A long document list takes at most half of the room,
  // and more only where the memory leaves it; its cut keeps both ends (the newest documents are
  // last). skipGoal: the goal is already pinned above; no
  // sessionId, so this inner build records nothing.
  const room = maxChars - pinned.length - 2;
  const memory = composeMemoryContext(projectDir, {
    source: 'compact', tailLines: 30, includeRecovery: false, includeCheckpoint: false, skipGoal: true, holdsWork: Boolean(task),
    maxChars: Math.max(1, room - Math.min(documents.length, Math.floor(room / 2))),
  });
  const list = boundContext(documents, room - memory.context.length);
  const rest = `${list}\n\n${memory.context}`;
  const context = pinned + boundContext(rest, room + 2);
  // A cut through the middle leaves no way to tell which logbook entries survived.
  require('./logbook-seen').resetLogbookSeen(projectDir, options.sessionId, rest.length <= room + 2 ? memory.recentHeadings : []);
  if (task) require('./turn-state').noteEvidence(projectDir, options.sessionId, { id: task.id, fingerprint: task.fingerprint });
  return context;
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
  validateCompactionOutput,
};
