'use strict';

// D222_T007 / T008: the work a session holds, set from what its main agent writes, never from
// the user's words (D222 plan, 2026-12-18: the user does not point at work by number or title).
// - A discussion and its tickets are one family (a ticket's parent is in its ID, D1_T2 -> D1).
//   Writing a discussion or ticket document holds that family; the written item is the focus.
//   Writing another family's document moves the hold there; a held discussion that ends
//   (concluded, abandoned) is let go when it is next read.
// - The family text is read from the discussion file when it is sent, so it is never older
//   than the file: the project's outcome, what this work is for (Intent), how to tell the
//   whole is done (Convergence Criteria), the user's constraints, the current decision, the
//   tickets not finished and Out of Scope, in that order. The Intent Anchor list and the next criterion are only named
//   by the source line: a reader given them goes on with the details and loses the goal (I133).
//   What does not fit is left out by whole lines, with a line that says how many and where.
// - After a document write the task progress index is refreshed (refreshAfterSave, as Codex
//   already did), so the next prompt's lookup is complete.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('../constants');
const { DOC_TYPES, TERMINAL_STATUSES, FINISHED_TICKET_STATUSES } = require('./doc-types');

const DISCUSSION_DIR = DOC_TYPES.find(type => type.prefix === 'D').dir;
const TICKET_DIR = DOC_TYPES.find(type => type.prefix === 'T').dir;
// .crabshell/discussion/D001-x.md -> D001; .crabshell/ticket/D001_T002-x.md -> D001_T002.
const HELD_DOC = new RegExp(`^${STORAGE_ROOT}/(?:${DISCUSSION_DIR}/(D\\d{3})|${TICKET_DIR}/(D\\d{3}_T\\d{3}))-[^/]*\\.md$`, 'i');

// The family a work id belongs to: its discussion id, or null for anything else.
function familyOf(id) {
  const match = /^(D\d{3})(?:_T\d{3})?$/.exec(String(id || ''));
  return match ? match[1] : null;
}

// The work an item belongs to, for comparing two items: a ticket's parent (D001_T002 → D001,
// P153_T001 → P153), any other document its own ID. familyOf stays discussion-only, since only
// a discussion family has the text familyBrief reads.
function workKey(id) {
  const match = /^([A-Z]\d{3})(?:_T\d{3})?$/.exec(String(id || ''));
  return match ? match[1] : String(id || '');
}

// The ID any workflow document path holds (.crabshell/<type>/<ID>-<slug>.md), or ''.
function documentIdOf(relative) {
  const match = /(?:^|\/)\.crabshell\/[a-z]+\/([A-Z]\d{3}(?:_T\d{3})?)-[^/]*\.md$/.exec(String(relative || '').replace(/\\/g, '/'));
  return match ? match[1] : '';
}

// The id a project-relative document path holds, or null.
function heldIdOf(relative) {
  const match = HELD_DOC.exec(String(relative || '').replace(/\\/g, '/'));
  return match ? (match[1] || match[2]).toUpperCase() : null;
}

// Called where a main-agent document write is recorded (doc-watchdog, all three hosts).
// Returns the held id, or null when the document is not a discussion or a ticket.
function noteDocWrite(projectDir, sessionId, relative) {
  const id = heldIdOf(relative);
  if (!id || !sessionId) return null;
  require('./session-state').writeSelection(projectDir, sessionId, id, { family: familyOf(id) });
  return id;
}

function indexRows(projectDir, dir) {
  try {
    return require('./index-rows').readIndexRows(fs.readFileSync(path.join(projectDir, STORAGE_ROOT, dir, 'INDEX.md'), 'utf8'));
  } catch {
    return [];
  }
}

// The held selection of a session, let go when its discussion has ended. null when none.
function readHeld(projectDir, sessionId) {
  const session = require('./session-state');
  const held = session.readSelection(projectDir, sessionId);
  if (!held) return null;
  const family = held.family || familyOf(held.id);
  // The hold ends when the work it belongs to ends (a discussion, a hotfix, an existing plan).
  const key = workKey(held.id);
  const type = (Array.isArray(DOC_TYPES) ? DOC_TYPES : Object.values(DOC_TYPES)).find(item => item && item.prefix === key[0]);
  const row = type && indexRows(projectDir, type.dir).find(item => item.id === key);
  if (row && TERMINAL_STATUSES.has(row.status)) {
    session.writeSelection(projectDir, sessionId, null);
    return null;
  }
  return { ...held, family };
}

function discussionFile(projectDir, family) {
  try {
    const dir = path.join(projectDir, STORAGE_ROOT, DISCUSSION_DIR);
    const name = fs.readdirSync(dir).find(file => file.startsWith(`${family}-`) && file.endsWith('.md'));
    return name ? path.join(dir, name) : null;
  } catch {
    return null;
  }
}

// Lines of a "## name" section, without blank lines and template placeholders.
function sectionLines(content, name) {
  const { sectionBody } = require('./plan-entry');
  return String(sectionBody(content, name) || '').split(/\r?\n/)
    .map(line => line.trimEnd())
    .filter(line => line.trim() && !/^\(.*(?:placeholder|Finalized after confirmation).*\)$/i.test(line.trim()));
}

const BRIEF_LABELS = {
  project: outcome => `프로젝트의 큰 목표: ${outcome}`,
  family: (id, title) => `**이 일로 이루려는 것 (${id}${title ? ` — ${title}` : ''}):**`,
  adds: goal => `이 일이 큰 목표에 보태는 것: ${goal}`,
  whole: '전체가 되었는지 보는 법:',
  constraints: '사용자 제약 (이 일의 모든 티켓에 적용):',
  decision: text => `현재 결정: ${text}`,
  tickets: '끝나지 않은 티켓:',
  outOfScope: 'Out of Scope:',
  source: path => `세부 항목과 기준은 원문에 있다: ${path}`,
  omitted: (count, path) => `(${count}줄 생략, 원문에서 읽기: ${path})`,
};

// The project's outcome and what the held item adds to it (a ticket without its own goal has its
// discussion's), unless it is independent of the goal.
function goalLines(projectDir, item) {
  const { formatDocGoal, readDocGoal, readProjectGoal } = require('./project-memory');
  const goal = readProjectGoal(projectDir), adds = readDocGoal(projectDir, item) || {};
  if (!goal || !goal.confirmed || adds.kind === 'independent') return { project: [], adds: [] };
  return {
    project: [BRIEF_LABELS.project(goal.outcome)],
    adds: adds.kind && adds.kind !== 'unset' ? [BRIEF_LABELS.adds(formatDocGoal({ ...adds, inherited: false }, 'ko'))] : [],
  };
}

// The family text for a held discussion, cut by whole lines to maxChars; '' without its file.
// projectGoal false: the reader has the project goal beside it (a worker's context).
// item: the held discussion or ticket. decision: its current decision; one the user corrected with /progress stands only
// in its record, not in the discussion.
function familyBrief(projectDir, family, { item = family, maxChars = Infinity, projectGoal = true, decision = '' } = {}) {
  const file = family && discussionFile(projectDir, family);
  if (!file) return '';
  let content;
  try { content = fs.readFileSync(file, 'utf8'); } catch { return ''; }
  const relative = path.relative(projectDir, file).split(path.sep).join('/');
  const title = (content.match(/^title:\s*"?(.*?)"?\s*$/m) || [])[1] || '';
  // The Goal and Carried from fields stand below the intent in the same section.
  const { DOC_GOAL_LINE } = require('./project-memory');
  const { CARRIED_FROM_LABEL } = require('./discussion-close');
  const intent = sectionLines(content, 'Intent').filter(line => !DOC_GOAL_LINE.test(line) && !line.trim().startsWith(CARRIED_FROM_LABEL));
  const whole = sectionLines(content, 'Convergence Criteria');
  const goal = projectGoal ? goalLines(projectDir, item) : { project: [], adds: [] };
  const constraints = sectionLines(content, 'Constraints').filter(line => /\[User\]/.test(line));
  const outOfScope = sectionLines(content, 'Out of Scope').filter(line => !/^-\s*none stated\s*$/i.test(line.trim()));
  const tickets = indexRows(projectDir, TICKET_DIR)
    .filter(row => row.id.startsWith(`${family}_`) && !FINISHED_TICKET_STATUSES.has(row.status))
    .map(row => `- ${row.id} (${row.status}) ${row.cells[1] || ''}`.trimEnd());
  const groups = [
    goal.project,
    [BRIEF_LABELS.family(family, title), ...intent],
    goal.adds,
    whole.length ? [BRIEF_LABELS.whole, ...whole] : [],
    constraints.length ? [BRIEF_LABELS.constraints, ...constraints] : [],
    decision ? [BRIEF_LABELS.decision(decision)] : [],
    tickets.length ? [BRIEF_LABELS.tickets, ...tickets] : [],
    outOfScope.length ? [BRIEF_LABELS.outOfScope, ...outOfScope] : [],
  ];
  const lines = groups.flat();
  const source = BRIEF_LABELS.source(relative);
  const text = [...lines, source].join('\n');
  if (text.length <= maxChars) return text;
  // Whole lines in reading order; one that does not fit is left out and the ones after it still
  // come, so a long purpose does not hide the user's constraints. Then how many and where.
  const room = maxChars - BRIEF_LABELS.omitted(lines.length, relative).length;
  if (room < 0) return '';
  const kept = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > room) continue;
    kept.push(line);
    used += line.length + 1;
  }
  return [...kept, BRIEF_LABELS.omitted(lines.length - kept.length, relative)].join('\n');
}

// Whether the held work belongs to the current turn: the latest prompt put it in its context,
// or this session's agent wrote one of its documents since that prompt (core/turn-state,
// doc-watchdog). A worker gets the held work, and a compaction narrows its document list to
// it, only then, so an unrelated turn does not carry old conditions.
function heldInTurn(projectDir, sessionId, held) {
  if (!held || !sessionId) return false;
  try {
    const turnState = require('./turn-state');
    if (turnState.readTurnItems(projectDir, sessionId).includes(held.id)) return true;
    const { readSessionState } = require('./session-state');
    const turn = readSessionState(projectDir, sessionId, turnState.TURN_ITEMS_STATE, null);
    const watch = readSessionState(projectDir, sessionId, require('../doc-watchdog').STATE_NAME, null);
    const since = turn && turn.at ? turn.at : '';
    return Object.entries((watch && watch.docsWritten) || {})
      .some(([relative, at]) => String(at) > since && workKey(documentIdOf(relative)) === workKey(held.id));
  } catch {
    return false;
  }
}

// The documents a call wrote under the storage root (file writes, or the paths a document
// command printed), project-relative. Used to refresh the index after a document write.
function documentWrites(payload, projectDir) {
  const { isFileWrite, isShellCall, writtenPaths } = require('./tool-shape');
  let paths = [];
  if (isFileWrite(payload)) paths = writtenPaths(payload);
  else if (isShellCall(payload)) {
    // A document command prints the paths it wrote; other shell commands are read from their
    // grammar (core/shell-writes), as Codex does for observed changes.
    const { documentCommand, documentPathsIn } = require('./doc-types');
    const command = documentCommand(payload);
    paths = command && command.stdout ? documentPathsIn(command.stdout).map(doc => doc.path) : [];
    try { paths = paths.concat(require('./path-policy').shellCallFiles(payload, projectDir)); } catch {}
  }
  const root = path.resolve(projectDir);
  return paths.map(file => path.relative(root, path.resolve(root, file)).split(path.sep).join('/'))
    .filter(rel => rel.startsWith(`${STORAGE_ROOT}/`) && rel.endsWith('.md') && !rel.startsWith(`${STORAGE_ROOT}/memory/`));
}

// PostToolUse (Claude, agy): refresh the task progress index after a document write.
// Never throws; a project without an index is left alone (build:false). A failed call wrote nothing.
function refreshAfterDocWrite(payload, projectDir) {
  try {
    if (payload.hook_event_name === 'PostToolUseFailure' || require('./tool-shape').isToolFailure(payload.tool_response)) return null;
    if (!documentWrites(payload, projectDir).length) return null;
    return require('./progress-context').refreshAfterSave(projectDir, { build: false });
  } catch {
    return null;
  }
}

module.exports = { BRIEF_LABELS, documentWrites, familyBrief, familyOf, heldIdOf, heldInTurn, noteDocWrite, readHeld, refreshAfterDocWrite, workKey };
