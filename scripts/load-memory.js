'use strict';

// Keep the background fail-open guard before imports so a broken dependency
// cannot interrupt summarization subprocesses.
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const path = require('path');
const { readStdin } = require('./transcript-utils');
const { getProjectDir } = require('./utils');
const { buildMemoryContext, createSessionStartOutput } = require('./core/memory-context');

function projectDirFromArgs(argv = process.argv.slice(2)) {
  const argument = argv.find(value => value.startsWith('--project-dir='));
  return argument ? path.resolve(argument.slice('--project-dir='.length)) : getProjectDir();
}

async function main(options = {}) {
  const hookData = options.hookData || await readStdin(3000) || {};
  const projectDir = options.projectDir || projectDirFromArgs(options.argv);
  const notices = [];
  if (hookData.source === 'compact') {
    // Memory notices may need a fresh invocation. Keep session history for work-gate.
    if (hookData.session_id) {
      require('./core/turn-state').forgetPromptDedup(projectDir, hookData.session_id);
      try {
        const skillFlag = require('./core/skill-flag');
        skillFlag.compactLoadedSkills(projectDir, hookData.session_id);
        notices.push(skillFlag.reopenSkillsText(projectDir, hookData.session_id));
      } catch {}
    }
    // Claude has no PostCompact wiring (its output reaches no model); its effects
    // run here: the compaction is logged.
    try { require('./core/post-compact-effects').runPostCompactEffects(projectDir); } catch {}
  }
  if (hookData.hook_event_name === 'SessionStart') {
    require('./init').ensureStorage(projectDir);
    // D187_T004: a session started with guards switched off says so in one line.
    try { notices.push(require('./core/guards-off').guardsOffNotice()); } catch {}
    // D217: git worktrees on disk, once at startup (not after compaction or resume); the ended state baseline.
    if (hookData.source === 'startup') {
      try { require('./core/worktree-notice').baseline(projectDir); } catch {}
      try { notices.push(require('./core/worktree-check').sessionStartText(projectDir)); } catch {}
      // D227: surface one-time cross-host sync result and launch background upgrade once per new version.
      try {
        const hostSync = require('./core/host-sync');
        const syncNote = hostSync.consumeHostSyncNotice();
        if (syncNote) notices.push(syncNote);
        hostSync.maybeStartHostSync({ host: 'claude' });
      } catch {}
    }
    // The managed rules block of an existing CLAUDE.md follows the installed
    // plugin as soon as a session starts (D148). No file is created, and a
    // file without a rules section is left alone.
    try {
      const synced = require('./core/rules-text').syncClaudeMdRules(projectDir, { updateOnly: true });
      if (synced.error) process.stderr.write(`[CRABSHELL SESSION START] Claude rule synchronization failed: ${synced.error}\n`);
    } catch (error) {
      process.stderr.write(`[CRABSHELL SESSION START] Claude rule synchronization failed: ${error.message}\n`);
    }
  }
  // D220_T003: memory work left pending (a save or archive summary) goes to the detached worker.
  if (hookData.hook_event_name === 'SessionStart') {
    try { require('./memory-worker').startMemoryWorker(projectDir); } catch {}
  }
  const context = buildMemoryContext(projectDir, {
    source: hookData.source || 'unknown',
    sessionId: hookData.session_id,
    tailLines: options.tailLines,
    notices,
  });
  const output = createSessionStartOutput(context);
  // D187: guards switched off are shown to the person as well, not only told to the model.
  try { const off = require('./core/guards-off').guardsOffNotice(); if (off && hookData.hook_event_name === 'SessionStart') output.systemMessage = off; } catch {}
  const nativeHook = options.nativeOutput === true || hookData.hook_event_name === 'SessionStart';

  if (options.emit !== false) {
    if (nativeHook) process.stdout.write(JSON.stringify(output) + '\n');
    else process.stdout.write(context);
  }
  return { context, output, projectDir };
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CRABSHELL SESSION START ERROR] ${error.message}\n`);
  });
}

module.exports = { main, projectDirFromArgs };
