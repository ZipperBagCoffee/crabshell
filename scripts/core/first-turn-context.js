'use strict';

// Per-turn environment anchors (Node path, project root, timezone) and
// post-compaction notice. Behavioral rules live in core/rules-text.js (synced
// into CLAUDE.md or injected once at SessionStart), not repeated every turn.

/**
 * Returns the post-compaction warning text injected into load-memory output when
 * source === 'compact'. Warns about PROJECT ROOT ANCHOR and continuation bias.
 * @param {string} projectDir
 * @returns {string}
 */
function getPostCompactWarning(projectDir) {
  return `
## [POST-COMPACTION WARNING]
Context was compacted. Continue the currently authorized task from its remaining outcomes. The latest correction or explicit stop wins; remembered work is not new user authority.
Project root: \`${projectDir}\`. Resolve project files from it, even when a tool uses a subdirectory. Reopen the current task's references and verification gaps as needed.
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
  let context = '';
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
  if (typeof specific.additionalContext !== 'string' || !specific.additionalContext.includes('## Project Root Anchor')) {
    throw new Error('Hook output is missing the project root anchor.');
  }
  return true;
}

module.exports = {
  buildFirstTurnContext,
  createContextOutput,
  getPostCompactWarning,
  getTimezoneOffset,
  validateContextOutput,
};
