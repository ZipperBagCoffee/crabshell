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
  { name: 'regressing-guard', accepts: isFileWrite, run: (payload, projectDir) => require('../../regressing-guard').evaluateRegressingGuard(payload, projectDir) },
  { name: 'docs-guard', accepts: isFileWrite, run: (payload, projectDir) => require('../../docs-guard').evaluateDocsGuard(payload, projectDir) },
  {
    // D193: a new [User] line in a Crabshell document holds only the user's quoted words,
    // found in this session's transcript or a cited source. Its own check, so it can be
    // switched off and measured alone.
    name: 'user-quote-guard',
    accepts: isFileWrite,
    run: (payload, projectDir) => require('../../core/user-quote').userQuoteDecision(payload, projectDir),
  },
  { name: 'log-guard', accepts: isFileWrite, run: (payload, projectDir) => require('../../log-guard').evaluateLogGuard(payload, projectDir) },
  { name: 'doc-watchdog', accepts: isFileWrite, run: (payload, projectDir) => require('../../doc-watchdog').gateEdit(payload, projectDir) },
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
