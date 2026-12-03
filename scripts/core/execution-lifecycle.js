'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ensureMemoryStructure } = require('../init');
const {
  getStorageRoot,
  readJsonOrDefault,
  writeJson,
} = require('../utils');
const { claudeConfigDir } = require('./claude-config-dir');
const { tryWithMemoryIndex } = require('./memory-lock');
const { readIndexWithStatus } = require('./memory-index-file');
const { clearLegacySkillFlag } = require('./skill-flag');
const {
  DELTA_TEMP_FILE,
  INDEX_FILE,
  REGRESSING_STATE_FILE,
} = require('../constants');
const { isRegressingStale } = require('../regressing-state');

const MEMORY_MD_WARNING = `## Crabshell Plugin
- This MEMORY.md = Claude Code built-in auto memory (200-line limit, auto-loaded in system prompt)
- .crabshell/memory/logbook.md = Crabshell plugin memory (25K token rotation, loaded via hooks)
- These are SEPARATE systems. Do NOT apply 200-line limit to plugin logbook.md
- Do NOT confuse rotation/archival rules between them`;

// Earlier texts of MEMORY_MD_WARNING (a8361c2, v20.0.0; logbook.md was memory.md then). A block that
// still matches one of these exactly is Crabshell's own stale text and is replaced; any other block is
// left as it is, since the user may have edited it (D192).
const LEGACY_MEMORY_MD_WARNINGS = [`## Crabshell Plugin
- This MEMORY.md = Claude Code built-in auto memory (200-line limit, auto-loaded in system prompt)
- .crabshell/memory/memory.md = Crabshell plugin memory (25K token rotation, loaded via hooks)
- These are SEPARATE systems. Do NOT apply 200-line limit to plugin memory.md
- Do NOT confuse rotation/archival rules between them`];

function resolvePluginDataDir(host, explicitDir) {
  if (explicitDir) return path.resolve(explicitDir);
  if (host === 'claude' && process.env.CLAUDE_PLUGIN_DATA) return path.resolve(process.env.CLAUDE_PLUGIN_DATA);
  if ((host === 'codex' || host === 'agy') && process.env.PLUGIN_DATA) return path.resolve(process.env.PLUGIN_DATA);
  return path.join(os.tmpdir(), 'crabshell-plugin-data', host);
}

function lifecycleMarkerPath(projectDir, hookData, options = {}) {
  if (!hookData || typeof hookData.session_id !== 'string' || !hookData.session_id) return null;
  const host = options.host || 'claude';
  const dataDir = resolvePluginDataDir(host, options.pluginDataDir);
  const key = crypto.createHash('sha256')
    .update(`${host}\0${path.resolve(projectDir)}\0${hookData.session_id}`)
    .digest('hex');
  return path.join(dataDir, 'session-lifecycle', `${key}.json`);
}

function ensureClaudeMemoryWarning(projectDir, options = {}) {
  const configRoot = options.claudeConfigDir || claudeConfigDir();
  const sanitized = projectDir.replace(/[^a-zA-Z0-9-]/g, '-');
  const memoryPath = path.join(configRoot, 'projects', sanitized, 'memory', 'MEMORY.md');
  // Claude Code creates the auto memory folder and MEMORY.md itself. Crabshell only annotates an
  // existing one: creating it here left a folder for every directory a session started in (D192).
  let current;
  try { current = fs.readFileSync(memoryPath, 'utf8'); } catch { return { changed: false, memoryPath: null }; }
  const next = memoryWarningUpdate(current);
  if (next === null) return { changed: false, memoryPath };
  // Another session may write MEMORY.md at the same time: write only over the text that was read.
  if (fs.readFileSync(memoryPath, 'utf8') !== current) return { changed: false, memoryPath };
  const tmpPath = `${memoryPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, next);
    fs.renameSync(tmpPath, memoryPath);
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }
  return { changed: true, memoryPath };
}

// The new MEMORY.md text, or null when it stays as it is: no block yet → the block goes on top;
// a block that is exactly an earlier Crabshell text → replaced in the file's own line endings.
function memoryWarningUpdate(current) {
  if (!current.includes('## Crabshell Plugin')) {
    return MEMORY_MD_WARNING + (current ? `\n\n${current}` : '\n');
  }
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  for (const legacy of LEGACY_MEMORY_MD_WARNINGS) {
    const old = legacy.split('\n').join(eol);
    const rest = current.slice(old.length);
    if (current.startsWith(old) && (rest === '' || rest.startsWith(eol))) {
      return MEMORY_MD_WARNING.split('\n').join(eol) + rest;
    }
  }
  return null;
}

function staleRegressingDiagnostic(memoryDir, now = Date.now()) {
  const state = readJsonOrDefault(path.join(memoryDir, REGRESSING_STATE_FILE), null);
  if (!state || state.active !== true || !state.lastUpdatedAt) return null;
  if (!isRegressingStale(state.lastUpdatedAt, { now })) return null;
  return `WARNING: regressing state is stale (last updated: ${state.lastUpdatedAt}). Verify with user before continuing.`;
}

function runExecutionLifecycle(projectDir, hookData = {}, options = {}) {
  const host = options.host || 'claude';
  const markerPath = lifecycleMarkerPath(projectDir, hookData, { host, pluginDataDir: options.pluginDataDir });
  const existingMarker = markerPath ? readJsonOrDefault(markerPath, null) : null;
  if (existingMarker && existingMarker.completed === true) {
    return { ran: false, markerPath, diagnostics: ['execution lifecycle already completed for this host session'] };
  }

  const result = {
    ran: true,
    markerPath,
    memoryEnsured: false,
    staleDeltaRemoved: false,
    staleSkillFlagRemoved: false,
    claudeMemoryWarningEnsured: false,
    diagnostics: [],
  };
  const storageRoot = getStorageRoot(projectDir);
  const memoryDir = path.join(storageRoot, 'memory');

  try {
    ensureMemoryStructure(projectDir);
    result.memoryEnsured = true;
  } catch (error) {
    result.diagnostics.push(`memory structure initialization failed: ${error.message}`);
  }

  // Only the legacy project-wide flag is stale by definition here; each
  // session's own flag belongs to that session and is left alone.
  try {
    if (clearLegacySkillFlag(projectDir)) result.staleSkillFlagRemoved = true;
  } catch (error) {
    result.diagnostics.push(`stale skill flag cleanup failed: ${error.message}`);
  }

  try {
    const outcome = tryWithMemoryIndex(memoryDir, () => {
      const indexPath = path.join(memoryDir, INDEX_FILE);
      const { value: index, status: indexStatus } = readIndexWithStatus(indexPath);
      // An index that could not be read says nothing about the queue: keep delta_temp.txt.
      if (indexStatus === 'corrupt' || indexStatus === 'newer') {
        result.diagnostics.push(`memory index is ${indexStatus}, keeping the delta queue`);
        return;
      }
      // Under the index lock: extraction sets deltaReady in the same lock hold as
      // its append, so a queue without the flag here is a real leftover.
      try {
        const deltaPath = path.join(memoryDir, DELTA_TEMP_FILE);
        if (fs.existsSync(deltaPath) && index.deltaReady !== true) {
          fs.unlinkSync(deltaPath);
          result.staleDeltaRemoved = true;
        }
      } catch (error) {
        result.diagnostics.push(`stale delta cleanup failed: ${error.message}`);
      }
    });
    if (!outcome.ran) result.diagnostics.push('index lock busy, skipping stale delta cleanup');
  } catch (error) {
    result.diagnostics.push(`stale delta cleanup failed: ${error.message}`);
  }

  const staleDiagnostic = staleRegressingDiagnostic(memoryDir, options.now || Date.now());
  if (staleDiagnostic) result.diagnostics.push(staleDiagnostic);

  if (host === 'claude') {
    try {
      const warning = ensureClaudeMemoryWarning(projectDir, { claudeConfigDir: options.claudeConfigDir });
      result.claudeMemoryWarningEnsured = Boolean(warning.memoryPath);
      result.claudeMemoryPath = warning.memoryPath;
    } catch (error) {
      result.diagnostics.push(`Claude built-in memory warning failed: ${error.message}`);
    }
  }

  const retryRequired = result.diagnostics.some(message => /failed|busy/i.test(message));
  if (markerPath && !retryRequired) {
    try {
      writeJson(markerPath, {
        completed: true,
        host,
        projectDir: path.resolve(projectDir),
        sessionId: hookData.session_id,
        completedAt: new Date(options.now || Date.now()).toISOString(),
      });
    } catch (error) {
      result.diagnostics.push(`session lifecycle marker failed: ${error.message}`);
    }
  }

  return result;
}

module.exports = {
  LEGACY_MEMORY_MD_WARNINGS,
  MEMORY_MD_WARNING,
  ensureClaudeMemoryWarning,
  lifecycleMarkerPath,
  resolvePluginDataDir,
  runExecutionLifecycle,
  staleRegressingDiagnostic,
};
