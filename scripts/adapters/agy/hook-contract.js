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

// Some agy calls omit stdout. Compare only this command's document folder
// before and after the call. A retry that writes nothing must record nothing.
function documentSnapshot(projectDir, hookData, command, before) {
  const { DOC_TYPES, documentArgs, parentIdFromLink } = require('../../core/doc-types');
  const { readSessionState, writeSessionState, removeSessionState, sessionKey } = require('../../core/session-state');
  const args = documentArgs(command.args);
  const [action] = args._;
  const type = DOC_TYPES.find(t => t.workflow && t.creatable && t.dir === (action === 'tickets' ? 'ticket' : action));
  if (!type || !hookData.session_id) return [];
  const key = 'agy-docs-' + sessionKey('tool-call-' + (hookData.tool_use_id || hookData.tool_input.command));
  const state = [projectDir, hookData.session_id, key];
  const folder = path.join(projectDir, STORAGE_ROOT, type.dir);
  const parent = parentIdFromLink(args.parent || (action === 'ticket' && args.plan));
  const prefix = type.dir === 'ticket' && parent ? parent + '_T' : type.prefix;
  const files = () => fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.startsWith(prefix) && name.endsWith('.md')) : [];
  if (before) {
    // A command without a title only prints its usage: no document to look for afterwards (D238).
    if (action === 'tickets' || args._.slice(1).join('').trim() || args.title) writeSessionState(...state, files(), { create: true });
    return [];
  }
  const previous = readSessionState(...state);
  if (!previous) return [];
  removeSessionState(...state);
  if (command.stdout || command.failed) return [];
  const known = new Set(previous);
  return files().filter(name => !known.has(name)).map(name => path.join(STORAGE_ROOT, type.dir, name));
}

function normalizePreToolUse(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'PreToolUse') return null;
  const toolCall = payload.toolCall;
  if (!toolCall || typeof toolCall !== 'object' || typeof toolCall.name !== 'string' || !toolCall.name) return null;
  const common = commonFields(payload);
  const normalized = {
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
  try {
    const command = require('../../core/doc-types').documentCommand(normalized.hookData);
    if (command) documentSnapshot(common.projectDir, normalized.hookData, command, true);
  } catch {} // Snapshot failure must never skip the pre-tool checks.
  return normalized;
}

function normalizePostToolUse(payload) {
  if (!payload || typeof payload !== 'object' || payload.hookEventName !== 'PostToolUse') return null;
  const toolCall = payload.toolCall;
  if (!toolCall || typeof toolCall !== 'object' || typeof toolCall.name !== 'string' || !toolCall.name) return null;
  const common = commonFields(payload);
  const response = payload.toolResponse ?? payload.toolResult ?? payload.tool_response ?? payload.result ?? payload.output ?? payload.stdout ?? {};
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
      tool_response: payload.error ? { error: payload.error, is_error: true }
        : payload.exitCode != null ? { exitCode: payload.exitCode, result: response } : response,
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
  documentSnapshot,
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
