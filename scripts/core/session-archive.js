'use strict';

// Session logs that nothing wrote for as long as session state is kept (30 days) move, unchanged, from sessions/ to
// sessions/archive/. Nothing is deleted; the deep memory search reads both folders.

const fs = require('fs');
const path = require('path');
const { SESSION_STATE_MAX_AGE_MS } = require('../constants');

const ARCHIVE_DIR = 'archive';

// The files of sessions/ last written more than 30 days ago, by name.
function oldSessionLogs(sessionsDir, now = Date.now()) {
  if (!fs.existsSync(sessionsDir)) return [];
  return fs.readdirSync(sessionsDir).filter(name => {
    const stat = fs.statSync(path.join(sessionsDir, name), { throwIfNoEntry: false });
    return stat && stat.isFile() && now - stat.mtimeMs > SESSION_STATE_MAX_AGE_MS;
  });
}

// Moves them and returns the names moved. A file that cannot be moved, or whose name the archive
// already has, stays where it is.
function archiveSessionLogs(sessionsDir, now = Date.now()) {
  const archive = path.join(sessionsDir, ARCHIVE_DIR);
  return oldSessionLogs(sessionsDir, now).filter(name => {
    const target = path.join(archive, name);
    try {
      fs.mkdirSync(archive, { recursive: true });
      if (fs.existsSync(target)) return false;
      fs.renameSync(path.join(sessionsDir, name), target);
      return true;
    } catch { return false; }
  });
}

module.exports = { ARCHIVE_DIR, archiveSessionLogs, oldSessionLogs };
