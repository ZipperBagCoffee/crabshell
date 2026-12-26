'use strict';

const { readStdin } = require('../../transcript-utils');
const { buildMemoryContext, createSessionStartOutput } = require('../../core/memory-context');
const { normalizeSessionStart } = require('./hook-contract');

// Codex loads AGENTS.md as its project instruction file.
const INSTRUCTION_FILES = ['AGENTS.md'];

async function main() {
  const normalized = normalizeSessionStart(await readStdin(2000, { host: 'codex' }));
  if (!normalized) return;
  const notices = [];
  const extraContext = [];
  // D187_T004: a session started with guards switched off says so in one line.
  try { notices.push(require('../../core/guards-off').guardsOffNotice()); } catch {}
  // D217: git worktrees on disk, once at startup (not after compaction or resume); the ended state baseline.
  if (normalized.source === 'startup') {
    try { require('../../core/worktree-notice').baseline(normalized.projectDir); } catch {}
    try { notices.push(require('../../core/worktree-check').sessionStartText(normalized.projectDir)); } catch {}
    // D227: surface one-time cross-host sync result and launch background upgrade once per new version.
    try {
      const hostSync = require('../../core/host-sync');
      const syncNote = hostSync.consumeHostSyncNotice();
      if (syncNote) notices.push(syncNote);
      hostSync.maybeStartHostSync({ host: 'codex' });
    } catch {}
  }
  // Judge by AGENTS.md (Codex's instruction file). When its rules are missing or stale before the
  // sync, sync the managed block (core/rules-text syncHostRules; fail-open, preserving user text)
  // and inject RULES outside the memory budget for this session only.
  try {
    const rulesText = require('../../core/rules-text');
    const rulesNotice = rulesText.sessionStartRulesNotice(normalized.projectDir, INSTRUCTION_FILES);
    if (rulesNotice) {
      const synced = rulesText.syncHostRules(normalized.projectDir, INSTRUCTION_FILES);
      if (synced.error) {
        process.stderr.write(`[CODEX RULES SYNC] ${synced.error}\n`);
      }
      extraContext.push(rulesNotice);
    }
  } catch {}
  // After the rules sync: a project's first session still writes no new AGENTS.md (D240).
  require('../../init').ensureStorage(normalized.projectDir);
  const sessionId = normalized.hookData.session_id;
  if (normalized.source === 'compact') {
    const turnState = require('../../core/turn-state');
    turnState.forgetPromptDedup(normalized.projectDir, sessionId);
    if (!extraContext.length && turnState.wasCompactionRecentlyRestored(normalized.projectDir, sessionId)) return;
  }
  const context = buildMemoryContext(normalized.projectDir, {
    source: normalized.source,
    sessionId,
    notices,
    extraContext,
  });
  process.stdout.write(JSON.stringify(createSessionStartOutput(context)) + '\n');
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CODEX SESSION START HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { INSTRUCTION_FILES, main };
