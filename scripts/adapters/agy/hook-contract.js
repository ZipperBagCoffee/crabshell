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
  const model = (payload && typeof payload.model === 'string' && payload.model)
    || (payload && typeof payload.modelName === 'string' && payload.modelName)
    || null;
  return {
    projectDir,
    sessionId: payload && typeof payload.conversationId === 'string' && payload.conversationId ? payload.conversationId : null,
    transcriptPath: payload && typeof payload.transcriptPath === 'string' && payload.transcriptPath ? payload.transcriptPath : null,
    prompt: payload && typeof payload.lastUserInput === 'string' ? payload.lastUserInput : '',
    model,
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
      ...(common.model ? { model: common.model } : {}),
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
      ...(common.model ? { model: common.model } : {}),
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
    hookData: {
      hook_event_name: 'Stop',
      session_id: common.sessionId,
      transcript_path: common.transcriptPath,
      cwd: common.projectDir,
      prompt: common.prompt,
      last_user_message: common.prompt,
      stop_hook_active: payload.continuationActive === true,
      is_interrupt: terminationReason === 'USER_CANCELED',
      ...(common.model ? { model: common.model } : {}),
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
};
