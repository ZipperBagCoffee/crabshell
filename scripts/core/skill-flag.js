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
// it (D214_T005). Never throws.
function noteSkillName(projectDir, sessionId, rawName, agentId) {
  try {
    const name = typeof rawName === 'string' ? rawName.trim().replace(/^\//, '').split(':').pop() : '';
    if (!name || !sessionKey(sessionId)) return null;
    const state = stateName(agentId);
    const record = readSessionState(projectDir, sessionId, state) || {};
    const skills = names(record.skills);
    if (skills.includes(name)) return name;
    return writeSessionState(projectDir, sessionId, state, { ...record, skills: [...skills, name], updatedAt: new Date().toISOString() }) ? name : null;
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
  return writeSessionState(projectDir, sessionId, LOADED_STATE_NAME, {
    skills: [], beforeCompact, updatedAt: new Date().toISOString(),
  });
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
  clearLoadedSkills,
};
