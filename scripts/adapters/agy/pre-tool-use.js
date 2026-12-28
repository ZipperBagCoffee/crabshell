'use strict';

// Agy PreToolUse adapter: runs shared path-policy and docs-guard checks via
// core/dispatch. Prints {"decision":"deny","reason":...} on violation, or {}
// (no opinion: agy's own permission checks decide, see emptyOutput).
// Fail-open: prints {} and exits 0 on error.

function failOpen(error) {
  if (error) {
    try { process.stderr.write(`[AGY PRE TOOL USE HOOK ERROR] ${error.message}\n`); } catch {}
  }
  process.stdout.write('{}\n');
}

const path = require('path');
const PLUGIN_ROOT = path.join(__dirname, '..', '..', '..');
// agy skills: this plugin's skills/ folder (D214).
const agyWorkGate = () => ({
  ...require('../../core/work-gate').skillFolders([path.join(PLUGIN_ROOT, 'skills')]),
  hotfixRef: 'Write a hotfix first (read the hotfix skill and follow it)',
});

const CHECKS = [
  {
    name: 'path-guard',
    run: (payload, projectDir) => {
      const result = require('../../core/path-policy').evaluatePathPolicy(payload, projectDir);
      return result ? { reason: result.reason, context: result.advisory, log: result.diagnostic } : null;
    },
  },
  {
    // D234: a shell call is checked too (a command that writes a workflow document is refused).
    name: 'docs-guard',
    accepts: payload => { const shape = require('../../core/tool-shape'); return shape.isFileWrite(payload) || shape.isShellCall(payload); },
    run: (payload, projectDir) => require('../../docs-guard').evaluateDocsGuard(payload, projectDir),
  },
  {
    // D216: ticket status checks on all hosts (done/verified records, numbered criteria).
    name: 'log-guard',
    accepts: payload => require('../../core/tool-shape').isFileWrite(payload),
    run: (payload, projectDir) => require('../../log-guard').evaluateLogGuard(payload, projectDir),
  },
  {
    // D214: a project file edit needs an active ticket or hotfix and its skills read.
    name: 'work-gate',
    accepts: payload => { const shape = require('../../core/tool-shape'); return shape.isFileWrite(payload) || shape.isShellCall(payload); },
    run: (payload, projectDir) => require('../../core/work-gate').evaluateWorkGate(payload, projectDir, agyWorkGate()),
  },
  {
    // D246: a command that hands work on carries the user's original messages. After the guards: a
    // refused command changes no brief.
    name: 'handoff-brief',
    accepts: payload => require('../../core/tool-shape').isShellCall(payload),
    when: collected => !collected.reasons.length,
    run: (payload, projectDir) => require('../../core/handoff-brief').handoffBrief(payload, projectDir),
  },
];

function recordSent(projectDir, collected, channel, payload) {
  try {
    require('../../core/guard-fires').recordFires(projectDir, {
      host: 'agy',
      event: 'PreToolUse',
      fired: collected.fired.filter(item => item.channel === channel),
      payload,
    });
  } catch {}
}

async function main() {
  const { readStdin } = require('../../transcript-utils');
  const { runChecks } = require('../../core/dispatch');
  const { emptyOutput, normalizePreToolUse, preToolDenyOutput } = require('./hook-contract');

  const payload = await readStdin(500, { host: 'agy' });
  const normalized = normalizePreToolUse(payload);
  if (!normalized) {
    process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
    return;
  }

  const collected = await runChecks(CHECKS, normalized.hookData, normalized.projectDir);
  if (collected.logs.length) process.stderr.write(collected.logs.join('\n') + '\n');
  if (collected.reasons.length) {
    process.stdout.write(JSON.stringify(preToolDenyOutput(collected.reasons.join('\n\n'))) + '\n');
    recordSent(normalized.projectDir, collected, 'reason', normalized.hookData);
    return;
  }

  process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
  // agy PreToolUse stdout has no context field; queue context advisories so PreInvocation delivers them to the model and records the fire then.
  const contextItems = (collected.fired || []).filter(item => item.channel === 'context' && item.guard && item.text);
  if (contextItems.length && normalized.hookData.session_id) {
    try {
      require('../../core/notice-queue').push(
        normalized.projectDir,
        normalized.hookData.session_id,
        'agy-pretool-advisory',
        contextItems.map(item => ({ guard: item.guard, text: item.text })),
        // About a read, it waits only where the storage folder exists (D238).
        { create: require('../../core/tool-shape').isFileWrite(normalized.hookData) },
      );
    } catch {}
  }
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { CHECKS, main };
