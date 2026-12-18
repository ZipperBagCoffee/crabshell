'use strict';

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

// D222_T008: an item the user's prompt names (by ID or whole title) is a reference: it does
// not change the work the session holds, which is set by the documents the session writes.
const REFERENCE_HEADING = '## Named Item (Crabshell progress)';
const REFERENCE_LINE = {
  inFamily: family => `The prompt names this item of the work this session holds (${family}); the held work's conditions apply to it.`,
  otherWork: id => `The prompt names this item. The work this session holds is still ${id}; this record is for reference and does not change that.`,
  none: 'The prompt names this item. This record is for reference; it becomes the work this session holds only when this session writes its discussion or ticket document.',
};

function buildReferenceContext(resume, { heldId = '', heldFamily = '', inFamily = false } = {}) {
  const body = String(resume || '').trim();
  if (!body) return '';
  const line = inFamily ? REFERENCE_LINE.inFamily(heldFamily || heldId) : heldId ? REFERENCE_LINE.otherWork(heldFamily || heldId) : REFERENCE_LINE.none;
  return [REFERENCE_HEADING, line, body].join('\n');
}

module.exports = {
  REFERENCE_HEADING,
  TASK_AUTHORITY,
  TASK_HEADING,
  buildReferenceContext,
  buildTaskContext,
};
