'use strict';
// D217: the git worktrees of a project, and the ones its tickets record, read from files only
// (no git process, nothing deleted). git itself writes <common git dir>/worktrees/<name>/gitdir
// (the worktree's .git file) and HEAD, whichever host or script made the worktree, so that
// folder is the list. A ticket records its worktrees in "## Worktrees", one line each:
//   - <path> | <branch or detached> | active | removed (<date>) | keep: user: <decision>, <date>
// Every function returns an empty result on any error (hooks fail open).

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, TICKET_DIR, WORKTREE_AGE_UNIT_MS } = require('../constants');
const { COMPLETION_STATUSES } = require('./doc-types');
const { readIndexRows } = require('./index-rows');
const { sectionBody } = require('./plan-entry');

const SECTION = 'Worktrees';
const DEFAULTS = Object.freeze({ maxShown: 5 });
// A ticket that ended: completion statuses plus abandoned (an abandoned ticket also ends its part).
const ENDED = new Set([...COMPLETION_STATUSES, 'abandoned']);
// "keep: user: <decision>, <YYYY-MM-DD>" — the same shape as a Closing Check user decision.
const KEEP_DECIDED = /^keep:\s*user:\s*\S.*,\s*\d{4}-\d{2}-\d{2}\s*$/i;

const readText = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// The folder git keeps shared data in: <projectDir>/.git, or, when the project is itself a
// worktree (.git is a file), the commondir its gitdir names.
function gitCommonDir(projectDir) {
  try {
    const dotGit = path.join(projectDir, '.git');
    const stat = fs.statSync(dotGit);
    if (stat.isDirectory()) return dotGit;
    const pointer = (readText(dotGit) || '').match(/^gitdir:\s*(.+?)\s*$/m);
    if (!pointer) return null;
    const gitDir = path.resolve(projectDir, pointer[1]);
    const common = (readText(path.join(gitDir, 'commondir')) || '').trim();
    return common ? path.resolve(gitDir, common) : gitDir;
  } catch {
    return null;
  }
}

// One spelling per path: absolute, forward slashes, no \\?\ prefix, no trailing slash;
// lower case on Windows, where paths ignore case.
function pathKey(value, base) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const raw = value.trim().replace(/^\\\\\?\\/, '');
  const resolved = path.resolve(base || '.', raw).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// [{ name, path, branch, exists, changedMs }] for every linked worktree git knows.
function linkedWorktrees(projectDir) {
  const common = gitCommonDir(projectDir);
  if (!common) return [];
  let names = [];
  try { names = fs.readdirSync(path.join(common, 'worktrees')); } catch { return []; }
  const list = [];
  for (const name of names) {
    try {
      const dir = path.join(common, 'worktrees', name);
      const gitFile = (readText(path.join(dir, 'gitdir')) || '').trim();
      if (!gitFile) continue;
      const worktreePath = path.dirname(path.resolve(dir, gitFile));
      const head = (readText(path.join(dir, 'HEAD')) || '').trim();
      const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
      let changedMs = 0;
      try { changedMs = fs.statSync(path.join(dir, 'HEAD')).mtimeMs; } catch {}
      list.push({ name, path: worktreePath.replace(/\\/g, '/'), branch: ref ? ref[1] : (head ? `detached ${head.slice(0, 8)}` : 'unknown'), exists: fs.existsSync(worktreePath), changedMs });
    } catch {}
  }
  return list;
}

// The names under <common>/worktrees, for the before/after comparison of one session.
function worktreeNames(projectDir) {
  const common = gitCommonDir(projectDir);
  if (!common) return [];
  try { return fs.readdirSync(path.join(common, 'worktrees')).sort(); } catch { return []; }
}

// The lines of a ticket's "## Worktrees": [{ path, branch, state, decided }].
// state: active (anything not removed or kept), removed, keep; decided: a keep with the user's decision.
function recordedWorktrees(ticketText) {
  const body = sectionBody(String(ticketText || '').replace(/\r\n/g, '\n'), SECTION);
  if (!body) return [];
  const lines = [];
  for (const line of body.split('\n')) {
    const match = line.match(/^\s*[-*]\s*(.+)$/);
    if (!match) continue;
    const cells = match[1].split('|').map(cell => cell.trim().replace(/^`|`$/g, ''));
    if (!cells[0] || /^none\b/i.test(cells[0])) continue;
    const stateText = cells.slice(2).join('|').trim();
    const state = /^removed\b/i.test(stateText) ? 'removed' : /^keep\b/i.test(stateText) ? 'keep' : 'active';
    lines.push({ path: cells[0], branch: cells[1] || '', state, stateText, decided: state === 'keep' && KEEP_DECIDED.test(stateText) });
  }
  return lines;
}

function ticketDir(projectDir) { return path.join(projectDir, STORAGE_ROOT, TICKET_DIR); }

// Ticket files of a discussion: [{ id, file }].
function ticketFiles(projectDir, discussionId) {
  let names = [];
  try { names = fs.readdirSync(ticketDir(projectDir)); } catch { return []; }
  const shape = new RegExp(`^(${discussionId}_T\\d{3})-.*\\.md$`);
  return names.map(name => { const match = name.match(shape); return match ? { id: match[1], file: path.join(ticketDir(projectDir), name) } : null; }).filter(Boolean);
}

// The worktrees a discussion's tickets record, each with whether it is still on disk:
// [{ ticket, path, branch, state, decided, onDisk }]. A relative path is read from the project.
function discussionWorktrees(projectDir, discussionId) {
  const out = [];
  for (const { id, file } of ticketFiles(projectDir, discussionId)) {
    for (const line of recordedWorktrees(readText(file))) {
      const absolute = path.resolve(projectDir, line.path);
      out.push({ ticket: id, ...line, onDisk: fs.existsSync(absolute) });
    }
  }
  return out;
}

// Per discussion with tickets in the ticket INDEX: { ids, allEnded }.
function endedState(projectDir) {
  const state = {};
  const text = readText(path.join(ticketDir(projectDir), 'INDEX.md'));
  if (!text) return state;
  for (const row of readIndexRows(text)) {
    const parent = String(row.id || '').match(/^(D\d{3,})_T\d+$/);
    if (!parent) continue;
    const entry = state[parent[1]] || (state[parent[1]] = { ids: [], allEnded: true });
    entry.ids.push(row.id);
    if (!ENDED.has(String(row.status || '').toLowerCase())) entry.allEnded = false;
  }
  return state;
}

// Linked worktrees that no ticket of the project records (another session's, or never written down).
function unrecordedWorktrees(projectDir, linked = linkedWorktrees(projectDir)) {
  const recorded = new Set();
  let names = [];
  try { names = fs.readdirSync(ticketDir(projectDir)).filter(name => /\.md$/i.test(name) && name !== 'INDEX.md'); } catch {}
  for (const name of names) {
    for (const line of recordedWorktrees(readText(path.join(ticketDir(projectDir), name)))) recorded.add(pathKey(line.path, projectDir));
  }
  return linked.filter(item => item.exists && !recorded.has(pathKey(item.path, projectDir)));
}

const shortName = item => path.basename(String(item.path || ''));
const listOf = (items, max, show) => {
  const shown = items.slice(0, max).map(show).join('; ');
  return items.length > max ? `${shown}; +${items.length - max} more` : shown;
};

// How a worktree is checked against the main folder, and the order a removal follows
// (D217 IA-4), named once for every notice and block.
const CHECK_COMMANDS = '"git merge-base --is-ancestor <branch> HEAD" in the main folder for merged, "git -C <worktree> status --porcelain" for edits left (engine-made files apart)';
const REMOVAL_ORDER = `check no process still uses it; copy out the git-ignored outputs later work reads; check it: ${CHECK_COMMANDS}; unmerged commits or real edits: ask the user first; remove junctions inside it first, then "git worktree remove <path>" and "git branch -d <branch>"; then write "removed (<date>)" on its ## Worktrees line`;

// Asked once when every ticket of a discussion has ended.
function askText(discussionId, recorded, unrecorded, max = DEFAULTS.maxShown) {
  const parts = [];
  if (recorded.length) parts.push(`recorded by its tickets: ${listOf(recorded, max, item => `${shortName(item)} (${item.branch || 'branch ?'}, ${item.ticket})`)}`);
  if (unrecorded.length) parts.push(`recorded by no ticket, maybe another session's: ${listOf(unrecorded, max, item => `${shortName(item)} (${item.branch})`)}`);
  return `[CRABSHELL] Every ticket of ${discussionId} has ended. Git worktrees still on disk: ${parts.join('; ')}. Before answering anything else, check each one (${CHECK_COMMANDS}) and ask the user in one question, one line per worktree (name, branch, merged or not, edits left, ticket), whether to clean them up; keep the ones the user keeps by writing "keep: user: <decision>, <YYYY-MM-DD>" on their ## Worktrees line. Removal order: ${REMOVAL_ORDER}.`;
}

function newWorktreeText(items, max = DEFAULTS.maxShown) {
  return `[CRABSHELL] New git worktree: ${listOf(items, max, item => `${item.path} (${item.branch})`)}. Record it on the active ticket's ## Worktrees line ("- <path> | <branch> | active"), so the cleanup question at the end of its discussion lists it.`;
}

// The session start line: every linked worktree still on disk, with the ticket that records it.
function sessionStartText(projectDir, max = DEFAULTS.maxShown) {
  const linked = linkedWorktrees(projectDir).filter(item => item.exists);
  if (!linked.length) return '';
  const owners = new Map();
  let names = [];
  try { names = fs.readdirSync(ticketDir(projectDir)).filter(name => /^[DP]\d{3}_T\d{3}-.*\.md$/i.test(name)); } catch {}
  for (const name of names) {
    for (const line of recordedWorktrees(readText(path.join(ticketDir(projectDir), name)))) {
      owners.set(pathKey(line.path, projectDir), `${name.slice(0, 9)}, ${line.state}`);
    }
  }
  const shown = listOf(linked, max, item => {
    const owner = owners.get(pathKey(item.path, projectDir)) || 'no ticket records it';
    const age = item.changedMs ? `${Math.max(0, Math.floor((Date.now() - item.changedMs) / WORKTREE_AGE_UNIT_MS))}d` : '?';
    return `${shortName(item)} (${item.branch}, ${age}, ${owner})`;
  });
  return `Git worktrees on disk: ${shown}. One no ticket records may belong to another session or person: never remove it without asking the user. A ticket's own worktree is cleaned up when its discussion's tickets end (ticketing skill).`;
}

module.exports = {
  CHECK_COMMANDS, DEFAULTS, ENDED, KEEP_DECIDED, REMOVAL_ORDER, SECTION,
  askText, discussionWorktrees, endedState, gitCommonDir, linkedWorktrees, newWorktreeText,
  pathKey, recordedWorktrees, sessionStartText, ticketFiles, unrecordedWorktrees, worktreeNames,
};
