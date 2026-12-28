'use strict';

// Codex PostToolUse: the recorders (D214). Each runs inside core/dispatch's try/catch, so a
// broken one never stops the others. Nothing is written to stdout.

const { readStdin } = require('../../transcript-utils');
const { runChecks } = require('../../core/dispatch');
const { isFileWrite, isShellCall, isToolFailure, shellCommand, writtenPaths } = require('../../core/tool-shape');

// D222_T004: what one successful call changed. Files a shell command writes are read from its
// grammar (core/shell-writes) and kept only when they exist after the call, so a misread word
// is not recorded as a change. A Crabshell document write (apply_patch on .crabshell/*.md or
// a codex-docs.js command) refreshes the task progress index when the project has one.
function recordProgressChange(payload, projectDir) {
  if (isToolFailure(payload.tool_response)) return null;
  const fs = require('fs');
  const path = require('path');
  const { getStorageRoot } = require('../../utils');
  const progressContext = require('../../core/progress-context');
  const baseDir = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : projectDir;
  const write = isFileWrite(payload);
  const command = write ? '' : shellCommand(payload) || '';
  const named = write ? writtenPaths(payload) : require('../../core/path-policy').shellCallFiles(payload, projectDir);
  // A call whose response carries no failure mark may still have failed (a rejected patch is
  // plain text): a written path counts when the file is there, a deleted one when it is gone.
  const patchText = write && payload.tool_input && typeof payload.tool_input.command === 'string' ? payload.tool_input.command : '';
  const deleted = file => patchText.split(/\r?\n/).some(line => line.trim() === `*** Delete File: ${file}`);
  const paths = named.filter(file => {
    try { return fs.existsSync(path.resolve(baseDir, file)) !== deleted(file); } catch { return false; }
  });
  progressContext.noteObserved(projectDir, payload.session_id, paths, { baseDir });
  const storage = getStorageRoot(projectDir);
  const documentWrite = /codex-docs\.js/.test(command) || paths.some(file => {
    const rel = path.relative(storage, path.resolve(baseDir, file));
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.endsWith('.md');
  });
  if (documentWrite) progressContext.refreshAfterSave(projectDir, { build: false });
  return null;
}

const CHECKS = [
  {
    // A project with no rules in its instruction file gets them when its first file changes.
    name: 'rules-file',
    accepts: payload => isShellCall(payload) || isFileWrite(payload),
    run: (payload, projectDir) => { require('../../core/rules-text').addMissingRules(payload, projectDir, 'codex'); return null; },
  },
  // A document written with apply_patch counts as this session's work document.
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
      const failed = isToolFailure(payload.tool_response);
      for (const { name, file } of require('../../core/work-gate').skillsReadIn(shellCommand(payload))) {
        require('../../core/skill-flag').noteSkillName(projectDir, payload.session_id, name, null, failed ? null : file);
      }
      return null;
    },
  },
  {
    // D222_T004: a successful project change is kept for this session; the allowed Stop stores it.
    name: 'progress-observed',
    accepts: payload => isFileWrite(payload) || isShellCall(payload),
    run: recordProgressChange,
  },
];

async function main() {
  const payload = await readStdin(2000, { host: 'codex' });
  if (!payload || Object.keys(payload).length === 0) return;
  try {
    const { normalizePreToolUse } = require('./hook-contract');
    const projectDir = (normalizePreToolUse({ ...payload, hook_event_name: 'PreToolUse' }) || {}).projectDir;
    if (projectDir) await runChecks(CHECKS, payload, projectDir);
  } catch (error) {
    process.stderr.write(`[CODEX POST TOOL RECORD ERROR] ${error.message}\n`);
  }
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`[CODEX POST TOOL HOOK ERROR] ${error.message}\n`);
  });
}

module.exports = { main, CHECKS };
