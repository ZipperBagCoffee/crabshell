'use strict';
// A per-session queue of notice items (D215, D217): PostToolUse pushes, the hook before the next
// model call takes them (Claude PostToolBatch, Codex PreToolUse, agy PreInvocation), because
// Codex's and agy's PostToolUse cannot reach the model. Never throws.

const { readSessionState, writeSessionState, removeSessionState } = require('./session-state');

const DEFAULT_MAX = 20;

// Adds items at the end, keeping the newest max. Returns how many are queued. create: the items are
// about work, so the project's storage folder may be made for them (core/session-state).
function push(projectDir, session, name, items, { max = DEFAULT_MAX, create = false } = {}) {
  try {
    if (!session || !Array.isArray(items) || !items.length) return 0;
    const saved = readSessionState(projectDir, session, name, null);
    const queued = saved && Array.isArray(saved.items) ? saved.items : [];
    const next = [...queued, ...items].slice(-max);
    return writeSessionState(projectDir, session, name, { items: next, updatedAt: new Date().toISOString() }, { create }) ? next.length : 0;
  } catch {
    return 0;
  }
}

// The queued items, emptying the queue ([] when none).
function take(projectDir, session, name) {
  try {
    if (!session) return [];
    const saved = readSessionState(projectDir, session, name, null);
    const items = saved && Array.isArray(saved.items) ? saved.items : [];
    if (items.length) removeSessionState(projectDir, session, name);
    return items;
  } catch {
    return [];
  }
}

module.exports = { DEFAULT_MAX, push, take };
