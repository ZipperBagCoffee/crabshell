'use strict';

// Antigravity CLI (agy) session transcript reader (transcript_full.jsonl).
// Sits beside core/transcript.js so refine-raw.js, core/session-intent.js and
// core/transcript.js read agy transcripts without scattering host branches.

const { isFileWrite } = require('./tool-shape');

const USER_REQUEST_TAG = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;
const HOST_METADATA_BLOCKS = /<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>/g;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Agy transcript lines carry numeric step_index and uppercase step type
// (USER_INPUT, PLANNER_RESPONSE, GENERIC, ...), distinct from Claude JSONL.
function isAgyEntry(obj) {
  return isPlainObject(obj) && typeof obj.step_index === 'number' && typeof obj.type === 'string';
}

function extractUserRequest(content) {
  if (typeof content !== 'string') return '';
  const match = USER_REQUEST_TAG.exec(content);
  if (match) return match[1].trim();
  return content.replace(HOST_METADATA_BLOCKS, '').trim();
}

// Map agy's PascalCase tool arguments into Crabshell's canonical tool_input shape
// while preserving the original fields.
function normalizeAgyToolInput(toolName, args) {
  const raw = isPlainObject(args) ? args : {};
  const normalized = { ...raw };

  if (typeof raw.CommandLine === 'string' && typeof normalized.command !== 'string') {
    normalized.command = raw.CommandLine;
  }
  if (typeof raw.Path === 'string') {
    if (typeof normalized.file_path !== 'string') normalized.file_path = raw.Path;
    if (typeof normalized.path !== 'string') normalized.path = raw.Path;
  }
  if (typeof raw.Content === 'string' && typeof normalized.content !== 'string') {
    normalized.content = raw.Content;
  }
  if (typeof raw.Target === 'string' && typeof normalized.old_string !== 'string') {
    normalized.old_string = raw.Target;
  }
  if (typeof raw.Replacement === 'string' && typeof normalized.new_string !== 'string') {
    normalized.new_string = raw.Replacement;
  }
  if (Array.isArray(raw.Edits) && raw.Edits.length > 0) {
    const validEdits = raw.Edits
      .filter(edit => isPlainObject(edit) && typeof edit.Target === 'string' && typeof edit.Replacement === 'string')
      .map(edit => ({
        old_string: edit.Target,
        new_string: edit.Replacement,
        ...(edit.replace_all === true ? { replace_all: true } : {}),
      }));
    if (validEdits.length > 0) {
      if (!Array.isArray(normalized.edits)) normalized.edits = validEdits;
      if (typeof normalized.old_string !== 'string' && typeof normalized.new_string !== 'string') {
        normalized.old_string = validEdits[0].old_string;
        normalized.new_string = validEdits[0].new_string;
      }
    }
  }
  if (typeof raw.StartLine === 'number' && normalized.offset === undefined) {
    normalized.offset = raw.StartLine;
  }
  if (typeof raw.Pattern === 'string' && typeof normalized.pattern !== 'string') {
    normalized.pattern = raw.Pattern;
  } else if (typeof raw.Query === 'string' && typeof normalized.pattern !== 'string') {
    normalized.pattern = raw.Query;
  }

  return normalized;
}

function isExplicitUserInput(obj) {
  return isAgyEntry(obj)
    && obj.type === 'USER_INPUT'
    && (!obj.source || obj.source === 'USER_EXPLICIT');
}

// Convert one agy transcript line into 0, 1, or multiple L1 entries.
// Returns null (0), an L1 object (1), or an array of L1 objects (2+).
function refineAgyLine(obj, { processToolUse } = {}) {
  if (!isAgyEntry(obj)) return null;
  const ts = obj.created_at || obj.timestamp || new Date().toISOString();

  if (isExplicitUserInput(obj)) {
    const text = extractUserRequest(obj.content);
    return text ? { ts, role: 'user', text } : null;
  }

  if (obj.type === 'PLANNER_RESPONSE') {
    const entries = [];
    if (typeof obj.content === 'string' && obj.content.trim()) {
      entries.push({ ts, role: 'assistant', text: obj.content.trim() });
    }
    if (Array.isArray(obj.tool_calls) && typeof processToolUse === 'function') {
      for (const call of obj.tool_calls) {
        if (!isPlainObject(call) || typeof call.name !== 'string') continue;
        const input = normalizeAgyToolInput(call.name, call.args);
        const refined = processToolUse({ timestamp: ts }, { name: call.name, input });
        if (!refined) continue;
        if (!refined.target && !refined.cmd && (call.name === 'read_file' || call.name === 'view_file') && input.file_path) {
          refined.target = input.file_path;
          delete refined.params;
        }
        entries.push(refined);
      }
    }
    if (entries.length === 0) return null;
    return entries.length === 1 ? entries[0] : entries;
  }

  return null;
}

// Extract session-intent signals from one agy transcript entry.
function inspectAgyEntry(obj) {
  if (!isAgyEntry(obj)) return null;
  if (isExplicitUserInput(obj)) {
    const prompt = extractUserRequest(obj.content);
    return prompt ? { prompt, toolNames: [], writesFile: false } : null;
  }
  if (obj.type === 'PLANNER_RESPONSE' && Array.isArray(obj.tool_calls)) {
    const toolNames = [];
    let writesFile = false;
    for (const call of obj.tool_calls) {
      if (!isPlainObject(call) || typeof call.name !== 'string') continue;
      toolNames.push(call.name);
      if (isFileWrite({ tool_name: call.name, tool_input: normalizeAgyToolInput(call.name, call.args) })) {
        writesFile = true;
      }
    }
    return { prompt: '', toolNames, writesFile };
  }
  return null;
}

function lastAgyUserMessage(obj) {
  if (!isExplicitUserInput(obj)) return null;
  const text = extractUserRequest(obj.content);
  return text || null;
}

module.exports = {
  extractUserRequest,
  inspectAgyEntry,
  isAgyEntry,
  isExplicitUserInput,
  lastAgyUserMessage,
  normalizeAgyToolInput,
  refineAgyLine,
};
