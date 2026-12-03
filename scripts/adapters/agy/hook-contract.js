'use strict';

// Antigravity CLI (agy) hook payload normalization and output contract helpers.
// Maps agy's camelCase payloads (hooks.md) into Crabshell's shared hook shape
// and formats outputs to agy's stdout JSON contracts.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('../../constants');
const { normalizeAgyToolInput } = require('../../core/agy-transcript');

function findProjectRoot(startDir) {
  let current = path.resolve(startDir || process.cwd());
  while (true) {
    const markers = [
      path.join(current, STORAGE_ROOT),
      path.join(current, '.git'),
      path.join(current, '.antigravity-plugin', 'plugin.json'),
    ];
    if (markers.some(marker => fs.existsSync(marker))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(startDir || process.cwd());
    current = parent;
  }
}

function resolveWorkspaceDir(payload) {
  if (payload && Array.isArray(payload.workspacePaths) && typeof payload.workspacePaths[0] === 'string' && payload.workspacePaths[0]) {
    return payload.workspacePaths[0];
  }
  if (payload && typeof payload.cwd === 'string' && payload.cwd) {
    return payload.cwd;
  }
  return process.cwd();
}

function commonFields(payload) {
  const workspaceDir = resolveWorkspaceDir(payload);
  const projectDir = findProjectRoot(workspaceDir);
  return {
    projectDir,
    sessionId: payload && typeof payload.conversationId === 'string' && payload.conversationId ? payload.conversationId : null,
    transcriptPath: payload && typeof payload.transcriptPath === 'string' && payload.transcriptPath ? payload.transcriptPath : null,
    prompt: payload && typeof payload.lastUserInput === 'string' ? payload.lastUserInput : '',
  };
}

function normalizeSessionStart(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'SessionStart') return null;
  const common = commonFields(payload);
  return {
    projectDir: common.projectDir,
    source: 'startup',
    hookData: {
      hook_event_name: 'SessionStart',
      session_id: common.sessionId,
      transcript_path: common.transcriptPath,
      cwd: common.projectDir,
      source: 'startup',
    },
  };
}

function normalizePreInvocation(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'PreInvocation') return null;
  const common = commonFields(payload);
  const invocationNum = typeof payload.invocationNum === 'number' ? payload.invocationNum : 0;
  return {
    projectDir: common.projectDir,
    invocationNum,
    hookData: {
      hook_event_name: 'UserPromptSubmit',
      session_id: common.sessionId,
      transcript_path: common.transcriptPath,
      cwd: common.projectDir,
      prompt: common.prompt,
    },
  };
}

function normalizePreToolUse(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'PreToolUse') return null;
  const toolCall = payload.toolCall;
  if (!toolCall || typeof toolCall !== 'object' || typeof toolCall.name !== 'string' || !toolCall.name) return null;
  const common = commonFields(payload);
  return {
    projectDir: common.projectDir,
    hookData: {
      hook_event_name: 'PreToolUse',
      session_id: common.sessionId,
      transcript_path: common.transcriptPath,
      cwd: common.projectDir,
      tool_name: toolCall.name,
      tool_input: normalizeAgyToolInput(toolCall.name, toolCall.args),
      tool_use_id: typeof toolCall.id === 'string' ? toolCall.id : null,
    },
  };
}

function normalizePostToolUse(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'PostToolUse') return null;
  const toolCall = payload.toolCall;
  if (!toolCall || typeof toolCall !== 'object' || typeof toolCall.name !== 'string' || !toolCall.name) return null;
  const common = commonFields(payload);
  const hasError = typeof payload.error === 'string' && payload.error.length > 0;
  return {
    projectDir: common.projectDir,
    hookData: {
      hook_event_name: 'PostToolUse',
      session_id: common.sessionId,
      transcript_path: common.transcriptPath,
      cwd: common.projectDir,
      tool_name: toolCall.name,
      tool_input: normalizeAgyToolInput(toolCall.name, toolCall.args),
      tool_use_id: typeof toolCall.id === 'string' ? toolCall.id : null,
      tool_response: hasError ? { error: payload.error, is_error: true } : {},
    },
  };
}

function normalizeStop(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'Stop') return null;
  const common = commonFields(payload);
  const terminationReason = typeof payload.terminationReason === 'string' ? payload.terminationReason : '';
  return {
    projectDir: common.projectDir,
    terminationReason,
    fullyIdle: payload.fullyIdle !== false,
    hookData: {
      hook_event_name: 'Stop',
      session_id: common.sessionId,
      transcript_path: common.transcriptPath,
      cwd: common.projectDir,
      prompt: common.prompt,
      last_user_message: common.prompt,
      stop_hook_active: payload.continuationActive === true,
      is_interrupt: terminationReason === 'USER_CANCELED',
    },
  };
}

// Agy output contracts (reports/agy-docs/hooks.md):
function injectSystemMessageOutput(text) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: String(text || ''),
        },
      },
    ],
  };
}

// Neutral PreToolUse output: "ask" delegates to agy's normal permission flow
// (empty {} causes agy to deny the tool call).
function preToolAskOutput() {
  return { decision: 'ask' };
}

function preToolDenyOutput(reason) {
  return { decision: 'deny', reason: String(reason || '') };
}

function stopAllowOutput() {
  return { decision: 'allow' };
}

function stopContinueOutput(reason) {
  return { decision: 'continue', reason: String(reason || '') };
}

function emptyOutput() {
  return {};
}

// Validate root hooks.json in agy's named-hook format.
function validateAgyHookConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Agy hooks.json must be a JSON object keyed by hook name.');
  }
  const hookNames = Object.keys(config);
  if (hookNames.length === 0) throw new Error('Agy hooks.json must define at least one named hook.');
  const spec = config.crabshell;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error('Agy hooks.json must define a "crabshell" hook spec.');
  }
  const flatEvents = {
    SessionStart: 'scripts/adapters/agy/session-start.js',
    PreInvocation: 'scripts/adapters/agy/pre-invocation.js',
    Stop: 'scripts/adapters/agy/stop.js',
  };
  for (const [eventName, expectedScript] of Object.entries(flatEvents)) {
    const handlers = spec[eventName];
    if (!Array.isArray(handlers) || handlers.length === 0) {
      throw new Error(`${eventName} must be a non-empty flat list of handlers.`);
    }
    for (const handler of handlers) {
      if (handler.type && handler.type !== 'command') throw new Error(`Unsupported handler type in ${eventName}: ${handler.type}`);
      if (!String(handler.command || '').includes(expectedScript)) {
        throw new Error(`${eventName} command must invoke ${expectedScript}.`);
      }
    }
  }
  const groupedEvents = {
    PreToolUse: 'scripts/adapters/agy/pre-tool-use.js',
    PostToolUse: 'scripts/adapters/agy/post-tool-use.js',
  };
  for (const [eventName, expectedScript] of Object.entries(groupedEvents)) {
    const groups = spec[eventName];
    if (!Array.isArray(groups) || groups.length === 0) {
      throw new Error(`${eventName} must be a non-empty list of matcher groups.`);
    }
    for (const group of groups) {
      if (typeof group.matcher !== 'string') throw new Error(`${eventName} group must specify a string matcher.`);
      if (!Array.isArray(group.hooks) || group.hooks.length === 0) {
        throw new Error(`${eventName} group must contain at least one handler.`);
      }
      for (const handler of group.hooks) {
        if (handler.type && handler.type !== 'command') throw new Error(`Unsupported handler type in ${eventName}: ${handler.type}`);
        if (!String(handler.command || '').includes(expectedScript)) {
          throw new Error(`${eventName} command must invoke ${expectedScript}.`);
        }
      }
    }
  }
  return true;
}

module.exports = {
  commonFields,
  emptyOutput,
  findProjectRoot,
  injectSystemMessageOutput,
  normalizePostToolUse,
  normalizePreInvocation,
  normalizePreToolUse,
  normalizeSessionStart,
  normalizeStop,
  preToolAskOutput,
  preToolDenyOutput,
  resolveWorkspaceDir,
  stopAllowOutput,
  stopContinueOutput,
  validateAgyHookConfig,
};
