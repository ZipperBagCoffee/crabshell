'use strict';

// D177: after every main-agent answer, ask once whether it is the best answer — the
// question the user kept typing by hand — as a list of checks (D184: ad hoc added; D186: a skipped skill).
// D189: no summary is asked for any more (D181 asked for one, so an answer with nothing to fix
// was written a second time). D218: a failed check gets only its corrections (at most 3 short
// bullets), and every answer ends with one sentence on what is now true and what the user must decide.
// The definitions live in the CLAUDE.md rules block (core/rules-text.js, "Before every answer").
// A rule read before the answer is written has no draft to aim at; this asks after the answer
// exists. Once per user prompt (prompt_id); deferred while another Stop check blocks; not asked
// of an empty answer; Claude only. D232 restored DEFAULT_MODE to "always" (D177 IA-1:
// check every user-started answer regardless of tool use; D229 had switched it to "tools-only");
// configurable via bestAnswer.mode ("always" | "tools-only" | "off") or legacy bestAnswer.ask.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { getStorageRoot, readJsonOrDefault, writeJson } = require('./utils');
const stateFile = require('./core/state-file');
const { SESSION_STATE_MAX_AGE_MS, STORAGE_ROOT } = require('./constants');
const { withStateLock } = require('./core/state-lock');
const { OTHER, TYPED, promptOrigin, scanBackward } = require('./core/prompt-origin');
const { turnId } = require('./core/turn-id');
const { promptUserTyped } = require('./core/turn-state');

// The definitions live in the CLAUDE.md rules block (core/rules-text.js, "Before every answer");
// this only points to them, so the Stop text stays short.
function questionOf(language) {
  return `Best answer${language ? ` (in ${language})` : ''}? Check it against the "Before every answer" rule. If one fails, write only the corrections, at most 3 short bullets. Either way, end with exactly one sentence the user grasps at once: what is now true after this turn, plus anything the user must decide or do; not the steps or item statuses.`;
}

const QUESTION = questionOf('');

// bestAnswer.language (D188_T010): when set, the question also asks whether the answer is written
// in that language. Off when unset; a longer value is cut to this many characters.
const LANGUAGE_CHARS = 40;

const STATE_FILE = 'best-answer.json';
const LEGACY_SESSION = '_';
const STATE_VERSION = 1;

function memoryDir(projectDir) {
  return path.join(getStorageRoot(projectDir), 'memory');
}

// Runs whose final message is read by a program, not a person: `claude -p` and the Agent
// SDK report CLAUDE_CODE_ENTRYPOINT "sdk-cli", "sdk-ts", ... (interactive: "cli", measured
// D177). There a second message would replace the answer the caller reads.
const DEFAULT_SKIP_ENTRYPOINTS = ['sdk'];

function bestAnswerIn(file) {
  const config = readJsonOrDefault(file, {}) || {};
  return config && typeof config.bestAnswer === 'object' && config.bestAnswer ? config.bestAnswer : {};
}

// The user-wide ~/.crabshell/config.json first, the project's .crabshell/memory/config.json
// over it key by key, so one line turns it off in every project and a project can differ.
function settingsOf(projectDir) {
  return { ...bestAnswerIn(path.join(os.homedir(), STORAGE_ROOT, 'config.json')),
    ...bestAnswerIn(path.join(memoryDir(projectDir), 'config.json')) };
}

// The question for these settings: QUESTION, plus a language item when bestAnswer.language is a
// non-empty string (the user's reply language; off by default).
function questionFor(settings = {}) {
  const language = typeof settings.language === 'string' ? settings.language.replace(/\s+/g, ' ').trim().slice(0, LANGUAGE_CHARS) : '';
  return language ? questionOf(language) : QUESTION;
}

const DEFAULT_MODE = 'always';
const VALID_MODES = new Set(['tools-only', 'always', 'off']);
const TRANSCRIPT_MAX_BYTES = 1024 * 1024;
const TRANSCRIPT_CHUNK_BYTES = 64 * 1024;

function modeOf(settings = {}) {
  if (settings.ask === false) return 'off';
  const raw = typeof settings.mode === 'string' ? settings.mode.trim().toLowerCase() : '';
  return VALID_MODES.has(raw) ? raw : DEFAULT_MODE;
}

// On unless bestAnswer.ask is false / mode is "off", or the run's entrypoint
// starts with one of bestAnswer.skipEntrypoints (default ["sdk"]); an unreadable file keeps
// the defaults.
function enabled(projectDir, env = process.env) {
  const settings = settingsOf(projectDir);
  if (modeOf(settings) === 'off') return false;
  const skip = Array.isArray(settings.skipEntrypoints)
    ? settings.skipEntrypoints.filter(item => typeof item === 'string' && item) : DEFAULT_SKIP_ENTRYPOINTS;
  const entry = String(env.CLAUDE_CODE_ENTRYPOINT || '');
  return !skip.some(prefix => entry.startsWith(prefix));
}

// Returns true if the current prompt (identified by promptId) in transcript_path invoked
// at least one tool, false ONLY when the complete prompt was read back to a prior-prompt
// boundary or file start with zero tool uses and zero malformed records, or null when
// unknown (missing/unreadable/stale/truncated/malformed transcript -> fail-open to asking).
function turnHadToolUse(transcriptPath, promptId, options = {}) {
  if (!transcriptPath || typeof transcriptPath !== 'string' || !promptId || typeof promptId !== 'string') return null;
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? Math.floor(options.maxBytes) : TRANSCRIPT_MAX_BYTES;
  const chunkBytes = Number.isFinite(options.chunkBytes) && options.chunkBytes > 0 ? Math.floor(options.chunkBytes) : TRANSCRIPT_CHUNK_BYTES;
  try {
    let sawCurrentPrompt = false;
    let pendingAssistantTool = false;
    let sawMalformed = false;
    const outcome = scanBackward(transcriptPath, maxBytes, chunkBytes, lineBuf => {
      const text = lineBuf.toString('utf8');
      if (!text.trim()) return null;
      let obj;
      try { obj = JSON.parse(text); } catch { sawMalformed = true; return null; }
      if (!obj || typeof obj !== 'object') { sawMalformed = true; return null; }
      if (obj.type === 'assistant') {
        const content = obj.message && obj.message.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== 'object') { sawMalformed = true; continue; }
            if (block.type === 'tool_use') pendingAssistantTool = true;
          }
        } else if (content !== undefined && typeof content !== 'string') {
          sawMalformed = true;
        }
        return null;
      }
      if (obj.type === 'user' && typeof obj.promptId === 'string') {
        if (obj.promptId === promptId) {
          sawCurrentPrompt = true;
          if (pendingAssistantTool) return 'tool';
          const content = obj.message && obj.message.content;
          if (Array.isArray(content)) {
            for (const block of content) {
              if (!block || typeof block !== 'object') { sawMalformed = true; continue; }
              if (block.type === 'tool_result') return 'tool';
            }
          } else if (content !== undefined && typeof content !== 'string') {
            sawMalformed = true;
          }
          pendingAssistantTool = false;
          return null;
        }
        // Older prompt boundary: only stop once we have read entries of promptId.
        if (sawCurrentPrompt) return 'boundary';
        // Any assistant records after this older prompt belonged to it, not to promptId.
        pendingAssistantTool = false;
        return null;
      }
      return null;
    });
    if (outcome === 'tool') return true;
    if (!sawCurrentPrompt || sawMalformed) return null;
    return outcome === 'boundary' || outcome === 'start' ? false : null;
  } catch {
    return null;
  }
}

function statePath(projectDir) {
  return path.join(memoryDir(projectDir), STATE_FILE);
}

function readState(projectDir) {
  const { value: raw, status } = stateFile.readState(statePath(projectDir), { version: STATE_VERSION, versionField: 'schemaVersion' });
  const fresh = { schemaVersion: STATE_VERSION, sessions: {} };
  const shaped = raw && typeof raw === 'object' && raw.sessions && typeof raw.sessions === 'object';
  if (status === 'newer') return shaped ? raw : stateFile.markNoWrite(fresh, stateFile.writeBlock(raw)); // never written back
  return shaped ? raw : fresh;
}

const sessionOf = payload => (payload && payload.session_id) || LEGACY_SESSION;

// This prompt's entry; another prompt's entry counts as a fresh one.
function entryFor(state, payload) {
  const entry = state.sessions[sessionOf(payload)];
  if (entry && entry.promptId === payload.prompt_id) return entry;
  return { promptId: payload.prompt_id, asked: false, othersBlocked: false };
}

function saveEntry(projectDir, payload, change) {
  const file = statePath(projectDir);
  // A question alone leaves no folder behind (D238); stopStep then uses the continuation flag.
  if (!fs.existsSync(getStorageRoot(projectDir))) throw new Error('No storage folder in this project');
  return withStateLock(file, () => {
    const state = readState(projectDir);
    const blocked = stateFile.writeBlock(state);
    if (blocked) {
      // Emit the standard newer-version notice without overwriting, then fail so stopStep
      // falls back to stop_hook_active instead of asking on every Stop of the turn (D232).
      writeJson(file, state);
      throw new Error(`State file ${file} was written by a newer Crabshell (version ${blocked.version}); not overwritten.`);
    }
    const id = sessionOf(payload);
    state.sessions[id] = { ...entryFor(state, payload), ...change, updatedAt: new Date().toISOString() };
    const now = Date.now();
    state.sessions = Object.fromEntries(Object.entries(state.sessions)
      .filter(([key, entry]) => key === id || now - (Date.parse(entry && entry.updatedAt || '') || 0) <= SESSION_STATE_MAX_AGE_MS));
    writeJson(file, state);
    return state.sessions[id];
  });
}

const isMainStop = payload => Boolean(payload) && payload.hook_event_name === 'Stop' && !payload.agent_id;

// Whether the prompt that started this turn is a message the user typed (D198_T005):
// reuses core/prompt-origin (the same transcript check as skill-check) and, when the
// transcript origin is unknown, uses the boolean UserPromptSubmit stored in core/turn-state
// for this prompt_id (or falls back to asking when nothing was stored).
function isUserStartedTurn(payload, projectDir) {
  const origin = promptOrigin(payload, projectDir);
  if (origin === OTHER) return false;
  if (origin === TYPED) return true;
  const stored = promptUserTyped(projectDir, payload);
  if (typeof stored === 'boolean') return stored;
  return true;
}

// The host sent the answer and it holds no text (D189): there is nothing to check. A payload
// without the field is asked as before.
const emptyAnswer = payload => typeof payload.last_assistant_message === 'string' && !payload.last_assistant_message.trim();

// After the question continued the turn, stop_hook_active stays true even past tool calls
// (measured, D177), which would switch every other Stop check off for the revised answer.
// They run once more when the question was this prompt's only continuation so far.
function othersMayRun(payload, projectDir) {
  if (!isMainStop(payload) || payload.stop_hook_active !== true || !payload.prompt_id) return false;
  const entry = entryFor(readState(projectDir), payload);
  return entry.asked === true && entry.othersBlocked !== true;
}

// The question to send at this Stop, or null. othersBlocked: another check blocks this Stop,
// so the question waits for the next one instead of joining a different instruction.
function stopStep(payload, projectDir, othersBlocked) {
  if (!isMainStop(payload) || !enabled(projectDir)) return null;
  if (!isUserStartedTurn(payload, projectDir)) return null;
  const settings = settingsOf(projectDir);
  if (modeOf(settings) === 'tools-only' && turnHadToolUse(payload.transcript_path, turnId(payload)) === false) return null;
  if (!payload.prompt_id) {
    // No prompt id (older host): the continuation flag alone keeps it to one question.
    return othersBlocked || payload.stop_hook_active === true || emptyAnswer(payload) ? null : questionFor(settings);
  }
  const entry = entryFor(readState(projectDir), payload);
  if (othersBlocked) {
    // Recorded asked or not: after the question, the other checks get one more run only.
    try { saveEntry(projectDir, payload, { othersBlocked: true }); } catch {}
    return null;
  }
  if (entry.asked) return null;
  if (emptyAnswer(payload)) return null; // not recorded as asked, so a later Stop with an answer asks
  try {
    saveEntry(projectDir, payload, { asked: true });
  } catch (error) {
    // Unsaved: ask only where the continuation flag still guards against a second time.
    if (payload.stop_hook_active === true) return null;
  }
  return questionFor(settings);
}

module.exports = { DEFAULT_MODE, QUESTION, STATE_FILE, enabled, modeOf, questionFor, statePath, othersMayRun, stopStep, turnHadToolUse };
