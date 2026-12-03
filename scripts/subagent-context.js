'use strict';

// Keep the background fail-open guard before imports.
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const { readStdin } = require('./transcript-utils');
const { getProjectDir } = require('./utils');
const { buildSubagentContext, createSubagentOutput } = require('./core/subagent-context');

async function main(options = {}) {
  let hookData = options.hookData || null;
  if (!hookData) {
    try { hookData = await readStdin(2000); } catch {}
  }
  const projectDir = options.projectDir || getProjectDir();
  // The payload names the agent: this plugin's own memory agents get no worker context.
  const context = buildSubagentContext(projectDir, { payload: hookData });
  if (hookData && typeof hookData === 'object' && hookData.agent_id) {
    try {
      const { isGuardOff } = require('./core/guards-off');
      if (!isGuardOff('completion-controller')) {
        require('./core/completion-control').noteSubagentStart(projectDir, hookData);
      }
    } catch (error) {
      process.stderr.write(`[CRABSHELL] SubagentStart completion state skipped: ${error.message}\n`);
    }
  }
  process.stdout.write(JSON.stringify(createSubagentOutput(context)));
  process.stderr.write(`[CRABSHELL] SubagentStart: additionalContext ${context.length} chars\n`);
  return context;
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CRABSHELL] SubagentStart error: ${error.message}\n`);
    process.stdout.write(JSON.stringify(createSubagentOutput('')));
  });
}

module.exports = { main };
