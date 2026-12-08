'use strict';

// D216: a discussion closes (concluded or abandoned) only after its "## Closing Check"
// table accounts for every Intent Anchor item, every log entry and every ticket of the
// discussion. Rows are matched by IA number, log entry time and ticket ID, so nothing is
// read from the wording of the log. Shared by docs-guard (all hosts); the discussing and
// ticketing skills write the same table.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, TICKET_DIR } = require('../constants');
const { readIndexRows, splitIndexRow } = require('./index-rows');
const { sectionBody } = require('./plan-entry');

const CLOSING_SECTION = 'Closing Check';
// The table's columns, by header name (order free, case free).
const COLUMNS = { item: 'Item', where: 'Where it went', result: 'Result', state: 'State', decision: 'User decision' };
const STATES = new Set(['done', 'left']);
// A row left undone names who decided: "user: <decision>, <YYYY-MM-DD>", or, when a
// regressing run stopped at its cycle cap, "cap: <cycles>".
const USER_DECISION = /^\s*user:\s*\S.*,\s*\d{4}-\d{2}-\d{2}\s*$/i;
const CAP_DECISION = /^\s*cap:\s*\d+\b/i;
const CLOSED_STATUSES = new Set(['concluded', 'abandoned']);
// Log entries that need no row: the opening entry and the entry that closes the discussion.
const NO_ROW_ENTRY = /^(?:started\b|status change\b.*(?:concluded|abandoned)|(?:regressing\s+)?final report\b|conclusion\b)/i;
const LOG_ENTRY = /^###\s*\[(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})\]\s*(.*)$/;

const norm = text => String(text || '').replace(/\r\n/g, '\n');

// IA ids in "## Intent Anchor", struck-through ones included: a dropped item still needs a row.
function intentIds(text) {
  const body = sectionBody(norm(text), 'Intent Anchor') || '';
  const ids = [];
  for (const line of body.split('\n')) {
    const match = line.match(/^\s*[-*]\s*(?:~~)?\s*(IA-\d+)\b/);
    if (match && !ids.includes(match[1])) ids.push(match[1]);
  }
  return ids;
}

// Log entries that need a row: [{ time, title }].
function logEntries(text) {
  const normalized = norm(text);
  const start = normalized.search(/^## Discussion Log\b.*$/m);
  if (start === -1) return [];
  const entries = [];
  for (const line of normalized.slice(start).split('\n')) {
    const match = line.match(LOG_ENTRY);
    if (match && !NO_ROW_ENTRY.test(match[2].trim())) entries.push({ time: match[1].replace('T', ' '), title: match[2].trim() });
  }
  return entries;
}

// The table rows: { rows: [{ item, where, result, state, decision }] } or { error }.
function closingRows(text) {
  const body = sectionBody(norm(text), CLOSING_SECTION);
  if (body === null) return { error: `it has no "## ${CLOSING_SECTION}" section` };
  const lines = body.split('\n').map(line => line.trim()).filter(line => line.startsWith('|'));
  if (!lines.length) return { error: `its "## ${CLOSING_SECTION}" has no table yet` };
  const header = (splitIndexRow(lines[0]) || []).map(cell => cell.toLowerCase());
  const index = {};
  for (const [key, name] of Object.entries(COLUMNS)) index[key] = header.indexOf(name.toLowerCase());
  const missing = Object.entries(index).filter(([, at]) => at === -1).map(([key]) => COLUMNS[key]);
  if (missing.length) return { error: `its "## ${CLOSING_SECTION}" table lacks the column${missing.length > 1 ? 's' : ''} ${missing.join(', ')} (columns: ${Object.values(COLUMNS).join(' | ')})` };
  const rows = [];
  for (const line of lines.slice(1)) {
    if (/^\|[\s:|-]+\|?$/.test(line)) continue; // separator
    const cells = splitIndexRow(line) || [];
    const cell = key => (cells[index[key]] || '').trim();
    rows.push({ item: cell('item'), where: cell('where'), result: cell('result'), state: cell('state').toLowerCase(), decision: cell('decision') });
  }
  return { rows };
}

function ticketsOf(projectDir, discussionId) {
  const dir = path.join(projectDir, STORAGE_ROOT, TICKET_DIR);
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return { ids: [], statuses: new Map() }; }
  const shape = new RegExp(`^(${discussionId}_T\\d{3})-.*\\.md$`);
  const ids = [...new Set(files.map(name => (name.match(shape) || [])[1]).filter(Boolean))].sort();
  let statuses = new Map();
  try { statuses = new Map(readIndexRows(fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8')).map(row => [row.id, row.status])); } catch {}
  return { ids, statuses };
}

const decided = decision => USER_DECISION.test(decision) || CAP_DECISION.test(decision);
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Every problem that keeps the discussion from closing, or [] when it may close.
// text: the discussion as it will be after the write.
function closingCheckProblems(projectDir, discussionId, text) {
  const table = closingRows(text);
  if (table.error) return [table.error];
  const { rows } = table;
  const problems = [];
  const rowsFor = pattern => rows.filter(row => pattern.test(row.item));
  const missingRows = [];

  for (const id of intentIds(text)) if (!rowsFor(new RegExp(`\\b${id}\\b`)).length) missingRows.push(id);
  for (const entry of logEntries(text)) if (!rowsFor(new RegExp(escapeRe(entry.time))).length) missingRows.push(`[${entry.time}]`);

  const { ids, statuses } = ticketsOf(projectDir, discussionId);
  const notVerified = [];
  const noIndex = [];
  for (const id of ids) {
    const status = statuses.get(id);
    if (!status) noIndex.push(id);
    const ticketRows = rowsFor(new RegExp(`\\b${id}\\b`));
    if (!ticketRows.length) { missingRows.push(id); continue; }
    if (status !== 'verified' && !ticketRows.some(row => row.state === 'left' && decided(row.decision))) notVerified.push(`${id} (${status || 'no status'})`);
  }

  const badState = rows.filter(row => row.item && !STATES.has(row.state)).map(row => row.item);
  const undecided = rows.filter(row => row.state === 'left' && !decided(row.decision)).map(row => row.item);

  if (missingRows.length) problems.push(`## ${CLOSING_SECTION} has no row for ${missingRows.join(', ')}`);
  if (notVerified.length) problems.push(`these tickets are not verified: ${notVerified.join(', ')} (verify them, or give each a row with State "left" and User decision "user: <decision>, <YYYY-MM-DD>")`);
  if (noIndex.length) problems.push(`these tickets have no row in ${TICKET_DIR}/INDEX.md: ${noIndex.join(', ')}`);
  if (badState.length) problems.push(`State must be "done" or "left" in the rows for ${badState.join(', ')}`);
  if (undecided.length) problems.push(`rows left undone need User decision "user: <decision>, <YYYY-MM-DD>" (or "cap: <cycles>" when a regressing run hit its cap): ${undecided.join(', ')}`);
  return problems;
}

// D217: a discussion closes only when the git worktrees its tickets record are gone or kept by
// the user's decision; a line marked removed whose folder is still there does not count.
function worktreeProblems(projectDir, discussionId) {
  try {
    const problems = [];
    for (const item of require('./worktree-check').discussionWorktrees(projectDir, discussionId)) {
      if (!item.onDisk || item.decided) continue;
      const reason = item.state === 'removed' ? 'is marked removed but is still on disk'
        : item.state === 'keep' ? 'is kept without the user\'s decision and date' : 'is still on disk';
      problems.push(`${item.path} (${item.ticket}) ${reason}`);
    }
    return problems;
  } catch {
    return [];
  }
}

function worktreeMessage(discussionId, status, problems) {
  const { REMOVAL_ORDER } = require('./worktree-check');
  return `${discussionId} cannot become "${status}": git worktrees its tickets record are not cleaned up: ${problems.join('; ')}. Ask the user whether to clean them up. To remove one: ${REMOVAL_ORDER}. To keep one, write "keep: user: <decision>, <YYYY-MM-DD>" on its ## Worktrees line.`;
}

function closingMessage(discussionId, status, problems) {
  return `${discussionId} cannot become "${status}": ${problems.join('; ')}. Write ## ${CLOSING_SECTION} as one table | ${Object.values(COLUMNS).join(' | ')} | with a row for every Intent Anchor item (struck-through ones too), every log entry by its [time] (several in one cell are fine) and every ticket of ${discussionId}, then change the status.`;
}

module.exports = { CLOSING_SECTION, COLUMNS, CLOSED_STATUSES, USER_DECISION, CAP_DECISION, closingCheckProblems, closingMessage, closingRows, intentIds, logEntries, worktreeMessage, worktreeProblems };
