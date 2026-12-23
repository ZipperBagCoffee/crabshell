'use strict';

const fs = require('fs');
const path = require('path');
const { getStorageRoot } = require('../utils');

function runPostCompactEffects(projectDir, options = {}) {
  const storageRoot = getStorageRoot(projectDir);
  const memoryDir = path.join(storageRoot, 'memory');
  const diagnostics = [];
  const result = {
    compactionLogged: false,
    diagnostics,
  };

  // A question-only session leaves no storage folder behind, compacted or not (D238).
  if (!fs.existsSync(storageRoot)) {
    diagnostics.push('not logged: the project has no storage folder');
    return result;
  }

  try {
    const logsDir = path.join(memoryDir, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const logPath = path.join(logsDir, 'compaction.log');
    const now = options.now instanceof Date ? options.now : new Date();
    fs.appendFileSync(logPath, `${now.toISOString()} | PostCompact hook fired\n`);
    result.compactionLogged = true;
    result.logPath = logPath;
    diagnostics.push(`logged to ${logPath}`);
  } catch (error) {
    diagnostics.push(`log write failed: ${error.message}`);
  }

  return result;
}

function validatePostCompactEffects(result) {
  if (!result || result.compactionLogged !== true) throw new Error('PostCompact compaction log was not written.');
  return true;
}

module.exports = { runPostCompactEffects, validatePostCompactEffects };
