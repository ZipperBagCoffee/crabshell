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
const { tryWithMemoryIndex } = require('./memory-lock');
const { readIndexWithStatus } = require('./memory-index-file');
const {
  DELTA_TEMP_FILE,
  INDEX_FILE,
  REGRESSING_STATE_FILE,
} = require('../constants');
const { isRegressingStale } = require('../regressing-state');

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

function staleRegressingDiagnostic(memoryDir, now = Date.now()) {
  const state = readJsonOrDefault(path.join(memoryDir, REGRESSING_STATE_FILE), null);
  if (!state || state.active !== true || !state.lastUpdatedAt) return null;
  if (!isRegressingStale(state.lastUpdatedAt, { now })) return null;
  return `WARNING: regressing state is stale (last updated: ${state.lastUpdatedAt}). Read the discussion's latest log before continuing.`;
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

  try {
    const outcome = tryWithMemoryIndex(memoryDir, () => {
      const indexPath = path.join(memoryDir, INDEX_FILE);
      const { value: index, status: indexStatus } = readIndexWithStatus(indexPath);
      if (indexStatus === 'corrupt' || indexStatus === 'newer') {
        result.diagnostics.push(`memory index is ${indexStatus}, keeping the delta queue`);
        return;
      }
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
  lifecycleMarkerPath,
  resolvePluginDataDir,
  runExecutionLifecycle,
  staleRegressingDiagnostic,
};
