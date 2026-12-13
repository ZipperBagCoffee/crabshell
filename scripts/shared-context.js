'use strict';

// Worker handoff contract and subagent rule list. Behavioral rule sentences live
// solely in core/rules-text.js so parent and subagent never carry divergent copies.

const { ORCHESTRATION_DEFAULTS, WORKER_RULE_LINES } = require('./core/rules-text');

/**
 * WORKER_PROMPT_CONTRACT — minimum handoff and return contract for subagents.
 * Task-specific values come from the parent's prompt; shared behavioral rules
 * (batching, image handling, gap reporting, code, skills, common sense) come
 * from SUBAGENT_CHECKLIST below without duplication.
 */
const WORKER_PROMPT_CONTRACT = `
## Worker Contract
The parent's brief gives the relevant original-request sentence, exact task and non-goal, authoritative references, read/write scope, relevant method and expected observation; the parent inspects the final diff and checks the merged result through the Verify flow. Exploration and review are read-only unless the brief gives an explicit write scope. Start other workers only when the brief allows it. Return only claim, evidence from direct observation, and remaining gap within the format the brief sets. For heavy work, report each step's time on a real input (before and after when changing existing code). Do not call the advisor tool: when a judgment call is needed, put it in the report for the parent. When the brief names a document or file your folder does not have (a git worktree holds no git-ignored files, such as .crabshell/ tickets), say so and ask the parent for its text instead of guessing. In the Verify flow, a fix worker changes only what the brief lists (every place the advisor named), the way the brief says; a reviewer checks the listed items, uses the requested feature once over the same range, fixes nothing, and returns its outputs, screens and logs. Anything else you notice is reported, not fixed. The parent decides completion.
`;

const CHECKLIST_HEADING = '## Worker Rules';
const SUBAGENT_CHECKLIST = `\n${[CHECKLIST_HEADING, ...WORKER_RULE_LINES].join('\n')}\n`;

module.exports = {
  ORCHESTRATION_DEFAULTS,
  WORKER_PROMPT_CONTRACT,
  SUBAGENT_CHECKLIST,
};
