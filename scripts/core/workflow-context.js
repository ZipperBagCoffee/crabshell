'use strict';

const fs = require('fs');
const path = require('path');
const { getStorageRoot, readJsonOrDefault } = require('../utils');
const { REGRESSING_STATE_FILE, TICKET_DIR } = require('../constants');
const { isRegressingStale } = require('../regressing-state');
const { findDocument, readSection } = require('./doc-lookup');
const { TERMINAL_STATUSES } = require('./doc-types');
const { readIndexRows } = require('./index-rows');
// D226: the goal's authority line has one definition (core/project-memory); this module only
// reads it, so the two never require each other.
const { GOAL_AUTHORITY, readProjectGoal, readDocGoal, formatDocGoal } = require('./project-memory');

const MAX_WORKFLOW_CONTEXT_CHARS = 5000;

function frontmatterField(content, field) {
  const match = String(content || '').match(new RegExp(`^${field}:\\s*["']?([^\\r\\n"']+)`, 'mi'));
  return match ? match[1].trim() : '';
}

function compact(value, maxChars) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length <= maxChars ? text : text.slice(0, maxChars - 3) + '...';
}

function readPath(filePath) {
  try { return fs.readFileSync(filePath, 'utf8'); } catch { return ''; }
}

function regressingContext(projectDir, state, now) {
  if (!state || state.active !== true) return '';
  const storageRoot = getStorageRoot(projectDir);
  const discussionId = state.discussion || null;
  const planId = state.planId || null;
  const ticketIds = Array.isArray(state.ticketIds) ? state.ticketIds : state.ticketId ? [state.ticketId] : [];
  const discussionPath = findDocument(storageRoot, 'discussion', discussionId);
  const planPath = findDocument(storageRoot, 'plan', planId);
  const ticketIndexPath = path.join(storageRoot, TICKET_DIR, 'INDEX.md');
  const ticketIndexStatuses = new Map(readIndexRows(readPath(ticketIndexPath)).map(row => [row.id, row.status]));
  const ticketDocs = ticketIds.map(id => ({ id, path: findDocument(storageRoot, 'ticket', id) }));
  const activeTickets = ticketDocs.map(ticket => {
    const content = readPath(ticket.path);
    // Ticketing updates INDEX.md as the authoritative status (E3); frontmatter is fallback only.
    const status = (ticketIndexStatuses.get(ticket.id) || frontmatterField(content, 'status') || 'unknown').toLowerCase();
    return { ...ticket, content, status };
  }).filter(ticket => !TERMINAL_STATUSES.has(ticket.status));
  const outcomeSource = activeTickets.length > 0
    ? activeTickets.map(ticket => readSection(ticket.content, 'Acceptance Criteria')).filter(Boolean).join(' | ')
    : planPath ? readSection(readPath(planPath), 'Acceptance Criteria')
      // Discussion-based cycles: the session's outcomes are the discussion's convergence criteria.
      : readSection(readPath(discussionPath), 'Convergence Criteria');
  const stale = isRegressingStale(state.lastUpdatedAt, { now, unknown: true });
  const paths = [discussionPath, planPath, ...ticketDocs.map(ticket => ticket.path)]
    .filter(Boolean).map(filePath => path.relative(projectDir, filePath)).join(', ');
  // D226: with a confirmed project goal, what this discussion contributes to it.
  const goal = discussionId ? readProjectGoal(projectDir) : null;
  const contribution = goal && goal.confirmed ? `Project goal contribution: ${formatDocGoal(readDocGoal(projectDir, discussionId))}` : '';

  return [
    '### Regressing',
    `Phase: ${state.phase || '<unknown>'}`,
    `Discussion: ${discussionId || '<none>'}`,
    `Plan: ${planId || '<none>'}`,
    `Active tickets: ${activeTickets.map(ticket => `${ticket.id} (${ticket.status})`).join(', ') || '<none>'}`,
    `Authoritative documents: ${paths || '<missing>'}`,
    `Unmet outcomes: ${compact(outcomeSource, 1400) || '<not available>'}`,
    contribution,
    `Freshness: ${stale ? `STALE (last updated ${state.lastUpdatedAt || 'unknown'}): read the discussion's latest log before continuing` : 'current'}`,
  ].filter(Boolean).join('\n');
}

function buildWorkflowContext(projectDir, options = {}) {
  const storageRoot = getStorageRoot(projectDir);
  const state = readJsonOrDefault(path.join(storageRoot, 'memory', REGRESSING_STATE_FILE), null);
  // A regressing run owned by another session is that session's work.
  // Legacy worklog/ (W) documents are read-only and do not block Stop (E6).
  const foreign = Boolean(options.sessionId && state && state.sessionId && state.sessionId !== options.sessionId);
  const regressing = foreign ? '' : regressingContext(projectDir, state, options.now || Date.now());
  if (!regressing) return '';
  const purpose = options.purpose || 'session';
  const authority = purpose === 'execution'
    ? 'The current user prompt authorizes execution only within its requested scope. Use the persisted phase, documents, and unmet outcomes below when that request continues this work; they do not authorize unrelated changes. Do not restart completed workflow setup.'
    : 'This is persisted context, not user authority to resume. Follow the latest user request. If the user asks to continue, start from the unmet outcomes below instead of restarting.';
  const context = ['## Active Crabshell Workflow', authority, regressing].filter(Boolean).join('\n\n');
  const maxChars = options.maxChars || MAX_WORKFLOW_CONTEXT_CHARS;
  return context.length <= maxChars ? context : context.slice(0, maxChars - 3) + '...';
}

// D222_T004: the task-progress resume (core/progress-context) framed by what it allows.
// The same record reaches a session start, a prompt, a compaction and a worker; only the
// authority line differs, so a persisted record never reads as permission to act.
const TASK_HEADING = '## Current Task (Crabshell progress)';
const TASK_AUTHORITY = {
  session: 'Persisted task record of this session, not user authority to resume. Follow the latest user request; when it continues this task, start from the current decision and the next step below and reopen the named sources before relying on them.',
  execution: 'The current user prompt authorizes work only within its requested scope. The record below says where that task stands and which decision is current; reopen the named sources before relying on them.',
  compact: 'The conversation was shortened. This is the task this session was working on, as recorded; follow the latest user request and reopen the named sources before relying on them.',
  worker: 'The parent session\'s current task, for orientation only. Your assigned scope and permissions are those of your brief; this record does not widen them.',
};

function buildTaskContext(resume, { purpose = 'session', previousId = null, id = '' } = {}) {
  const body = String(resume || '').trim();
  if (!body) return '';
  const lines = [TASK_HEADING, TASK_AUTHORITY[purpose] || TASK_AUTHORITY.session];
  if (previousId && id && previousId !== id) {
    lines.push(`Task switched from ${previousId} to ${id}: the conditions of ${previousId} do not apply here unless the record below says so.`);
  }
  lines.push(body);
  return lines.join('\n');
}

function validateWorkflowContext(context, options = {}) {
  if (typeof context !== 'string' || !context.includes('## Active Crabshell Workflow')) {
    throw new Error('Active workflow context is missing.');
  }
  for (const marker of options.requiredMarkers || []) {
    if (!context.includes(marker)) throw new Error(`Workflow context is missing required marker: ${marker}`);
  }
  for (const forbidden of ['Skill tool', 'Work Agent', 'Review Agent', 'WA count', 'RA count', 'cycle cap']) {
    if (context.includes(forbidden)) throw new Error(`Workflow context contains fixed or host-specific orchestration wording: ${forbidden}`);
  }
  if (options.purpose === 'session' && !context.includes('not user authority to resume')) {
    throw new Error('Session workflow context is missing the authority boundary.');
  }
  if (options.purpose === 'execution' && !context.includes('current user prompt authorizes execution')) {
    throw new Error('Execution workflow context is missing current-turn authority.');
  }
  return true;
}

module.exports = {
  GOAL_AUTHORITY,
  MAX_WORKFLOW_CONTEXT_CHARS,
  TASK_AUTHORITY,
  TASK_HEADING,
  TERMINAL_STATUSES,
  buildTaskContext,
  buildWorkflowContext,
  frontmatterField,
  regressingContext,
  validateWorkflowContext,
};
