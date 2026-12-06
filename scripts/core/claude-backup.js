'use strict';

// Shared backup path and non-destructive move/copy helpers for clean-claude and
// clear-claude-memory. Never deletes user files: originals move or copy into
// <configDir>/crabshell-backup/<timestamp>/.

const fs = require('fs');
const path = require('path');

const BACKUP_ROOT_NAME = 'crabshell-backup';

function formatBackupTimestamp(now = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}_${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}

// Returns a unique path under <configDir>/crabshell-backup/<timestamp> without
// creating it on disk until a write/move actually runs.
function backupDirPath(configDir, now = new Date()) {
  const root = path.join(configDir, BACKUP_ROOT_NAME);
  const stamp = formatBackupTimestamp(now);
  let candidate = path.join(root, stamp);
  let suffix = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(root, `${stamp}-${suffix}`);
    suffix += 1;
  }
  return candidate;
}

function copyFileToBackup(srcPath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
}

// Moves a directory without deleting data; falls back to recursive copy + remove
// only when renameSync hits EXDEV (cross-device move).
function moveDirToBackup(srcDir, destDir) {
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  try {
    fs.renameSync(srcDir, destDir);
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      fs.cpSync(srcDir, destDir, { recursive: true });
      fs.rmSync(srcDir, { recursive: true, force: true });
      return;
    }
    throw error;
  }
}

module.exports = {
  BACKUP_ROOT_NAME,
  backupDirPath,
  copyFileToBackup,
  formatBackupTimestamp,
  moveDirToBackup,
};
