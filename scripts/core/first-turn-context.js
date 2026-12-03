'use strict';

const { COMPRESSED_CHECKLIST } = require('../shared-context');
const { STORAGE_ROOT } = require('../constants');

const FIRST_TURN_RULES = `
## Crabshell Turn Contract

- Follow the latest user request and correction. A question authorizes an answer and read-only inspection, not unrequested edits; a request to act, even phrased as a question, authorizes that scoped work. A status question keeps an already authorized task; an explicit stop or correction wins.
- Open named references before changing code. On an app, use it first the way the user does: play it, press the buttons, listen to the sound, look at the pictures, and find the problem there; then read the code; after the fix, use it again the same way. Keep every requested item, quantity, host and named reference.
- The parent owns scope, the final diff and the completion decision; a worker's done/PASS claim is not completion evidence.
${COMPRESSED_CHECKLIST}`;

// Compaction clears the document-skill flag (D030); this line names the skill it held,
// so the model opens it again before a document write is blocked.
function clearedSkillLine(skill) {
  return `Compaction cleared the last document skill (${skill}); invoke it again before editing ${STORAGE_ROOT} documents.`;
}

/**
 * Returns the post-compaction warning text injected into load-memory output when
 * source === 'compact'. Warns about PROJECT ROOT ANCHOR and continuation bias.
 * @param {string} projectDir
 * @param {{ clearedSkill?: string|null }} [options] the document skill compaction cleared
 * @returns {string}
 */
function getPostCompactWarning(projectDir, { clearedSkill = null } = {}) {
  const skillLine = clearedSkill ? `${clearedSkillLine(clearedSkill)}\n` : '';
  return `
## [POST-COMPACTION WARNING]
Context was compacted. Continue the currently authorized task from its remaining outcomes. The latest correction or explicit stop wins; remembered work is not new user authority.
Project root: \`${projectDir}\`. Resolve project files from it, even when a tool uses a subdirectory. Reopen the current task's references and verification gaps as needed.
${skillLine}${FIRST_TURN_RULES}
`;
}

function getTimezoneOffset() {
  const offsetMinutes = new Date().getTimezoneOffset();
  const sign = offsetMinutes <= 0 ? '+' : '-';
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  return `${sign}${hours}${minutes}`;
}

function buildFirstTurnContext(projectDir) {
  const nodePath = process.execPath.replace(/\\/g, '/');
  // The project description is loaded once per session by SessionStart (and by
  // SubagentStart for workers); repeating it on every prompt only cost context.
  let context = FIRST_TURN_RULES;
  context += `\n## Node.js Path\nWhen running Node.js commands, use this runtime path when bare \`node\` is unavailable:\n\`${nodePath}\`\n`;
  context += `\n## Project Root Anchor\nProject root: \`${projectDir}\`\n`;
  context += `\n## Timezone\nTZ_OFFSET: ${getTimezoneOffset()}\n`;
  return context;
}

function createContextOutput(eventName, context) {
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: context,
    },
  };
}

function validateContextOutput(output, eventName = 'UserPromptSubmit') {
  const specific = output && output.hookSpecificOutput;
  if (!specific || specific.hookEventName !== eventName) {
    throw new Error(`Expected ${eventName} hook output.`);
  }
  if (typeof specific.additionalContext !== 'string' || !specific.additionalContext.includes('## Crabshell Turn Contract')) {
    throw new Error('Hook output is missing the shared Crabshell turn contract.');
  }
  return true;
}

module.exports = {
  FIRST_TURN_RULES,
  buildFirstTurnContext,
  clearedSkillLine,
  createContextOutput,
  getPostCompactWarning,
  getTimezoneOffset,
  validateContextOutput,
};
