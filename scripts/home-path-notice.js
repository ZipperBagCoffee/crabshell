'use strict';
// D188_T005: RULES "Personal data: never commit … home-folder paths" as a notice. After a
// successful git commit, the lines that commit adds are searched for the user's home folder
// path, and the model is told file:line so it can amend before pushing. It never blocks,
// never echoes the matched text, and is silent on any failure (fail-open). Lines the commit
// removes are not read, so a commit that deletes a leak is not flagged.
//
// The path is never written into the code: every spelling is built at run time from
// os.homedir() (or the home a caller passes), one segment at a time:
//   - native, with any run of / or \ between segments: C:\Users\me, C:/Users/me, the
//     JSON-escaped C:\\Users\\me, and /home/me on a POSIX home;
//   - without the drive's colon for a drive-letter home (/c/Users/me): Git Bash, and inside
//     the WSL and Cygwin mount paths /mnt/c/... and /cygdrive/c/...;
//   - the Claude projects-folder name (every character but A-Z, a-z, 0-9 becomes -):
//     C--Users-me, -home-me.
// Case is ignored. A spelling must end where the home folder's name ends.

const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { shellCommand } = require('./core/tool-shape');
const { isGitCommit, isToolFailure } = require('./core/command-observation');
const { readCodexCommandResult } = require('./core/host-tool-result');

const DEFAULTS = Object.freeze({
  maxShown: 5, // places named in the notice; the rest are counted
  timeoutMs: 5000, // the git call; the Codex hook gives the whole event 10 s
  maxBuffer: 64 * 1024 * 1024, // a large commit is read whole instead of failing silently
});

const SEPARATOR = '[\\\\/]+';
const WORD = '[\\p{L}\\p{N}_]';
// Claude names a project folder by its path with every non-alphanumeric character as "-".
const CLAUDE_FOLDER_CHARACTER = /[^a-zA-Z0-9]/g;
const DRIVE = /^([A-Za-z]):$/;

// Only syntax characters: the pattern has the u flag, where escaping any other character is an error.
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');

// One RegExp that matches every spelling of the home folder, or null when the home names no
// folder below a root ('', '/', 'C:\'): such a pattern would match every path.
function homePathPattern(home = os.homedir()) {
  if (typeof home !== 'string') return null;
  const segments = home.split(/[\\/]+/).filter(Boolean);
  const drive = segments.length && DRIVE.test(segments[0]) ? segments.shift().match(DRIVE)[1] : null;
  if (!segments.length) return null;
  const tail = segments.map(escapeRegExp).join(SEPARATOR);
  const forms = [];
  if (drive) {
    forms.push(`(?<!${WORD})${escapeRegExp(drive)}:${SEPARATOR}${tail}`);
    // A mount prefix (/mnt, /cygdrive) may stand before it, so no left boundary.
    forms.push(`${SEPARATOR}${escapeRegExp(drive)}${SEPARATOR}${tail}`);
  } else {
    forms.push(`(?<!${WORD})${SEPARATOR}${tail}`);
  }
  // The folder-name spelling only while the last segment keeps a character of its own:
  // a name made only of other characters turns into dashes that name nobody.
  const last = segments[segments.length - 1];
  if (/[a-zA-Z0-9]/.test(last)) {
    const dashed = home.replace(/[\\/]+$/, '').replace(CLAUDE_FOLDER_CHARACTER, '-');
    forms.push(`(?<![\\p{L}\\p{N}_-])${escapeRegExp(dashed)}`);
  }
  return new RegExp(`(?:${forms.join('|')})(?!${WORD})`, 'iu');
}

// 1-based numbers of the lines of a text that hold the home folder path.
function homePathLines(text, options = {}) {
  const pattern = options.pattern || homePathPattern(options.home === undefined ? os.homedir() : options.home);
  if (!pattern || typeof text !== 'string') return [];
  const found = [];
  text.split('\n').forEach((line, index) => { if (pattern.test(line)) found.push(index + 1); });
  return found;
}

// A diff file name as git printed it: quoted when it holds a quote, a backslash or a
// control character (core.quotePath=false keeps other characters as they are), and
// followed by a tab when it holds a space.
function diffPath(raw) {
  const text = raw.replace(/\r$/, '').replace(/\t$/, '');
  if (text.startsWith('"')) {
    try { return JSON.parse(text); } catch { return text.slice(1, -1); }
  }
  return text;
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// The lines a diff adds: [{ file, line, text }], line numbered in the new file. Read by
// state, not by prefix: inside a hunk its header's counts decide which lines are content,
// so an added line whose text starts with "++" is still an added line, and "+++" is a file
// header only before a hunk.
function addedLines(diff, options = {}) {
  const prefix = options.dstPrefix === undefined ? 'b/' : options.dstPrefix;
  const added = [];
  let file = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of String(diff || '').split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith('\\')) continue; // "\ No newline at end of file"
      if (line.startsWith('+')) {
        if (file) added.push({ file, line: newLine, text: line.slice(1).replace(/\r$/, '') });
        newLine++;
        newLeft--;
        continue;
      }
      if (line.startsWith('-')) { oldLeft--; continue; }
      if (line.startsWith(' ')) { newLine++; oldLeft--; newLeft--; continue; }
      // Not hunk content, so the counts were off: the hunk ends and the line is read below.
      oldLeft = 0;
      newLeft = 0;
    }
    if (line.startsWith('diff ')) { file = null; continue; }
    if (line.startsWith('+++ ')) {
      const name = diffPath(line.slice(4));
      file = name === '/dev/null' ? null : name.startsWith(prefix) ? name.slice(prefix.length) : name;
      continue;
    }
    const hunk = line.match(HUNK);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLine = Number(hunk[2]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    }
  }
  return added;
}

// Where a diff adds the home folder path: [{ file, line }].
function homePathHits(diff, options = {}) {
  const pattern = options.pattern || homePathPattern(options.home === undefined ? os.homedir() : options.home);
  if (!pattern) return [];
  return addedLines(diff, options).filter(item => pattern.test(item.text)).map(({ file, line }) => ({ file, line }));
}

// The arguments fix the format whatever the user's git config says (colour, external diff,
// prefixes, quoted names); a merge is read against its first parent.
const SHOW_ARGS = Object.freeze(['-c', 'core.quotePath=false', 'show', '--format=', '--unified=0', '--no-color',
  '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '-m', '--first-parent', 'HEAD']);

function runGit(args, cwd, options = {}) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    timeout: options.timeoutMs || DEFAULTS.timeoutMs, maxBuffer: options.maxBuffer || DEFAULTS.maxBuffer,
  });
}

// The commit ran where the shell ran: the call's own workdir, else the session's cwd. The
// project folder is the last resort; in a worktree session it is a different checkout.
function commitDir(payload, projectDir) {
  const base = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : projectDir;
  const workdir = payload.tool_input && typeof payload.tool_input.workdir === 'string' ? payload.tool_input.workdir : '';
  return workdir ? path.resolve(base || '.', workdir) : base;
}

// A shell call that ran git commit and ended without failing, in the foreground. A
// background launch has not committed yet when the hook runs. Claude sends a failed call
// to PostToolUseFailure; Codex sends it to PostToolUse with the output as plain text, so
// its exit code comes from the command's record in the Codex transcript, when there is one.
function finishedCommit(payload, projectDir, options = {}) {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.hook_event_name === 'PostToolUseFailure' || payload.is_interrupt === true) return false;
  const command = shellCommand(payload);
  if (!command || !isGitCommit(command)) return false;
  const response = payload.tool_response;
  if (isToolFailure(response) || isToolFailure(payload) || payload.tool_result_is_error === true) return false;
  if (payload.tool_input && payload.tool_input.run_in_background === true) return false;
  if (response && typeof response === 'object'
    && (response.backgroundTaskId != null || response.background_task_id != null || response.running === true
      || /^(running|pending|in_progress|in-progress)$/i.test(response.status || ''))) return false;
  if (options.host === 'codex') {
    const native = readCodexCommandResult(payload, projectDir);
    if (native && (native.interrupted || native.status !== 'completed' || (native.exit_code !== null && native.exit_code !== 0))) return false;
  }
  return true;
}

function noticeText(hits, maxShown = DEFAULTS.maxShown) {
  const limit = Number.isInteger(maxShown) && maxShown > 0 ? maxShown : DEFAULTS.maxShown;
  const shown = hits.slice(0, limit).map(hit => `${hit.file}:${hit.line}`);
  const more = hits.length > limit ? `, and ${hits.length - limit} more` : '';
  return `[CRABSHELL] The last commit adds your home folder path: ${shown.join(', ')}${more}. Amend it before pushing (RULES: Personal data).`;
}

// PostToolUse of a shell call: the notice, or null. options: host ('claude' by default),
// home, maxShown, timeoutMs, maxBuffer, and runGit(args, cwd, options) in place of git.
function homePathNotice(payload, projectDir, options = {}) {
  try {
    if (!finishedCommit(payload, projectDir, options)) return null;
    const pattern = homePathPattern(options.home === undefined ? os.homedir() : options.home);
    if (!pattern) return null;
    const cwd = commitDir(payload, projectDir);
    if (!cwd) return null;
    const diff = (options.runGit || runGit)([...SHOW_ARGS], cwd, options);
    const hits = homePathHits(diff, { pattern });
    return hits.length ? noticeText(hits, options.maxShown) : null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  DEFAULTS, SHOW_ARGS, addedLines, commitDir, finishedCommit, homePathHits, homePathLines,
  homePathNotice, homePathPattern, noticeText,
};
