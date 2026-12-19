'use strict';

// D214 work gate: a project file edit needs a ticket (T) or hotfix (H) that this session
// is working on, and the skills that document lists must be open in this session.
// "Working on" = this session's main agent wrote the document (doc-watchdog docsWritten)
// and its INDEX row does not mark it finished; the most recently written one decides.
// The gate is on only in projects that use Crabshell documents (a discussion, ticket or
// hotfix INDEX.md). Writes inside .crabshell/ or .git/, outside the project, and calls
// without a session id pass. Best effort for shell commands (core/shell-writes
// writtenShellPaths). Fail-open: the dispatcher skips a check that throws.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, TICKET_DIR } = require('../constants');
const { DOC_TYPES, FINISHED_TICKET_STATUSES, TERMINAL_STATUSES, TICKET_ID_SOURCE } = require('./doc-types');
const { readIndexRows } = require('./index-rows');
const { planSkills, skillKey } = require('./plan-entry');
const { openedSkills } = require('./skill-flag');
const { readSessionState } = require('./session-state');
const { sessionId } = require('./turn-id');
const { shellCommand, writtenPaths } = require('./tool-shape');

const HOTFIX_DIR = DOC_TYPES.find(type => type.prefix === 'H').dir;
const DISCUSSION_DIR = DOC_TYPES.find(type => type.prefix === 'D').dir;
// Folders whose INDEX.md marks a project that uses Crabshell documents.
const MARKER_DIRS = [DISCUSSION_DIR, TICKET_DIR, HOTFIX_DIR];
const TICKET_DOC = new RegExp(`^${STORAGE_ROOT}/${TICKET_DIR}/(${TICKET_ID_SOURCE})-[^/]*\\.md$`);
const HOTFIX_DOC = new RegExp(`^${STORAGE_ROOT}/${HOTFIX_DIR}/(H\\d{3})-[^/]*\\.md$`);

const claudeHotfixRef = 'Write a hotfix first (/hotfix "what you will fix")';

function isOn(projectDir) {
  return MARKER_DIRS.some(dir => fs.existsSync(path.join(projectDir, STORAGE_ROOT, dir, 'INDEX.md')));
}

function indexStatuses(projectDir, dir) {
  try {
    return new Map(readIndexRows(fs.readFileSync(path.join(projectDir, STORAGE_ROOT, dir, 'INDEX.md'), 'utf8')).map(row => [row.id, row.status]));
  } catch {
    return new Map();
  }
}

// The documents this session is working on, most recently written first: [{ id, kind, file }].
function activeDocuments(projectDir, session) {
  const { STATE_NAME } = require('../doc-watchdog');
  const state = readSessionState(projectDir, session, STATE_NAME, null);
  const written = Object.entries((state && state.docsWritten) || {}).sort((a, b) => String(b[1]).localeCompare(String(a[1])));
  let tickets = null, hotfixes = null, discussions = null;
  const active = [];
  for (const [relative] of written) {
    const ticket = TICKET_DOC.exec(relative);
    const hotfix = ticket ? null : HOTFIX_DOC.exec(relative);
    if (!ticket && !hotfix) continue;
    const file = path.join(projectDir, relative);
    if (!fs.existsSync(file)) continue;
    if (ticket) {
      tickets = tickets || indexStatuses(projectDir, TICKET_DIR);
      // D233: a closed discussion takes no more work; what is left goes to a new discussion.
      discussions = discussions || indexStatuses(projectDir, DISCUSSION_DIR);
      if (TERMINAL_STATUSES.has(discussions.get(ticket[1].split('_')[0]))) continue;
      if (!FINISHED_TICKET_STATUSES.has(tickets.get(ticket[1]))) active.push({ id: ticket[1], kind: 'ticket', file });
    } else {
      hotfixes = hotfixes || indexStatuses(projectDir, HOTFIX_DIR);
      if (!TERMINAL_STATUSES.has(hotfixes.get(hotfix[1]))) active.push({ id: hotfix[1], kind: 'hotfix', file });
    }
  }
  return active;
}

// The document this session is working on (the most recently written): { id, kind, file } or null.
function activeDocument(projectDir, session) {
  return activeDocuments(projectDir, session)[0] || null;
}

// D216 stage 3c: the part of a document that says which files the work changes — a ticket's
// ## Implementation Details, a hotfix's ## Fix.
const PLAN_SECTION = { ticket: 'Implementation Details', hotfix: 'Fix' };
function plannedText(doc) {
  try {
    const { sectionBody } = require('./plan-entry');
    return String(sectionBody(fs.readFileSync(doc.file, 'utf8'), PLAN_SECTION[doc.kind]) || '').replace(/\\/g, '/').toLowerCase();
  } catch {
    return '';
  }
}
// A file is named by its project path, its file name as a word, or its folder when that
// folder is at least two levels deep ("scripts/core/"; a top folder alone names too much).
// A copy kept beside a named file under its full name plus a suffix ("a.js.bak", the
// rules' backup before an edit; seen in a live session, D216) counts as named.
// D220: a path entry ending in "/" (two levels or more) covers everything under it, and a
// file in a git work tree nested in the project (a linked worktree: workTree below) is
// also matched by its path inside that work tree, against entries written either way.
function namesFile(text, relative, view = null) {
  const parts = relative.split('/');
  const base = parts[parts.length - 1];
  const copyOf = base.split('.').length > 2 ? [...parts.slice(0, -1), base.slice(0, base.lastIndexOf('.'))].join('/') : null;
  if (namesExactly(text, relative) || Boolean(copyOf && namesExactly(text, copyOf))) return true;
  const repo = view && view.repo ? view.repo : relative;
  const repoCopy = copyOf && view && view.repo ? [...repo.split('/').slice(0, -1), repo.split('/').pop().slice(0, repo.split('/').pop().lastIndexOf('.'))].join('/') : copyOf;
  return planEntries(text, view && view.prefix).some(entry => entryCovers(entry, repo.toLowerCase()) || Boolean(repoCopy && entryCovers(entry, repoCopy.toLowerCase())));
}

// The path entries of a plan text (already lowercased, forward slashes): words holding a
// slash, without surrounding punctuation or a leading "./". An entry that starts with the
// target's work-tree prefix ("<worktree>/" from the project root) is read inside it.
const ENTRY_WORD = /[^\s`'"()[\]{},;|<>→]+/g;
function planEntries(text, prefix) {
  const entries = [];
  for (const word of String(text || '').match(ENTRY_WORD) || []) {
    if (!word.includes('/')) continue;
    let entry = word.replace(/^\.\//, '').replace(/[.:]+$/, (tail) => (word.endsWith('/') ? '' : tail));
    if (prefix && entry.startsWith(prefix)) entry = entry.slice(prefix.length);
    if (entry) entries.push(entry);
  }
  return entries;
}
// A folder entry ("a/b/", two levels or more) covers every path under it; a file entry
// covers the same path.
function entryCovers(entry, target) {
  if (entry.endsWith('/')) return entry.split('/').filter(Boolean).length >= 2 && target.startsWith(entry);
  return entry === target;
}

// The git work tree a project file lives in: the nearest folder below the project root
// that holds a .git entry (a linked worktree or a nested repository), else the project root.
// trees: Map(folder -> its work tree) kept for one call, so the files of one folder cost one lookup.
function workTree(projectDir, target, trees = null) {
  const top = path.resolve(projectDir);
  const start = path.dirname(path.resolve(target));
  if (trees && trees.has(start)) return trees.get(start);
  let dir = start, found = top;
  while (dir.length > top.length && dir.toLowerCase().startsWith(top.toLowerCase())) {
    try { if (fs.existsSync(path.join(dir, '.git'))) { found = dir; break; } } catch {}
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (trees) trees.set(start, found);
  return found;
}
const slashes = value => value.split(path.sep).join('/');
// How a target is matched: { repo: path inside its work tree, prefix: the work tree's path
// from the project root plus "/" (lowercase) } or null when the work tree is the project.
function targetView(projectDir, target, trees = null) {
  const tree = workTree(projectDir, target, trees);
  if (path.resolve(tree) === path.resolve(projectDir)) return null;
  return { repo: slashes(path.relative(tree, target)), prefix: `${slashes(path.relative(projectDir, tree)).toLowerCase()}/`, tree };
}

// The targets git ignores in the work tree that holds them (outputs such as reports, builds,
// logs): asked of that work tree's own repository, since the project's repository may ignore
// a whole worktree folder. A tracked file is never reported. No git, an error or a timeout
// counts as not ignored.
function ignoredOutputs(projectDir, targets, timeoutMs = IGNORE_TIMEOUT_MS, trees = null) {
  const byTree = new Map();
  for (const target of targets) {
    const tree = workTree(projectDir, target, trees);
    if (!byTree.has(tree)) byTree.set(tree, []);
    byTree.get(tree).push(target);
  }
  const ignored = new Set();
  for (const [tree, list] of byTree) {
    try {
      // NUL-separated both ways (-z): without it git quotes a non-ASCII path in its answer.
      const input = list.map(target => slashes(path.relative(tree, target))).join('\0') + '\0';
      const result = require('child_process').spawnSync('git', ['-C', tree, 'check-ignore', '--stdin', '-z'], { input, encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
      if (result.status !== 0 || typeof result.stdout !== 'string') continue;
      const hits = new Set(result.stdout.split('\0').filter(Boolean).map(line => line.toLowerCase()));
      for (const target of list) if (hits.has(slashes(path.relative(tree, target)).toLowerCase())) ignored.add(target);
    } catch {}
  }
  return ignored;
}
// A git process is started only for a write about to be blocked; Fable measured one call at
// about 135 ms, so this bounds a stuck git, not a normal one.
const IGNORE_TIMEOUT_MS = 3000;

// Scratch directories created by a worker are not necessarily git-ignored. A
// temporary name alone is not evidence of ownership: require an active ticket
// recording this worktree and a clean index lookup in that tree. Return owners
// so that cleanup still goes through the ticket's normal skill check.
function scratchOwners(projectDir, view, docs, shell, toolName, timeout = IGNORE_TIMEOUT_MS) {
  if (!view || !/^\.[^/]*te?mp$/i.test(view.repo)) return [];
  const { isLiteralRemoval, toolDialect } = require('./shell-writes');
  if (!isLiteralRemoval(shell, toolDialect(toolName))) return [];
  const { pathKey, recordedWorktrees } = require('./worktree-check');
  try {
    const dir = path.join(view.tree, view.repo);
    if (!fs.lstatSync(dir).isDirectory() || fs.existsSync(path.join(dir, '.git'))) return [];
    const owners = docs.filter(doc => doc.kind === 'ticket' &&
      recordedWorktrees(fs.readFileSync(doc.file, 'utf8')).some(record =>
        record.state === 'active' && pathKey(record.path, projectDir) === pathKey(view.tree)));
    if (!owners.length) return [];
    const result = require('child_process').spawnSync('git',
      ['-C', view.tree, '--literal-pathspecs', 'ls-files', '--cached', '-z', '--', view.repo],
      { encoding: 'utf8', timeout, windowsHide: true });
    return result.status === 0 && result.stdout === '' ? owners : [];
  } catch {
    return [];
  }
}

function namesExactly(text, relative) {
  const target = relative.toLowerCase();
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // A slash on either side makes this part of a longer path. In particular,
  // neither occurrence of "src" in "src/src.js" names the directory itself.
  const named = name => new RegExp(`(?:^|[^\\w./-])${escape(name)}(?![\\w/-])`).test(text);
  const base = target.split('/').pop();
  return named(target) || (base !== target && named(base));
}

// The skills the document lists: a ticket's come from its discussion's plan, a hotfix's
// from its own **Skills:** line.
function documentSkills(projectDir, doc) {
  try {
    if (doc.kind === 'hotfix') return planSkills(fs.readFileSync(doc.file, 'utf8'));
    const parent = doc.id.split('_')[0];
    if (!parent.startsWith('D')) return [];
    const dir = path.join(projectDir, STORAGE_ROOT, DISCUSSION_DIR);
    const name = fs.readdirSync(dir).find(file => file.startsWith(`${parent}-`) && file.endsWith('.md'));
    return name ? planSkills(fs.readFileSync(path.join(dir, name), 'utf8')) : [];
  } catch {
    return [];
  }
}

// What is missing before this session may edit: null when nothing is, else
// { doc, missing, skipped } (doc null = no active document). D220: owners = the documents
// that plan the file; the edit needs the skills of one of them, not of whichever document
// was written last. Without owners, the most recently written document (as before).
function missingForEdit(projectDir, session, installed, agentId, owners = null) {
  if (owners && owners.length) {
    const problems = owners.map(doc => skillsMissing(projectDir, session, installed, agentId, doc));
    return problems.some(problem => !problem) ? null : problems[0];
  }
  const doc = activeDocument(projectDir, session);
  if (!doc) return { doc: null, missing: [], skipped: [] };
  return skillsMissing(projectDir, session, installed, agentId, doc);
}
function skillsMissing(projectDir, session, installed, agentId, doc) {
  const listed = documentSkills(projectDir, doc);
  const required = listed.filter(name => installed(name));
  const skipped = listed.filter(name => !installed(name));
  // A subagent's edit counts the skills it opened itself as well (D214_T005).
  const open = new Set(openedSkills(projectDir, session, agentId).map(skillKey));
  const missing = required.filter(name => !open.has(name));
  return missing.length ? { doc, missing, skipped } : null;
}

// Project files the call writes (inside the project, outside .crabshell/ and .git/).
function projectTargets(payload, projectDir, { shell }) {
  const { isCodeFile } = require('../doc-watchdog');
  const base = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : projectDir;
  const { canonicalPath } = require('./path-policy');
  const resolve = target => path.resolve(base, canonicalPath(target));
  let targets = writtenPaths(payload);
  if (!targets.length && shell) {
    const { toolDialect, writtenShellPaths } = require('./shell-writes');
    targets = writtenShellPaths(shell, { dialect: toolDialect(payload.tool_name) });
  }
  return targets.map(resolve).filter(target => isCodeFile(projectDir, target));
}

function blockText(toolName, target, projectDir, problem, hotfixRef, skillFile, skillTool) {
  const where = path.relative(projectDir, target).split(path.sep).join('/');
  if (!problem.doc) {
    return `[CRABSHELL] ${toolName} on ${where} blocked: no ticket or hotfix is active in this session. ${hotfixRef}, or add a log entry to the ticket you are working on; then edit.`;
  }
  const skipped = problem.skipped.length ? ` Not installed here, so not required: ${problem.skipped.join(', ')}.` : '';
  // Hosts that open a skill by reading its file get the file to read (D214: Codex, agy).
  const files = skillFile ? problem.missing.map(skillFile).filter(Boolean) : [];
  const how = !files.length ? 'Open them, then edit.'
    : skillTool ? `Open them with the Skill tool or by reading ${files.join(', ')}, then edit.`
    : `Open them by reading ${files.join(', ')}, then edit.`;
  return `[CRABSHELL] ${toolName} on ${where} blocked: ${problem.doc.id} lists skills not opened in this session: ${problem.missing.join(', ')}. ${how}${skipped}`;
}

// { reason, log } when the call must wait, otherwise null.
// options.installed(name): whether the skill exists on this host (default: every skill).
// options.hotfixRef: how this host tells the model to write a hotfix.
// options.skillFile(name): the SKILL.md to read on hosts that open a skill by reading it.
// options.skillTool: the host also opens skills with a Skill tool (Claude).
function evaluateWorkGate(payload, projectDir, options = {}) {
  if (!payload || !projectDir) return null;
  const session = sessionId(payload);
  if (!session || !isOn(projectDir)) return null;
  const installed = options.installed || (() => true);
  const shell = shellCommand(payload);
  const fileWrites = writtenPaths(payload).length > 0;
  if (!fileWrites && !shell) return null;
  const allTargets = projectTargets(payload, projectDir, { shell: fileWrites ? null : shell });
  if (!allTargets.length) return null;
  const hotfixRef = options.hotfixRef || claudeHotfixRef;
  const toolName = payload.tool_name || 'Edit';
  // D220: each target's owners are the active documents whose plan names it (D216 stage 3c).
  const docs = activeDocuments(projectDir, session);
  const texts = docs.map(plannedText);
  const relative = target => slashes(path.relative(projectDir, target));
  const trees = new Map();
  const owned = allTargets.map(target => {
    const view = targetView(projectDir, target, trees);
    return { target, view, owners: docs.filter((doc, i) => namesFile(texts[i], relative(target), view)) };
  });
  // A target no document plans: an output git ignores passes; anything else waits.
  const unowned = owned.filter(entry => !entry.owners.length).map(entry => entry.target);
  const ignored = unowned.length ? ignoredOutputs(projectDir, unowned, options.ignoreTimeoutMs, trees) : new Set();
  // Keep the existing exemption for ignored outputs, even before skills open.
  if (owned.length === 1 && unowned.length && !ignored.size && docs.length && !fileWrites && shell) {
    owned[0].owners = scratchOwners(projectDir, owned[0].view, docs, shell, toolName, options.ignoreTimeoutMs);
  }
  const waiting = owned.filter(entry => !entry.owners.length && !ignored.has(entry.target)).map(entry => entry.target);
  if (waiting.length) {
    const problem = docs.length ? null : { doc: null, missing: [], skipped: [] };
    const reason = problem
      ? blockText(toolName, waiting[0], projectDir, problem, hotfixRef, options.skillFile, options.skillTool)
      : unplannedText(toolName, waiting.map(relative), docs, hotfixRef);
    return { reason, log: `[WORK-GATE] ${reason}` };
  }
  // D229 (E2): subagents still stay inside planned file scope above, but skip the
  // skill-reopen block because the parent already opened/briefed the planned skills.
  if (!payload.agent_id) {
    for (const entry of owned) {
      if (!entry.owners.length) continue;
      const problem = missingForEdit(projectDir, session, installed, payload.agent_id, entry.owners);
      if (problem) {
        const reason = blockText(toolName, entry.target, projectDir, problem, hotfixRef, options.skillFile, options.skillTool);
        return { reason, log: `[WORK-GATE] ${reason}` };
      }
    }
  }
  return null;
}

function unplannedText(toolName, files, docs, hotfixRef) {
  const ids = docs.map(doc => doc.id).join(', ');
  const ticket = docs.find(doc => doc.kind === 'ticket');
  const addTo = ticket ? `add ${files.length > 1 ? 'them' : 'it'} to ${ticket.id.split('_')[0]}'s Plan and ${ticket.id}'s ## Implementation Details` : `add ${files.length > 1 ? 'them' : 'it'} to the hotfix's ## Fix`;
  return `[CRABSHELL] ${toolName} on ${files.join(', ')} blocked: the work in progress (${ids}) does not name ${files.length > 1 ? 'these files' : 'this file'}. If it is part of this work, ${addTo}; if it is unplanned work that came up, ${hotfixRef} and name the file under ## Fix. Then edit. A folder entry ending in "/" (two levels or more, such as game/src/ui/) covers every file under it, a file in a git worktree inside the project is matched by its path inside that worktree, and files git ignores (outputs) are not checked.`;
}

// For a host whose skills are folders holding SKILL.md (Codex, agy): the file a skill name
// opens (forward slashes, as a shell command or read tool takes it), or null.
function skillFileIn(dirs) {
  return name => {
    for (const dir of dirs) {
      const file = path.join(dir, name, 'SKILL.md');
      try { if (fs.existsSync(file)) return file.split(path.sep).join('/'); } catch {}
    }
    return null;
  };
}
// Where Claude finds skill folders: this plugin's, the user's and the project's.
function claudeSkillDirs(projectDir) {
  return [path.join(__dirname, '..', '..', 'skills'), path.join(require('os').homedir(), '.claude', 'skills'), path.join(projectDir, '.claude', 'skills')];
}

// The work-gate options for such a host: installed() and skillFile() from the same folders.
function skillFolders(dirs) {
  const skillFile = skillFileIn(dirs);
  return { installed: name => Boolean(skillFile(name)), skillFile };
}

// The skill a shell command or file read opens: ".../skills/<name>/SKILL.md" (D214, hosts
// that open a skill by reading its file).
const SKILL_FILE = /(?:^|[\s"'=/\\])(?:[^\s"']*[\\/])?(?:codex-)?skills[\\/]([\w.-]+)[\\/]SKILL\.md\b/i;
function skillReadIn(text) {
  const match = SKILL_FILE.exec(String(text || ''));
  return match ? match[1] : null;
}

module.exports = { activeDocument, activeDocuments, namesFile, namesExactly, planEntries, workTree, targetView, ignoredOutputs, claudeSkillDirs, documentSkills, evaluateWorkGate, missingForEdit, projectTargets, skillFileIn, skillFolders, skillReadIn };
