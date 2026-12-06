'use strict';

const path = require('path');
const fs = require('fs');
const { readStdin } = require('./transcript-utils');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir } = require('./utils');
const { ticketDocPattern } = require('./core/doc-types');
const { writtenPaths } = require('./core/tool-shape');

// Returns { reason } when the write must be blocked, otherwise null. Every file the call
// writes counts, whatever the tool is named (core/tool-shape).
function evaluateRegressingGuard(hookData, projectDir) {
  if (!hookData) return null;
  const filePaths = writtenPaths(hookData).map(file => file.replace(/\\/g, '/'));
  const isPlanDoc = filePaths.some(file => /\.crabshell\/plan\/P\d{3}/.test(file));
  const isTicketDoc = filePaths.some(file => new RegExp(ticketDocPattern()).test(file));
  if (!isPlanDoc && !isTicketDoc) return null;

  const { STORAGE_ROOT, MEMORY_DIR, REGRESSING_STATE_FILE } = require('./constants');
  const statePath = path.join(projectDir, STORAGE_ROOT, MEMORY_DIR, REGRESSING_STATE_FILE);

  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    return null; // No state file = no regressing active
  }

  if (!state || state.active !== true) return null;

  const { phase } = state;

  const targetId = state.discussion || state.planId || '';

  if (phase === 'planning' && isPlanDoc) {
    const call = state.planId
      ? `skill="crabshell:planning", args="${state.planId}"`
      : targetId ? `skill="crabshell:discussing", args="${targetId}"` : 'skill="crabshell:discussing"';
    return { reason: `Regressing phase "planning": invoke the Skill tool with ${call} first; do not write the plan document directly.` };
  }

  if (phase === 'ticketing' && isTicketDoc) {
    const call = targetId ? `skill="crabshell:ticketing", args="${targetId} ..."` : 'skill="crabshell:ticketing"';
    return { reason: `Regressing phase "ticketing": invoke the Skill tool with ${call} first; do not write the ticket document directly.` };
  }

  // Legacy plan-parent cycles: block ticketing when the parent P-plan's agent sections are empty.
  if (isTicketDoc) {
    const planId = state.planId;
    if (planId) {
      try {
        const planDir = path.join(projectDir, STORAGE_ROOT, 'plan');
        const planFiles = fs.readdirSync(planDir).filter(f => f.startsWith(planId) && f.endsWith('.md') && !/_T/.test(f));
        if (planFiles.length > 0) {
          const planContent = fs.readFileSync(path.join(planDir, planFiles[0]), 'utf8');
          const sections = ['Analysis Results', 'Review Results', 'Intent Check'];
          const emptySections = sections.filter(name => {
            // Bug fix (D106 cycle 5): use (?:^|\n) prefix to anchor at line start
            // without 'm' flag. Inline backticked references like `## Intent Check`
            // in Agent Execution section have a backtick (not newline) before them,
            // so (?:^|\n)## won't match. 'm' flag would also make $ match line-end,
            // breaking the body capture; explicit prefix avoids that side effect.
            const regex = new RegExp('(?:^|\\n)## ' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)');
            const match = planContent.match(regex);
            if (!match) return false; // heading absent = unknown state, fail-open
            const body = match[1].trim();
            // Empty if: no content, or only parenthetical placeholder text
            return !body || /^\([^)]*\)$/.test(body);
          });
          if (emptySections.length > 0) {
            return { reason: `Ticketing blocked: Plan ${planId} has empty agent sections: ${emptySections.join(', ')}. Fill those sections before creating tickets.` };
          }
        }
      } catch (e) {
        // fail-open
      }
    }
  }

  return null;
}

async function main() {
  const hookData = await readStdin();
  const result = evaluateRegressingGuard(hookData, getProjectDir());
  if (!result) { process.exit(0); return; }
  console.log(JSON.stringify({ decision: 'block', reason: result.reason }));
  process.exit(2);
}

if (require.main === module) {
  main().catch(e => {
    console.error(`[REGRESSING GUARD ERROR] ${e.message}`);
    process.exit(0); // fail-open
  });
}

module.exports = { evaluateRegressingGuard };
