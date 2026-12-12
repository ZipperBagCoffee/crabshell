'use strict';

const { readStdin } = require('../../transcript-utils');
const { buildSubagentContext, createSubagentOutput } = require('../../core/subagent-context');
const { normalizeSubagentStart } = require('./hook-contract');

async function main() {
  const normalized = normalizeSubagentStart(await readStdin(2000, { host: 'codex' }));
  if (!normalized) return;
  // The normalized payload carries the parent session id, so the worker gets that session's task (D222_T004).
  const context = buildSubagentContext(normalized.projectDir, { payload: normalized.hookData });
  process.stdout.write(JSON.stringify(createSubagentOutput(context)) + '\n');
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CODEX SUBAGENT START HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { main };
