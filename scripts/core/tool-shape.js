'use strict';
// What a tool call does, read from the shape of its input — and, once it has run, of
// its response — never from the tool's name (D143 §6). Hosts give the same action
// different names (Claude Bash and PowerShell, Codex exec_command, an MCP shell; Claude
// Write/Edit/NotebookEdit, Codex apply_patch, an MCP file writer), so a list of names
// misses every name it was not written for. Malformed input yields "neither" and never
// throws: hooks fail open.

// Codex apply_patch carries its patch in tool_input.command; this envelope and its file
// headers are that host's patch format (https://learn.chatgpt.com/docs/hooks).
const PATCH_START = /^\s*\*\*\* Begin Patch\b/;
const PATCH_HEADER = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/;

// After the call ran, a tool-content result (a list, or an object carrying a `content`
// list and none of these process-output fields — the MCP tool result) means `command`
// was some other tool's argument. Any other response stays a shell result: Claude
// Bash/PowerShell Output, Codex text, exec status objects ({ status, session_id }).
const PROCESS_OUTPUT_FIELDS = ['stdout', 'stderr', 'output', 'exit_code', 'exitCode', 'interrupted'];

function inputOf(payload) {
  const input = payload && typeof payload === 'object' ? payload.tool_input : null;
  return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
}

// The same patch handed to apply_patch through a shell tool: the whole command is
// "apply_patch <<'MARK' … MARK" and the heredoc body is the patch.
const SHELL_PATCH = /^\s*apply_patch[ \t]+<<-?[ \t]*(['"]?)([A-Za-z_][\w.-]*)\1[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\2\s*$/;

function patchText(input) {
  if (typeof input.command !== 'string') return null;
  if (PATCH_START.test(input.command)) return input.command;
  const shell = SHELL_PATCH.exec(input.command);
  return shell && PATCH_START.test(shell[3]) ? shell[3] : null;
}

function isToolContentResult(response) {
  if (Array.isArray(response)) return true;
  return Boolean(response) && typeof response === 'object' && Array.isArray(response.content)
    && !PROCESS_OUTPUT_FIELDS.some(field => Object.prototype.hasOwnProperty.call(response, field));
}

// The shell command a call runs, or null. Codex's older exec_command spelled it `cmd`.
function shellCommand(payload) {
  const input = inputOf(payload);
  if (!input || patchText(input)) return null;
  const command = typeof input.command === 'string' ? input.command : typeof input.cmd === 'string' ? input.cmd : null;
  if (!command || !command.trim()) return null;
  if (isToolContentResult(payload.tool_response)) return null;
  return command;
}

function patchWrites(text) {
  const writes = [];
  let adding = null;
  let updating = null; // an Update File section: its + and - lines (D215)
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(PATCH_HEADER);
    if (header) {
      adding = null;
      updating = null;
      const write = { path: header[2].trim(), kind: 'patch' };
      if (header[1] === 'Add File') { write.content = ''; adding = write; adding.lines = []; }
      if (header[1] === 'Update File') { write.added = []; write.removed = []; updating = write; }
      writes.push(write);
    } else if (adding && line.startsWith('+')) {
      adding.lines.push(line.slice(1));
    } else if (updating && (line.startsWith('+') || line.startsWith('-'))) {
      (line.startsWith('+') ? updating.added : updating.removed).push(line.slice(1));
    } else if (/^\*\*\* /.test(line)) {
      adding = null;
      updating = null;
    }
  }
  return writes.map(({ lines, ...write }) => (lines ? { ...write, content: lines.join('\n') } : write));
}

// Every file the call writes: [{ path, kind, ... }] — kind 'whole' (path + content),
// 'edit' (path + old/new string), 'cell' (a notebook cell), 'patch' (a patch file
// section; Add File sections carry their content). [] when the call writes no file.
function fileWrites(payload) {
  const input = inputOf(payload);
  if (!input) return [];
  const patch = patchText(input);
  if (patch) return patchWrites(patch);
  const filePath = [input.file_path, input.notebook_path, input.path].find(value => typeof value === 'string' && value);
  if (!filePath) return [];
  if (typeof input.content === 'string') return [{ path: filePath, kind: 'whole', content: input.content }];
  if (Array.isArray(input.edits) && input.edits.length > 0) {
    const writes = [];
    for (const edit of input.edits) {
      if (!edit || typeof edit !== 'object') continue;
      const oldString = typeof edit.old_string === 'string' ? edit.old_string
        : typeof edit.Target === 'string' ? edit.Target : null;
      const newString = typeof edit.new_string === 'string' ? edit.new_string
        : typeof edit.Replacement === 'string' ? edit.Replacement : null;
      if (oldString !== null && newString !== null) {
        writes.push({ path: filePath, kind: 'edit', oldString, newString, replaceAll: edit.replace_all === true });
      }
    }
    if (writes.length > 0) return writes;
  }
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    return [{ path: filePath, kind: 'edit', oldString: input.old_string, newString: input.new_string, replaceAll: input.replace_all === true }];
  }
  if (typeof input.new_source === 'string') return [{ path: filePath, kind: 'cell' }];
  return [];
}

const isShellCall = payload => shellCommand(payload) !== null;
const isFileWrite = payload => fileWrites(payload).length > 0;
const writtenPaths = payload => fileWrites(payload).map(write => write.path);

// A transcript tool_use block ({ name, input }) in the hook payload's shape.
function transcriptCall(block) {
  return block && typeof block === 'object' ? { tool_name: block.name, tool_input: block.input } : null;
}

// The text of a shell command that the shell runs as commands: every quoted string,
// heredoc body, PowerShell here-string (@'…'@, @"…"@) and comment becomes a space, so
// words that are only data (an echo argument, a script fed to python on stdin) are not
// read as commands. A command substitution inside double quotes ("$(…)") is commands again,
// and so is the quoted argument a shell runs (`bash -c "…"`, `pwsh -Command "…"`, `cmd /c "…"`).
// A shell (a command word, any path, .exe or not) and the flags that make it run its next
// argument as commands.
const SHELL_COMMAND_FLAGS = [
  [/^(?:bash|sh|zsh|dash|ksh|fish)$/, /^-[a-z]*c[a-z]*$/], // -c, or combined short flags such as -lc
  [/^(?:pwsh|powershell)$/, /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i], // -Command or any prefix PowerShell accepts
  [/^cmd$/, /^\/[ck]$/i], // /c runs and exits, /k runs and stays
];

function shellName(word) {
  const name = String(word).replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
  return SHELL_COMMAND_FLAGS.some(([shell]) => shell.test(name)) ? name : null;
}

function endsWithShellCommandFlag(out) {
  const segment = out.slice(Math.max(...[';', '&', '|', '(', ')', '\n'].map(mark => out.lastIndexOf(mark))) + 1);
  const words = segment.trim().split(/\s+/);
  const flag = words.pop();
  return Boolean(flag) && words.some(word => {
    const name = shellName(word);
    return Boolean(name) && SHELL_COMMAND_FLAGS.some(([shell, flags]) => shell.test(name) && flags.test(flag));
  });
}

function commandText(command) {
  const text = String(command);
  const heredocs = []; // { word, tabs }: bodies that start after the next line end
  let i = 0;
  const skipBodies = () => {
    while (heredocs.length) {
      const { word, tabs } = heredocs.shift();
      while (i < text.length) {
        const end = text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
        let line = text.slice(i, end).replace(/\r$/, '');
        if (tabs) line = line.replace(/^\t+/, '');
        i = end + 1;
        if (line === word) break;
      }
    }
  };
  const heredocOperator = () => {
    i += 2;
    const tabs = text[i] === '-';
    if (tabs) i++;
    while (text[i] === ' ' || text[i] === '\t') i++;
    let word = '';
    while (i < text.length && !/[\s;&|<>()]/.test(text[i])) {
      const char = text[i];
      if (char === "'" || char === '"') {
        const end = text.indexOf(char, i + 1) < 0 ? text.length : text.indexOf(char, i + 1);
        word += text.slice(i + 1, end);
        i = end + 1;
      } else if (char === '\\') { word += text[i + 1] || ''; i += 2; }
      else { word += char; i++; }
    }
    if (word) heredocs.push({ word, tabs });
  };
  const doubleQuoted = () => {
    let out = '';
    for (i++; i < text.length;) {
      const char = text[i];
      if (char === '"') { i++; break; }
      if (char === '\\' || char === '`') i += 2; // POSIX and PowerShell escapes
      else if (char === '$' && text[i + 1] === '(') { i += 2; out += ` ${code(')')} `; }
      else i++;
    }
    return out;
  };
  const quotedValue = () => {
    const quote = text[i];
    let value = '';
    for (i++; i < text.length;) {
      const char = text[i];
      if (char === quote) { i++; break; }
      if (quote === '"' && char === '\\' && /["\\$`]/.test(text[i + 1] || '')) { value += text[i + 1]; i += 2; }
      else { value += char; i++; }
    }
    return value;
  };
  const quotedShell = () => {
    const start = i;
    const name = shellName(quotedValue());
    if (!name) i = start;
    return name;
  };
  function code(closer) {
    let out = '';
    let shell = null;
    let depth = 0;
    while (i < text.length) {
      const char = text[i];
      if (char === ')' && closer && depth === 0) { i++; return out; }
      if ((char === "'" || char === '"') && endsWithShellCommandFlag(out)) out += ` ${commandText(quotedValue())} `;
      else if ((char === "'" || char === '"') && (shell = quotedShell())) out += ` ${shell} `;
      else if (char === "'") {
        i = text.indexOf("'", i + 1) < 0 ? text.length : text.indexOf("'", i + 1) + 1;
        out += ' ';
      } else if (char === '"') out += ` ${doubleQuoted()} `;
      else if (char === '@' && /^['"]\r?\n/.test(text.slice(i + 1, i + 4))) {
        const end = text.indexOf(`\n${text[i + 1]}@`, i + 2);
        i = end < 0 ? text.length : end + 3;
        out += ' ';
      } else if (char === '\\' || char === '`') {
        out += /[\r\n]/.test(text[i + 1] || '') ? ' ' : char + (text[i + 1] || '');
        i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 3 : 2;
      } else if (char === '#' && (i === 0 || /[\s;&|()]/.test(text[i - 1]))) {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (text.startsWith('<<<', i)) { out += ' '; i += 3; }
      else if (text.startsWith('<<', i)) { heredocOperator(); out += ' '; }
      else if (char === '\n') { out += '\n'; i++; skipBodies(); }
      else {
        if (char === '(') depth++;
        else if (char === ')' && depth > 0) depth--;
        out += char;
        i++;
      }
    }
    return out;
  }
  return code(null);
}

// A `git commit` the shell runs: anywhere among its commands (after `cd x &&`, a wrapper
// such as `rtk`, on any line), never inside a quoted string or heredoc body.
function isGitCommit(command) {
  return typeof command === 'string' && /\bgit[ \t]+commit\b/.test(commandText(command));
}

function responseText(toolResponse) {
  if (toolResponse === undefined || toolResponse === null) return '';
  if (typeof toolResponse === 'string') return toolResponse;
  try { return JSON.stringify(toolResponse); } catch { return String(toolResponse); }
}

function getExitCode(toolResponse) {
  if (toolResponse && typeof toolResponse === 'object') {
    for (const key of ['exitCode', 'exit_code', 'code']) {
      if (typeof toolResponse[key] === 'number') return toolResponse[key];
    }
    for (const key of ['metadata', 'result', 'details']) {
      const nested = getExitCode(toolResponse[key]);
      if (nested !== null) return nested;
    }
    return null;
  }
  const match = responseText(toolResponse).match(/^(?:Error:\s*)?(?:Process exited with code|Exit code|exit_code):?\s+(-?\d+)\s*$/im);
  return match ? Number(match[1]) : null;
}

function isToolFailure(toolResponse) {
  if (toolResponse && typeof toolResponse === 'object') {
    if (toolResponse.is_error === true || toolResponse.isError === true || toolResponse.interrupted === true
      || toolResponse.success === false || toolResponse.error || toolResponse.signal
      || /^(error|failed|interrupted|cancelled|canceled|timed_out)$/i.test(toolResponse.status || '')) return true;
    if (['metadata', 'result', 'details'].some(key => isToolFailure(toolResponse[key]))) return true;
  }
  // Codex answers a rejected apply_patch in plain text, with no status field (as the response
  // itself or in its output field).
  const exitCode = getExitCode(toolResponse);
  if (exitCode !== null) return exitCode !== 0;
  if (toolResponse && typeof toolResponse === 'object' && toolResponse.success === true) return false;
  const plain = typeof toolResponse === 'string' ? toolResponse : (toolResponse && typeof toolResponse.output === 'string' ? toolResponse.output : '');
  return /^\s*(?:apply_patch verification failed|Failed to apply patch)\b/i.test(plain);
}

module.exports = { commandText, fileWrites, isFileWrite, isGitCommit, isShellCall, isToolFailure, shellCommand, transcriptCall, writtenPaths };
