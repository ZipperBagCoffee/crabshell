'use strict';

// Claude Code's configuration folder: CLAUDE_CONFIG_DIR when set, else ~/.claude (D171, D193).
// settings.json, plugins/ and projects/<project>/ (session transcripts and auto memory) live
// there. One place, so every reader means the same folder; env is read at call time.

const os = require('os');
const path = require('path');

const CONFIG_DIR_ENV = 'CLAUDE_CONFIG_DIR';
const DEFAULT_FOLDER = '.claude';

function claudeConfigDir(env = process.env) {
  return (env && env[CONFIG_DIR_ENV]) || path.join(os.homedir(), DEFAULT_FOLDER);
}

module.exports = { CONFIG_DIR_ENV, DEFAULT_FOLDER, claudeConfigDir };
