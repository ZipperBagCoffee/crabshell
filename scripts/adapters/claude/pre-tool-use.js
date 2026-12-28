'use strict';

// Claude PreToolUse for every tool: every guard in this one process (hooks.json starts
// one process instead of one per guard). Each guard is routed by the call's shape — a
// shell call or a file write (core/tool-shape) — whatever the tool is named; a call that
// is neither loads no guard module.
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const { readStdin } = require('../../transcript-utils');
const { emit } = require('./dispatch');
const { runChecks } = require('../../core/dispatch');
const { isFileWrite, isShellCall } = require('../../core/tool-shape');

const shellOrWrite = payload => isShellCall(payload) || isFileWrite(payload);

const CHECKS = [
  {
    name: 'path-guard',
    accepts: shellOrWrite,
    run: (payload, projectDir) => {
      const result = require('../../core/path-policy').evaluatePathPolicy(payload, projectDir);
      return result && { reason: result.reason, context: result.advisory, log: result.diagnostic };
    },
  },
  {
    // The user's rule forbids these two tools by name, so the name is the policy here.
    name: 'web-guard',
    tools: ['WebFetch', 'WebSearch'],
    run: (payload, projectDir) => {
      const result = require('../../web-guard').evaluateWebGuard(payload, projectDir);
      return result && { reason: result.block, context: result.warn };
    },
  },
  // D234: a shell call is checked too (a command that writes a workflow document is refused).
  { name: 'docs-guard', accepts: shellOrWrite, run: (payload, projectDir) => require('../../docs-guard').evaluateDocsGuard(payload, projectDir) },
  { name: 'log-guard', accepts: isFileWrite, run: (payload, projectDir) => require('../../log-guard').evaluateLogGuard(payload, projectDir) },
  // D214 / D229: a project file edit needs an active ticket or hotfix and its skills open
  // (subagents stay inside planned file scope without repeating skill-reopen loops).
  { name: 'work-gate', accepts: shellOrWrite, run: (payload, projectDir) => require('../../core/work-gate').evaluateWorkGate(payload, projectDir) },
  {
    // D246: a command that hands work on carries the user's original messages. After the guards: a
    // refused command changes no brief.
    name: 'handoff-brief',
    accepts: isShellCall,
    when: collected => !collected.reasons.length,
    run: (payload, projectDir) => require('../../core/handoff-brief').handoffBrief(payload, projectDir),
  },
];

async function main() {
  const payload = await readStdin();
  if (!payload || !payload.tool_name) return;
  const projectDir = require('../../utils').getProjectDir();
  emit('PreToolUse', await runChecks(CHECKS, payload, projectDir), { payload, projectDir });
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CRABSHELL PRE-TOOL-USE ERROR] ${error.message}\n`);
  });
}

module.exports = { CHECKS, main };
