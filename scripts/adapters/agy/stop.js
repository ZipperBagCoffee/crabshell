'use strict';

// Agy Stop adapter: enforces shared completion control and captures the session
// into Crabshell's L1 store and logbook.md (agy has no SessionEnd hook).
// Fail-open: prints {"decision":"allow"} and exits 0 on error.

const fs = require('fs');
const path = require('path');

const SUMMARY_LINE_CHARS = 240;
const SUMMARY_MAX_TOOLS = 8;
const SUMMARY_MAX_REPLIES = 3;
const STOP_LOCK_WAIT_MS = 800;
const DELTA_HEADER_RE = /^--- \[[^\]]*\] session=(\S+) ---$/;

function failOpen(error) {
  if (error) {
    try { process.stderr.write(`[AGY STOP HOOK ERROR] ${error.message}\n`); } catch {}
  }
  process.stdout.write('{"decision":"allow"}\n');
}

function oneLine(text, maxChars) {
  const { keepHead } = require('../../core/cut');
  return keepHead(String(text || '').replace(/\s+/g, ' ').trim(), maxChars);
}

function formatToolDetail(detail, projectDir) {
  let text = String(detail || '');
  if (projectDir && text) {
    const resolvedProject = path.resolve(projectDir);
    const resolvedTarget = path.isAbsolute(text) ? path.resolve(text) : null;
    if (resolvedTarget) {
      const rel = path.relative(resolvedProject, resolvedTarget);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        text = rel.replace(/\\/g, '/');
      }
    }
  }
  return oneLine(text, 120);
}

function summarizeNewL1Entries(l1Path, afterTs, projectDir) {
  if (!l1Path || !fs.existsSync(l1Path)) return null;
  const lines = fs.readFileSync(l1Path, 'utf8').split(/\r?\n/).filter(line => line.trim());
  const tools = [];
  const replies = [];
  let maxTs = null;

  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (afterTs && entry.ts && entry.ts <= afterTs) continue;
    if (entry.ts && (!maxTs || entry.ts > maxTs)) maxTs = entry.ts;
    // The user's prompt is not copied into the logbook (D211: their words are not quoted).
    if (entry.role === 'assistant' && entry.text) {
      replies.push(oneLine(entry.text, SUMMARY_LINE_CHARS));
    } else if (entry.role === 'tool' && entry.name) {
      const detail = entry.target || entry.cmd || entry.pattern || entry.skill || entry.desc || '';
      tools.push(detail ? `${entry.name}(${formatToolDetail(detail, projectDir)})` : entry.name);
    }
  }

  if (!replies.length && !tools.length) return null;

  const bullets = [];
  if (tools.length) {
    const shown = tools.slice(0, SUMMARY_MAX_TOOLS).join(', ');
    const extra = tools.length > SUMMARY_MAX_TOOLS ? ` (+${tools.length - SUMMARY_MAX_TOOLS} more)` : '';
    bullets.push(`- Tools: ${shown}${extra}`);
  }
  if (replies.length) bullets.push(`- Outcome: ${replies.slice(-SUMMARY_MAX_REPLIES).join(' | ')}`);

  return {
    summary: `### Agy session\n${bullets.join('\n')}`,
    maxTs,
  };
}

function clearSessionDeltaQueue(memoryDir, deltaTempFile, idx, sessionId8, maxTs, pendingSnapshot) {
  const deltaPath = path.join(memoryDir, deltaTempFile);
  let changed = false;
  const remainingBySession = pendingSnapshot(idx);

  if (fs.existsSync(deltaPath)) {
    const raw = fs.readFileSync(deltaPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    const kept = [];
    let currentSession = null;
    for (const line of lines) {
      const m = DELTA_HEADER_RE.exec(line);
      if (m) currentSession = m[1];
      const drop = currentSession
        ? (sessionId8 ? currentSession === sessionId8 : currentSession === 'unknown')
        : Object.keys(remainingBySession).length === 0;
      if (!drop) kept.push(line);
    }
    const remaining = kept.join('\n').trim();
    if (!remaining) {
      try { fs.unlinkSync(deltaPath); } catch {}
      if (idx.deltaReady) { idx.deltaReady = false; changed = true; }
    } else if (remaining !== raw.trim()) {
      fs.writeFileSync(deltaPath, remaining + '\n', 'utf8');
    }
  } else if (idx.deltaReady && Object.keys(remainingBySession).length === 0) {
    idx.deltaReady = false;
    changed = true;
  }

  const remainingTs = Object.values(remainingBySession);
  if (remainingTs.length === 0) {
    if (idx.pendingLastProcessedTs && (!maxTs || idx.pendingLastProcessedTs <= maxTs)) {
      delete idx.pendingLastProcessedTs;
      changed = true;
    }
  } else {
    const maxRemaining = remainingTs.reduce((a, b) => (a > b ? a : b));
    if (idx.pendingLastProcessedTs !== maxRemaining) {
      idx.pendingLastProcessedTs = maxRemaining;
      changed = true;
    }
  }

  return changed;
}

function captureSessionMemory(projectDir, hookData) {
  const transcriptPath = hookData.transcript_path;
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return { captured: false, reason: 'missing-transcript' };

  const { inspectSessionTranscript } = require('../../core/session-intent');
  const intent = inspectSessionTranscript(transcriptPath);
  if (!intent.persist) return { captured: false, reason: intent.reason };

  process.env.CLAUDE_PROJECT_DIR = projectDir;
  process.env.PROJECT_DIR = projectDir;

  const { ensureMemoryStructure } = require('../../init');
  const { getStorageRoot, writeJson, ensureDir } = require('../../utils');
  const { MEMORY_DIR, MEMORY_FILE, SESSIONS_DIR, INDEX_FILE, DELTA_TEMP_FILE } = require('../../constants');
  const { readIndexSafe } = require('../../core/memory-index-file');
  const { tryWithMemoryIndex, tryWithMemoryRotation } = require('../../core/memory-lock');
  const { sessionKey } = require('../../core/session-state');
  const { markSessionStarted, recordPending, commitPending, pendingSnapshot } = require('../../core/session-delta');
  const { formatMemoryEntry } = require('../../core/memory-entry');
  const { checkAndRotate } = require('../../memory-rotation');
  const { updateSessionL1, findSessionL1, getConfig } = require('../../counter');

  ensureMemoryStructure(projectDir);
  const storageRoot = getStorageRoot(projectDir);
  const memoryDir = path.join(storageRoot, MEMORY_DIR);
  const sessionsDir = path.join(storageRoot, SESSIONS_DIR);
  const indexPath = path.join(memoryDir, INDEX_FILE);
  const memoryPath = path.join(memoryDir, MEMORY_FILE);
  ensureDir(sessionsDir);

  const sessionId = hookData.session_id || null;
  const sessionId8 = sessionKey(sessionId);

  const outcome = tryWithMemoryIndex(memoryDir, () => {
    const idx = readIndexSafe(indexPath);
    let indexChanged = false;
    if (updateSessionL1({ transcriptPath, sessionId, sessionId8, index: idx, sessionsDir })) {
      indexChanged = true;
    }
    if (sessionId8 && markSessionStarted(idx, sessionId8)) indexChanged = true;

    const l1Name = sessionId8
      ? findSessionL1(sessionsDir, sessionId8)
      : (fs.readdirSync(sessionsDir).filter(f => f.endsWith('.l1.jsonl')).sort().reverse()[0] || null);
    const l1Path = l1Name ? path.join(sessionsDir, l1Name) : null;
    const sessionEntry = sessionId8 && idx.sessionDelta && idx.sessionDelta[sessionId8];
    const afterTs = (sessionEntry && sessionEntry.committedTs) || null;
    const extracted = summarizeNewL1Entries(l1Path, afterTs, projectDir);

    let appended = false;
    if (extracted && extracted.summary) {
      const rotated = tryWithMemoryRotation(memoryDir, () => {
        const entry = formatMemoryEntry(extracted.summary);
        fs.appendFileSync(memoryPath, entry.text, 'utf8');
        require('../../core/logbook-seen').addLogbookSeen(projectDir, sessionId, [entry.heading]);
        return true;
      });
      if (rotated.ran) {
        appended = true;
        if (extracted.maxTs) {
          if (sessionId8) {
            recordPending(idx, sessionId8, extracted.maxTs);
            commitPending(idx, { [sessionId8]: extracted.maxTs });
          }
          if (!idx.lastMemoryUpdateTs || extracted.maxTs > idx.lastMemoryUpdateTs) {
            idx.lastMemoryUpdateTs = extracted.maxTs;
          }
          indexChanged = true;
        }
        if (clearSessionDeltaQueue(memoryDir, DELTA_TEMP_FILE, idx, sessionId8, extracted.maxTs, pendingSnapshot)) {
          indexChanged = true;
        }
      }
    }

    if (indexChanged) writeJson(indexPath, idx);
    if (appended) {
      checkAndRotate(memoryPath, getConfig());
    }
    return { captured: true, l1Path, appended };
  }, { waitMs: STOP_LOCK_WAIT_MS });

  return outcome.ran ? outcome.value : { captured: false, reason: 'index-lock-busy' };
}

async function main() {
  const { readStdin } = require('../../transcript-utils');
  const { normalizeStop, stopAllowOutput, stopContinueOutput } = require('./hook-contract');

  const payload = await readStdin(2000, { host: 'agy' });
  const normalized = normalizeStop(payload);
  if (!normalized) {
    process.stdout.write(JSON.stringify(stopAllowOutput()) + '\n');
    return;
  }

  const { projectDir, hookData, terminationReason } = normalized;
  let handled = null;
  try {
    handled = require('../../completion-controller').handlePayload(hookData, { host: 'agy', projectDir });
  } catch (error) {
    process.stderr.write(`[AGY STOP COMPLETION ERROR] ${error.message}\n`);
  }

  if (handled && handled.result && handled.result.action === 'block') {
    process.stdout.write(JSON.stringify(stopContinueOutput(handled.result.reason)) + '\n');
    try {
      require('../../core/guard-fires').recordFires(projectDir, {
        host: 'agy',
        event: 'Stop',
        fired: (handled.result.blockedBy || []).map(block => ({ ...block, channel: 'reason' })),
        payload: hookData,
      });
    } catch {}
    return;
  }

  let captured = null;
  if (terminationReason !== 'USER_CANCELED') {
    try {
      captured = captureSessionMemory(projectDir, hookData);
    } catch (error) {
      process.stderr.write(`[AGY MEMORY CAPTURE ERROR] ${error.message}\n`);
    }
  }

  process.stdout.write(JSON.stringify(stopAllowOutput()) + '\n');
  // D222_T004: only after a record was appended (the locks are released and the answer is
  // already out, so a slow first index build cannot delay or change the hook's reply).
  if (captured && captured.appended) {
    try { require('../../core/progress-context').refreshAfterSave(projectDir); } catch {}
  }
}

if (require.main === module) {
  main().catch(failOpen);
}

module.exports = { captureSessionMemory, main, summarizeNewL1Entries };
