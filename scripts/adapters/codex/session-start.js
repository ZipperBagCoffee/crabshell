'use strict';

const { readStdin } = require('../../transcript-utils');
const { buildMemoryContext, createSessionStartOutput } = require('../../core/memory-context');
const { normalizeSessionStart } = require('./hook-contract');

async function main() {
  const normalized = normalizeSessionStart(await readStdin(2000, { host: 'codex' }));
  if (!normalized) return;
  const notices = [];
  // D187_T004: a session started with guards switched off says so in one line.
  try { notices.push(require('../../core/guards-off').guardsOffNotice()); } catch {}
  // Codex does not auto-sync CLAUDE.md: inject the rules block once at SessionStart
  // only when the project has no current rules block (missing or stale).
  try {
    const rulesNotice = require('../../core/rules-text').sessionStartRulesNotice(normalized.projectDir);
    if (rulesNotice) notices.push(rulesNotice);
  } catch {}
  const context = buildMemoryContext(normalized.projectDir, { source: normalized.source, sessionId: normalized.hookData.session_id, notices });
  process.stdout.write(JSON.stringify(createSessionStartOutput(context)) + '\n');
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CODEX SESSION START HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { main };
