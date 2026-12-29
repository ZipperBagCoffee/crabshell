'use strict';

// Agy PreInvocation adapter: injects Crabshell turn contract and prompt-aware
// context on the first model call of a turn (invocationNum === 0) using the shared
// inject-rules module. Later model calls in the same tool loop emit {}, or only a notice that
// is due: queued by a tool call (D215, D217, D229), or after agy shortened the conversation (D249).
// Fail-open: prints {} and exits 0 on error.

function failOpen(error) {
  if (error) {
    try { process.stderr.write(`[AGY PRE INVOCATION HOOK ERROR] ${error.message}\n`); } catch {}
  }
  process.stdout.write('{}\n');
}

async function main() {
  const { readStdin } = require('../../transcript-utils');
  const { main: runSharedUserPromptHook } = require('../../inject-rules');
  const { normalizePreInvocation, injectSystemMessageOutput, emptyOutput } = require('./hook-contract');

  const payload = await readStdin(2000, { host: 'agy' });
  const normalized = normalizePreInvocation(payload);
  if (!normalized) {
    process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
    return;
  }
  // D215 / D229: before every model call, deliver queued notices (special-case, worktree, PreToolUse advisories).
  const queued = [specialCaseLine(normalized), worktreeLine(normalized), preToolAdvisoryLine(normalized)];
  if (normalized.invocationNum > 0) {
    const special = [...queued, shortenedLine(normalized)].filter(Boolean).join('\n');
    process.stdout.write(JSON.stringify(special ? injectSystemMessageOutput(special) : emptyOutput()) + '\n');
    return;
  }

  let injected = '';
  await runSharedUserPromptHook({
    hookData: normalized.hookData,
    projectDir: normalized.projectDir,
    host: 'agy',
    pluginDataDir: process.env.PLUGIN_DATA,
    emitContext: text => {
      if (typeof text === 'string' && text.trim()) {
        injected = injected ? `${injected}\n${text}` : text;
      }
    },
  });

  // After the shared hook, which makes the storage folder the messages file goes to.
  const special = [...queued, shortenedLine(normalized)].filter(Boolean).join('\n');
  if (special) injected = injected ? `${injected}\n${special}` : special;
  const output = injected ? injectSystemMessageOutput(injected) : emptyOutput();
  process.stdout.write(JSON.stringify(output) + '\n');
}

// agy sends no turn id: a turn is counted at its first model call (invocationNum 0), so the
// notice is shown once per turn. Recorded in the guard fire log like the other hosts' notices.
const TURN_STATE = 'agy-turn';
function specialCaseLine(normalized) {
  try {
    const { projectDir, hookData, invocationNum } = normalized;
    const session = hookData.session_id;
    if (!session) return null;
    const { readSessionState, writeSessionState } = require('../../core/session-state');
    const saved = readSessionState(projectDir, session, TURN_STATE, null);
    let turn = saved && Number.isInteger(saved.turn) ? saved.turn : 0;
    if (invocationNum === 0) {
      turn += 1;
      writeSessionState(projectDir, session, TURN_STATE, { turn, updatedAt: new Date().toISOString() });
    }
    const text = require('../../core/special-case-notice').flush(hookData, projectDir, `agy-turn-${turn}`);
    if (text) {
      require('../../core/guard-fires').recordFires(projectDir,
        { host: 'agy', event: 'PreInvocation', fired: [{ guard: 'special-case-notice', channel: 'context', text }], payload: hookData });
    }
    return text;
  } catch {
    return null;
  }
}

// D217: the worktree notices PostToolUse queued, before the next model call.
function worktreeLine(normalized) {
  try {
    const { projectDir, hookData } = normalized;
    const text = require('../../core/worktree-notice').flush(hookData, projectDir);
    if (text) {
      require('../../core/guard-fires').recordFires(projectDir,
        { host: 'agy', event: 'PreInvocation', fired: [{ guard: 'worktree-notice', channel: 'context', text }], payload: hookData });
    }
    return text;
  } catch {
    return null;
  }
}

// D229: PreToolUse context advisories queued because agy PreToolUse stdout has no
// context channel; delivered here and recorded only when sent to stdout.
function preToolAdvisoryLine(normalized) {
  try {
    const { projectDir, hookData } = normalized;
    const session = hookData.session_id;
    if (!session) return null;
    const items = require('../../core/notice-queue').take(projectDir, session, 'agy-pretool-advisory')
      .filter(item => item && typeof item.guard === 'string' && typeof item.text === 'string' && item.text.trim());
    if (!items.length) return null;
    require('../../core/guard-fires').recordFires(projectDir, {
      host: 'agy',
      event: 'PreInvocation',
      fired: items.map(item => ({ guard: item.guard, channel: 'context', text: item.text })),
      payload: hookData,
    });
    return items.map(item => item.text).join('\n');
  } catch {
    return null;
  }
}

// D249: agy tells a hook nothing about a shortening, so its transcript is read on before each call.
function shortenedLine(normalized) {
  try {
    if (require('../../core/guards-off').isGuardOff('shortened-notice')) return null;
    const { projectDir, hookData } = normalized;
    const text = require('../../core/user-messages').shortenedNotice(projectDir, hookData);
    if (text) {
      require('../../core/guard-fires').recordFires(projectDir,
        { host: 'agy', event: 'PreInvocation', fired: [{ guard: 'shortened-notice', channel: 'context', text }], payload: hookData });
    }
    return text;
  } catch {
    return null;
  }
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { main };
