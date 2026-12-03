// scripts/extract-delta.js
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getProjectDir, getStorageRoot, readJsonOrDefault, writeJson } = require('./utils');
const { readIndexSafe, estimateTokens, extractTailByTokens } = require('./core/memory-index-file');
const { SESSIONS_DIR, MEMORY_DIR, MEMORY_FILE, INDEX_FILE, DELTA_TEMP_FILE } = require('./constants');
const { keepLast, marker } = require('./core/cut');
const { HAIKU_SAFE_TOKENS, FIRST_RUN_MAX_ENTRIES, DELTA_OUTPUT_TRUNCATE } = require('./core/memory-budgets');
const { withMemoryIndex, readMemoryIndex } = require('./core/memory-lock');
const { preparedInputExists } = require('./core/delta-transaction');
const { deltaBaseline, recordPending, commitPending, pendingSnapshot, registerExistingSession } = require('./core/session-delta');

// The committed part of a session's L1 is read again only to confirm it is unchanged.
// sessionDelta[key].committedL1 = { file, offset, sha1, ts }: every line before byte `offset`
// of L1 file `file` parses and has a ts <= `ts` (the session's committedTs when it was
// measured), and sha1 is the hash of those bytes. The timestamp filter leaves such lines out
// whenever its baseline is at or after `ts`, so a run whose baseline and committedTs are both
// at or after `ts` and that finds the same file with the same bytes before offset starts
// reading at offset; anything else (another file, a shorter or rewritten file, an offset inside
// a line, an earlier baseline) reads from the start, as before.
const COMMITTED_L1_FIELD = 'committedL1';
const PREFIX_CHUNK_BYTES = 64 * 1024; // the one buffer that re-reads the committed part
const NEWLINE = 0x0a; // never part of a multi-byte UTF-8 character

function validCommittedL1(value, fileName, size, ceiling) {
  return Boolean(value) && typeof value === 'object' && value.file === fileName
    && Number.isInteger(value.offset) && value.offset > 0 && value.offset <= size
    && typeof value.sha1 === 'string' && typeof value.ts === 'string' && Boolean(ceiling) && value.ts <= ceiling;
}

// Hashes bytes [0, end) of the open file into `hash` with one reused buffer; returns the
// last byte read (or -1).
function hashPrefix(fd, end, hash) {
  const buffer = Buffer.allocUnsafe(Math.min(PREFIX_CHUNK_BYTES, end));
  let position = 0, last = -1;
  while (position < end) {
    const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, end - position), position);
    if (read <= 0) break;
    hash.update(buffer.subarray(0, read));
    last = buffer[read - 1];
    position += read;
  }
  return position === end ? last : -1;
}

// Opens this session's L1 for extraction: { bytes, start, hash }. `bytes` holds the file
// from byte `start`: the saved committed part's offset when that part is still there byte for
// byte and lies at or before `ceiling`, else 0. `hash` holds the sha1 state of bytes [0, start).
function readSessionL1(l1Path, fileName, saved, ceiling) {
  const fd = fs.openSync(l1Path, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let hash = crypto.createHash('sha1');
    let start = 0;
    if (validCommittedL1(saved, fileName, size, ceiling)
        && hashPrefix(fd, saved.offset, hash) === NEWLINE
        && hash.copy().digest('hex') === saved.sha1) {
      start = saved.offset;
    } else {
      hash = crypto.createHash('sha1');
    }
    const rest = Buffer.allocUnsafe(size - start);
    let filled = 0;
    while (filled < rest.length) {
      const read = fs.readSync(fd, rest, filled, rest.length - filled, start + filled);
      if (read <= 0) break;
      filled += read;
    }
    return { bytes: rest.subarray(0, filled), start, hash };
  } finally {
    fs.closeSync(fd);
  }
}

// Calls visit(text, next, whole) for each line of `bytes`: next is the byte after the line's
// newline, whole says the line ends in one (the file's last line usually does not).
function forEachLine(bytes, visit) {
  for (let position = 0; position < bytes.length;) {
    const newline = bytes.indexOf(NEWLINE, position);
    const end = newline === -1 ? bytes.length : newline;
    visit(bytes.toString('utf8', position, end), end + 1, newline !== -1);
    position = end + 1;
  }
}

const sameCommittedL1 = (a, b) => (!a && !b)
  || (Boolean(a) && Boolean(b) && a.file === b.file && a.offset === b.offset && a.sha1 === b.sha1 && a.ts === b.ts);

function sessionEntry(index, sessionKey) {
  const entry = sessionKey && index.sessionDelta && typeof index.sessionDelta === 'object'
    ? index.sessionDelta[sessionKey] : null;
  return entry && typeof entry === 'object' ? entry : null;
}

function extractDeltaUnlocked(sessionId) {
  try {
    const projectDir = getProjectDir();
    const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
    const sessionsDir = path.join(getStorageRoot(projectDir), SESSIONS_DIR);
    const indexPath = path.join(memoryDir, INDEX_FILE);

    // Get last update timestamp
    const index = readIndexSafe(indexPath);  // Use safe reader to preserve all fields
    const queued = fs.existsSync(path.join(memoryDir, DELTA_TEMP_FILE)) || preparedInputExists(memoryDir, index.deltaJob);
    // Get L1 file — prefer session-specific file if sessionId provided
    if (!fs.existsSync(sessionsDir)) {
      return { success: false, reason: 'No sessions dir' };
    }

    const l1Files = fs.readdirSync(sessionsDir)
      .filter(f => f.endsWith('.l1.jsonl'))
      .sort()
      .reverse();

    if (l1Files.length === 0) {
      return { success: false, reason: 'No L1 files' };
    }

    // Session-aware L1 selection. A session reads only its own L1; without one
    // there is nothing of this session's to extract (another session's L1 would
    // be queued twice). Without a session id, the most recent L1 (legacy).
    let selectedL1 = l1Files[0];
    if (sessionId) {
      const sessionMatch = l1Files.find(f => f.includes(`_${sessionId}.l1.jsonl`));
      if (!sessionMatch) return { success: false, reason: 'No L1 for this session' };
      selectedL1 = sessionMatch;
      // First sight of a session whose L1 predates per-session tracking.
      if (registerExistingSession(index, sessionId)) writeJson(indexPath, index);
    }

    // sessionId here is the 8-character session key used in L1 file names.
    const lastUpdateTs = deltaBaseline(index, sessionId, queued);
    const firstRun = !lastUpdateTs && !index.lastMemoryUpdateTs;

    const l1Path = path.join(sessionsDir, selectedL1);
    const session = sessionEntry(index, sessionId);
    const savedCommittedL1 = session ? session[COMMITTED_L1_FIELD] : null;
    // The committed part is measured against the session's committedTs, and never past this
    // run's baseline (which is committedTs or a later pendingTs).
    const committedTs = session && typeof session.committedTs === 'string' ? session.committedTs : null;
    const ceiling = committedTs && lastUpdateTs ? (committedTs < lastUpdateTs ? committedTs : lastUpdateTs) : null;
    const read = readSessionL1(l1Path, selectedL1, savedCommittedL1, ceiling);

    // Filter entries after lastUpdateTs, track max processed timestamp
    const delta = [];
    let skippedCount = 0;
    let maxProcessedTs = null;
    // The committed part grows over whole lines that parse and carry a ts <= ceiling (blank
    // lines included), up to the first line that does not.
    let boundary = 0;
    let growing = Boolean(ceiling);

    forEachLine(read.bytes, (line, next, whole) => {
      if (!line.trim()) {
        if (growing && whole) boundary = next;
        return;
      }
      let entry;
      try { entry = JSON.parse(line); } catch (e) { growing = false; return; }
      if (growing) {
        if (whole && entry && typeof entry.ts === 'string' && entry.ts && entry.ts <= ceiling) boundary = next;
        else growing = false;
      }
      try {

        // Skip if before last update
        if (lastUpdateTs && entry.ts && entry.ts <= lastUpdateTs) {
          skippedCount++;
          return;
        }

        // Track max timestamp of processed entries (for L1-based lastMemoryUpdateTs)
        if (entry.ts && (!maxProcessedTs || entry.ts > maxProcessedTs)) {
          maxProcessedTs = entry.ts;
        }

        // Format entry based on role
        if (entry.role === 'assistant' && entry.text) {
          delta.push(`◆ Claude: ${entry.text}`);
        } else if (entry.role === 'user' && entry.text) {
          delta.push(`◆ User: ${entry.text}`);
        } else if (entry.role === 'notice' && entry.text) {
          // A message another sender started (refine-raw: a task notification, say).
          delta.push(`◆ Notice(${entry.kind || 'other'}): ${entry.text}`);
        } else if (entry.role === 'tool' && entry.name) {
          let toolInfo = '';
          if (entry.cmd) {
            toolInfo = entry.cmd;
          } else if (entry.target) {
            toolInfo = entry.target;
            if (entry.diff) toolInfo += ` (edited)`;
            if (entry.size) toolInfo += ` (${entry.size} bytes)`;
          } else if (entry.pattern) {
            toolInfo = entry.pattern;
            if (entry.path) toolInfo += ` in ${entry.path}`;
          } else if (entry.skill) {
            toolInfo = entry.skill;
          } else if (entry.desc) {
            toolInfo = entry.desc;
          } else if (entry.params) {
            toolInfo = entry.params;
          }
          delta.push(`◆ Tool(${entry.name}): ${toolInfo}`);
        }
        // Skip tool_result entirely - causes confusion when Claude sees "[Result: ok]" in logs
      } catch (e) {}
    });

    // The committed part as it stands now; saved on this session's entry of an index read
    // under the same lock, only when it changed.
    let committedL1 = read.start > 0 ? savedCommittedL1 : null;
    if (boundary > 0) {
      read.hash.update(read.bytes.subarray(0, boundary));
      committedL1 = { file: selectedL1, offset: read.start + boundary, sha1: read.hash.digest('hex'), ts: ceiling };
    }
    const committedL1Changed = Boolean(session) && !sameCommittedL1(savedCommittedL1, committedL1);
    const keepCommittedL1 = idx => {
      const entry = sessionEntry(idx, sessionId);
      if (!entry || !committedL1Changed) return false;
      if (committedL1) entry[COMMITTED_L1_FIELD] = committedL1;
      else delete entry[COMMITTED_L1_FIELD];
      return true;
    };

    // First run handling: limit to recent entries
    if (firstRun && delta.length > FIRST_RUN_MAX_ENTRIES) {
      const kept = keepLast(delta, FIRST_RUN_MAX_ENTRIES, { label: 'earlier entries left out' });
      delta.splice(0, delta.length, ...kept);
    }

    if (delta.length === 0) {
      if (committedL1Changed) {
        const idx = readIndexSafe(indexPath);
        if (keepCommittedL1(idx)) writeJson(indexPath, idx);
      }
      return { success: false, reason: 'No new content' };
    }

    // Join delta content with UTC timestamp header
    const extractTime = new Date().toISOString();
    let deltaContent = `\n--- [${extractTime}] session=${sessionId || 'unknown'} ---\n` + delta.join('\n\n');

    // Append to delta temp file (don't overwrite!)
    const deltaPath = path.join(memoryDir, DELTA_TEMP_FILE);
    fs.appendFileSync(deltaPath, deltaContent);

    // Handle Haiku context limit (truncate if total exceeds limit)
    const totalContent = fs.readFileSync(deltaPath, 'utf8');
    const tokens = estimateTokens(totalContent);
    if (tokens > HAIKU_SAFE_TOKENS) {
      const kept = extractTailByTokens(totalContent, HAIKU_SAFE_TOKENS);
      const droppedChars = totalContent.length - kept.length;
      const note = droppedChars > 0 ? marker(droppedChars, 'chars of older delta left out') + '\n' : '';
      fs.writeFileSync(deltaPath, note + kept);
    }

    // Record logbook.md mtime + pendingLastProcessedTs for L1-based timestamp
    const memoryPath = path.join(memoryDir, MEMORY_FILE);
    {
      const idx = readIndexSafe(indexPath);
      if (fs.existsSync(memoryPath)) {
        idx.deltaCreatedAtMemoryMtime = fs.statSync(memoryPath).mtimeMs;
      }
      recordPending(idx, sessionId, maxProcessedTs);
      keepCommittedL1(idx);
      // Same lock hold as the append, so no reader sees a queue without its flag.
      idx.deltaReady = true;
      writeJson(indexPath, idx);
    }

    return {
      success: true,
      deltaFile: DELTA_TEMP_FILE,
      entryCount: delta.length,
      tokens: estimateTokens(fs.readFileSync(deltaPath, 'utf8')),
      lastProcessedTs: maxProcessedTs
    };
  } catch (e) {
    return { success: false, reason: e.message };
  }
}

// Update timestamp after logbook.md is updated
// Uses L1 entry timestamp (pendingLastProcessedTs) instead of wall clock time
// This prevents gaps where entries created between processing and marking get skipped
function markMemoryUpdatedUnlocked() {
  try {
    const projectDir = getProjectDir();
    const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
    const indexPath = path.join(memoryDir, INDEX_FILE);

    const index = readIndexSafe(indexPath);

    if (index.pendingLastProcessedTs) {
      commitPending(index, pendingSnapshot(index));
      index.lastMemoryUpdateTs = index.pendingLastProcessedTs;
      delete index.pendingLastProcessedTs;
    } else {
      // Fallback: wall clock time (backward compatibility)
      index.lastMemoryUpdateTs = new Date().toISOString();
    }

    writeJson(indexPath, index);

    console.log('[CRABSHELL] Timestamp updated:', index.lastMemoryUpdateTs);
    return true;
  } catch (e) {
    console.error('[CRABSHELL] Failed to update timestamp:', e.message);
    return false;
  }
}

// Delete temp file (only if logbook.md was physically updated since delta creation)
function cleanupDeltaTempUnlocked() {
  try {
    const projectDir = getProjectDir();
    const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
    const indexPath = path.join(memoryDir, INDEX_FILE);
    const deltaPath = path.join(memoryDir, DELTA_TEMP_FILE);
    const memoryPath = path.join(memoryDir, MEMORY_FILE);

    if (!fs.existsSync(deltaPath)) {
      console.log('[CRABSHELL] No delta temp file to clean');
      return true;
    }

    // Verify logbook.md was physically updated since delta was created
    const index = readIndexSafe(indexPath);
    const deltaCreatedMtime = index.deltaCreatedAtMemoryMtime || 0;
    const currentMemoryMtime = fs.existsSync(memoryPath) ? fs.statSync(memoryPath).mtimeMs : 0;

    if (currentMemoryMtime <= deltaCreatedMtime) {
      console.error('[CRABSHELL] BLOCKED: logbook.md not updated since delta creation. Write to logbook.md first!');
      return false;
    }

    fs.unlinkSync(deltaPath);

    // Clear deltaReady, deltaProcessing, and memoryAppendedInThisRun so inject-rules.js stops triggering
    index.deltaReady = false;
    delete index.deltaProcessing;
    delete index.memoryAppendedInThisRun;
    writeJson(indexPath, index);

    console.log('[CRABSHELL] Delta temp file cleaned up');
    return true;
  } catch (e) {
    console.error('[CRABSHELL] Failed to cleanup delta temp:', e.message);
    return false;
  }
}

// Set deltaProcessing flag in memory-index.json (prevents re-trigger while background agent runs)
function markDeltaProcessingUnlocked() {
  try {
    const projectDir = getProjectDir();
    const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
    const indexPath = path.join(memoryDir, INDEX_FILE);

    const index = readIndexSafe(indexPath);
    index.deltaProcessing = true;
    writeJson(indexPath, index);

    console.log('[CRABSHELL] deltaProcessing set to true');
    return true;
  } catch (e) {
    console.error('[CRABSHELL] Failed to mark delta processing:', e.message);
    return false;
  }
}

// Set memoryAppendedInThisRun flag in memory-index.json
function markMemoryAppendedUnlocked() {
  try {
    const projectDir = getProjectDir();
    const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
    const indexPath = path.join(memoryDir, INDEX_FILE);

    const index = readIndexSafe(indexPath);
    index.memoryAppendedInThisRun = true;
    writeJson(indexPath, index);

    console.log('[CRABSHELL] memoryAppendedInThisRun set to true');
    return true;
  } catch (e) {
    console.error('[CRABSHELL] Failed to mark memory appended:', e.message);
    return false;
  }
}

function extractDelta(sessionId) {
  try { return withMemoryIndex(getProjectDir(), () => extractDeltaUnlocked(sessionId)); }
  catch (error) { return { success: false, reason: error.message }; }
}

function legacyMarker(action) {
  try {
    return withMemoryIndex(getProjectDir(), directory => {
      const job = readMemoryIndex(directory).deltaJob;
      if (job && job.status !== 'complete') throw Error('Prepared delta job exists; use append-memory.js --finalize-delta.');
      return action();
    });
  } catch (error) { console.error('[CRABSHELL] '+error.message); return false; }
}
const markDeltaProcessing = () => legacyMarker(markDeltaProcessingUnlocked);
const markMemoryAppended = () => legacyMarker(markMemoryAppendedUnlocked);
const markMemoryUpdated = () => legacyMarker(markMemoryUpdatedUnlocked);
const cleanupDeltaTemp = () => legacyMarker(cleanupDeltaTempUnlocked);

// CLI interface
if (require.main === module) {
  // Support --project-dir=PATH for Bash tool invocations where CLAUDE_PROJECT_DIR is not set
  const pdIdx = process.argv.findIndex(a => a.startsWith('--project-dir='));
  if (pdIdx >= 0) {
    process.env.CLAUDE_PROJECT_DIR = process.argv[pdIdx].slice('--project-dir='.length);
    process.argv.splice(pdIdx, 1);
  }

  const command = process.argv[2];

  switch (command) {
    case 'extract':
      const result = extractDelta();
      console.log(JSON.stringify(result));
      break;
    case 'mark-processing':
      process.exitCode = markDeltaProcessing() ? 0 : 1;
      break;
    case 'mark-appended':
      process.exitCode = markMemoryAppended() ? 0 : 1;
      break;
    case 'mark-updated':
      process.exitCode = markMemoryUpdated() ? 0 : 1;
      break;
    case 'cleanup':
      process.exitCode = cleanupDeltaTemp() ? 0 : 1;
      break;
    default:
      console.log('Usage: extract-delta.js <extract|mark-processing|mark-appended|mark-updated|cleanup>');
  }
}

module.exports = { extractDelta, markDeltaProcessing, markMemoryAppended, markMemoryUpdated, cleanupDeltaTemp, readSessionL1 };
