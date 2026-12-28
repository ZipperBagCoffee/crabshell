'use strict';

const { readStdin } = require('../../transcript-utils');
const { normalizeCompaction } = require('./hook-contract');
const { runPostCompactEffects } = require('../../core/post-compact-effects');

// Codex takes no text from this event and marks a hook that prints one as failed
// (https://developers.openai.com/codex/hooks). What the model needs back after a compaction is
// given by the SessionStart that follows it (session-start.js, source compact; D248).
async function main() {
  const normalized = normalizeCompaction(await readStdin(2000, { host: 'codex' }));
  if (!normalized) return;
  for (const diagnostic of runPostCompactEffects(normalized.projectDir).diagnostics) {
    process.stderr.write(`[CRABSHELL] PostCompact: ${diagnostic}\n`);
  }
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CODEX POST-COMPACT HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { main };
