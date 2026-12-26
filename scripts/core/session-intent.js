'use strict';

const fs = require('fs');
const path = require('path');
const { claudeConfigDir } = require('./claude-config-dir');
const { isAgyEntry, lastAgyUserMessage } = require('./agy-transcript');

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(block => block && block.type === 'text' && block.text).map(block => block.text).join('\n');
}

// Each line of a transcript file, read in chunks so a large transcript is never held
// whole. `visit` returns true to stop early.
function eachTranscriptLine(transcriptPath, visit) {
  const fd = fs.openSync(transcriptPath, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let rest = Buffer.alloc(0);
    for (let position = 0; ;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, position);
      const data = read > 0 ? Buffer.concat([rest, buffer.subarray(0, read)]) : rest;
      position += read;
      let start = 0;
      for (let newline = data.indexOf(0x0a); newline !== -1; newline = data.indexOf(0x0a, start)) {
        if (visit(data.subarray(start, newline).toString('utf8'))) return;
        start = newline + 1;
      }
      rest = Buffer.from(data.subarray(start));
      if (read === 0) {
        if (rest.length) visit(rest.toString('utf8'));
        return;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

// The text of a user message in one transcript entry of any host, '' for every other entry.
function userText(entry) {
  if (isAgyEntry(entry)) return lastAgyUserMessage(entry) || '';
  if (!entry || (entry.type !== 'human' && entry.type !== 'user')) return '';
  return contentText(entry.message && entry.message.content || entry.content).trim();
}

// Decides whether a session's end may write memory: every session with a user message is
// saved, whatever it asked for (D240). The first one settles it, so reading stops there.
function inspectSessionTranscript(transcriptPath) {
  if (!transcriptPath) return { persist: false, reason: 'missing-transcript' };
  let persist = false;
  try {
    eachTranscriptLine(transcriptPath, line => {
      let entry;
      try { entry = JSON.parse(line); } catch { return false; }
      persist = userText(entry) !== '';
      return persist;
    });
  } catch {
    return { persist: false, reason: 'unreadable-transcript' };
  }
  return { persist, reason: persist ? 'user-message' : 'no-user-message' };
}

function resolveClaudeTranscript(hookData = {}, options = {}) {
  const direct = hookData.transcript_path;
  if (typeof direct === 'string' && direct && fs.existsSync(direct)) return direct;
  if (!hookData.session_id) return null;

  const configRoot = claudeConfigDir();
  const projectsDir = options.projectsDir || path.join(configRoot, 'projects');
  try {
    if (!fs.existsSync(projectsDir)) return null;
    for (const project of fs.readdirSync(projectsDir)) {
      const candidate = path.join(projectsDir, project, `${hookData.session_id}.jsonl`);
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch {}
  return null;
}

module.exports = {
  contentText,
  inspectSessionTranscript,
  resolveClaudeTranscript,
};
