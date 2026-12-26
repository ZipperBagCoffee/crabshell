'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { normalizePath } = require('../transcript-utils');
const { shellWords, shellWriteTargets, toolDialect } = require('./shell-writes');
const { fileWrites, shellCommand } = require('./tool-shape');
const { readSessionState, writeSessionState } = require('./session-state');
const { sessionId } = require('./turn-id');

const ADVISORY_STATE_NAME = 'path-advisory';

const WINDOWS = process.platform === 'win32';
// Windows folders ignore case, so ".CRABSHELL" is the same folder there.
const MEMORY_PATH_PATTERN = WINDOWS ? /\.crabshell(?:[/\\]|$)/i : /\.crabshell(?:[/\\]|$)/;
const MEMORY_PATH_SEGMENT = '.crabshell/';

function resolveDotsInPath(normalizedPath) {
  const parts = normalizedPath.split('/');
  const resolved = [];
  for (const part of parts) {
    if (part === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      }
    } else if (part !== '.') {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function hasShellVariable(value) {
  return /^\$|\/\$|^~\/|^~$|\$\{|\$\(|`/.test(value);
}

// Folder variables whose value is known when a command or path is read: { NAME: path }.
// The current folder ($PWD) is not here: it moves with cd, so the shell reader places it.
function knownFolders(projectDir) {
  const home = normalizePath(os.homedir());
  return { CLAUDE_PROJECT_DIR: projectDir, PROJECT_DIR: projectDir, HOME: home, USERPROFILE: home };
}

function resolveShellVariables(normalizedPath, projectDir) {
  let resolved = normalizedPath;
  const folders = knownFolders(projectDir);
  resolved = resolved.replace(/^~(?=\/|$)/, folders.HOME);

  for (const [varName, value] of Object.entries(folders)) {
    resolved = resolved.split('${' + varName + '}').join(value);
    resolved = resolved.replace(new RegExp('\\$' + varName + '(?=/|$)', 'g'), value);
  }

  return resolved;
}

function hasUnresolvedVariables(value) {
  return /\$[A-Za-z_]|\$\{|\$\(|`/.test(value);
}

// Windows paths are case-insensitive ("c:/users" and "C:/Users" are one folder).
function startsWithPath(value, prefix) {
  return WINDOWS ? value.toLowerCase().startsWith(prefix.toLowerCase()) : value.startsWith(prefix);
}

// Forward slashes, single separators ("C:\\\\x" in code is one folder), a trailing
// slash after a bare ".crabshell", and Git Bash forms (/c/Users, /tmp) on Windows.
function canonicalPath(value) {
  let result = normalizePath(value).replace(/(?!^)\/{2,}/g, '/');
  if (/\.crabshell$/i.test(result)) result += '/';
  if (WINDOWS) {
    const drive = /^\/([A-Za-z])(\/|$)/.exec(result);
    if (drive) result = drive[1].toUpperCase() + ':/' + result.slice(drive[0].length);
    else if (/^\/tmp(\/|$)/.test(result)) result = normalizePath(os.tmpdir()).replace(/\/+$/, '') + result.slice(4);
  }
  return result;
}

function checkPath(filePath, projectDir) {
  const normalized = canonicalPath(filePath);
  const normalizedProject = normalizePath(projectDir);

  if (!MEMORY_PATH_PATTERN.test(normalized)) {
    return { targets: false, valid: true };
  }

  let pathToValidate = normalized;
  if (hasShellVariable(normalized)) {
    const resolved = resolveShellVariables(normalized, normalizedProject);
    if (hasUnresolvedVariables(resolved)) {
      // valid:false keeps the old answer for direct callers; evaluatePathPolicy
      // treats an unresolved path as undecidable and does not block on it.
      return { targets: true, valid: false, unresolved: true };
    }
    pathToValidate = resolved;
  }

  const resolvedPath = resolveDotsInPath(canonicalPath(pathToValidate));
  const resolvedProject = resolveDotsInPath(normalizedProject);
  const expectedPrefix = resolvedProject.replace(/\/+$/, '') + '/' + MEMORY_PATH_SEGMENT;
  if (startsWithPath(resolvedPath, expectedPrefix)) {
    return { targets: true, valid: true };
  }
  // Scratch copies and test fixtures live under the OS temp folder.
  const tempRoot = resolveDotsInPath(normalizePath(os.tmpdir())).replace(/\/+$/, '') + '/';
  if (startsWithPath(resolvedPath, tempRoot)) {
    return { targets: true, valid: true, temporary: true };
  }

  // A relative path that stays below the working folder is this project's (the
  // hook sees one command; a folder change in an earlier command is invisible).
  if (!/^(?:[A-Za-z]:\/|\/|~)/.test(resolvedPath) && !/^\.\.(\/|$)/.test(resolvedPath)) {
    return { targets: true, valid: true };
  }

  return { targets: true, valid: false };
}

function deny(reason, diagnostic) {
  return { reason, diagnostic };
}

function advise(targetPath, projectDir, diagnostic) {
  return {
    advisory: `[CRABSHELL] "${targetPath}" is another project's Crabshell folder; this project's is ${normalizePath(projectDir)}/.crabshell/. Reading it is allowed. Do not treat it as this project's memory or documents.`,
    diagnostic,
  };
}

// Target project root for a path pointing at another project's .crabshell/, used to
// send the advisory at most once per session and target project.
function targetProjectKey(filePath, projectDir) {
  let resolved = canonicalPath(filePath);
  if (hasShellVariable(resolved)) {
    resolved = resolveShellVariables(resolved, normalizePath(projectDir));
  }
  resolved = resolveDotsInPath(canonicalPath(resolved));
  const match = resolved.match(/^(.*?)\/\.crabshell(?:\/|$)/i);
  const root = match ? (match[1] || '/') : resolved;
  return WINDOWS ? root.toLowerCase() : root;
}

function adviseOnce(hookData, targetPath, projectDir, diagnostic) {
  const session = sessionId(hookData || {});
  if (session) {
    const key = targetProjectKey(targetPath, projectDir);
    const state = readSessionState(projectDir, session, ADVISORY_STATE_NAME, null) || {};
    const advised = Array.isArray(state.advisedProjects) ? state.advisedProjects : [];
    if (advised.includes(key)) return null;
    try {
      writeSessionState(projectDir, session, ADVISORY_STATE_NAME, {
        advisedProjects: [...advised, key],
      });
    } catch { /* fail-open: still return the advisory if state cannot be written */ }
  }
  return advise(targetPath, projectDir, diagnostic);
}

// What a shell call writes (core/shell-writes), with this project's and the user's folders known:
// [{ path, remove, folder }], paths in the form the checks compare.
function shellCallTargets(hookData, projectDir) {
  const command = shellCommand(hookData);
  if (!command) return [];
  const folders = knownFolders(normalizePath(path.resolve(projectDir)));
  return shellWriteTargets(command, { dialect: toolDialect(hookData.tool_name), folders })
    .map(target => ({ ...target, path: canonicalPath(target.path) }));
}

// The files among them, as paths (a folder that is only made is not one).
function shellCallFiles(hookData, projectDir) {
  return shellCallTargets(hookData, projectDir).filter(target => !target.folder).map(target => target.path);
}

// The call is read by its shape (core/tool-shape), whatever the tool is named: a shell
// call, a file write, or — a call with a path that is neither — a read.
function evaluatePathPolicy(hookData, projectDir) {
  if (!hookData || !hookData.tool_input || typeof hookData.tool_input !== 'object') return null;
  const toolName = hookData.tool_name || 'tool';
  const input = hookData.tool_input;
  const normalizedProject = normalizePath(projectDir);
  const command = shellCommand(hookData);
  const writes = command ? [] : fileWrites(hookData);

  // Reading another project's .crabshell is harmless; the model is told once per session and target project.
  if (!command && writes.length === 0) {
    const filePath = [input.file_path, input.path, input.notebook_path].find(value => typeof value === 'string' && value) || '';
    if (!filePath) return null;
    const result = checkPath(filePath, projectDir);
    if (!result.targets || result.valid || result.unresolved) return null;
    const normalizedFile = normalizePath(filePath);
    if (isPluginGlobalConfig(normalizedFile)) return null;
    return adviseOnce(hookData, normalizedFile, projectDir, `[PATH_GUARD] ${toolName} of another project's .crabshell: ${normalizedFile}`);
  }

  // A shell call: block only when another project's .crabshell path is a write target; a word
  // that names one otherwise is a read.
  if (command) {
    if (!/\.crabshell/i.test(command)) return null;
    const foreign = value => {
      const result = checkPath(value, projectDir);
      return result.targets && !result.valid && !result.unresolved;
    };
    const written = shellCallTargets(hookData, projectDir).find(target => foreign(target.path));
    if (written) {
      const target = normalizePath(written.path);
      return deny(
        `Wrong .crabshell/ path in ${toolName} command. The command writes "${target}" but the project root is "${normalizedProject}". Use "${normalizedProject}/.crabshell/" instead.`,
        `[PATH_GUARD] Blocked ${toolName} write to another project's .crabshell: ${target}`
      );
    }
    for (const word of shellWords(command, { dialect: toolDialect(toolName) })) {
      const target = normalizePath(word);
      // A drive's root is no project: "\.crabshell/" is a search pattern.
      if (/^(?:[a-z]:)?\/+\.crabshell\b/i.test(target) || !foreign(word) || isPluginGlobalConfig(target)) continue;
      const result = adviseOnce(hookData, target, projectDir, `[PATH_GUARD] ${toolName} reads another project's .crabshell: ${target}`);
      if (result) return result;
    }
    return null;
  }

  for (const write of writes) {
    const result = evaluateWrite(write, toolName, projectDir);
    if (result) return result;
  }
  return null;
}

function evaluateWrite(write, toolName, projectDir) {
  const filePath = normalizePath(write.path);
  const pathResult = checkPath(filePath, projectDir);
  if (pathResult.targets && !pathResult.valid && !pathResult.unresolved && !isPluginGlobalConfig(filePath)) {
    const normalizedProject = normalizePath(projectDir);
    return deny(
      `Wrong .crabshell/ path in ${toolName}. The call writes "${filePath}" but the project root is "${normalizedProject}". Use "${normalizedProject}/.crabshell/" instead.`,
      `[PATH_GUARD] Blocked ${toolName} write to another project's .crabshell: ${filePath}`
    );
  }

  const isLogbook = WINDOWS ? filePath.toLowerCase().endsWith('memory/logbook.md') : filePath.endsWith('memory/logbook.md');

  if ((write.kind === 'edit' || (write.kind === 'patch' && typeof write.content !== 'string')) && isLogbook) {
    const label = write.kind === 'patch' ? toolName : 'Edit';
    return deny(
      `logbook.md is append-only. Append through scripts/append-memory.js (save-memory or memory-delta skill), not ${label}.`,
      `[PATH_GUARD] Blocked ${label} on logbook.md: ${filePath}`
    );
  }

  if ((write.kind === 'whole' || (write.kind === 'patch' && typeof write.content === 'string')) && isLogbook) {
    const newLineCount = write.content.split(/\r?\n/).length;
    const nativePath = filePath.replace(/\//g, path.sep);
    if (fs.existsSync(nativePath)) {
      try {
        const existingLineCount = fs.readFileSync(nativePath, 'utf8').split(/\r?\n/).length;
        if (newLineCount < existingLineCount) {
          const label = write.kind === 'patch' ? toolName : 'Write';
          return deny(
            `This write would shrink logbook.md from ${existingLineCount} to ${newLineCount} lines. logbook.md is append-only: use scripts/append-memory.js to append entries.`,
            `[PATH_GUARD] Blocked ${label} shrink on logbook.md: ${existingLineCount} → ${newLineCount} lines`
          );
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

// The plugin's own user-level settings file (~/.crabshell/config.json).
function isPluginGlobalConfig(normalizedPath) {
  const config = normalizePath(os.homedir()) + '/.crabshell/config.json';
  return normalizedPath.length === config.length && startsWithPath(normalizedPath, config);
}

module.exports = {
  canonicalPath,
  checkPath,
  evaluatePathPolicy,
  hasShellVariable,
  hasUnresolvedVariables,
  resolveDotsInPath,
  resolveShellVariables,
  shellCallFiles,
  shellCallTargets,
};
