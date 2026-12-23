'use strict';
const path = require('path');
const { readStdin, normalizePath } = require('./transcript-utils');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir } = require('./utils');
const { docDirsPattern } = require('./core/doc-types');
const { writtenPaths } = require('./core/tool-shape');
const { readSessionState, writeSessionState } = require('./core/session-state');
const { sessionId } = require('./core/turn-id');
const { STORAGE_ROOT, DOC_WATCHDOG_FILE } = require('./constants');

const DOC_PATTERN = new RegExp(`^${docDirsPattern(type => type.workflow)}\\/[^/]+\\.md$`, 'i');
// The work gate uses this session's edits and document writes only.
const STATE_NAME = path.basename(DOC_WATCHDOG_FILE, '.json');

function emptyState() {
  return { editsSinceDocUpdate: 0, lastDocUpdateAt: null, lastCodeEditAt: null, lastCodeEditFile: null, docsWritten: {} };
}

function readState(projectDir, payload) {
  const session = sessionId(payload || {});
  if (!session) return emptyState();
  return { ...emptyState(), ...(readSessionState(projectDir, session, STATE_NAME, null) || {}) };
}

function writeState(projectDir, payload, state) {
  const session = sessionId(payload || {});
  if (session) writeSessionState(projectDir, session, STATE_NAME, state, { create: true });
}

// Path relative to the project, or null for a file outside it (scratch copies,
// other projects): those edits say nothing about this project's documents.
function projectRelative(projectDir, filePath) {
  const relative = path.relative(projectDir, path.resolve(projectDir, filePath));
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
  return normalizePath(relative);
}

// A project file: inside the project, outside .git/ and .crabshell/.
function isCodeFile(projectDir, filePath) {
  const relative = projectRelative(projectDir, filePath);
  if (relative === null) return false;
  const first = relative.split('/')[0];
  const lower = process.platform === 'win32' ? first.toLowerCase() : first;
  return lower !== '.git' && lower !== STORAGE_ROOT.toLowerCase();
}

// A D/P/T/I/H document of this project, excluding INDEX.md.
function isDocFile(projectDir, filePath) {
  const relative = projectRelative(projectDir, filePath);
  return relative !== null && DOC_PATTERN.test(relative) && !relative.endsWith('INDEX.md');
}

// The files a call writes, whatever the tool is named (core/tool-shape).
function editedFiles(hookData) {
  return writtenPaths(hookData).map(normalizePath).filter(Boolean);
}

// PostToolUse: count code edits since the last document update. A call counts once:
// a document it writes resets the count, otherwise a code file it writes adds one.
// D222_T008: a failed call writes nothing, and a document counts only when it exists after
// the call (a deletion is not work on it); every document the call wrote is recorded.
function recordEdit(hookData, projectDir) {
  if (hookData && hookData.agent_id) return;
  if (!sessionId(hookData || {})) return;
  if (hookData.hook_event_name === 'PostToolUseFailure' || require('./core/tool-shape').isToolFailure(hookData.tool_response)) return;
  const exists = filePath => { try { return require('fs').existsSync(path.resolve(projectDir, filePath)); } catch { return false; } };
  const filePaths = editedFiles(hookData);
  if (!filePaths.length) return;
  const state = readState(projectDir, hookData);
  const docs = filePaths.filter(filePath => isDocFile(projectDir, filePath) && exists(filePath));
  const doc = docs[docs.length - 1];
  // A call that is neither a document nor a project file changes nothing, so no state is written.
  const code = doc ? null : filePaths.find(filePath => isCodeFile(projectDir, filePath));
  if (!doc && !code) return;
  const now = new Date().toISOString();
  if (doc) {
    state.editsSinceDocUpdate = 0;
    state.lastDocUpdateAt = now;
    state.lastDocUpdateFile = doc;
    state.docsWritten = { ...(state.docsWritten || {}), ...Object.fromEntries(docs.map(file => [projectRelative(projectDir, file), now])) };
    const heldDocs = docs.map(file => projectRelative(projectDir, file)).filter(relative => require('./core/held-work').heldIdOf(relative));
    if (heldDocs.length) noteHeld(projectDir, hookData, heldDocs[heldDocs.length - 1]);
  } else if (code) {
    state.editsSinceDocUpdate = (state.editsSinceDocUpdate || 0) + 1;
    state.lastCodeEditAt = now;
    state.lastCodeEditFile = code;
  }
  writeState(projectDir, hookData, state);
}

// A document written by a command, not a file-write tool (Codex runs codex-docs.js, which
// prints the new document's path): recorded the same way as a written document (D214).
function recordDocWrite(hookData, projectDir, filePath) {
  if (!hookData || hookData.agent_id || !sessionId(hookData)) return;
  const absolute = path.resolve(projectDir, filePath);
  if (!isDocFile(projectDir, absolute)) return;
  const state = readState(projectDir, hookData);
  const now = new Date().toISOString();
  state.editsSinceDocUpdate = 0;
  state.lastDocUpdateAt = now;
  state.lastDocUpdateFile = normalizePath(absolute);
  state.docsWritten = { ...(state.docsWritten || {}), [projectRelative(projectDir, absolute)]: now };
  writeState(projectDir, hookData, state);
  noteHeld(projectDir, hookData, projectRelative(projectDir, absolute));
}

// D222_T008: a discussion or ticket the main agent wrote is the work this session holds
// (core/held-work). Fail-soft: the edit record above is already written.
function noteHeld(projectDir, hookData, relative) {
  try { require('./core/held-work').noteDocWrite(projectDir, sessionId(hookData), relative); } catch {}
}

async function main(mode) {
  const hookData = await readStdin();
  const projectDir = getProjectDir();
  if (mode === 'record') {
    if (hookData && hookData.tool_name) recordEdit(hookData, projectDir);
  }
  process.exit(0);
}

if (require.main === module) {
  const mode = process.argv[2];
  if (mode === 'record') main(mode).catch(() => process.exit(0));
  else process.exit(0);
}

module.exports = { recordEdit, recordDocWrite, isCodeFile, projectRelative, STATE_NAME };
