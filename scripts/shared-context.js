'use strict';

// Worker handoff contract and subagent rule list. Behavioral rule sentences live
// solely in core/rules-text.js so parent and subagent never carry divergent copies.

const { ORCHESTRATION_DEFAULTS, WORKER_RULE_LINES } = require('./core/rules-text');

/**
 * WORKER_PROMPT_CONTRACT — compact handoff and return contract for subagents.
 * Shared behavioral rules come solely from SUBAGENT_CHECKLIST below.
 */
const WORKER_PROMPT_CONTRACT = `
## Worker Contract
Work toward the brief's goal inside its task, non-goals, and read/write scope (exploration and review are read-only unless write scope is explicit; spawn sub-workers only if the brief allows it; never call the advisor tool). If its suggested method misses the goal, use another within scope and say why. What the user wants is what their own messages say: where the brief reads them differently (a ban, a limit or a goal they do not state), follow the messages within your role and read/write scope and report the difference. Look once per batch of changes, as one combined sheet, at what you make for people to see. If the brief names a git-ignored file missing from your worktree (e.g., a \`.crabshell/\` ticket), ask the parent for its text instead of guessing. Return only claim, direct-observation evidence (with before/after timings for heavy work), and remaining gaps; report anything noticed outside scope without fixing it. In Verify, fix workers change only listed items and reviewers check without editing. The parent owns final diff and completion.
`;

const CHECKLIST_HEADING = '## Worker Rules';
const SUBAGENT_CHECKLIST = `\n${[CHECKLIST_HEADING, ...WORKER_RULE_LINES].join('\n')}\n`;

module.exports = {
  ORCHESTRATION_DEFAULTS,
  WORKER_PROMPT_CONTRACT,
  SUBAGENT_CHECKLIST,
};
