'use strict';

// Tracks skills the main agent opened in a session (cleared at compaction) so
// memory notices avoid redundant Skill calls, and identifies regressing-phase
// skill calls. No load-time side effects, so any hook can require it.

const { DOC_TYPES } = require('./doc-types');
const { readSessionState, writeSessionState, removeSessionState, sessionKey } = require('./session-state');

const LOADED_STATE_NAME = 'skills-loaded';
const REGRESSING_SKILLS = DOC_TYPES.filter(type => type.regressing).map(type => type.skill);

// The skill a Skill tool call invokes, without its plugin prefix
// ("crabshell:planning" -> "planning"), or null for any other call.
function skillCallName(hookData) {
  if (!hookData || hookData.tool_name !== 'Skill') return null;
  const skill = hookData.tool_input && typeof hookData.tool_input === 'object' ? hookData.tool_input.skill : null;
  if (typeof skill !== 'string') return null;
  return skill.includes(':') ? skill.split(':').pop() : skill;
}

// A skill call that advances the regressing phase, or null.
function detectRegressingSkillCall(hookData) {
  const name = skillCallName(hookData);
  return name && REGRESSING_SKILLS.includes(name) ? name : null;
}

/**
 * Note a skill the main agent opened in this session (PostToolUse of a Skill call,
 * inner Code Mode calls included). A subagent's call (agent_id) loads the skill into
 * the subagent's context, not the main agent's, so it is not noted. Without a session
 * id nothing is noted. Never throws; returns the noted name or null.
 */
function noteSkillLoaded(projectDir, hookData) {
  if (!hookData || hookData.agent_id) return null;
  return noteSkillName(projectDir, hookData.session_id, skillCallName(hookData));
}

// Note one skill by name ("crabshell:x" or "/x" counts as "x"): a typed /command, or a
// host that opens skills by reading SKILL.md (D214). Never throws.
function noteSkillName(projectDir, sessionId, rawName) {
  try {
    const name = typeof rawName === 'string' ? rawName.trim().replace(/^\//, '').split(':').pop() : '';
    if (!name || !sessionKey(sessionId)) return null;
    const skills = loadedSkills(projectDir, sessionId);
    if (skills.includes(name)) return name;
    const data = { skills: [...skills, name], updatedAt: new Date().toISOString() };
    return writeSessionState(projectDir, sessionId, LOADED_STATE_NAME, data) ? name : null;
  } catch {
    return null;
  }
}

// The skills this session's main agent opened since its last compaction; [] when none
// is known (no session id, no record, or an unreadable one).
function loadedSkills(projectDir, sessionId) {
  if (!sessionKey(sessionId)) return [];
  const data = readSessionState(projectDir, sessionId, LOADED_STATE_NAME, null);
  const skills = data && Array.isArray(data.skills) ? data.skills : [];
  return skills.filter(name => typeof name === 'string' && name);
}

// Forget them (compaction: the skill texts may have left the context).
function clearLoadedSkills(projectDir, sessionId) {
  return removeSessionState(projectDir, sessionId, LOADED_STATE_NAME);
}

module.exports = {
  skillCallName,
  detectRegressingSkillCall,
  noteSkillLoaded,
  noteSkillName,
  loadedSkills,
  clearLoadedSkills,
};
