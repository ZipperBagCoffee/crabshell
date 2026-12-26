'use strict';

// Agy PostToolUse adapter: tracks agy skill reads (read_file on skills/*/SKILL.md),
// records document changes and advances the shared tool-call counter.
// Fail-open: prints {} and exits 0 on error.

const SKILL_READ_PATTERN = /(?:^|[\\/])(?:codex-)?skills[\\/]([^\\/]+)[\\/]SKILL\.md$/i;
function failOpen(error) {
  if (error) {
    try { process.stderr.write(`[AGY POST TOOL USE HOOK ERROR] ${error.message}\n`); } catch {}
  }
  process.stdout.write('{}\n');
}

function detectReadSkill(hookData) {
  const name = hookData && hookData.tool_name;
  if (name !== 'read_file' && name !== 'view_file') return null;
  const filePath = hookData.tool_input && (hookData.tool_input.file_path || hookData.tool_input.path);
  if (typeof filePath !== 'string' || !filePath) return null;
  const match = SKILL_READ_PATTERN.exec(filePath);
  return match ? match[1] : null;
}

async function main() {
  const { readStdin } = require('../../transcript-utils');
  const { normalizePostToolUse, emptyOutput } = require('./hook-contract');

  const payload = await readStdin(2000, { host: 'agy' });
  const normalized = normalizePostToolUse(payload);
  if (!normalized) {
    process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
    return;
  }

  const { projectDir, hookData } = normalized;
  // Scope shared modules that read getProjectDir() to this workspace.
  process.env.CLAUDE_PROJECT_DIR = projectDir;
  process.env.PROJECT_DIR = projectDir;

  // In agy, reading a skill's SKILL.md is how a skill is activated.
  try {
    const skillName = detectReadSkill(hookData);
    // D214: a skill read counts as open for the work gate.
    if (skillName) require('../../core/skill-flag').noteSkillName(projectDir, hookData.session_id, skillName);
  } catch (error) {
    process.stderr.write(`[AGY SKILL TRACK ERROR] ${error.message}\n`);
  }

  // D214: a ticket or hotfix written in this session becomes its work document.
  try {
    const { isFileWrite, isShellCall } = require('../../core/tool-shape');
    if (isFileWrite(hookData)) require('../../doc-watchdog').recordEdit(hookData, projectDir);
    if (isShellCall(hookData)) {
      const { documentCommand, documentPathsIn } = require('../../core/doc-types');
      const command = documentCommand(hookData);
      if (command) {
        const added = require('./hook-contract').documentSnapshot(projectDir, hookData, command, false);
        const paths = command.stdout ? documentPathsIn(command.stdout).map(doc => doc.path) : added;
        for (const file of paths) require('../../doc-watchdog').recordDocWrite(hookData, projectDir, file);
        // D222_T007: a document command (with or without printed paths) refreshes the index.
        if (paths.length) require('../../core/progress-context').refreshAfterSave(projectDir, { build: false });
      }
    }
  } catch (error) {
    process.stderr.write(`[AGY DOC RECORD ERROR] ${error.message}\n`);
  }

  // D222_T007: a document write refreshes the task progress index (agy refreshed only at Stop).
  if (require('../../core/tool-shape').isFileWrite(hookData)) require('../../core/held-work').refreshAfterDocWrite(hookData, projectDir);

  // D215: an edit that fixes one case is queued; the next PreInvocation shows it.
  try {
    if (require('../../core/tool-shape').isFileWrite(hookData)) require('../../core/special-case-notice').record(hookData, projectDir);
  } catch (error) {
    process.stderr.write(`[AGY SPECIAL-CASE RECORD ERROR] ${error.message}\n`);
  }

  // D217: a new git worktree, or a discussion whose tickets all ended, is queued; the next PreInvocation shows it.
  try {
    require('../../core/worktree-notice').record(hookData, projectDir);
  } catch (error) {
    process.stderr.write(`[AGY WORKTREE RECORD ERROR] ${error.message}\n`);
  }

  // A project with no rules in its instruction files gets them when its first file changes.
  try {
    require('../../core/rules-text').addMissingRules(hookData, projectDir, 'agy');
  } catch (error) {
    process.stderr.write(`[AGY RULES FILE ERROR] ${error.message}\n`);
  }

  try {
    await require('../../counter').check(hookData, { host: 'agy' });
  } catch (error) {
    process.stderr.write(`[AGY COUNTER ERROR] ${error.message}\n`);
  }

  process.stdout.write(JSON.stringify(emptyOutput()) + '\n');
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { detectReadSkill, main };
