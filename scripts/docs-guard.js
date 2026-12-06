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
const { planProblem, ticketHasDetails } = require('./core/plan-entry');
const { fileWrites } = require('./core/tool-shape');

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

  return 'A regressing session is active, so the discussion body cannot change — only append entries to ## Discussion Log. End the regressing session before amending body sections.';
}

/**
 * For investigation documents: verify ## Constraints section exists.
 * Returns null if OK, error string if missing.
 */
function checkInvestigationConstraints(filePath, kind) {
  if (!filePath.includes('investigation/') && !filePath.includes('investigation\\')) {
    return null;
  }
  if (kind === 'whole') {
    try {
      if (!fs.existsSync(filePath.replace(/\//g, path.sep))) return null;
    } catch { return null; }
  }
  try {
    const content = fs.readFileSync(filePath.replace(/\//g, path.sep), 'utf8');
    if (!content.includes('## Constraints')) {
      return 'This investigation document has no ## Constraints section. Add its constraints before further edits.';
    }
    return null;
  } catch { return null; }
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
    return null;
  } catch { return null; }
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
  if (path.basename(filePath) === 'INDEX.md') return null;

  const discussionRegressingError = checkDiscussionRegressingBlock(filePath, write, projectDir);
  if (discussionRegressingError) {
    return { reason: discussionRegressingError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — discussion body edit during regressing` };
  }

  const constraintError = checkInvestigationConstraints(filePath, kind);
  if (constraintError) {
    return { reason: constraintError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — ${constraintError}` };
  }

  const planError = checkTicketPlan(filePath, kind, write.content, projectDir);
  if (planError) {
    return { reason: planError, log: `[DOCS_GUARD] Blocked ${toolName} to ${filePath} — ticket before its discussion's plan or details` };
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

module.exports = { evaluateDocsGuard, checkInvestigationConstraints, checkDiscussionRegressingBlock, checkTicketPlan };
