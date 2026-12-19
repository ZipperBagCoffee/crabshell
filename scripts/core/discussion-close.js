'use strict';

// D216: a discussion closes (concluded or abandoned) only after its "## Closing Check"
// table accounts for every Intent Anchor item, every log entry and every ticket of the
// discussion. Rows are matched by IA number, log entry time and ticket ID, so nothing is
// read from the wording of the log. Shared by docs-guard (all hosts); the discussing and
// ticketing skills write the same table.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, TICKET_DIR } = require('../constants');
const { DOC_TYPES, TERMINAL_STATUSES } = require('./doc-types');
const { readIndexRows, splitIndexRow } = require('./index-rows');
const { sectionBody } = require('./plan-entry');

const CLOSING_SECTION = 'Closing Check';
// The table's columns, by header name (order free, case free).
// D233: a row left undone says why and how to do it next time; the user decision is optional.
const COLUMNS = { item: 'Item', where: 'Where it went', result: 'Result', state: 'State', why: 'Why not done', next: 'Next time', decision: 'User decision' };
const REQUIRED_COLUMNS = ['item', 'where', 'result', 'state'];
const TABLE_HEADER = `| ${Object.values(COLUMNS).join(' | ')} |`;
const STATES = new Set(['done', 'left']);
// D233: what a new discussion takes over from closed ones: a "**Carried from:** D###" line and a
// "## Carried Over" table whose rows are numbered C1, C2, …; each needs a Closing Check row.
const CARRIED_SECTION = 'Carried Over';
const CARRIED_FROM_LABEL = '**Carried from:**';
const CARRIED_COLUMNS = ['ID', 'From', 'Left', COLUMNS.why, COLUMNS.next];
const CARRIED_ID = /^C\d+$/;
// D234: [User] constraint lines of a discussion made before this day may hold the user's words as
// said, so --from does not copy them. The day the rule against quoting the user came in
// (v21.206.0, commit f6a5e02).
const USER_WORDS_SINCE = '2026-12-06';
const DISCUSSION_DIR = DOC_TYPES.find(type => type.prefix === 'D').dir;
const CLOSED_STATUSES = new Set(['concluded', 'abandoned']);
// Log entries that need no row: the opening entry and the entry that closes the discussion.
const NO_ROW_ENTRY = /^(?:started\b|status change\b.*(?:concluded|abandoned)|final report\b|conclusion\b)/i;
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
  const missing = REQUIRED_COLUMNS.filter(key => index[key] === -1).map(key => COLUMNS[key]);
  if (missing.length) return { error: `its "## ${CLOSING_SECTION}" table lacks the column${missing.length > 1 ? 's' : ''} ${missing.join(', ')} (columns: ${Object.values(COLUMNS).join(' | ')})` };
  const rows = [];
  for (const line of lines.slice(1)) {
    if (/^\|[\s:|-]+\|?$/.test(line)) continue; // separator
    const cells = splitIndexRow(line) || [];
    const cell = key => (index[key] === -1 ? '' : (cells[index[key]] || '').trim());
    rows.push({ item: cell('item'), where: cell('where'), result: cell('result'), state: cell('state').toLowerCase(), why: cell('why'), next: cell('next'), decision: cell('decision') });
  }
  return { rows, reasons: index.why !== -1 && index.next !== -1 };
}

// Rows left undone, or [] when there is no table.
function leftRows(text) {
  const table = closingRows(text);
  return table.error ? [] : table.rows.filter(row => row.state === 'left');
}

// The "## Carried Over" rows: [{ id, from, left, why, next }].
function carriedRows(text) {
  const body = sectionBody(norm(text), CARRIED_SECTION);
  if (body === null) return [];
  const rows = [];
  for (const line of body.split('\n').map(item => item.trim()).filter(item => item.startsWith('|'))) {
    const cells = (splitIndexRow(line) || []).map(cell => cell.trim());
    if (CARRIED_ID.test(cells[0] || '')) rows.push({ id: cells[0], from: cells[1] || '', left: cells[2] || '', why: cells[3] || '', next: cells[4] || '' });
  }
  return rows;
}

// The discussions a "**Carried from:**" line names.
function carriedFrom(text) {
  const line = norm(text).split('\n').find(item => item.trim().startsWith(CARRIED_FROM_LABEL));
  return line ? [...new Set(line.match(/\bD\d{3}\b/g) || [])] : [];
}

function ticketsOf(projectDir, discussionId) {
  const dir = path.join(projectDir, STORAGE_ROOT, TICKET_DIR);
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return { ids: [], statuses: new Map() }; }
  const shape = new RegExp(`^(${discussionId}_T\\d{3})-.*\\.md$`);
  const names = new Map();
  for (const name of files) {
    const id = (name.match(shape) || [])[1];
    if (id && !names.has(id)) names.set(id, name);
  }
  const ids = [...names.keys()].sort();
  let statuses = new Map();
  try { statuses = new Map(readIndexRows(fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8')).map(row => [row.id, row.status])); } catch {}
  return { ids, statuses, names, dir };
}

// A row left undone is handed on when it says why it was not done and how to do it next time.
const handedOn = row => row.state === 'left' && Boolean(row.why && row.next);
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
  for (const carried of carriedRows(text)) if (!rowsFor(new RegExp(`\\b${carried.id}\\b`)).length) missingRows.push(carried.id);

  const { ids, statuses } = ticketsOf(projectDir, discussionId);
  const notVerified = [];
  const noIndex = [];
  for (const id of ids) {
    const status = statuses.get(id);
    if (!status) noIndex.push(id);
    const ticketRows = rowsFor(new RegExp(`\\b${id}\\b`));
    if (!ticketRows.length) { missingRows.push(id); continue; }
    if (status !== 'verified' && !ticketRows.some(handedOn)) notVerified.push(`${id} (${status || 'no status'})`);
  }

  const badState = rows.filter(row => row.item && !STATES.has(row.state)).map(row => row.item);
  const unreasoned = rows.filter(row => row.state === 'left' && !handedOn(row)).map(row => row.item);

  if (missingRows.length) problems.push(`## ${CLOSING_SECTION} has no row for ${missingRows.join(', ')}`);
  if (notVerified.length) problems.push(`these tickets are not verified: ${notVerified.join(', ')} (verify them, or give each a row with State "left" that says why and how next time)`);
  if (noIndex.length) problems.push(`these tickets have no row in ${TICKET_DIR}/INDEX.md: ${noIndex.join(', ')}`);
  if (badState.length) problems.push(`State must be "done" or "left" in the rows for ${badState.join(', ')}`);
  if (unreasoned.length) problems.push(`rows left undone need ${COLUMNS.why} and ${COLUMNS.next}: ${unreasoned.join(', ')}${table.reasons ? '' : ` (the table needs these columns: ${TABLE_HEADER})`}`);
  return problems;
}

// --- D233: one discussion open at a time, closed after one round ---

function discussionRows(projectDir) {
  try {
    return readIndexRows(fs.readFileSync(path.join(projectDir, STORAGE_ROOT, DISCUSSION_DIR, 'INDEX.md'), 'utf8')).filter(row => /^D\d{3}$/.test(row.id));
  } catch { return []; }
}

// Discussions not closed yet: [{ id, title, status }].
function openDiscussions(projectDir) {
  return discussionRows(projectDir).filter(row => !TERMINAL_STATUSES.has(row.status))
    .map(row => ({ id: row.id, title: (row.cells[1] || '').trim(), status: row.status }));
}

function openMessage(open) {
  const many = open.length > 1;
  const names = open.map(row => (row.title ? `${row.id} (${row.title})` : row.id)).join(', ');
  return `${names} ${many ? 'are' : 'is'} still open. One discussion is open at a time: close ${many ? 'them' : 'it'} first — ${many ? 'each' : 'its'} ## ${CLOSING_SECTION} needs a row per item, and a row left undone says why and how to do it next time — then create the new one with --from=${open.map(row => row.id).join(',')} to carry over what is left.`;
}

// The round of a discussion is over when it has tickets, none is still to do, and every ticket
// that was not abandoned has its verification recorded.
function roundDone(projectDir, discussionId) {
  const { ids, statuses, names, dir } = ticketsOf(projectDir, discussionId);
  if (!ids.length) return false;
  for (const id of ids) {
    const status = statuses.get(id);
    if (!TERMINAL_STATUSES.has(status)) return false;
    if (status === 'abandoned') continue;
    let body = null;
    try { body = sectionBody(norm(fs.readFileSync(path.join(dir, names.get(id)), 'utf8')), 'Verification Results'); } catch {}
    if (body === null || !body.trim() || /\(placeholder\b/i.test(body)) return false;
  }
  return true;
}

// Why a new ticket under this discussion is refused, or null.
function newTicketProblem(projectDir, discussionId) {
  const row = discussionRows(projectDir).find(item => item.id === discussionId);
  const closed = Boolean(row && TERMINAL_STATUSES.has(row.status));
  if (!closed && !roundDone(projectDir, discussionId)) return null;
  return closed
    ? `${discussionId} is closed. Open a new discussion with --from=${discussionId} for what is left.`
    : `${discussionId}'s round is over: every ticket was worked and its verification recorded. Close ${discussionId} (rows left undone say why and how next time) and open a new discussion with --from=${discussionId} for what is left.`;
}

// Closed discussions whose Closing Check leaves rows undone and that no discussion carries from:
// [{ id, count }]. Only tables with the reason columns count: a row left in an older table was
// left by the user's own decision.
function untakenLeftovers(projectDir) {
  const dir = path.join(projectDir, STORAGE_ROOT, DISCUSSION_DIR);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const closed = new Set(discussionRows(projectDir).filter(row => CLOSED_STATUSES.has(row.status)).map(row => row.id));
  const taken = new Set();
  const left = [];
  for (const name of names) {
    const id = (name.match(/^(D\d{3})-.*\.md$/) || [])[1];
    if (!id) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    if (text.includes(CARRIED_FROM_LABEL)) for (const from of carriedFrom(text)) taken.add(from);
    if (!closed.has(id) || !text.includes(COLUMNS.why)) continue;
    const table = closingRows(text);
    if (table.error || !table.reasons) continue;
    const count = table.rows.filter(row => row.state === 'left').length;
    if (count) left.push({ id, count });
  }
  return left.filter(item => !taken.has(item.id));
}

const leftoverLine = items => `Not taken up yet (ID, items left): ${items.map(item => `${item.id} (${item.count})`).join(', ')}. A new discussion takes them up with --from=<ID>.`;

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
  return `${discussionId} cannot become "${status}": ${problems.join('; ')}. Write ## ${CLOSING_SECTION} as one table | ${Object.values(COLUMNS).join(' | ')} | with a row for every Intent Anchor item (struck-through ones too), every carried-over item (C1, C2, …), every log entry by its [time] (several in one cell are fine) and every ticket of ${discussionId}; a row left undone says why and how to do it next time. Then change the status.`;
}

module.exports = {
  CARRIED_COLUMNS, CARRIED_FROM_LABEL, CARRIED_SECTION, CLOSING_SECTION, COLUMNS, CLOSED_STATUSES, TABLE_HEADER, USER_WORDS_SINCE,
  carriedFrom, carriedRows, closingCheckProblems, closingMessage, closingRows, intentIds, leftRows, leftoverLine, logEntries,
  newTicketProblem, openDiscussions, openMessage, roundDone, untakenLeftovers, worktreeMessage, worktreeProblems,
};
