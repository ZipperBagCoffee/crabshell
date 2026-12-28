'use strict';

// Codex PreToolUse: the same check runner as Claude (core/dispatch, D143_T018) — each
// check loads its module inside run() and runs in its own try/catch, so a module that is
// missing or broken skips that check and the path guard still decides. The output keeps
// Codex's shape: a deny, or the notices as additionalContext.

const { readStdin } = require('../../transcript-utils');
const { denyOutput, normalizePreToolUse } = require('./hook-contract');
const { runChecks } = require('../../core/dispatch');
const path = require('path');
const os = require('os');

const PLUGIN_ROOT = path.join(__dirname, '..', '..', '..');
// Codex skills: this plugin's codex-skills/ and the user's ~/.codex/skills/ (D214).
const codexWorkGate = () => ({
  ...require('../../core/work-gate').skillFolders([path.join(PLUGIN_ROOT, 'codex-skills'), path.join(os.homedir(), '.codex', 'skills')]),
  hotfixRef: 'Write a hotfix first (the hotfix skill: codex-docs.js hotfix)',
});
const isFileWrite = payload => require('../../core/tool-shape').isFileWrite(payload);
const shellOrWrite = payload => isFileWrite(payload) || require('../../core/tool-shape').isShellCall(payload);

const CHECKS = [
  {
    name: 'path-guard',
    run: (payload, projectDir) => {
      const result = require('../../core/path-policy').evaluatePathPolicy(payload, projectDir);
      return result ? { reason: result.reason, context: result.advisory, log: result.diagnostic } : null;
    },
  },
  // D214: the same document checks as Claude (a new hotfix needs its Skills line), and the work gate.
  // D234: a shell call is checked too (a command that writes a workflow document is refused).
  { name: 'docs-guard', accepts: shellOrWrite, run: (payload, projectDir) => require('../../docs-guard').evaluateDocsGuard(payload, projectDir) },
  // D216: ticket status checks on all hosts (done/verified records, numbered criteria).
  { name: 'log-guard', accepts: isFileWrite, run: (payload, projectDir) => require('../../log-guard').evaluateLogGuard(payload, projectDir) },
  { name: 'work-gate', accepts: shellOrWrite, run: (payload, projectDir) => require('../../core/work-gate').evaluateWorkGate(payload, projectDir, codexWorkGate()) },
  {
    // D246: a command that hands work on carries the user's original messages. After the guards: a
    // refused command changes no brief.
    name: 'handoff-brief',
    accepts: payload => require('../../core/tool-shape').isShellCall(payload),
    when: collected => !collected.reasons.length,
    run: (payload, projectDir) => require('../../core/handoff-brief').handoffBrief(payload, projectDir),
  },
];

async function main() {
  const payload = await readStdin(500, { host: 'codex' });
  const normalized = normalizePreToolUse(payload);
  if (!normalized) return;
  // The whole payload: the checks read its session, call and turn ids.
  const collected = await runChecks(CHECKS, payload, normalized.projectDir);
  if (collected.logs.length) process.stderr.write(collected.logs.join('\n') + '\n');
  if (collected.reasons.length) {
    console.log(JSON.stringify(denyOutput(collected.reasons.join('\n\n'))));
    recordSent(normalized.projectDir, collected, 'reason', payload);
    return;
  }
  // D215: the special-case edits PostToolUse queued, once per prompt. Not a check in CHECKS:
  // a deny carries no context, so the line is taken from the queue only when it can be sent.
  let special = null;
  try { special = require('../../core/special-case-notice').flush(payload, normalized.projectDir); } catch {} // never drops the checks' output
  if (special) {
    collected.contexts.push(special);
    collected.fired.push({ guard: 'special-case-notice', channel: 'context', text: special });
  }
  // D217: the worktree notices PostToolUse queued, taken the same way.
  let worktrees = null;
  try { worktrees = require('../../core/worktree-notice').flush(payload, normalized.projectDir); } catch {}
  if (worktrees) {
    collected.contexts.push(worktrees);
    collected.fired.push({ guard: 'worktree-notice', channel: 'context', text: worktrees });
  }
  // Codex adds PreToolUse hookSpecificOutput.additionalContext to the model's context.
  if (collected.contexts.length) {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: collected.contexts.join('\n') } }));
    recordSent(normalized.projectDir, collected, 'context', payload);
  }
}

// After the output, only the channel Codex was sent is recorded (D178): a deny carries no context.
function recordSent(projectDir, collected, channel, payload) {
  try {
    require('../../core/guard-fires').recordFires(projectDir,
      { host: 'codex', event: 'PreToolUse', fired: collected.fired.filter(item => item.channel === channel), payload });
  } catch {} // Recording never changes the hook's result.
}

if (require.main === module) {
  main().catch(error => {
    console.error(`[CODEX PATH GUARD ERROR] ${error.message}`);
  });
}

module.exports = { main, CHECKS };
