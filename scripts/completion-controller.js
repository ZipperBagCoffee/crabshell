'use strict';

// Stop hook of Claude and Codex. Claude: the best-answer question, once per prompt (D177).
// Codex: the project changes this session made are stored as task progress (D222_T004).
// It never blocks a Stop.

const path = require('path');
const { readStdin } = require('./transcript-utils');
const { getProjectDir } = require('./utils');
const { findProjectRoot } = require('./adapters/codex/hook-contract');
const bestAnswer = require('./best-answer');
const { isGuardOff } = require('./core/guards-off');

// Its name in the guard-fire record (D178) and in CRABSHELL_GUARDS_OFF (D187_T004): the module's file name.
const BEST_ANSWER = path.basename(require.resolve('./best-answer'), '.js');

if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

function askBestAnswer(payload) {
  if (isGuardOff(BEST_ANSWER)) return;
  const projectDir = getProjectDir();
  const text = bestAnswer.stopStep(payload, projectDir);
  if (!text) return;
  // The question continues the turn as Stop hook feedback, not as a hook error (D177).
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: text } }) + '\n');
  try {
    require('./core/guard-fires').recordFires(projectDir,
      { host: 'claude', event: 'Stop', fired: [{ guard: BEST_ANSWER, channel: 'context', text }], payload });
  } catch {} // Recording never changes the hook's result.
}

// The changes the Codex PostToolUse recorder kept for this session. A retried Stop stores
// nothing twice (core/progress-context keys). An interrupted turn keeps them for the next Stop.
function storeObservedChanges(payload) {
  if (payload.is_interrupt === true) return;
  const result = require('./core/progress-context').flushObserved(findProjectRoot(payload.cwd), payload.session_id);
  if (result.failed && result.reason !== 'unavailable') process.stderr.write(`[CRABSHELL] ${result.failed} observed change(s) were not stored (${result.reason}); they stay for the next finished turn.\n`);
}

async function main({ host = 'claude' } = {}) {
  const payload = await readStdin(2000, { host });
  if (!payload || payload.hook_event_name !== 'Stop') return;
  if (host === 'codex') storeObservedChanges(payload);
  else askBestAnswer(payload);
}

if (require.main === module) {
  main().catch(error => process.stderr.write(`[CRABSHELL STOP HOOK ERROR] ${error && error.message}\n`));
}

module.exports = { main, RECORDED_NAMES: [BEST_ANSWER] };
