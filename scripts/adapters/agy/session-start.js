'use strict';

// Agy SessionStart adapter: loads Crabshell project memory via core/memory-context
// and injects it as a systemMessage step. Fail-open: prints {} and exits 0 on error.

const fs = require('fs');
const path = require('path');

// Antigravity (agy) loads both AGENTS.md and GEMINI.md as always-on directory
// rules (agy-customizations/docs/rules.md). A new block goes to AGENTS.md, which
// Codex shares; each file that already holds Crabshell rules is kept current.
const INSTRUCTION_FILES = ['AGENTS.md', 'GEMINI.md'];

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
  // The agy normalizer defaults every SessionStart to startup, even when
  // the host explicitly identifies a restored conversation.
  const source = payload.source === 'compact' || payload.source === 'resume' ? payload.source : normalized.source;
  if (source === 'compact') {
    require('../../core/turn-state').forgetPromptDedup(normalized.projectDir, normalized.hookData.session_id);
  }
  const notices = [];
  const extraContext = [];
  try { notices.push(require('../../core/guards-off').guardsOffNotice()); } catch {}
  // D217: git worktrees on disk, once at startup (not after compaction or resume); the ended state baseline.
  if (source === 'startup') {
    try { require('../../core/worktree-notice').baseline(normalized.projectDir); } catch {}
    try { notices.push(require('../../core/worktree-check').sessionStartText(normalized.projectDir)); } catch {}
    // D227: surface one-time cross-host sync result and launch background upgrade once per new version.
    try {
      const hostSync = require('../../core/host-sync');
      const syncNote = hostSync.consumeHostSyncNotice();
      if (syncNote) notices.push(syncNote);
      hostSync.maybeStartHostSync({ host: 'agy' });
    } catch {}
  }
  // Judge by agy's own instruction files (AGENTS.md / GEMINI.md). When missing
  // or stale before sync, sync the managed block (fail-open, preserving user
  // text) and inject RULES outside the memory budget for this session only.
  try {
    const rulesText = require('../../core/rules-text');
    const rulesNotice = rulesText.sessionStartRulesNotice(normalized.projectDir, INSTRUCTION_FILES);
    if (rulesNotice) {
      const synced = rulesText.syncHostRules(normalized.projectDir, INSTRUCTION_FILES);
      if (synced.error) {
        process.stderr.write(`[AGY RULES SYNC] ${synced.error}\n`);
      }
      extraContext.push(rulesNotice);
    }
  } catch {}
  // After the rules sync: a project's first session still writes no new AGENTS.md (D240).
  require('../../init').ensureStorage(normalized.projectDir);
  const context = buildMemoryContext(normalized.projectDir, {
    source,
    sessionId: normalized.hookData.session_id,
    notices,
    extraContext,
  });
  process.stdout.write(JSON.stringify(injectSystemMessageOutput(context)) + '\n');
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { INSTRUCTION_FILES, main };
