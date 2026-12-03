'use strict';
// D151_T002 / D198_T002: the reminder names the checks pending since their last pass and
// asks to run them once when the batch is done (this commit or a later one).
// When a commit is about to run and checks of a routine check run have not passed
// on the files in the working tree (they changed since those checks last passed; a check
// run every time, or one covered by another, counts by the pass the runner recorded —
// D155 P3), one line says so. It never blocks — commits are not gated (D143) — it is
// shown once for the same project content, and it is silent when nothing is pending (a
// change no check reads, no manifest) and on any failure.
//
// D189_T002: the line names the project's own changed-files command (manifest
// tools.changed) when it declares one, else the runner's --changed. When the pending
// checks are a wide selection by the runner's own rule (wide-selection.js, the manifest's
// wideSelectionShare and wideSelectionMinChecks), that run is asked about first (the rule
// "ask before any run that would check everything"), so the line asks for the user's word
// or the runner's --explain instead of the run.

const path = require('path');
const { STORAGE_ROOT, MEMORY_DIR } = require('../constants');
const { readJsonOrDefault, writeJson } = require('../utils');
const { shellCommand } = require('./tool-shape');
const { isGitCommit } = require('./command-observation');
const projectState = require('./project-state');

const NAMES_SHOWN = 5;
const SHOWN_FILE = 'commit-reminder.json';

// The project's declared changed-files command, or the runner's --changed.
function changedCommand(manifest, launcher) {
  const declared = manifest && manifest.tools && manifest.tools.changed;
  return typeof declared === 'string' && declared.trim() ? declared.trim() : `node ${launcher} --changed`;
}

// PreToolUse of a shell call: the reminder line, or null.
function commitReminder(payload, projectDir) {
  try {
    const command = shellCommand(payload);
    if (!command || !projectDir || !isGitCommit(command)) return null;
    // null: the runner modules could not be loaded (named once by project-state).
    const state = projectState.projectState(projectDir);
    if (!state) return null;
    const summary = projectState.pendingSummary(projectDir, projectState.viewFor(payload, projectDir));
    const pending = summary && summary.pending;
    if (!Array.isArray(pending) || pending.length === 0) return null;
    const identity = projectState.contentIdentity(projectDir);
    const file = path.join(projectDir, STORAGE_ROOT, MEMORY_DIR, SHOWN_FILE);
    const shown = readJsonOrDefault(file, {}) || {};
    if (projectState.sameIdentity(shown.identity, identity)) return null;
    writeJson(file, { identity, at: new Date().toISOString() });
    const names = pending.slice(0, NAMES_SHOWN).join(', ') + (pending.length > NAMES_SHOWN ? `, and ${pending.length - NAMES_SHOWN} more` : '');
    const launcher = path.relative(state.root, state.layout.launcherFile).replace(/\\/g, '/');
    if (summary.wide || summary.most) {
      return `[CRABSHELL] ${pending.length} of ${summary.total} checks are pending: ${names}. --changed would run all of them, a wide selection; `
        + `ask the user before running it, or read node ${launcher} --changed --explain first.`;
    }
    return `[CRABSHELL] Files changed since these checks last passed: ${names}. If this commit ends the batch, run ${changedCommand(state.manifest, launcher)} once; otherwise commit and run it when the batch is done.`;
  } catch (_) {
    return null;
  }
}

module.exports = { commitReminder };
