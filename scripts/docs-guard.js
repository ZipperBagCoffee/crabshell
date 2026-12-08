'use strict';

const path = require('path');
const fs = require('fs');
const { STORAGE_ROOT, MEMORY_DIR, REGRESSING_STATE_FILE } = require('./constants');
const { readStdin, normalizePath } = require('./transcript-utils');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir, readJsonOrDefault } = require('./utils');
const { docDirsPattern } = require('./core/doc-types');
const { planFieldFilled, planProblem, ticketHasDetails, acceptanceCriteria, CRITERIA_FORMAT } = require('./core/plan-entry');
const { fileWrites } = require('./core/tool-shape');
const { closingCheckProblems, closingMessage, CLOSED_STATUSES, CLOSING_SECTION, worktreeMessage, worktreeProblems } = require('./core/discussion-close');
const { indexStatusChanges } = require('./core/index-rows');

// Workflow document folders checked for content invariants (D/P/T/I/H).
const WORKFLOW_DOCS_PATTERN = new RegExp(`${docDirsPattern(type => type.workflow)}/`);

const LOG_HEADING = /^## Discussion Log\b.*$/m;

// Text before the discussion's log section (including the heading), normalized to LF.
function discussionBodyBeforeLog(content) {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const match = LOG_HEADING.exec(normalized);
  if (!match) return null;
  return normalized.slice(0, match.index + match[0].length);
}

/**
 * Check if a Discussion document write modifies body sections during an active
 * regressing session (E7: checks both Edit and full Write; appending to
 * ## Discussion Log is allowed, altering body sections before it is blocked).
 * Returns null if allowed, error string if blocked.
 */
function checkDiscussionRegressingBlock(filePath, write, projectDir) {
  if (!filePath.includes('discussion/') && !filePath.includes('discussion\\')) return null;

  const data = readJsonOrDefault(path.join(projectDir, STORAGE_ROOT, MEMORY_DIR, REGRESSING_STATE_FILE), null);
  if (!data || data.active !== true) return null;

  const nativePath = filePath.replace(/\//g, path.sep);
  let existing;
  try {
    if (!fs.existsSync(nativePath)) return null; // new discussion creation → allow
    existing = fs.readFileSync(nativePath, 'utf8');
  } catch {
    return null; // fail-open
  }

  const existingBody = discussionBodyBeforeLog(existing);
  let nextContent = null;
  if (write && typeof write === 'object') {
    if (write.kind === 'whole' && typeof write.content === 'string') {
      nextContent = write.content;
    } else if (write.kind === 'edit' && typeof write.oldString === 'string' && typeof write.newString === 'string') {
      const idx = existing.indexOf(write.oldString);
      if (idx === -1) return null; // unmatched edit fails in the tool itself
      nextContent = existing.slice(0, idx) + write.newString + existing.slice(idx + write.oldString.length);
    }
  } else {
    // Legacy signature: checkDiscussionRegressingBlock(filePath, kind, ..., projectDir)
    return null;
  }

  if (nextContent === null) return null;
  const nextBody = discussionBodyBeforeLog(nextContent);
  if (existingBody !== null && nextBody === existingBody) {
    return null; // body before ## Discussion Log is unchanged (log-only update)
  }
  if (existingBody !== null && nextBody !== null && regressingChangeAllowed(existingBody, nextBody)) return null;

  return `A regressing session is active, so existing lines of the discussion body cannot change. Append entries to ## Discussion Log; you may add lines to ${[...APPEND_ONLY_SECTIONS].map(name => '## ' + name).join(', ')}, fill ## ${CLOSING_SECTION} and change the status line. End the regressing session before changing other body lines.`;
}

// D216: during regressing a decision may still add Intent Anchor, Out of Scope and IA
// Source Mapping lines (existing lines stay, in order), the Closing Check may be written and
// the frontmatter status may change; every other body line stays as it is.
const APPEND_ONLY_SECTIONS = new Set(['Intent Anchor', 'Out of Scope', 'IA Source Mapping']);
function bodySections(body) {
  const sections = new Map();
  const parts = body.split(/^(?=## )/m);
  sections.set('', parts[0].startsWith('## ') ? '' : parts.shift());
  for (const part of parts) sections.set(part.match(/^## (.*)$/m)[1].trim(), part);
  return sections;
}
function keepsLines(oldText, newText) {
  const next = newText.split('\n');
  let at = 0;
  for (const line of oldText.split('\n')) {
    while (at < next.length && next[at] !== line) at++;
    if (at === next.length) return false;
    at++;
  }
  return true;
}
function regressingChangeAllowed(oldBody, newBody) {
  const before = bodySections(oldBody);
  const after = bodySections(newBody);
  const withoutStatus = text => String(text || '').replace(/^status:.*$/m, '');
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const oldText = before.get(name);
    const newText = after.get(name);
    if (oldText === newText || name === CLOSING_SECTION) continue;
    if (oldText === undefined || newText === undefined) return false;
    if (name === '' && withoutStatus(oldText) === withoutStatus(newText)) continue;
    if (APPEND_ONLY_SECTIONS.has(name) && keepsLines(oldText, newText)) continue;
    return false;
  }
  return true;
}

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
function discussionClosing(filePath, write) {
  const before = readText(filePath);
  if (before === null) return null;
  let after = null;
  if (write.kind === 'whole' && typeof write.content === 'string') after = write.content;
  else if (write.kind === 'edit' && typeof write.oldString === 'string' && typeof write.newString === 'string') {
    if (!before.includes(write.oldString)) return null;
    after = write.replaceAll ? before.split(write.oldString).join(write.newString) : before.replace(write.oldString, () => write.newString);
  } else if (write.kind === 'patch' && Array.isArray(write.added)) {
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
 * to build. Only the first Write of a D###_T### file is checked; a missing parent
 * or unreadable file passes (the ticketing skill reports a missing parent).
 * Returns null if OK, error string if blocked.
 */
function checkTicketPlan(filePath, kind, content, projectDir) {
  if (kind !== 'whole') return null;
  const match = filePath.match(/(?:^|\/)ticket\/(D\d{3})_T\d{3}[^/]*\.md$/);
  if (!match) return null;
  try {
    if (fs.existsSync(filePath.replace(/\//g, path.sep))) return null;
    const discussionDir = path.join(projectDir, STORAGE_ROOT, 'discussion');
    const parentFile = fs.existsSync(discussionDir) && fs.readdirSync(discussionDir).find(name => name.startsWith(`${match[1]}-`) && name.endsWith('.md'));
    if (!parentFile) return null;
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

// Returns { reason, log } when a write of the call must be blocked, otherwise null.
// Every file the call writes is checked, whatever the tool is named (core/tool-shape).
function evaluateDocsGuard(hookData, projectDir) {
  if (!hookData) return null;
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
  if (path.basename(filePath) === 'INDEX.md') return null;

  const discussionRegressingError = checkDiscussionRegressingBlock(filePath, write, projectDir);
  if (discussionRegressingError) {
    return { reason: discussionRegressingError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — discussion body edit during regressing` };
  }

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

module.exports = { evaluateDocsGuard, checkHotfixSkills, checkInvestigationConstraints, checkDiscussionRegressingBlock, checkDiscussionClose, checkTicketPlan, regressingChangeAllowed };
