'use strict';

// Memory notices need skills loaded since compaction. The work gate needs
// evidence of use across the session, even when Claude reattaches a skill.

const { readSessionState, writeSessionState, removeSessionState, sessionKey } = require('./session-state');

const LOADED_STATE_NAME = 'skills-loaded';

// The skill a Skill tool call invokes, without its plugin prefix
// ("crabshell:planning" -> "planning"), or null for any other call.
function skillCallName(hookData) {
  if (!hookData || hookData.tool_name !== 'Skill') return null;
  const skill = hookData.tool_input && typeof hookData.tool_input === 'object' ? hookData.tool_input.skill : null;
  if (typeof skill !== 'string') return null;
  return skill.includes(':') ? skill.split(':').pop() : skill;
}

/**
 * Note a skill opened in this session (PostToolUse of a Skill call, inner Code Mode
 * calls included). A subagent's call (agent_id) loads the skill into that subagent's
 * context, so it is noted for that subagent only (D214_T005). Without a session id
 * nothing is noted. Never throws; returns the noted name or null.
 */
function noteSkillLoaded(projectDir, hookData) {
  if (!hookData) return null;
  return noteSkillName(projectDir, hookData.session_id, skillCallName(hookData), hookData.agent_id);
}

const names = list => (Array.isArray(list) ? list : []).filter(name => typeof name === 'string' && name);
// Each subagent's skills live in their own state file, so subagents opening skills at the
// same moment never overwrite each other's or the main agent's list.
const agentState = agentId => `${LOADED_STATE_NAME}-agent-${String(agentId).replace(/[^\w-]/g, '').slice(0, 64)}`;
const stateName = agentId => (typeof agentId === 'string' && agentId ? agentState(agentId) : LOADED_STATE_NAME);
const readList = (projectDir, sessionId, name) => names((readSessionState(projectDir, sessionId, name, null) || {}).skills);

// Note one skill by name ("crabshell:x" or "/x" counts as "x"): a typed /command, or a
// host that opens skills by reading SKILL.md (D214); agentId: the subagent that opened
// it (D214_T005); file: the SKILL.md it was read from, to find it again (D248). onlyRead: the
// file is kept but the skill does not count as opened for the work gate. Never throws.
function noteSkillName(projectDir, sessionId, rawName, agentId, file, { onlyRead = false } = {}) {
  try {
    const name = typeof rawName === 'string' ? rawName.trim().replace(/^\//, '').split(':').pop() : '';
    if (!name || !sessionKey(sessionId)) return null;
    const state = stateName(agentId);
    const record = readSessionState(projectDir, sessionId, state) || {};
    const skills = names(record.skills);
    const files = record.files || {};
    const opened = onlyRead || skills.includes(name) ? skills : [...skills, name];
    if (opened === skills && (!file || files[name] === file)) return name;
    return writeSessionState(projectDir, sessionId, state, {
      ...record, skills: opened, ...(file ? { files: { ...files, [name]: file } } : {}), updatedAt: new Date().toISOString(),
    }) ? name : null;
  } catch {
    return null;
  }
}

// The skills this session's main agent opened since its last compaction, plus, with
// agentId, the ones that subagent opened; [] when none is known (no session id, no
// record, or an unreadable one).
function loadedSkills(projectDir, sessionId, agentId) {
  if (!sessionKey(sessionId)) return [];
  const main = readList(projectDir, sessionId, LOADED_STATE_NAME);
  if (!(typeof agentId === 'string' && agentId)) return main;
  return [...new Set([...main, ...readList(projectDir, sessionId, agentState(agentId))])];
}

function openedSkills(projectDir, sessionId, agentId) {
  const main = readSessionState(projectDir, sessionId, LOADED_STATE_NAME) || {};
  const opened = [...names(main.beforeCompact), ...names(main.skills)];
  if (agentId) opened.push(...readList(projectDir, sessionId, agentState(agentId)));
  return [...new Set(opened)];
}

// Claude may truncate or drop older skills. Reset only the list used by
// memory notices, leaving subagents' independent records untouched.
function compactLoadedSkills(projectDir, sessionId) {
  const beforeCompact = openedSkills(projectDir, sessionId);
  if (!beforeCompact.length) return;
  const { files } = readSessionState(projectDir, sessionId, LOADED_STATE_NAME) || {};
  return writeSessionState(projectDir, sessionId, LOADED_STATE_NAME, {
    skills: [], beforeCompact, ...(files ? { files } : {}), updatedAt: new Date().toISOString(),
  });
}

// D248: after a compaction the model goes on from a summary. Codex keeps no text of an opened skill;
// Claude Code puts back the first 5,000 tokens of recent ones and may leave older ones out
// (https://code.claude.com/docs/en/skills). agy 1.6.2 and later lists them in its own summary.
// '' when the main agent opened none.
function reopenSkillsText(projectDir, sessionId) {
  if (!sessionKey(sessionId)) return '';
  const { files = {} } = readSessionState(projectDir, sessionId, LOADED_STATE_NAME) || {};
  const all = [...new Set([...openedSkills(projectDir, sessionId), ...Object.keys(files)])];
  if (!all.length) return '';
  const places = new Map();
  for (const name of all) {
    const file = typeof files[name] === 'string' ? files[name].replace(/\\/g, '/') : '';
    const place = file.replace(/\/[^/]+\/SKILL\.md$/i, '');
    places.set(place, [...(places.get(place) || []), name]);
  }
  return ['## Skills Opened Before the Conversation Was Shortened',
    ...[...places].map(([place, list]) => `- ${list.join(', ')}${place ? ` (${place}/<name>/SKILL.md)` : ''}`),
    'Their text may now be missing or cut. Before the step that uses one of them, open it again and work from its text, not from memory or the summary.',
  ].join('\n');
}

function clearLoadedSkills(projectDir, sessionId) {
  return removeSessionState(projectDir, sessionId, LOADED_STATE_NAME);
}

module.exports = {
  skillCallName,
  noteSkillLoaded,
  noteSkillName,
  loadedSkills,
  openedSkills,
  compactLoadedSkills,
  reopenSkillsText,
  clearLoadedSkills,
};
