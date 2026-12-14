'use strict';

// Claude UserPromptExpansion (D186, D229): a /command the user typed, before it reaches the model.
// Records the typed skill in skills-loaded so the work gate counts it as open; prints nothing.
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const { readStdin } = require('../../transcript-utils');
const { emit } = require('./dispatch');
const { runChecks } = require('../../core/dispatch');

const CHECKS = [
  {
    // D214: a skill the user typed is open for the work gate too.
    name: 'skills-loaded-expansion',
    run: (payload, projectDir) => {
      if (payload && payload.expansion_type === 'slash_command' && !payload.agent_id) {
        require('../../core/skill-flag').noteSkillName(projectDir, payload.session_id, payload.command_name);
      }
      return null;
    },
  },
];

async function main() {
  const payload = await readStdin(2000);
  if (!payload || payload.hook_event_name !== 'UserPromptExpansion') return;
  const projectDir = require('../../utils').getProjectDir();
  emit('UserPromptExpansion', await runChecks(CHECKS, payload, projectDir), { payload, projectDir });
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CRABSHELL USERPROMPTEXPANSION ERROR] ${error.message}\n`);
  });
}

module.exports = { CHECKS, main };
