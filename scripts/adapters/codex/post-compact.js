'use strict';

const { readStdin } = require('../../transcript-utils');
const { buildCompactionContext, createCompactionOutput } = require('../../core/compaction-context');
const { normalizeCompaction } = require('./hook-contract');
const { runPostCompactEffects } = require('../../core/post-compact-effects');

async function main() {
  const normalized = normalizeCompaction(await readStdin(2000, { host: 'codex' }), 'PostCompact');
  if (!normalized) return;
  const result = runPostCompactEffects(normalized.projectDir);
  for (const diagnostic of result.diagnostics) {
    process.stderr.write(`[CRABSHELL] PostCompact: ${diagnostic}\n`);
  }
  const sessionId = normalized.hookData.session_id;
  // buildCompactionContext resets prompt dedup for this session before restoring it.
  const context = buildCompactionContext(normalized.projectDir, { sessionId });
  process.stdout.write(JSON.stringify(createCompactionOutput('PostCompact', context)) + '\n');
  require('../../core/turn-state').noteCompactionRestored(normalized.projectDir, sessionId);
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CODEX POST-COMPACT HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { main };
