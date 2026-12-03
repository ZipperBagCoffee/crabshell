'use strict';

// Agy PreInvocation adapter: injects Crabshell turn contract and prompt-aware
// context on the first model call of a turn (invocationNum === 0) using the shared
// inject-rules module. Later model calls in the same tool loop emit {}.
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
  if (!normalized || normalized.invocationNum > 0) {
    process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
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

  const output = injected ? injectSystemMessageOutput(injected) : emptyOutput();
  process.stdout.write(JSON.stringify(output) + '\n');
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { main };
