'use strict';

/**
 * log-guard.js — PreToolUse guard for ticket status transitions
 *
 * Purpose: a ticket cannot be marked done while its Execution Results still
 * hold template text, or verified while any result section does (ticketing
 * Rule 8). Trigger: Edit OR Write on INDEX.md that changes a ticket's status
 * to done/verified. Rows are read with core/index-rows (wikilink ID cells
 * included).
 *
 * Other documents are not checked: a plan becomes done through the ticketing
 * cascade and a discussion concludes through its Final Report. The former
 * work-log length rule was removed in D119 cycle 8 — it had been inactive since
 * the wikilink INDEX migration and, replayed on this repository, would have
 * blocked 162 of 602 real transitions whose results live in result sections.
 *
 * KNOWN LIMITATION: a Bash command that edits INDEX.md directly is not seen.
 *
 * Run inside scripts/adapters/claude/pre-tool-use.js (routed by core/tool-shape isFileWrite)
 */

const path = require('path');
const fs = require('fs');
const { readStdin, normalizePath } = require('./transcript-utils');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir } = require('./utils');
const { STORAGE_ROOT } = require('./constants');
const { COMPLETION_STATUSES, TICKET_ID_SOURCE, docDirsPattern } = require('./core/doc-types');
const { parseIndexRow, indexStatusChanges, splitIndexRow } = require('./core/index-rows');
const { fileWrites } = require('./core/tool-shape');
const { planSkills, skillKey, sectionBody, acceptanceCriteria, criterionVerdicts } = require('./core/plan-entry');

// --- Constants ---

// INDEX.md path pattern
const INDEX_PATTERN = new RegExp(`${docDirsPattern(type => type.workflow)}\\/INDEX\\.md$`, 'i');

// All known statuses across document types
const ALL_STATUSES = new Set([
  'todo', 'in-progress', 'done', 'verified', 'blocked', 'abandoned',  // tickets
  'draft', 'approved',                                                   // plans
  'open', 'concluded'                                                    // discussions/investigations
]);

// Statuses that claim completion (defined once in core/doc-types.js)
const TERMINAL_STATUSES = COMPLETION_STATUSES;

const TICKET_ID = new RegExp(`^${TICKET_ID_SOURCE}$`);

// --- Helpers ---

/**
 * Check if a transition is exempt from the check.
 * Exempt = transitions that represent process steps, not completion claims.
 */
function isExemptTransition(fromStatus, toStatus) {
  if (toStatus === 'abandoned') return true;
  const exempt = [
    ['todo', 'in-progress'],
    ['draft', 'approved'],
    ['blocked', 'in-progress'],
    ['approved', 'in-progress'],
  ];
  return exempt.some(([f, t]) => f === fromStatus && t === toStatus);
}

// Status changes between two versions of INDEX rows:
// [{ docId, fromStatus, toStatus, target }] (target = the row's link target).
function compareRows(oldText, newText) {
  const rows = text => String(text || '').split(/\r?\n/).map(parseIndexRow).filter(row => row && ALL_STATUSES.has(row.status));
  const oldMap = new Map(rows(oldText).map(row => [row.id, row.status]));
  const changes = [];
  for (const row of rows(newText)) {
    const fromStatus = oldMap.get(row.id);
    if (fromStatus && fromStatus !== row.status) changes.push({ docId: row.id, fromStatus, toStatus: row.status, target: row.target || null });
  }
  return changes;
}

/**
 * Detect ALL status changes between old_string and new_string (Edit).
 * Handles batch edits (multiple rows changed in one old→new).
 */
function detectStatusChanges(oldString, newString) {
  if (!oldString || !newString) return [];
  return compareRows(oldString, newString);
}

/**
 * Detect ALL status changes in a Write (full file replacement).
 * Reads existing file content from disk, compares with new content.
 */
function detectStatusChangesWrite(filePath, newContent) {
  let oldContent;
  try {
    oldContent = fs.readFileSync(filePath.replace(/\//g, path.sep), 'utf8');
  } catch {
    return []; // File doesn't exist — creation, not update
  }
  return compareRows(oldContent, newContent);
}

/**
 * Find the document file for an ID in a category directory: the row's link
 * target when it exists (two files can share an ID prefix, e.g. a draft next
 * to the document), otherwise the first file named after the ID.
 */
function findDocumentFile(projectDir, category, docId, target) {
  const docDir = path.join(projectDir, STORAGE_ROOT, category);
  try {
    if (target && fs.existsSync(path.join(docDir, `${target}.md`))) return path.join(docDir, `${target}.md`);
    if (!fs.existsSync(docDir)) return null;
    const match = fs.readdirSync(docDir).find(f =>
      f.startsWith(docId) && f.endsWith('.md') && f !== 'INDEX.md'
    );
    return match ? path.join(docDir, match) : null;
  } catch {
    return null;
  }
}

// Ticket result sections. The template puts "(placeholder — ...)" (older
// tickets: "(pending)") under each heading, some with a role suffix such as
// "(Work Agent)"; a section is unfinished while that marker and empty
// sub-headings are all it holds.
// Intent Fidelity (D123): the result compared with the discussion before verified.
// Reader Check (D133): who tried the result, and how a correction spread.
const RESULT_SECTION = /^## (Execution Results|Verification Results|Reader Check|Intent Fidelity|Final Verification|Orchestrator Evaluation)\b[^\n]*$/gm;
const TEMPLATE_MARKER = /^\((?:pending|placeholder)\b/;

function unfinishedSections(content) {
  const unfinished = [];
  for (const match of content.matchAll(RESULT_SECTION)) {
    const rest = content.slice(match.index + match[0].length);
    const next = rest.search(/\n## [^#]/);
    const lines = (next === -1 ? rest : rest.slice(0, next)).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length && TEMPLATE_MARKER.test(lines[0]) && lines.slice(1).every(l => /^#{3,}\s/.test(l))) unfinished.push(match[1]);
  }
  return unfinished;
}

/**
 * Check that a ticket's result sections are filled in for the target status:
 * done needs Execution Results (verification comes after done); verified —
 * or an unspecified status — needs every result section.
 * Only applies to ticket documents (core/doc-types TICKET_ID_SOURCE).
 * Returns {valid: boolean, reason: string}.
 */
function validatePendingSections(content, docId, toStatus) {
  if (!content || !TICKET_ID.test(docId)) return { valid: true, reason: '' };

  const pendingSections = unfinishedSections(content)
    .filter(section => toStatus !== 'done' || section === 'Execution Results');

  if (pendingSections.length > 0) {
    return {
      valid: false,
      reason: `${docId}: cannot move to "${toStatus || 'verified'}" while these sections hold template text ("(placeholder" or "(pending)"): ${pendingSections.join(', ')}. Write the results into them first.`,
    };
  }

  return { valid: true, reason: '' };
}

// D204: a ticket under a discussion whose Plan lists skills says, per skill, what it
// produced ("Result:") and, before verified, what the checker opened and whether it
// matched the skill ("Check: ... → match" or "→ mismatch: <where>"; the last Check counts).
// Only the skills' own entries are read; tickets of plans without skills are not checked.
function skillEntries(content) {
  const entries = new Map();
  const body = sectionBody(content, 'Skill Use');
  if (body === null) return entries;
  let current = null;
  for (const line of body.split(/\r?\n/)) {
    const heading = line.match(/^###\s+(.+?)\s*$/);
    if (heading) { current = { result: false, verdict: null }; entries.set(skillKey(heading[1]), current); continue; }
    if (!current) continue;
    const result = line.match(/^\s*Result:\s*(.*)$/i);
    if (result && result[1].trim() && !/^\((?:pending|placeholder)\b/i.test(result[1].trim())) current.result = true;
    const check = line.match(/^\s*Check:.*(?:→|->)\s*([A-Za-z]+)/i);
    if (check) current.verdict = check[1].toLowerCase();
  }
  return entries;
}

function skillUseProblem(content, skills, docId, toStatus) {
  if (!skills.length) return null;
  const entries = skillEntries(content);
  const problems = [];
  const noResult = skills.filter(name => !(entries.get(name) || {}).result);
  if (noResult.length) {
    problems.push(`${docId}: the discussion's plan says the work uses ${noResult.join(', ')}, but ## Skill Use has no "Result:" for ${noResult.length > 1 ? 'them' : 'it'}. Under "### <skill>" write briefly what the skill produced and where.`);
  }
  if (toStatus !== 'done') {
    const unchecked = skills.filter(name => (entries.get(name) || {}).result && (entries.get(name) || {}).verdict !== 'match');
    if (unchecked.length) {
      problems.push(`${docId}: ${unchecked.join(', ')} ${unchecked.length > 1 ? 'have' : 'has'} no passing check. Open that skill and the result its "Result:" line names again, look for each step the work needed, and add "Check: <what you opened> → match" or "→ mismatch: <the missing step>". A mismatch joins the Verify list; after its fix, add a new Check line; one that remains is reported to the user.`);
    }
  }
  return problems.length ? problems.join(' ') : null;
}

// D216: a ticket whose acceptance criteria are numbered ("AC1: …") is verified only with a
// record per criterion. Older tickets (no numbers) are not checked.
// D236: every criterion's last verdict is a pass that says what was done and seen. A fail or left,
// handed on or not, keeps the ticket done; the discussion's Closing Check hands it on.
const RESULT_SECTIONS = ['Execution Results', 'Verification Results', 'Reader Check', 'Intent Fidelity', 'Final Verification'];
const HANDOFF_USER = /\buser:\s*\S[^|]*\d{4}-\d{2}-\d{2}/i;
// D233: or the reason it was not done and how to do it next time.
const HANDOFF_REASON = /\bwhy:\s*\S.*\bnext:\s*\S/i;
const RECORD_FORMAT = 'write "AC1: <what you did, as its user would> → <what you saw> → pass"';
const HANDOFF_WAYS = 'an existing ticket ID, "user: <decision>, <YYYY-MM-DD>", or "why: <reason>; next: <how to do it next time>"';

// D237: a departure needs the user's yes, not any dated answer: "user: ..." can be a refusal or a
// pending one. The form counts at the start of the cell or after ";", so "not approved by user: ..."
// and "agent reports approved by user: ..." do not.
const APPROVAL_FORM = '"approved by user: <what>, <YYYY-MM-DD>"';
const USER_APPROVED = /(?:^|;)\s*approved by user:\s*[^\s;,][^;]*,\s*\d{4}-\d{2}-\d{2}/i;

// A gap needs an existing ticket, a dated user decision, or why it was left and what to do next.
function handedOn(text, projectDir) {
  if (HANDOFF_USER.test(text) || HANDOFF_REASON.test(text)) return true;
  return (String(text).match(/\b[DP]\d{3}_T\d{3}\b/g) || []).some(id => findDocumentFile(projectDir, 'ticket', id, null));
}

// A cell opens with the word, whatever marks stand before it; struck-through text is no longer said.
const opensWith = (cell, word) => new RegExp(`^[^\\p{L}\\p{N}]*${word}`, 'iu').test(String(cell || '').replace(/~~.*?~~/g, ''));

// Intent Fidelity rows as { last, marked(word) }. The Deviation column is found by its header. Without
// one, or in a row whose cells do not line up with it, a cell that is exactly the word counts.
function fidelityRows(body) {
  const separator = line => /^\|[\s:|-]+\|?$/.test(line || '');
  const lines = String(body || '').split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('|'));
  const rows = [];
  let column = -1;
  let width = 0;
  lines.forEach((line, i) => {
    if (separator(line)) return;
    const cells = splitIndexRow(line);
    const found = cells.findIndex(cell => opensWith(cell, 'deviation'));
    if (i === 0 || (separator(lines[i + 1]) && found >= 0)) { column = found; width = cells.length; return; }
    const at = column;
    const loose = at < 0 || cells.length !== width;
    rows.push({
      last: cells.at(-1),
      marked: word => (at >= 0 && opensWith(cells[at], word)) || (loose && cells.some(cell => cell.toLowerCase() === word)),
    });
  });
  return rows;
}

function numberedTicketProblems(content, docId, projectDir) {
  const { numbers } = acceptanceCriteria(content);
  if (!numbers.length) return null;
  const problems = [];
  const missingSections = RESULT_SECTIONS.filter(name => sectionBody(content, name) === null);
  if (missingSections.length) problems.push(`it has no ${missingSections.map(name => '## ' + name).join(', ')}`);

  const verdicts = criterionVerdicts(content);
  const having = test => numbers.filter(number => test(verdicts.get(number)));
  const noRecord = having(record => !record);
  const bare = having(record => record && record.verdict === 'pass' && !record.evidenced);
  const failed = having(record => record && record.verdict === 'fail');
  const left = having(record => record && record.verdict === 'left');
  const notHanded = left.filter(number => !handedOn(verdicts.get(number).text, projectDir));
  if (noRecord.length) problems.push(`## Verification Results has no "pass", "fail" or "left" verdict for ${noRecord.join(', ')}`);
  if (bare.length) problems.push(`${bare.join(', ')} ${bare.length > 1 ? 'pass' : 'passes'} without saying what was done and what was seen`);
  if (noRecord.length || bare.length) problems.push(RECORD_FORMAT);
  if (failed.length) problems.push(`the last verdict of ${failed.join(', ')} is fail`);
  if (left.length) problems.push(`the last verdict of ${left.join(', ')} is left`);
  if (notHanded.length) problems.push(`${notHanded.join(', ')} ${notHanded.length > 1 ? 'are' : 'is'} left without saying who takes it (${HANDOFF_WAYS})`);
  if (failed.length || left.length) problems.push('keep the ticket at "done"; the discussion still closes with a "left" row for it that fills Why not done and Next time');

  const fidelity = fidelityRows(sectionBody(content, 'Intent Fidelity'));
  if (!fidelity.length) problems.push('## Intent Fidelity is not a table with a row per Intent Anchor item and Plan decision it touches');
  // Only the final Reason / user approval cell can resolve a gap. A result may cite an older decision.
  const drifted = fidelity.filter(row => row.marked('partial') && !handedOn(row.last, projectDir));
  const departed = fidelity.filter(row => row.marked('departed') && !USER_APPROVED.test(row.last));
  if (departed.length) problems.push(`${departed.length} Intent Fidelity row${departed.length > 1 ? 's' : ''} marked departed without the user's approval; keep the ticket at "done" until the user approves. When the user has said yes, the last cell records it, at its start or after ";", as ${APPROVAL_FORM}. Write a refusal, a pending answer or another agent's report as what it is, and the ticket stays "done"`);
  if (drifted.length) problems.push(`${drifted.length} Intent Fidelity row${drifted.length > 1 ? 's' : ''} marked partial need a handoff in the last cell (${HANDOFF_WAYS})`);

  const finalBody = String(sectionBody(content, 'Final Verification') || '');
  const emptyHeadings = [];
  const parts = finalBody.split(/^(?=###+\s)/m);
  for (const part of parts) {
    const heading = part.match(/^###+\s+(.+)$/m);
    if (!heading) continue;
    if (!part.split(/\r?\n/).slice(1).some(line => line.trim())) emptyHeadings.push(heading[1].trim());
  }
  if (emptyHeadings.length) problems.push(`## Final Verification has empty ${emptyHeadings.map(name => '### ' + name).join(', ')}`);

  return problems.length ? `${docId}: cannot move to "verified": ${problems.join('; ')}.` : null;
}

// The discussion a D-parent ticket belongs to (D204_T001 → D204), or null.
function parentSkills(projectDir, docId) {
  const parent = String(docId).match(/^(D\d{3,})_T\d+/);
  if (!parent) return [];
  const file = findDocumentFile(projectDir, 'discussion', parent[1], null);
  if (!file) return [];
  try { return planSkills(fs.readFileSync(file, 'utf8')); } catch { return []; }
}

// --- Main ---

// Returns { reason, log } to block, { log } for a diagnostic only, or null. Every file
// the call writes is checked, whatever the tool is named (core/tool-shape).
function evaluateLogGuard(hookData, projectDir) {
  if (!hookData) return null;
  const reasons = [];
  const logs = [];
  for (const write of fileWrites(hookData)) {
    const result = evaluateWrite(write, projectDir);
    if (result && result.reason) reasons.push(result.reason);
    if (result && result.log) logs.push(result.log);
  }
  if (reasons.length) return { reason: reasons.join('\n'), log: logs.join('\n') };
  return logs.length ? { log: logs.join('\n') } : null;
}

function evaluateWrite(write, projectDir) {
  const filePath = normalizePath(write.path);
  if (!filePath) return null;

  // Edit or Write on INDEX.md — a ticket status change to done/verified
  const indexMatch = filePath.match(INDEX_PATTERN);
  if (!indexMatch) return null;
  const category = indexMatch[1]; // the document folder (core/doc-types DOC_TYPES)

  // A string edit is compared old → new; a write that carries the file's text, with the
  // file on disk. A write whose text cannot be known (a patch hunk) shows no change.
  // D216: a Codex patch carries removed and added lines; core/index-rows compares them too.
  const changes = indexStatusChanges(write, ALL_STATUSES);

  const ticketChanges = changes.filter(c =>
    TICKET_ID.test(c.docId) && TERMINAL_STATUSES.has(c.toStatus) && !isExemptTransition(c.fromStatus, c.toStatus)
  );

  const logs = [];
  const reasons = [];
  for (const change of ticketChanges) {
    const docFile = findDocumentFile(projectDir, category, change.docId, change.target);

    if (!docFile) {
      // Orphaned INDEX entry (document file missing) → fail-open with warning
      logs.push(`[LOG_GUARD] Warning: document file not found for ${change.docId} in ${category}/ — fail-open`);
      continue;
    }

    let content;
    try {
      content = fs.readFileSync(docFile, 'utf8');
    } catch (e) {
      reasons.push(`[LOG_GUARD] Cannot read ${change.docId} document: ${e.message}.`);
      logs.push(`[LOG_GUARD] Blocked: cannot read ${docFile}`);
      continue;
    }

    const pendingValidation = validatePendingSections(content, change.docId, change.toStatus);
    const skillProblem = skillUseProblem(content, parentSkills(projectDir, change.docId), change.docId, change.toStatus);
    const problems = [];
    if (!pendingValidation.valid) {
      problems.push(pendingValidation.reason);
      logs.push(`[LOG_GUARD] Blocked: ${change.docId} ${change.fromStatus}→${change.toStatus} has unfinished sections`);
    }
    const numberedProblem = change.toStatus === 'verified' ? numberedTicketProblems(content, change.docId, projectDir) : null;
    if (numberedProblem) {
      problems.push(numberedProblem);
      logs.push(`[LOG_GUARD] Blocked: ${change.docId} ${change.fromStatus}→verified without a record per acceptance criterion`);
    }
    if (skillProblem) {
      problems.push(skillProblem);
      logs.push(`[LOG_GUARD] Blocked: ${change.docId} ${change.fromStatus}→${change.toStatus} skill use not recorded`);
    }
    if (problems.length) {
      reasons.push(`[LOG_GUARD] ${problems.join(' ')}`);
    }
  }

  if (reasons.length) {
    return { reason: reasons.join('\n'), log: logs.join('\n') };
  }

  if (ticketChanges.length > 0) {
    logs.push(`[LOG_GUARD] Allowed ${ticketChanges.length} ticket transition(s)`);
  }
  return logs.length ? { log: logs.join('\n') } : null;
}

async function main() {
  const hookData = await readStdin();
  const result = evaluateLogGuard(hookData, getProjectDir());
  if (!result) { process.exit(0); return; }
  if (result.log) process.stderr.write(result.log + '\n');
  if (!result.reason) { process.exit(0); return; }
  console.log(JSON.stringify({ decision: 'block', reason: result.reason }));
  process.exit(2);
}

// Only run main() when executed directly (not when require'd by tests)
if (require.main === module) {
  main().catch(e => {
    process.stderr.write(`[LOG_GUARD ERROR] ${e.message}\n`);
    process.exit(0); // fail-open
  });
}

// Exports for testing
module.exports = {
  evaluateLogGuard,
  detectStatusChanges,
  detectStatusChangesWrite,
  isExemptTransition,
  findDocumentFile,
  validatePendingSections,
  skillUseProblem,
  numberedTicketProblems,
  ALL_STATUSES,
  TERMINAL_STATUSES,
  INDEX_PATTERN,
};
