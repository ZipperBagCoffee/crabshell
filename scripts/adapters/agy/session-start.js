'use strict';

// Agy SessionStart adapter: loads Crabshell project memory via core/memory-context
// and injects it as a systemMessage step. Fail-open: prints {} and exits 0 on error.

function failOpen(error) {
  if (error) {
    try { process.stderr.write(`[AGY SESSION START HOOK ERROR] ${error.message}\n`); } catch {}
  }
  process.stdout.write('{}\n');
}

async function main() {
  const { readStdin } = require('../../transcript-utils');
  const { buildMemoryContext } = require('../../core/memory-context');
  const { normalizeSessionStart, injectSystemMessageOutput, emptyOutput } = require('./hook-contract');

  const payload = await readStdin(2000, { host: 'agy' });
  const normalized = normalizeSessionStart(payload);
  if (!normalized) {
    process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
    return;
  }
  const notices = [];
  try { notices.push(require('../../core/guards-off').guardsOffNotice()); } catch {}
  // Agy does not auto-sync CLAUDE.md: inject the rules block once at SessionStart
  // only when the project has no current rules block (missing or stale).
  try {
    const rulesNotice = require('../../core/rules-text').sessionStartRulesNotice(normalized.projectDir);
    if (rulesNotice) notices.push(rulesNotice);
  } catch {}
  const context = buildMemoryContext(normalized.projectDir, {
    source: normalized.source,
    sessionId: normalized.hookData.session_id,
    notices,
  });
  process.stdout.write(JSON.stringify(injectSystemMessageOutput(context)) + '\n');
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { main };
