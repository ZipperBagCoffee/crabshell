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
  return context.slice(0, half) + marker + context.slice(-half);
}

function buildCompactionContext(projectDir, options = {}) {
  const regressing = getRegressingSnapshot(projectDir, options.now || Date.now());
  const activeDocs = getActiveDocs(projectDir);
  const pinned = '## Crabshell Compaction Recovery Context\n\n' + getPostCompactWarning(projectDir).trim() + '\n\n'
    + require('./recovery-context').buildRecoveryContext(projectDir, options.sessionId);
  const maxChars = options.maxChars || MAX_CONTEXT_CHARS;
  if (pinned.length > maxChars) throw new Error('Compaction context limit is smaller than the pinned working rules.');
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

  parts.push(buildMemoryContext(projectDir, { source: 'compact', tailLines: 30, includeRecovery: false, includeCheckpoint: false }).trim());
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
