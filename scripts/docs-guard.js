'use strict';

const path = require('path');
const fs = require('fs');
const { STORAGE_ROOT } = require('./constants');
const { readStdin, normalizePath } = require('./transcript-utils');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir } = require('./utils');
const { DOC_TYPES, docDirsPattern } = require('./core/doc-types');
const { planFieldFilled, planProblem, ticketHasDetails, acceptanceCriteria, CRITERIA_FORMAT } = require('./core/plan-entry');
const { fileWrites, shellCommand } = require('./core/tool-shape');
const { closingCheckProblems, closingMessage, CLOSED_STATUSES, newTicketProblem, openDiscussions, openMessage, worktreeMessage, worktreeProblems } = require('./core/discussion-close');
const { indexStatusChanges } = require('./core/index-rows');

// Workflow document folders checked for content invariants (D/P/T/I/H).
const WORKFLOW_DOCS_PATTERN = new RegExp(`${docDirsPattern(type => type.workflow)}/`);

// --- D216: closing a discussion needs its Closing Check ---

const DISCUSSION_INDEX = /(?:^|\/)discussion\/INDEX\.md$/;
const DISCUSSION_DOC = /(?:^|\/)discussion\/(D\d{3})-[^/]*\.md$/;
const DISCUSSION_STATUSES = new Set(['open', ...CLOSED_STATUSES]);
const CLOSE_ENTRY = /^###\s*\[[^\]]*\]\s*status change\b[^\n]*?\b(concluded|abandoned)\b/gim;

function readText(filePath) {
  try { return fs.readFileSync(filePath.replace(/\//g, path.sep), 'utf8'); } catch { return null; }
}
function frontStatus(text) {
  const front = String(text || '').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
  const status = front && front[1].match(/^status:\s*["']?([\w-]+)/m);
  return status ? status[1].toLowerCase() : null;
}
const closeEntries = text => [...String(text || '').matchAll(CLOSE_ENTRY)].map(match => match[1].toLowerCase());

// The closing status a discussion write makes ('concluded'/'abandoned') with the text to
// check, or null. A patch carries only lines, so the file on disk is checked: the Closing
// Check is written before the status change.
// The file's text after a whole write or an edit; null when the write is neither or does not apply.
function writtenText(before, write) {
  if (write.kind === 'whole' && typeof write.content === 'string') return write.content;
  if (write.kind === 'edit' && typeof write.oldString === 'string' && typeof write.newString === 'string') {
    if (!before.includes(write.oldString)) return null;
    return write.replaceAll ? before.split(write.oldString).join(write.newString) : before.replace(write.oldString, () => write.newString);
  }
  return null;
}

function discussionClosing(filePath, write) {
  const before = readText(filePath);
  if (before === null) return null;
  const after = writtenText(before, write);
  if (after === null && write.kind === 'patch' && Array.isArray(write.added)) {
    const added = write.added.join('\n');
    const status = (added.match(/^status:\s*["']?(concluded|abandoned)\b/m) || [])[1] || closeEntries(added)[0];
    return status ? { status: status.toLowerCase(), text: before } : null;
  }
  if (after === null) return null;
  const status = frontStatus(after);
  if (status && CLOSED_STATUSES.has(status) && frontStatus(before) !== status) return { status, text: after };
  const entries = closeEntries(after);
  if (entries.length > closeEntries(before).length) return { status: entries[entries.length - 1], text: after };
  return null;
}

function discussionFile(projectDir, id) {
  const dir = path.join(projectDir, STORAGE_ROOT, 'discussion');
  try {
    const name = fs.readdirSync(dir).find(file => file.startsWith(`${id}-`) && file.endsWith('.md'));
    return name ? path.join(dir, name) : null;
  } catch { return null; }
}

// Returns an error string when the write closes a discussion whose Closing Check is not complete,
// or whose tickets still have recorded git worktrees on disk (D217).
function checkDiscussionClose(filePath, write, projectDir) {
  const blocks = [];
  if (DISCUSSION_INDEX.test(filePath)) {
    for (const change of indexStatusChanges(write, DISCUSSION_STATUSES)) {
      if (!/^D\d{3}$/.test(change.docId) || !CLOSED_STATUSES.has(change.toStatus)) continue;
      const file = discussionFile(projectDir, change.docId);
      const text = file && readText(file);
      if (text === null || !file) continue; // no document: nothing to compare (the INDEX row is stale)
      const problems = closingCheckProblems(projectDir, change.docId, text);
      if (problems.length) blocks.push(closingMessage(change.docId, change.toStatus, problems));
      const worktrees = worktreeProblems(projectDir, change.docId);
      if (worktrees.length) blocks.push(worktreeMessage(change.docId, change.toStatus, worktrees));
    }
  } else {
    const match = filePath.match(DISCUSSION_DOC);
    if (!match) return null;
    const closing = discussionClosing(filePath, write);
    if (!closing) return null;
    const problems = closingCheckProblems(projectDir, match[1], closing.text);
    if (problems.length) blocks.push(closingMessage(match[1], closing.status, problems));
    const worktrees = worktreeProblems(projectDir, match[1]);
    if (worktrees.length) blocks.push(worktreeMessage(match[1], closing.status, worktrees));
  }
  return blocks.length ? blocks.join('\n') : null;
}

// A write that makes a file that is not there yet: a whole Write, or a patch's Add File (Codex).
const createsFile = (filePath, kind, content) => (kind === 'whole' || (kind === 'patch' && typeof content === 'string'))
  && !fs.existsSync(filePath.replace(/\//g, path.sep));

// D233: one discussion is open at a time. Returns an error string when the write makes a new
// discussion file, or reopens a closed one, while another discussion is open. Writes to a
// discussion that already exists and stays as it is are not checked.
function checkOneOpen(filePath, write, projectDir) {
  try {
    const others = id => openDiscussions(projectDir).filter(row => row.id !== id);
    if (DISCUSSION_INDEX.test(filePath)) {
      for (const change of indexStatusChanges(write, DISCUSSION_STATUSES)) {
        if (change.toStatus !== 'open' || !CLOSED_STATUSES.has(change.fromStatus) || !/^D\d{3}$/.test(change.docId)) continue;
        const open = others(change.docId);
        if (open.length) return `Reopening ${change.docId} blocked: ${openMessage(open)}`;
      }
      return null;
    }
    const match = filePath.match(DISCUSSION_DOC);
    if (!match) return null;
    const before = readText(filePath);
    if (before === null) {
      if (!createsFile(filePath, write.kind, write.content)) return null;
      const open = others(match[1]);
      return open.length ? `New discussion ${match[1]} blocked: ${openMessage(open)}` : null;
    }
    if (!CLOSED_STATUSES.has(frontStatus(before))) return null;
    const added = write.kind === 'patch' && Array.isArray(write.added) ? write.added.join('\n') : null;
    const reopened = added !== null ? /^status:\s*["']?open\b/m.test(added) : frontStatus(writtenText(before, write)) === 'open';
    if (!reopened) return null;
    const open = others(match[1]);
    return open.length ? `Reopening ${match[1]} blocked: ${openMessage(open)}` : null;
  } catch { return null; }
}

const INVESTIGATION_CONSTRAINTS_ERROR = 'Investigation documents need a ## Constraints section. Include ## Constraints in the text and try again.';

/**
 * For investigation documents: verify the resulting document text has a
 * ## Constraints section.
 * - Write (whole) / patch Add File: judge incoming write.content (including new files).
 * - Edit: judge on-disk text with oldString replaced by newString.
 * - Legacy string kind (no write object): fall back to on-disk text (fail-open if unreadable).
 * Returns null if OK, error string if missing.
 */
function checkInvestigationConstraints(filePath, writeOrKind) {
  if (!filePath.includes('investigation/') && !filePath.includes('investigation\\')) {
    return null;
  }
  const nativePath = filePath.replace(/\//g, path.sep);
  let targetText = null;

  if (writeOrKind && typeof writeOrKind === 'object') {
    if ((writeOrKind.kind === 'whole' || writeOrKind.kind === 'patch') && typeof writeOrKind.content === 'string') {
      targetText = writeOrKind.content;
    } else if (writeOrKind.kind === 'edit') {
      try {
        const existing = fs.readFileSync(nativePath, 'utf8');
        let next = existing;
        if (typeof writeOrKind.oldString === 'string' && typeof writeOrKind.newString === 'string' && writeOrKind.oldString && existing.includes(writeOrKind.oldString)) {
          next = writeOrKind.replaceAll
            ? existing.split(writeOrKind.oldString).join(writeOrKind.newString)
            : existing.slice(0, existing.indexOf(writeOrKind.oldString)) + writeOrKind.newString + existing.slice(existing.indexOf(writeOrKind.oldString) + writeOrKind.oldString.length);
        }
        targetText = next;
      } catch {
        return null; // fail-open when unreadable
      }
    } else {
      try {
        targetText = fs.readFileSync(nativePath, 'utf8');
      } catch {
        return null;
      }
    }
  } else {
    if (writeOrKind === 'whole') {
      try {
        if (!fs.existsSync(nativePath)) return null;
      } catch { return null; }
    }
    try {
      targetText = fs.readFileSync(nativePath, 'utf8');
    } catch { return null; }
  }

  if (typeof targetText === 'string' && !targetText.includes('## Constraints')) {
    return INVESTIGATION_CONSTRAINTS_ERROR;
  }
  return null;
}

/**
 * A new discussion-parent ticket needs its discussion's plan and its own part of
 * it (D123): written without them, the ticket was made before anyone settled how
 * to build. Only the write that makes a D###_T### file is checked (a whole Write or a
 * Codex Add File, D234); a missing parent
 * or unreadable file passes (the ticketing skill reports a missing parent).
 * Returns null if OK, error string if blocked.
 */
function checkTicketPlan(filePath, kind, content, projectDir) {
  const match = filePath.match(/(?:^|\/)ticket\/(D\d{3})_T\d{3}[^/]*\.md$/);
  if (!match) return null;
  try {
    if (!createsFile(filePath, kind, content)) return null;
    const discussionDir = path.join(projectDir, STORAGE_ROOT, 'discussion');
    const parentFile = fs.existsSync(discussionDir) && fs.readdirSync(discussionDir).find(name => name.startsWith(`${match[1]}-`) && name.endsWith('.md'));
    if (!parentFile) return null;
    const over = newTicketProblem(projectDir, match[1]);
    if (over) return `New ticket under ${match[1]} blocked: ${over}`;
    const problem = planProblem(fs.readFileSync(path.join(discussionDir, parentFile), 'utf8'), match[1]);
    if (problem) return `New ticket under ${match[1]} blocked: ${problem}`;
    if (!ticketHasDetails(content)) {
      return `New ticket under ${match[1]} blocked: its ## Implementation Details is empty. Fill it with this ticket's part of ${match[1]}'s plan — each file → function/section → what changes — then write the ticket.`;
    }
    const criteria = acceptanceCriteria(content);
    if (!criteria.numbers.length || criteria.unnumbered.length) {
      return `New ticket under ${match[1]} blocked: ${CRITERIA_FORMAT}.${criteria.unnumbered.length ? ` Not numbered: ${criteria.unnumbered.slice(0, 3).map(item => `"${item.slice(0, 60)}"`).join(', ')}.` : ''}`;
    }
    return null;
  } catch { return null; }
}

const HOTFIX_SKILLS_ERROR = 'New hotfix blocked: it has no **Skills:** line. List each skill the fix uses and how ("- <skill>: <how>"), or "none: <reason>", then write it.';

/**
 * A new hotfix document names the skills its fix uses (D214): the work gate requires
 * them opened before the edit. Only the first Write of an H### file is checked.
 * Returns null if OK, error string if blocked.
 */
function checkHotfixSkills(filePath, kind, content) {
  if (kind !== 'whole' && kind !== 'patch') return null;
  if (!/(?:^|\/)hotfix\/H\d{3}[^/]*\.md$/.test(filePath)) return null;
  try {
    if (fs.existsSync(filePath.replace(/\//g, path.sep))) return null;
  } catch { return null; }
  if (typeof content !== 'string') return null;
  return planFieldFilled(content, 'Skills') || /^\s*\*\*Skills:\*\*\s*none\s*:\s*\S/im.test(content) ? null : HOTFIX_SKILLS_ERROR;
}

// --- D234, D235: shell commands do not write workflow documents ---

// A workflow document is a .md file directly inside its type's folder (doc-watchdog DOC_PATTERN);
// a subfolder there (evidence, an archive) holds no document the checks read.
const WORKFLOW_DOC_FILE = new RegExp('^' + docDirsPattern(type => type.workflow) + '/[^/]+\\.md$', 'i');
const WORKFLOW_DOC_DIR = new RegExp('^' + docDirsPattern(type => type.workflow) + '/?$', 'i');
const WORKFLOW_DOC_DIRS = DOC_TYPES.filter(type => type.workflow).map(type => STORAGE_ROOT + '/' + type.dir);
const shellWriteMessage = (toolName, what) => '[CRABSHELL] ' + toolName + ' blocked: the command writes ' + what + '. The document checks read the file-writing tools, not shell commands. Make this change with the file-writing tool (Write or Edit; apply_patch on Codex) or the document command (codex-docs.js). Reading a document, and removing documents, are not blocked.';
// The most document files a glob is compared with (a project's documents number in the
// hundreds; the cap only bounds a broken folder).
const MAX_LISTED_DOCUMENTS = 20000;

// The workflow document files on disk, as project-relative paths with forward slashes.
function listedDocuments(projectDir) {
  const found = [];
  for (const dir of WORKFLOW_DOC_DIRS) {
    let names = [];
    try { names = fs.readdirSync(path.join(projectDir, dir)); } catch { continue; }
    for (const name of names) {
      if (found.length >= MAX_LISTED_DOCUMENTS) return found;
      if (WORKFLOW_DOC_FILE.test(dir + '/' + name)) found.push(dir + '/' + name);
    }
  }
  return found;
}

// A shell glob as a regular expression over a whole path: "*" and "?" stay inside one
// path part, "[...]" is a character set.
const GLOB = /[*?]|\[[^\]/]+\]/;
// One path part of a glob as tokens: '*', '?', a character set, or a literal character.
function globTokens(part) {
  const tokens = [];
  for (let i = 0; i < part.length; i++) {
    const c = part[i];
    const close = c === '[' ? part.indexOf(']', i + 2) : -1;
    if (c === '*') { if (tokens[tokens.length - 1] !== '*') tokens.push('*'); }
    else if (c === '?') tokens.push('?');
    else if (close > 0) { tokens.push(new RegExp('^[' + part.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']$', FOLD ? 'i' : '')); i = close; }
    else tokens.push({ char: FOLD ? c.toLowerCase() : c });
  }
  return tokens;
}
const FOLD = process.platform === 'win32';
// Whether a name matches the tokens: one pass that returns to the last "*" on a mismatch,
// so the work is at most tokens × characters (a regular expression backtracks without bound
// on "****…z").
function partMatches(tokens, name) {
  let t = 0, n = 0, star = -1, mark = 0;
  while (n < name.length) {
    const token = tokens[t];
    const hit = token !== undefined && token !== '*' && (token === '?' || (token instanceof RegExp ? token.test(name[n]) : token.char === (FOLD ? name[n].toLowerCase() : name[n])));
    if (hit) { t++; n++; }
    else if (token === '*') { star = t++; mark = n; }
    else if (star >= 0) { t = star + 1; n = ++mark; }
    else return false;
  }
  while (tokens[t] === '*') t++;
  return t === tokens.length;
}
// A matcher for whole paths: the same number of parts, each part matched on its own ("*"
// and "?" do not cross "/").
function globPattern(glob) {
  const parts = glob.split('/').map(globTokens);
  return { test: value => { const names = value.split('/'); return names.length === parts.length && names.every((name, i) => partMatches(parts[i], name)); } };
}

// What a path written by a shell command is among this project's workflow documents: the
// words for the refusal, or null. relative: the path below the project root; folder: it was
// written with a trailing separator. A glob is compared with the documents on disk; a
// document folder as the target means a file is written into it.
function writtenDocument(projectDir, relative, folder, documents) {
  if (GLOB.test(relative)) {
    const pattern = globPattern(relative);
    const file = documents().find(name => pattern.test(name));
    if (file) return file + ' (matched by ' + relative + '), a Crabshell document';
    const dir = WORKFLOW_DOC_DIRS.find(name => pattern.test(name));
    return dir ? 'into ' + dir + '/ (matched by ' + relative + '), a Crabshell document folder' : null;
  }
  if (!folder && WORKFLOW_DOC_FILE.test(relative)) return relative + ', a Crabshell document';
  return WORKFLOW_DOC_DIR.test(relative) ? 'into ' + relative.replace(/\/$/, '') + '/, a Crabshell document folder' : null;
}

// Returns { reason, log } when a shell call would create or change a workflow document of
// this project (INDEX.md included), otherwise null. What a command will write cannot be read
// before it runs (sed -i, a heredoc, code), so the change is sent to the tools the checks
// in this file and in log-guard read. The shell reader (core/shell-writes shellWriteTargets)
// gives every written path, placed in the folder the command was in at that point; a path
// the command only removes passes (the file tools cannot delete); a relative path named
// after a move that cannot be read is taken as below the folder the call started in (D235).
// Best effort: see the limits in CHANGELOG 21.236.0.
function checkShellWrite(hookData, projectDir) {
  try {
    const command = shellCommand(hookData);
    if (!command) return null;
    const { shellWriteTargets, toolDialect } = require('./core/shell-writes');
    const { canonicalPath, knownFolders } = require('./core/path-policy');
    const base = typeof hookData.cwd === 'string' && hookData.cwd ? hookData.cwd : projectDir;
    const fold = value => (process.platform === 'win32' ? value.toLowerCase() : value);
    const project = normalizePath(path.resolve(projectDir)) + '/';
    const targets = shellWriteTargets(command, { dialect: toolDialect(hookData.tool_name), folders: knownFolders(normalizePath(path.resolve(projectDir))) });
    // The documents on disk are listed once, and only when a glob is judged.
    let listed = null;
    const documents = () => listed || (listed = listedDocuments(projectDir));
    const judged = new Set();
    for (const target of targets) {
      if (target.remove || judged.has(target.path)) continue;
      judged.add(target.path);
      const absolute = normalizePath(path.resolve(base, canonicalPath(target.path)));
      if (!fold(absolute).startsWith(fold(project))) continue;
      const what = writtenDocument(projectDir, absolute.slice(project.length), /[\\/]$/.test(target.path), documents);
      if (!what) continue;
      const toolName = hookData.tool_name || 'Shell';
      return { reason: shellWriteMessage(toolName, what), log: '[DOCS_GUARD] Blocked ' + toolName + ' — the command writes ' + what };
    }
    return null;
  } catch { return null; }
}

// Returns { reason, log } when the call must be blocked, otherwise null. A shell call is
// checked for document writes; every file a file-writing call writes is checked, whatever the
// tool is named (core/tool-shape).
function evaluateDocsGuard(hookData, projectDir) {
  if (!hookData) return null;
  const shellWrite = checkShellWrite(hookData, projectDir);
  if (shellWrite) return shellWrite;
  for (const write of fileWrites(hookData)) {
    const result = evaluateWrite(hookData, write, projectDir);
    if (result) return result;
  }
  return null;
}

function evaluateWrite(hookData, write, projectDir) {
  const toolName = hookData.tool_name;
  const kind = write.kind;
  const filePath = normalizePath(write.path);
  if (!filePath) return null;

  if (!WORKFLOW_DOCS_PATTERN.test(filePath)) return null;

  const closeError = checkDiscussionClose(filePath, write, projectDir);
  if (closeError) {
    return { reason: closeError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — discussion closed without a complete Closing Check` };
  }
  const openError = checkOneOpen(filePath, write, projectDir);
  if (openError) {
    return { reason: openError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — another discussion is open` };
  }
  if (path.basename(filePath) === 'INDEX.md') return null;

  const constraintError = checkInvestigationConstraints(filePath, write);
  if (constraintError) {
    return { reason: constraintError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — ${constraintError}` };
  }

  const planError = checkTicketPlan(filePath, kind, write.content, projectDir);
  if (planError) {
    return { reason: planError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — ticket before its discussion's plan or details` };
  }

  const hotfixError = checkHotfixSkills(filePath, kind, write.content);
  if (hotfixError) {
    return { reason: hotfixError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — hotfix without a Skills line` };
  }

  return null;
}

async function main() {
  const hookData = await readStdin();
  const result = evaluateDocsGuard(hookData, getProjectDir());
  if (!result) { process.exit(0); return; }
  process.stderr.write(result.log + '\n');
  console.log(JSON.stringify({ decision: 'block', reason: result.reason }));
  process.exit(2);
}

if (require.main === module) {
  main().catch(e => {
    console.error(`[DOCS GUARD ERROR] ${e.message}`);
    process.exit(0); // fail-open
  });
}

module.exports = { evaluateDocsGuard, checkShellWrite, checkHotfixSkills, checkInvestigationConstraints, checkDiscussionClose, checkOneOpen, checkTicketPlan };
