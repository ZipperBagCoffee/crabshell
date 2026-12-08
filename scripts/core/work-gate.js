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
const { loadedSkills } = require('./skill-flag');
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

// The document this session is working on: { id, kind, file } or null.
function activeDocument(projectDir, session) {
  const { STATE_NAME } = require('../doc-watchdog');
  const state = readSessionState(projectDir, session, STATE_NAME, null);
  const written = Object.entries((state && state.docsWritten) || {}).sort((a, b) => String(b[1]).localeCompare(String(a[1])));
  let tickets = null, hotfixes = null;
  for (const [relative] of written) {
    const ticket = TICKET_DOC.exec(relative);
    const hotfix = ticket ? null : HOTFIX_DOC.exec(relative);
    if (!ticket && !hotfix) continue;
    const file = path.join(projectDir, relative);
    if (!fs.existsSync(file)) continue;
    if (ticket) {
      tickets = tickets || indexStatuses(projectDir, TICKET_DIR);
      if (!FINISHED_TICKET_STATUSES.has(tickets.get(ticket[1]))) return { id: ticket[1], kind: 'ticket', file };
    } else {
      hotfixes = hotfixes || indexStatuses(projectDir, HOTFIX_DIR);
      if (!TERMINAL_STATUSES.has(hotfixes.get(hotfix[1]))) return { id: hotfix[1], kind: 'hotfix', file };
    }
  }
  return null;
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
// { doc, missing, skipped } (doc null = no active document).
function missingForEdit(projectDir, session, installed, agentId) {
  const doc = activeDocument(projectDir, session);
  if (!doc) return { doc: null, missing: [], skipped: [] };
  const listed = documentSkills(projectDir, doc);
  const required = listed.filter(name => installed(name));
  const skipped = listed.filter(name => !installed(name));
  // A subagent's edit counts the skills it opened itself as well (D214_T005).
  const open = new Set(loadedSkills(projectDir, session, agentId).map(skillKey));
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
  if (!targets.length && shell) targets = require('./shell-writes').writtenShellPaths(shell);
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
  // A shell call is parsed only when the session is not ready to edit.
  const problem = missingForEdit(projectDir, session, installed, payload.agent_id);
  if (!problem) return null;
  const targets = projectTargets(payload, projectDir, { shell: fileWrites ? null : shell });
  if (!targets.length) return null;
  const reason = blockText(payload.tool_name || 'Edit', targets[0], projectDir, problem, options.hotfixRef || claudeHotfixRef, options.skillFile, options.skillTool);
  return { reason, log: `[WORK-GATE] ${reason}` };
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

module.exports = { activeDocument, claudeSkillDirs, documentSkills, evaluateWorkGate, missingForEdit, projectTargets, skillFileIn, skillFolders, skillReadIn };
