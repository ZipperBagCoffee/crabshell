'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir, getStorageRoot, readJsonOrDefault, writeJson, ensureDir } = require('./utils');
const { readIndexSafe, getTimestamp } = require('./core/memory-index-file');
const { tryWithMemoryIndex } = require('./core/memory-lock');
const { refineRawSync } = require('./refine-raw');
const { checkAndRotate } = require('./memory-rotation');
const { extractDelta } = require('./extract-delta');
const { STORAGE_ROOT, MEMORY_DIR, MEMORY_FILE, SESSIONS_DIR, COUNTER_FILE, INDEX_FILE } = require('./constants');
const { readStdin } = require('./transcript-utils');
const { findTranscriptPath } = require('./core/transcript');
const { inspectSessionTranscript, resolveClaudeTranscript } = require('./core/session-intent');
const { readSessionState, writeSessionState, removeSessionState, pruneSessionStates, sessionKey, legacySessionKey } = require('./core/session-state');
const { adoptLegacyEntry, markSessionStarted } = require('./core/session-delta');
const { archiveSessionLogs } = require('./core/session-archive');

const GLOBAL_CONFIG_PATH = path.join(os.homedir(), STORAGE_ROOT, 'config.json');
const DEFAULT_INTERVAL = 30;
const DEFAULT_SAVE_COUNT_SKIP_TOOLS = ['Poll'];
const FINAL_LOCK_WAIT_MS = 800;

// Get logs directory (ensures it exists)
function getLogsDir() {
  const logsDir = path.join(getStorageRoot(), 'memory', 'logs');
  ensureDir(logsDir);
  return logsDir;
}


// The project's config, else the user-wide one, over the defaults: a config file that holds only
// other keys (bestAnswer, for example) keeps saveInterval and keepRaw (D189).
function getConfig() {
  const defaults = { saveInterval: DEFAULT_INTERVAL, keepRaw: false, saveCountSkipTools: DEFAULT_SAVE_COUNT_SKIP_TOOLS };
  const configPath = path.join(getStorageRoot(), 'memory', 'config.json');
  const config = readJsonOrDefault(configPath, null) || readJsonOrDefault(GLOBAL_CONFIG_PATH, null);
  return { ...defaults, ...(config && typeof config === 'object' ? config : {}) };
}

function skipToolsSet(config) {
  const raw = config && Array.isArray(config.saveCountSkipTools)
    ? config.saveCountSkipTools
    : DEFAULT_SAVE_COUNT_SKIP_TOOLS;
  return new Set(raw.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim()));
}

// Save-interval counter. With a session id it is that session's own count
// (session-state/<sid8>/counter.json), so sessions do not trigger each other's
// saves and the count never needs the shared memory-index lock. Without a
// session id the legacy project-wide counter.json is used.
function getCounter(sessionId) {
  if (sessionKey(sessionId)) {
    const data = readSessionState(getProjectDir(), sessionId, 'counter', { counter: 0 }) || {};
    return data.counter || 0;
  }
  const counterPath = path.join(getStorageRoot(), MEMORY_DIR, COUNTER_FILE);
  const data = readJsonOrDefault(counterPath, { counter: 0 });
  return data.counter || 0;
}

function setCounter(value, sessionId) {
  if (sessionKey(sessionId)) {
    writeSessionState(getProjectDir(), sessionId, 'counter', { counter: value, updatedAt: new Date().toISOString() });
    return;
  }
  const counterPath = path.join(getStorageRoot(), MEMORY_DIR, COUNTER_FILE);
  writeJson(counterPath, { counter: value });
}

// L1 read position for one transcript. Per session in session-state; the legacy
// project-wide fields in memory-index.json only for payloads without a session id.
function readL1Cursor(sessionId, index) {
  if (sessionKey(sessionId)) return readSessionState(getProjectDir(), sessionId, 'l1-cursor', null);
  if (index.lastL1TranscriptMtime === undefined && index.lastL1TranscriptOffset === undefined) return null;
  return { offset: index.lastL1TranscriptOffset || 0, mtime: index.lastL1TranscriptMtime || 0 };
}

function writeL1Cursor(sessionId, index, cursor) {
  if (sessionKey(sessionId)) return writeSessionState(getProjectDir(), sessionId, 'l1-cursor', { ...cursor, updatedAt: new Date().toISOString() });
  index.lastL1TranscriptMtime = cursor.mtime;
  index.lastL1TranscriptOffset = cursor.offset;
  return true;
}

function findSessionL1(sessionsDir, sessionId8) {
  if (!sessionId8 || !fs.existsSync(sessionsDir)) return null;
  return fs.readdirSync(sessionsDir)
    .filter(f => f.endsWith('.l1.jsonl') && f.includes(`_${sessionId8}`))
    .sort().reverse()[0] || null; // newest first
}

// A session that started before the session key grew from 8 characters has its
// L1 files and memory-index entry under the old key. Renames them to the new key
// once, so the next save continues from the session's last position instead of
// starting a new L1 from the top of the transcript. Returns true when the index changed.
function adoptLegacySession({ sessionId, sessionId8, index, sessionsDir }) {
  const legacyKey = legacySessionKey(sessionId);
  if (!legacyKey || !sessionId8 || legacyKey === sessionId8 || !fs.existsSync(sessionsDir)) return false;
  if (findSessionL1(sessionsDir, sessionId8)) return false;
  const suffix = `_${legacyKey}.l1.jsonl`;
  for (const file of fs.readdirSync(sessionsDir).filter(f => f.endsWith(suffix))) {
    const target = file.slice(0, -suffix.length) + `_${sessionId8}.l1.jsonl`;
    fs.renameSync(path.join(sessionsDir, file), path.join(sessionsDir, target));
  }
  return adoptLegacyEntry(index, legacyKey, sessionId8);
}

// Brings this session's L1 up to date: refines only what the transcript gained since
// the session's last L1 update and appends it (a new L1 when the session has none),
// so the cost follows the new part, not the whole transcript. The interval save and
// SessionEnd both use it. Returns true when `index` changed and must be written.
function updateSessionL1({ transcriptPath, sessionId, sessionId8, index, sessionsDir }) {
  const stat = fs.statSync(transcriptPath);
  const cursor = readL1Cursor(sessionId, index);
  const sameTranscript = !cursor || !cursor.transcriptPath || cursor.transcriptPath === transcriptPath;
  // Only refine when this transcript changed since this session's last L1 update
  const changed = !cursor || !sameTranscript || !cursor.mtime
    || stat.mtimeMs > cursor.mtime || (cursor.size !== undefined && stat.size !== cursor.size);
  if (!changed) return false;
  ensureDir(sessionsDir);
  adoptLegacySession({ sessionId, sessionId8, index, sessionsDir });

  // Append to this session's existing L1 from its own position (offset mode),
  // or create a new L1 (fresh session / no existing L1)
  let l1Dest;
  let startOffset = 0;
  const existingL1 = findSessionL1(sessionsDir, sessionId8);
  if (existingL1) {
    l1Dest = path.join(sessionsDir, existingL1);
    // No per-session cursor yet: a session that predates per-session
    // tracking falls back to the legacy project-wide position.
    startOffset = cursor && sameTranscript ? (cursor.offset || 0)
      : (!cursor && sessionId8 ? index.lastL1TranscriptOffset || 0 : 0);
  } else {
    const ts = getTimestamp();
    l1Dest = path.join(sessionsDir, sessionId8 ? `${ts}_${sessionId8}.l1.jsonl` : `${ts}.l1.jsonl`);
    // First L1 of this session: none of its entries has been summarized.
    markSessionStarted(index, sessionId8);
  }

  const result = refineRawSync(transcriptPath, l1Dest, startOffset);
  const newOffset = result && typeof result === 'object' && result.newOffset !== undefined
    ? result.newOffset : stat.size;
  writeL1Cursor(sessionId, index, { transcriptPath, offset: newOffset, mtime: stat.mtimeMs, size: stat.size });
  return true;
}

// PostToolUse. With a payload (the Claude PostToolUse dispatcher) it does not read
// stdin and returns host notices instead of printing them. host: the calling host; only
// Claude starts the detached memory worker (agy saves its delta at its own Stop hook).
async function check(payload = null, { host = 'claude' } = {}) {
  const hookData = payload || await readStdin(1000);
  if (hookData && hookData.agent_id) return;
  const notices = [];
  // CLAUDE_PROJECT_DIR (set by Claude Code) is the authoritative project root.
  // Do NOT use hookData.cwd — it changes when Bash cd's to subdirectories.
  const sessionId = hookData.session_id || null;
  const sessionId8 = sessionKey(sessionId);

  // The session start and prompt hooks make the storage folder (D240); without it there is nowhere to count.
  if (!fs.existsSync(getStorageRoot())) return;
  const memoryDir = path.join(getStorageRoot(), MEMORY_DIR);
  ensureDir(memoryDir);

  const config = getConfig();
  const toolName = hookData && typeof hookData.tool_name === 'string' ? hookData.tool_name : '';
  if (toolName && skipToolsSet(config).has(toolName)) return;

  const interval = config.saveInterval || DEFAULT_INTERVAL;
  const counter = getCounter(sessionId) + 1;
  setCounter(counter, sessionId);
  const saveDue = counter >= interval;
  if (!saveDue) return;

  // When another process holds the lock the save is skipped (fail-open): the
  // counter stays at or above the interval, so this session's next tool call
  // retries it.
  const outcome = tryWithMemoryIndex(memoryDir, () => {
    // Check rotation before auto-save
    const memoryPath = path.join(getStorageRoot(), MEMORY_DIR, MEMORY_FILE);
    const rotationResult = checkAndRotate(memoryPath, config);
    if (rotationResult) {
      if (payload) notices.push(rotationResult.hookOutput);
      else console.log(rotationResult.hookOutput);
    }

    const indexPath = path.join(getStorageRoot(), MEMORY_DIR, INDEX_FILE);
    const sessionsDir = path.join(getStorageRoot(), SESSIONS_DIR);

    // Step 1: Create/update L1 from current transcript
    // Prefer transcript_path from hookData, fallback to findTranscriptPath()
    const transcriptPath = (hookData.transcript_path && hookData.transcript_path !== '')
      ? hookData.transcript_path
      : findTranscriptPath();

    if (transcriptPath) {
      try {
        const idx = readIndexSafe(indexPath);
        if (updateSessionL1({ transcriptPath, sessionId, sessionId8, index: idx, sessionsDir })) writeJson(indexPath, idx);
      } catch (e) {
        fs.appendFileSync(path.join(getLogsDir(), 'error.log'),
          `${new Date().toISOString()}: check() L1 creation failed: ${e.message}\n`);
      }
    }

    // Step 2: Try delta extraction (session-aware L1 selection and baseline);
    // extraction sets deltaReady in the same lock hold.
    extractDelta(sessionId8);
    setCounter(0, sessionId);
    return notices;
  });
  // D220_T003: pending memory work goes to the detached worker, after the index lock is released.
  if (outcome.ran && host === 'claude') startWorker();
  return outcome.ran ? outcome.value : undefined;
}

// Starts the detached memory worker when work is pending and none runs (fail-open).
function startWorker() {
  try { require('./memory-worker').startMemoryWorker(getProjectDir()); } catch (e) {
    try { fs.appendFileSync(path.join(getLogsDir(), 'error.log'), `${new Date().toISOString()}: memory worker start failed: ${e.message}\n`); } catch {}
  }
}

async function final() {
  const hookData = await readStdin(1000);
  const transcriptSrc = resolveClaudeTranscript(hookData);
  const sessionIntent = inspectSessionTranscript(transcriptSrc);
  if (!sessionIntent.persist) return;

  // CLAUDE_PROJECT_DIR (set by Claude Code) is the authoritative project root.
  const sessionId = hookData.session_id || null;
  const sessionId8 = sessionKey(sessionId);
  const timestamp = getTimestamp();
  const sessionsDir = path.join(getStorageRoot(), SESSIONS_DIR);

  ensureDir(sessionsDir);
  const hadSessionL1 = Boolean(findSessionL1(sessionsDir, sessionId8));

  // Debug: log what we received
  const logsDir = getLogsDir();
  const debugPath = path.join(logsDir, 'debug-hook.json');
  writeJson(debugPath, {
    hookData,
    timestamp,
    hasTranscript: !!hookData.transcript_path,
    transcriptPath: hookData.transcript_path || null,
    sessionId: hookData.session_id || null
  });

  // Keep a raw copy of the transcript only when the user asked for one (keepRaw).
  if (transcriptSrc && getConfig().keepRaw) {
    try {
      const rawBase = sessionId8 ? `${timestamp}_${sessionId8}` : timestamp;
      fs.copyFileSync(transcriptSrc, path.join(sessionsDir, `${rawBase}.raw.jsonl`));
    } catch (e) {
      fs.appendFileSync(path.join(logsDir, 'error.log'),
        `${timestamp}: Failed to copy transcript: ${e.message}\n`);
    }
  }

  // In one lock hold: bring this session's L1 up to date (the interval save's
  // incremental path, so only what was written since the last save is refined),
  // move session logs nothing wrote for 30 days to the archive, then extract the delta, so
  // extractDelta never selects a stale file.
  const idxPath = path.join(getStorageRoot(), MEMORY_DIR, INDEX_FILE);
  const finalMemoryDir = path.join(getStorageRoot(), MEMORY_DIR);
  const updateL1 = index => {
    if (!transcriptSrc) return false;
    try {
      return updateSessionL1({ transcriptPath: transcriptSrc, sessionId, sessionId8, index, sessionsDir });
    } catch (e) {
      fs.appendFileSync(path.join(logsDir, 'error.log'),
        `${timestamp}: Failed to update L1: ${e.message}\n`);
      return false;
    }
  };
  // SessionEnd shares a 1.5 s host budget; waiting longer than a tool-call hook
  // keeps a busy lock from dropping the session's last entries.
  const outcome = tryWithMemoryIndex(finalMemoryDir, () => {
    const idx = readIndexSafe(idxPath);
    let indexChanged = updateL1(idx);
    // A session ending before its first save: its L1 holds only its own entries.
    if (sessionId8 && !hadSessionL1 && markSessionStarted(idx, sessionId8)) indexChanged = true;
    if (indexChanged) writeJson(idxPath, idx);
    archiveSessionLogs(sessionsDir);
    extractDelta(sessionId8);
    if (!sessionId8) {
      // Legacy project-wide position — the next session starts fresh
      const idx = readIndexSafe(idxPath);
      delete idx.lastL1TranscriptOffset;
      delete idx.lastL1TranscriptMtime;
      writeJson(idxPath, idx);
    }
  }, { waitMs: FINAL_LOCK_WAIT_MS });
  // Another process held the memory index past the wait: still save this session's
  // tail to its L1. The index is left alone; the next save records what it needs.
  if (!outcome.ran) updateL1({});
  // D220_T003: the session's last save runs in the detached worker, after the session ends.
  startWorker();
  if (sessionId8) {
    removeSessionState(getProjectDir(), sessionId, 'counter');
  }
  try { pruneSessionStates(getProjectDir()); } catch {}

  // SessionEnd prints nothing: Claude Code discards a SessionEnd hook's JSON output
  // (systemMessage included) and no model turn follows. The saved L1 and delta are
  // picked up by the next session's memory notice.
  if (!sessionId8) setCounter(0);
}

function reset() {
  setCounter(0);
  console.log('[CRABSHELL] Counter reset.');
}

function compress() {
  try {
    for (const file of archiveSessionLogs(path.join(getStorageRoot(getProjectDir()), SESSIONS_DIR))) console.log(`[CRABSHELL] Archived: ${file}`);
  } catch (e) {
    console.log(`[CRABSHELL] Archive error: ${e.message}`);
  }
  console.log('[CRABSHELL] Archiving complete.');
}

// Parse --key=value from arguments
function parseArg(args, key) {
  const prefix = `--${key}=`;
  for (const arg of args) {
    if (arg.startsWith(prefix)) {
      return arg.substring(prefix.length);
    }
  }
  return null;
}

// Main execution (only when run directly, not when required as a module)
if (require.main === module) {

// Support --project-dir=PATH for Bash tool invocations where CLAUDE_PROJECT_DIR is not set
const pdIdx = process.argv.findIndex(a => a.startsWith('--project-dir='));
if (pdIdx >= 0) {
  process.env.CLAUDE_PROJECT_DIR = process.argv[pdIdx].slice('--project-dir='.length);
  process.argv.splice(pdIdx, 1);
}

// Main - handle async commands
const command = process.argv[2];
const args = process.argv.slice(3);

switch (command) {
  case 'check':
    check().catch(e => {
      // Log crash to file so we can diagnose PostToolUse failures
      try {
        const logsDir = getLogsDir();
        fs.appendFileSync(path.join(logsDir, 'counter-debug.log'),
          `${new Date().toISOString()} | CHECK CRASHED: ${e.message}\n${e.stack}\n`);
      } catch {}
      console.error(`[CRABSHELL] check error: ${e.message}`);
    });
    break;
  case 'final':
    final().catch(e => {
      // SessionEnd hook: fail open, never report a hook failure to the host.
      console.error(`[CRABSHELL] Final error: ${e.message}`);
      process.exit(0);
    });
    break;
  case 'reset':
    reset();
    break;
  case 'compress':
    compress();
    break;
  case 'search-memory':
    {
      const { searchMemory } = require('./search');
      const deep = args.includes('--deep');
      const useRegex = args.includes('--regex');
      const contextSize = parseInt(parseArg(args, 'context') || '2');
      const limit = parseInt(parseArg(args, 'limit') || '20');
      const query = args.filter(a => !a.startsWith('--'))[0];
      if (!query) {
        console.log('[CRABSHELL] Usage: search-memory <query> [--deep] [--regex] [--context=N] [--limit=N]');
        break;
      }
      const results = searchMemory(query, { deep, regex: useRegex, contextWindow: contextSize });
      if (results.length === 0) {
        console.log('[CRABSHELL] No results for "' + query + '"');
      } else {
        for (const r of results) {
          console.log('\n[' + r.source + '] (' + r.matches.length + ' matches)');
          for (const m of r.matches.slice(0, limit)) {
            if (m.entry) {
              // L1 result with structured entry
              console.log('  ' + m.file + ':');
              console.log('    >>> [' + (m.entry.ts || '?') + '] ' + (m.entry.role || '?') + ': "' + m.entry.text + '"');
              if (m.context && m.context.length > 0) {
                for (const c of m.context) {
                  console.log('    [ctx] [' + (c.ts || '?') + '] ' + (c.role || '?') + ': "' + c.text + '"');
                }
              }
              if (m.more) console.log('    ... and ' + m.more + ' more in this session');
            } else if (m.line) {
              console.log('  L' + m.line + ': ' + m.text);
            } else if (m.type) {
              console.log('  [' + m.type + '] ' + m.content);
            } else {
              console.log('  ' + m.file);
            }
          }
          if (r.matches.length > limit) console.log('  ... and ' + (r.matches.length - limit) + ' more');
        }
      }
    }
    break;
  default:
    console.log(`Usage: counter.js <command>

Core Commands:
  check                  Increment counter, trigger auto-save at interval
  final                  Session end handler
  reset                  Reset counter to 0

Memory Commands:
  search-memory <query> [--deep]  Search L3/L2/L1 hierarchically
  compress                        Move session logs unused for 30 days to sessions/archive/
`);
}

} // end if (require.main === module)

// Export for testing (only when required as a module, not when run directly)
if (require.main !== module) {
  module.exports = { DEFAULT_INTERVAL, DEFAULT_SAVE_COUNT_SKIP_TOOLS, check, getCounter, setCounter, getConfig, parseArg, compress, updateSessionL1, findSessionL1 };
}
