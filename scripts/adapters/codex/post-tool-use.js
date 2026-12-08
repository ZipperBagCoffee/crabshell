'use strict';

// Codex PostToolUse: the work-gate recorders (D214), then the completion controller's answer.
// Each recorder runs inside core/dispatch's try/catch, so a broken one never changes the reply.

const { readStdin } = require('../../transcript-utils');
const { runChecks } = require('../../core/dispatch');
const { isFileWrite, isShellCall, shellCommand } = require('../../core/tool-shape');

const responseText = payload => {
  const response = payload && payload.tool_response;
  if (typeof response === 'string') return response;
  try { return JSON.stringify(response || ''); } catch { return ''; }
};

const CHECKS = [
  // A document written with apply_patch counts as this session's work document.
  { name: 'doc-watchdog', accepts: isFileWrite, run: (payload, projectDir) => { require('../../doc-watchdog').recordEdit(payload, projectDir); return null; } },
  {
    // A document made by codex-docs.js (a shell command that prints its path; any document type).
    name: 'doc-watchdog-command',
    accepts: payload => isShellCall(payload) && /codex-docs\.js/.test(shellCommand(payload) || ''),
    run: (payload, projectDir) => {
      const found = require('../../core/doc-types').documentPathIn(responseText(payload));
      if (found) require('../../doc-watchdog').recordDocWrite(payload, projectDir, found.path);
      return null;
    },
  },
  {
    // D215: an apply_patch that fixes one case is queued; the next PreToolUse shows it.
    name: 'special-case-record',
    accepts: isFileWrite,
    run: (payload, projectDir) => { require('../../core/special-case-notice').record(payload, projectDir); return null; },
  },
  {
    // D217: a new git worktree, or a discussion whose tickets all ended, is queued; the next PreToolUse shows it.
    name: 'worktree-record',
    accepts: payload => isShellCall(payload) || isFileWrite(payload),
    run: (payload, projectDir) => { require('../../core/worktree-notice').record(payload, projectDir); return null; },
  },
  {
    // Codex opens a skill by reading its SKILL.md.
    name: 'skills-loaded-record',
    accepts: isShellCall,
    run: (payload, projectDir) => {
      const name = require('../../core/work-gate').skillReadIn(shellCommand(payload));
      if (name) require('../../core/skill-flag').noteSkillName(projectDir, payload.session_id, name);
      return null;
    },
  },
];

async function main(options = { host: 'codex' }) {
  const payload = await readStdin(2000, { host: 'codex' });
  if (!payload || Object.keys(payload).length === 0) return;
  try {
    const { normalizePreToolUse } = require('./hook-contract');
    const projectDir = (normalizePreToolUse({ ...payload, hook_event_name: 'PreToolUse' }) || {}).projectDir;
    if (projectDir) await runChecks(CHECKS, payload, projectDir);
  } catch (error) {
    process.stderr.write(`[CODEX POST TOOL RECORD ERROR] ${error.message}\n`);
  }
  require('../../completion-controller').respond(payload, options);
}

if (require.main === module) {
  main({ host: 'codex' }).catch(error => {
    process.stderr.write(`[CODEX POST TOOL HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { main, CHECKS };
