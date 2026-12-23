'use strict';
// D215: notices a hook shows at most once per prompt for each key. The caller picks the key:
// rule-source-notice keys by file (one notice per file and prompt), special-case-notice by
// the notice itself (one line per prompt). Kept in session state under the caller's name;
// with no session id nothing is kept, so every call reads as not yet shown.

const { readSessionState, writeSessionState } = require('./session-state');

// The keys already shown in this prompt (a Set).
function shownKeys(projectDir, session, stateName, prompt) {
  if (!session) return new Set();
  try {
    const saved = readSessionState(projectDir, session, stateName, null);
    // "files" is the field rule-source-notice wrote before this module.
    const keys = saved && saved.promptId === prompt ? (Array.isArray(saved.keys) ? saved.keys : saved.files) : null;
    return new Set(Array.isArray(keys) ? keys : []);
  } catch {
    return new Set();
  }
}

// Save the keys shown in this prompt. False when nothing was saved (then the next call in this
// prompt shows the notice again).
function saveShownKeys(projectDir, session, stateName, prompt, keys) {
  if (!session) return false;
  try {
    return writeSessionState(projectDir, session, stateName, { promptId: prompt, keys: [...keys], updatedAt: new Date().toISOString() }, { create: true });
  } catch {
    return false;
  }
}

module.exports = { saveShownKeys, shownKeys };
