'use strict';
// D217: tells the working model about git worktrees, through the notice queue (core/notice-queue).
// record() runs in PostToolUse (all hosts):
//   - after a shell or Agent call, the worktree list git keeps is compared with the one this
//     session saw before; a new worktree queues "record it on the active ticket" (the first call
//     of a session only saves the list);
//   - after a write to the ticket INDEX, a discussion whose tickets all ended since the last look
//     (core/worktree-check ENDED) queues the cleanup question, once: the ended state of every
//     discussion is kept in .crabshell/memory/worktree-ended.json.
// flush() runs before the next model call and returns one text, or null.
// No git process, nothing deleted; a subagent's call (agent_id) is left to its parent;
// CRABSHELL_GUARDS_OFF=worktree-notice turns both halves off. Never throws.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, MEMORY_DIR, TICKET_DIR } = require('../constants');
const { fileWrites, isShellCall } = require('./tool-shape');
const { readSessionState, writeSessionState } = require('./session-state');
const { readJsonOrDefault, writeJson } = require('../utils');
const { sessionId } = require('./turn-id');
const queue = require('./notice-queue');
const check = require('./worktree-check');

const GUARD = 'worktree-notice';
const QUEUE_STATE = 'worktree-queue';
const SEEN_STATE = 'worktree-seen';
const ENDED_FILE = 'worktree-ended.json';
// Calls after which a new worktree can exist: a shell command, or a Claude Agent call with isolation.
const AGENT_TOOLS = new Set(['Agent', 'Task']);

const isOff = () => { try { return require('./guards-off').isGuardOff(GUARD); } catch { return false; } };
const escapeRe = value => String(value).replace(/[.*+?^(){}$|[\]\\]/g, '\\$&');
const TICKET_INDEX = new RegExp('(^|/)' + escapeRe(STORAGE_ROOT) + '/' + escapeRe(TICKET_DIR) + '/INDEX\\.md$', 'i');

function endedFile(projectDir) { return path.join(projectDir, STORAGE_ROOT, MEMORY_DIR, ENDED_FILE); }

function writesTicketIndex(payload) {
  return fileWrites(payload).some(write => TICKET_INDEX.test(String(write.path || '').replace(/\\/g, '/')));
}

// New worktrees since this session last looked.
function newWorktrees(projectDir, session) {
  const names = check.worktreeNames(projectDir);
  const saved = readSessionState(projectDir, session, SEEN_STATE, null);
  writeSessionState(projectDir, session, SEEN_STATE, { names, updatedAt: new Date().toISOString() });
  if (!saved || !Array.isArray(saved.names)) return [];
  const before = new Set(saved.names);
  const added = new Set(names.filter(name => !before.has(name)));
  if (!added.size) return [];
  return check.linkedWorktrees(projectDir).filter(item => added.has(item.name) && item.exists);
}

function saveEnded(projectDir, state) {
  const next = {};
  for (const id of Object.keys(state)) next[id] = state[id].allEnded;
  try { fs.mkdirSync(path.dirname(endedFile(projectDir)), { recursive: true }); writeJson(endedFile(projectDir), next); } catch {}
}

// Session start: when no ended state is saved yet (a project's first session with D217), the
// current state becomes the baseline, so discussions that ended before are not asked about.
function baseline(projectDir) {
  try {
    if (isOff() || fs.existsSync(endedFile(projectDir))) return false;
    const state = check.endedState(projectDir);
    if (!Object.keys(state).length) return false;
    saveEnded(projectDir, state);
    return true;
  } catch {
    return false;
  }
}

// Discussions whose tickets all ended since the last look; the new state is saved for all.
// With no saved state the current one is only saved (see baseline).
function newlyEnded(projectDir) {
  const state = check.endedState(projectDir);
  const saved = readJsonOrDefault(endedFile(projectDir), null);
  saveEnded(projectDir, state);
  if (!saved) return [];
  return Object.keys(state).filter(id => state[id].allEnded && saved[id] !== true);
}

function record(payload, projectDir) {
  try {
    if (!payload || typeof payload !== 'object' || payload.agent_id || isOff()) return 0;
    const session = sessionId(payload);
    if (!session) return 0;
    const items = [];
    if (isShellCall(payload) || AGENT_TOOLS.has(payload.tool_name)) {
      const added = newWorktrees(projectDir, session);
      if (added.length) items.push({ kind: 'new', worktrees: added.map(({ path: where, branch }) => ({ path: where, branch })) });
    }
    if (writesTicketIndex(payload)) {
      for (const discussionId of newlyEnded(projectDir)) {
        const recorded = check.discussionWorktrees(projectDir, discussionId).filter(item => item.onDisk && item.state !== 'removed' && !item.decided);
        const unrecorded = check.unrecordedWorktrees(projectDir).map(({ path: where, branch }) => ({ path: where, branch }));
        if (recorded.length || unrecorded.length) items.push({ kind: 'ask', discussionId, recorded, unrecorded });
      }
    }
    return items.length ? queue.push(projectDir, session, QUEUE_STATE, items, { create: true }) : 0;
  } catch {
    return 0;
  }
}

// Before the next model call: the queued notices as one text, or null.
function flush(payload, projectDir) {
  try {
    if (!payload || typeof payload !== 'object' || payload.agent_id || isOff()) return null;
    const items = queue.take(projectDir, sessionId(payload), QUEUE_STATE);
    if (!items.length) return null;
    const texts = [];
    const fresh = items.filter(item => item.kind === 'new').flatMap(item => item.worktrees || []);
    if (fresh.length) texts.push(check.newWorktreeText(fresh));
    const asked = new Set();
    for (const item of items.filter(entry => entry.kind === 'ask')) {
      if (asked.has(item.discussionId)) continue;
      asked.add(item.discussionId);
      texts.push(check.askText(item.discussionId, item.recorded || [], item.unrecorded || []));
    }
    return texts.length ? texts.join('\n') : null;
  } catch {
    return null;
  }
}

module.exports = { ENDED_FILE, GUARD, QUEUE_STATE, baseline, flush, record };
