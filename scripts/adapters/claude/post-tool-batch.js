'use strict';

// Claude PostToolBatch (D186, D229): once after every batch of tool calls, before the next model call,
// flushes queued special-case and worktree notices (skill-check retired in D229).
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const { readStdin } = require('../../transcript-utils');
const { emit } = require('./dispatch');
const { runChecks } = require('../../core/dispatch');

const CHECKS = [
  {
    // D215: the special-case edits PostToolUse queued, one line per prompt.
    name: 'special-case-notice',
    run: (payload, projectDir) => {
      const text = require('../../core/special-case-notice').flush(payload, projectDir);
      return text ? { context: text } : null;
    },
  },
  {
    // D217: the worktree notices PostToolUse queued (a new worktree; the cleanup question).
    name: 'worktree-notice',
    run: (payload, projectDir) => {
      const text = require('../../core/worktree-notice').flush(payload, projectDir);
      return text ? { context: text } : null;
    },
  },
];

async function main() {
  const payload = await readStdin(2000);
  if (!payload || payload.hook_event_name !== 'PostToolBatch') return;
  const projectDir = require('../../utils').getProjectDir();
  emit('PostToolBatch', await runChecks(CHECKS, payload, projectDir), { payload, projectDir });
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CRABSHELL POSTTOOLBATCH ERROR] ${error.message}\n`);
  });
}

module.exports = { CHECKS, main };
