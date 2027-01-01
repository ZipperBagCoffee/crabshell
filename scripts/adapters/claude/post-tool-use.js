'use strict';

// Claude PostToolUse (every tool): all observers in this one
// process instead of one process per script, routed by the call's shape
// (core/tool-shape), not by the tool's name.
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const fs = require('fs');
const path = require('path');
const { readStdin } = require('../../transcript-utils');
const { emit } = require('./dispatch');
const { runChecks } = require('../../core/dispatch');
const { isFileWrite, isShellCall, isToolFailure, shellCommand } = require('../../core/tool-shape');

const shellOrWrite = payload => isShellCall(payload) || isFileWrite(payload);

const POST_CHECKS = [
  {
    // Tool-call counter: periodic L1 refresh and memory delta extraction.
    name: 'counter',
    run: async payload => {
      const notices = await require('../../counter').check(payload);
      return notices && notices.length ? { log: notices.join('\n') } : null;
    },
  },
  {
    // A project with no rules in its instruction file gets them when its first file changes.
    name: 'rules-file',
    accepts: shellOrWrite,
    run: (payload, projectDir) => { require('../../core/rules-text').addMissingRules(payload, projectDir, 'claude'); return null; },
  },
  { name: 'doc-watchdog', accepts: isFileWrite, run: (payload, projectDir) => { require('../../doc-watchdog').recordEdit(payload, projectDir); return null; } },
  {
    name: 'doc-watchdog-command',
    accepts: isShellCall,
    run: (payload, projectDir) => {
      const { documentCommand, documentPathsIn } = require('../../core/doc-types');
      const command = documentCommand(payload);
      if (!command?.stdout) return null;
      for (const doc of documentPathsIn(command.stdout)) require('../../doc-watchdog').recordDocWrite(payload, projectDir, doc.path);
      return null;
    },
  },
  {
    // D222_T007: a Crabshell document written by this call refreshes the task progress index,
    // so the next prompt's lookup is complete; it was refreshed only at a memory save, and one
    // edited document turned every task lookup off until then. Codex does the same in its
    // own PostToolUse (adapters/codex/post-tool-use.js).
    name: 'progress-refresh',
    accepts: shellOrWrite,
    run: (payload, projectDir) => { require('../../core/held-work').refreshAfterDocWrite(payload, projectDir); return null; },
  },
  {
    // D193: lines added to a rule file, Claude's auto memory or a document's [Project] lines
    // are read as rules later; one notice per file and prompt on where they must come from.
    name: 'rule-source-notice',
    accepts: isFileWrite,
    run: (payload, projectDir) => {
      const notice = require('../../rule-source-notice').ruleSourceNotice(payload, projectDir);
      return notice ? { context: notice } : null;
    },
  },
  {
    // D215: an edit that fixes one case is queued; PostToolBatch shows it once per prompt.
    name: 'special-case-record',
    accepts: isFileWrite,
    run: (payload, projectDir) => { require('../../core/special-case-notice').record(payload, projectDir); return null; },
  },
  {
    // D217: a new git worktree, or a discussion whose tickets all ended, is queued; PostToolBatch shows it.
    name: 'worktree-record',
    accepts: payload => isShellCall(payload) || isFileWrite(payload) || payload.tool_name === 'Agent' || payload.tool_name === 'Task',
    run: (payload, projectDir) => { require('../../core/worktree-notice').record(payload, projectDir); return null; },
  },
  {
    // Note loaded skills for this session (memory notices, work gate). A subagent may
    // have no Skill tool, so its read of a skill's SKILL.md opens the skill for it (D214_T005).
    name: 'skills-loaded-record',
    // Claude Code does not put back a skill the main agent only read as a file (D248) or printed in a shell (D253).
    accepts: payload => payload.tool_name === 'Skill' || isShellCall(payload) || ((Boolean(payload.agent_id) || payload.tool_name === 'Read')
      && /SKILL\.md$/i.test(String((payload.tool_input || {}).file_path || ''))),
    run: (payload, projectDir) => {
      const flag = require('../../core/skill-flag');
      if (payload.tool_name === 'Skill') flag.noteSkillLoaded(projectDir, payload);
      else if (isShellCall(payload)) {
        if (isToolFailure(payload.tool_response)) return null;
        for (const { name, file, written } of require('../../core/work-gate').skillsPrintedBy(shellCommand(payload))) {
          // A relative path counts when it exists from the folder the command started in.
          const from = file || path.resolve(payload.cwd || projectDir, written);
          const place = file || (fs.existsSync(from) ? from : null);
          flag.noteSkillName(projectDir, payload.session_id, name, payload.agent_id, place, { onlyRead: !payload.agent_id });
        }
      } else {
        const file = payload.tool_input.file_path;
        const name = require('../../core/work-gate').skillReadIn(file);
        if (name) flag.noteSkillName(projectDir, payload.session_id, name, payload.agent_id, file, { onlyRead: !payload.agent_id });
      }
      return null;
    },
  },
  {
    // Reading another project's .crabshell is allowed; the model is told after the read.
    // A read = a call with a path that is neither a shell call nor a write (a shell
    // read was already advised before it ran).
    name: 'path-advisory',
    accepts: payload => !shellOrWrite(payload),
    run: (payload, projectDir) => {
      const result = require('../../core/path-policy').evaluatePathPolicy(payload, projectDir);
      return result && result.advisory ? { context: result.advisory, log: result.diagnostic } : null;
    },
  },
  {
    // D188_T005: after a successful git commit, where it adds the home folder path, as
    // file:line, so the commit can be amended before a push. A notice; it never blocks.
    name: 'home-path-notice',
    accepts: isShellCall,
    run: (payload, projectDir) => {
      const notice = require('../../home-path-notice').homePathNotice(payload, projectDir);
      return notice ? { context: notice } : null;
    },
  },
];

async function main() {
  const payload = await readStdin(2000);
  if (!payload || !payload.tool_name) return;
  const projectDir = require('../../utils').getProjectDir();
  const collected = await runChecks(POST_CHECKS, payload, projectDir);
  emit('PostToolUse', collected, { payload, projectDir });
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CRABSHELL POST-TOOL-USE ERROR] ${error.message}\n`);
  });
}

module.exports = { POST_CHECKS, main };
