'use strict';

// scripts/session-rules.js — Claude SessionStart, one command per piece (hooks.json: --part=1, --part=2).
// Sends the working rules while the project's instruction file holds none (core/rules-text.js
// claudeSessionRules). Claude Code passes a hook's additionalContext whole only up to 10,000
// characters, each command counted by itself (https://code.claude.com/docs/en/hooks), and
// load-memory.js uses that up, so the rules come in pieces of their own. Reads only; writes no file.

if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

function main(argv = process.argv.slice(2)) {
  const { getProjectDir } = require('./utils');
  const { claudeSessionRules } = require('./core/rules-text');
  const part = Number((argv.find(arg => arg.startsWith('--part=')) || '').slice('--part='.length));
  const text = claudeSessionRules(getProjectDir())[part - 1];
  if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }) + '\n');
}

if (require.main === module) {
  try { main(); } catch (error) { process.stderr.write(`[CRABSHELL SESSION RULES ERROR] ${error.message}\n`); }
}

module.exports = { main };
