'use strict';
// The logbook entries this session's conversation already holds, by heading: those its start or
// compaction carried, those a prompt brought, and the summaries of this conversation alone. The
// prompt hook leaves only these out of its search (D241). It used to take the logbook's current
// tail for them, which hid entries another session had added since.
const fs = require('fs');
const { writeJson } = require('../utils');
const { readSessionState, writeSessionState, sessionKey, keyedStateFile } = require('./session-state');

const LOGBOOK_SEEN_STATE = 'injected-snippets';

const headingsOf = stored => (stored && Array.isArray(stored.headings) ? stored.headings : [])
  .filter(item => typeof item === 'string' && item);
const record = headings => ({ headings: [...new Set(headings)] });

// null without a session id: nothing can be recorded then.
function readLogbookSeen(projectDir, sessionId) {
  if (!sessionKey(sessionId)) return null;
  try { return new Set(headingsOf(readSessionState(projectDir, sessionId, LOGBOOK_SEEN_STATE))); } catch { return new Set(); }
}

function addLogbookSeen(projectDir, sessionId, headings) {
  if (!sessionKey(sessionId) || !headings.length) return;
  try { writeSessionState(projectDir, sessionId, LOGBOOK_SEEN_STATE, record([...readLogbookSeen(projectDir, sessionId), ...headings])); } catch { /* fail-open */ }
}

// A start or a compaction begins the conversation again with what it carries.
function resetLogbookSeen(projectDir, sessionId, headings) {
  if (!sessionKey(sessionId)) return;
  try { writeSessionState(projectDir, sessionId, LOGBOOK_SEEN_STATE, record(headings)); } catch { /* fail-open */ }
}

// An automatic save knows its sessions by key only (core/session-delta). keys: the sessions whose
// conversations the entry summarizes; with more than one, each of them still lacks the others' part.
function noteSummarized(projectDir, keys, heading) {
  if (keys.length !== 1) return;
  try {
    const file = keyedStateFile(projectDir, keys[0], LOGBOOK_SEEN_STATE);
    if (!file || !fs.existsSync(file)) return;
    writeJson(file, record([...headingsOf(JSON.parse(fs.readFileSync(file, 'utf8'))), heading]));
  } catch { /* fail-open */ }
}

module.exports = { LOGBOOK_SEEN_STATE, readLogbookSeen, addLogbookSeen, resetLogbookSeen, noteSummarized };
