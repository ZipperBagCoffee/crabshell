'use strict';

const { readStdin } = require('./transcript-utils');

// Keep the host wrapper fail-open during background summarization (same as path-guard).
if (process.env.CRABSHELL_BACKGROUND === '1') process.exit(0);

const fs = require('fs');
const path = require('path');
const os = require('os');
const { getStorageRoot, getProjectDir, readJsonOrDefault } = require('./utils');
const { currentTurn } = require('./core/transcript');
const { claudeConfigDir } = require('./core/claude-config-dir');
const { shellCommand, transcriptCall } = require('./core/tool-shape');

// Web search providers, matched as whole words of a server name ("brave-search",
// "mcp-exa"). A bare "search" is not enough: "codebase-search" searches local code.
// The order is the preference when several are configured (exa first, then tavily,
// D159). A project replaces this list, and its order, with `searchTools` in
// .crabshell/memory/config.json (D169).
const DEFAULT_SEARCH_TOOLS = [
  'exa', 'tavily', 'brave', 'serper', 'perplexity', 'jina', 'firecrawl',
  'kagi', 'searxng', 'duckduckgo', 'ddg', 'websearch', 'web-search'
];

// Ordered search steps before built-in WebSearch is allowed (D207 AC11).
// A project overrides the list and order via `searchOrder` in .crabshell/memory/config.json.
// Each step is either an MCP step (matched by server name; e.g. exa and plugin:exa:exa are
// one step) or a command step (program + required arg groups in this turn's shell calls).
const BUILTIN_COMMAND_STEPS = {
  gemini: {
    id: 'gemini',
    type: 'command',
    program: 'agy',
    argGroups: [['--print', '-p']],
    example: 'agy --print "<query>"',
  },
  gpt: {
    id: 'gpt',
    type: 'command',
    program: 'codex',
    argGroups: [['--search'], ['exec']],
    example: 'codex --search exec "<query>"',
  },
};

const DEFAULT_SEARCH_ORDER = ['exa', 'tavily', 'gemini', 'gpt'];

const COMMAND_INSTALL_PATHS = {
  agy: ({ platform, localAppData, homeDir }) => {
    if (platform === 'win32') return localAppData ? [path.join(localAppData, 'agy', 'bin', 'agy.exe')] : [];
    return homeDir ? [path.join(homeDir, '.local', 'bin', 'agy')] : [];
  },
};

const SHELL_WRAPPERS = [
  [/^(?:bash|sh|zsh|dash|ksh|fish)$/, /^-[a-z]*c[a-z]*$/],
  [/^(?:pwsh|powershell)$/, /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i],
  [/^cmd$/, /^\/[ck]$/i],
];
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, ch => '\\' + ch);
const namePattern = name => new RegExp('(?:^|[^a-z0-9])' + escapeRegExp(name) + '(?:[^a-z0-9]|$)');

function readConfig(projectDir) {
  return readJsonOrDefault(path.join(getStorageRoot(projectDir), 'memory', 'config.json'), {}) || {};
}

// The search server names this project recognizes, in preference order.
function searchToolNames(projectDir) {
  const listed = readConfig(projectDir).searchTools;
  const names = Array.isArray(listed) ? listed.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim().toLowerCase()) : [];
  return names.length ? names : DEFAULT_SEARCH_TOOLS;
}

// A server's place in that order: the entry that is exactly its name, else the first name
// it matches as a whole word (so `searchTools` can place a plugin's `plugin:exa:exa` apart
// from a user's `exa`), or -1 for a server that is not a search server.
function searchRank(serverName, names) {
  const lower = String(serverName).toLowerCase();
  const exact = names.indexOf(lower);
  return exact !== -1 ? exact : names.findIndex(name => namePattern(name).test(lower));
}

// Modes: 'block' (default) | 'warn' | 'off'
function getMode(projectDir) {
  const config = readConfig(projectDir);
  if (typeof config.webGuard === 'string') {
    const mode = config.webGuard.toLowerCase();
    if (mode === 'warn' || mode === 'off' || mode === 'block') return mode;
  }
  return 'block';
}

// Claude Code keys ~/.claude.json projects by absolute path; compare slash- and
// (on Windows) case-insensitively.
function sameProjectPath(a, b) {
  const clean = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? clean(a).toLowerCase() === clean(b).toLowerCase() : clean(a) === clean(b);
}

// Claude Code's configuration folder (settings.json, plugins/, and .claude.json when set):
// CLAUDE_CONFIG_DIR, else ~/.claude (D171).
function claudeDir(overrides) {
  return (overrides && overrides.claudeDir) || claudeConfigDir();
}

// The user config Claude Code reads: .claude.json in the configuration folder when one is set
// (CLAUDE_CONFIG_DIR), else in home.
function userConfigFile(overrides) {
  const dir = (overrides && overrides.claudeDir) || process.env.CLAUDE_CONFIG_DIR;
  return (overrides && overrides.userConfigPath) || process.env.CRABSHELL_WEBGUARD_USER_CONFIG
    || path.join(dir || os.homedir(), '.claude.json');
}

const readJson = file => readJsonOrDefault(file, null);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// The settings files that apply here, from the user's to the project's local one; each later
// one overrides the one before.
function settingsFiles(claudeDirPath, projectDir) {
  return [path.join(claudeDirPath, 'settings.json'), path.join(projectDir, '.claude', 'settings.json'), path.join(projectDir, '.claude', 'settings.local.json')]
    .map(readJson).filter(Boolean);
}

// The plugins switched on for this project (D171).
function enabledPluginKeys(claudeDirPath, projectDir) {
  const state = {};
  for (const settings of settingsFiles(claudeDirPath, projectDir)) {
    if (isObject(settings.enabledPlugins)) Object.assign(state, settings.enabledPlugins);
  }
  return Object.keys(state).filter(key => state[key] === true);
}

// The servers an MCP file holds: its `mcpServers`, or a top level that is itself the list.
function serversIn(parsed) {
  if (!isObject(parsed)) return {};
  const servers = isObject(parsed.mcpServers) ? parsed.mcpServers : parsed;
  return Object.fromEntries(Object.entries(servers).filter(([, value]) => isObject(value)));
}

// The MCP servers of the enabled plugins installed for this project, read as Claude Code
// reads them: the plugin's root .mcp.json, then plugin.json `mcpServers` on top (the servers,
// a file, or a list of files and servers). Named as Claude Code names them:
// plugin:<plugin>:<server>. CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS turns them all off.
function pluginServers(claudeDirPath, projectDir) {
  if (process.env.CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS) return [];
  const installed = readJson(path.join(claudeDirPath, 'plugins', 'installed_plugins.json'));
  const plugins = installed && isObject(installed.plugins) ? installed.plugins : {};
  const found = [];
  for (const key of enabledPluginKeys(claudeDirPath, projectDir)) {
    const installs = Array.isArray(plugins[key]) ? plugins[key] : [];
    const install = installs.find(item => item && item.installPath && (item.scope === 'user' || (item.projectPath && sameProjectPath(item.projectPath, projectDir))));
    if (!install) continue;
    const root = install.installPath;
    let servers = serversIn(readJson(path.join(root, '.mcp.json')));
    const declared = (readJson(path.join(root, '.claude-plugin', 'plugin.json')) || {}).mcpServers;
    for (const item of Array.isArray(declared) ? declared : [declared]) {
      if (typeof item === 'string') servers = { ...servers, ...serversIn(readJson(path.resolve(root, item))) };
      else if (isObject(item)) servers = { ...servers, ...serversIn({ mcpServers: item }) };
    }
    const plugin = key.split('@')[0];
    for (const [server, config] of Object.entries(servers)) found.push({ name: `plugin:${plugin}:${server}`, config });
  }
  return found;
}

// What makes two servers the same server for Claude Code: the same address, or the same
// command with the same arguments.
const serverIdentity = config => (config.url ? `url ${config.url}` : config.command ? `command ${JSON.stringify([config.command, ...(config.args || [])])}` : null);

// Servers this project can use: user-wide, this project's entry in the user config, the
// project .mcp.json, then the enabled plugins' servers. Left out are the ones Claude Code does
// not start, since nobody could call them and the built-in search would stay blocked: those
// switched off for this project (`disabledMcpServers`, `disabledMcpjsonServers`) and a plugin
// server that repeats a server the user set up. Other projects' servers are not available here.
// Each is { name, config }.
function collectMcpServers(userConfigPath, projectMcpJsonPath, projectDir, claudeDirPath = claudeDir()) {
  const servers = [];
  const disabled = new Set();
  const userConfig = readJson(userConfigPath);
  if (userConfig) {
    for (const [name, config] of Object.entries(serversIn({ mcpServers: userConfig.mcpServers || {} }))) servers.push({ name, config });
    for (const [key, proj] of Object.entries(isObject(userConfig.projects) ? userConfig.projects : {})) {
      if (!proj || !sameProjectPath(key, projectDir)) continue;
      for (const [name, config] of Object.entries(serversIn({ mcpServers: proj.mcpServers || {} }))) servers.push({ name, config });
      for (const list of [proj.disabledMcpServers, proj.disabledMcpjsonServers]) if (Array.isArray(list)) list.forEach(name => disabled.add(name));
    }
  }
  const projectFile = readJson(projectMcpJsonPath);
  if (projectFile && isObject(projectFile.mcpServers)) {
    for (const [name, config] of Object.entries(serversIn(projectFile))) servers.push({ name, config });
  }
  for (const settings of settingsFiles(claudeDirPath, projectDir)) {
    if (Array.isArray(settings.disabledMcpjsonServers)) settings.disabledMcpjsonServers.forEach(name => disabled.add(name));
  }
  const manual = new Set(servers.map(item => serverIdentity(item.config)).filter(Boolean));
  try {
    for (const item of pluginServers(claudeDirPath, projectDir)) {
      if (!manual.has(serverIdentity(item.config))) servers.push(item);
    }
  } catch { /* unreadable plugin files -> ignore */ }
  return servers.filter(item => !disabled.has(item.name));
}

// Every search server this project can use ({ name, config }), once each, in the default
// order (ties keep the configuration's order).
function searchServers(projectDir, overrides) {
  const projectMcpJsonPath = (overrides && overrides.projectMcpJsonPath) ||
    path.join(projectDir, '.mcp.json');
  const servers = collectMcpServers(userConfigFile(overrides), projectMcpJsonPath, projectDir, claudeDir(overrides));
  const order = searchToolNames(projectDir);
  const seen = new Set();
  return servers.filter(item => !seen.has(item.name) && seen.add(item.name))
    .map((item, index) => ({ ...item, index, rank: searchRank(item.name, order) }))
    .filter(item => item.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ name, config }) => ({ name, config }));
}

function findSearchMcps(projectDir, overrides) {
  return searchServers(projectDir, overrides).map(item => item.name);
}

// The MCP servers signed in through Claude Code's login (`/mcp` OAuth): the names in the
// credential store that hold a token (only whether one is there is read, never its value).
// null when the store cannot be read (some systems keep it in the OS keychain instead), so
// nothing is said about sign-in then (D174).
function signedInServers(claudeDirPath) {
  const store = readJson(path.join(claudeDirPath, '.credentials.json'));
  if (!store) return null;
  const logins = isObject(store.mcpOAuth) ? store.mcpOAuth : {};
  const names = new Set();
  for (const [key, entry] of Object.entries(logins)) {
    if (isObject(entry) && (entry.accessToken || entry.refreshToken)) names.add(String(entry.serverName || key.split('|')[0]));
  }
  return names;
}

// Whether a server's own configuration carries a key: a header, environment variable or URL
// query parameter named like one (api key, authorization, token) with a value.
const KEY_NAME = /api[-_]?key|authorization|token/i;
function keyInConfig(config) {
  const named = object => isObject(object) && Object.entries(object).some(([name, value]) => KEY_NAME.test(name) && Boolean(value));
  if (named(config.headers) || named(config.env)) return true;
  try { return [...new URL(String(config.url || '')).searchParams].some(([name, value]) => KEY_NAME.test(name) && Boolean(value)); } catch { return false; }
}

// What each search server runs on, for the block message: signed in, an API key, or neither
// (only when the credential store could be read); no entry when it cannot be told.
function serverStates(servers, signedIn) {
  const states = {};
  for (const { name, config } of servers) {
    if (signedIn && signedIn.has(name)) states[name] = 'signed in';
    else if (keyInConfig(config)) states[name] = 'API key';
    else if (signedIn) states[name] = 'no sign-in or key';
  }
  return states;
}

// Strip characters that would break the suggested shell commands.
function sanitizeUrl(url) {
  return String(url || '').replace(/["'`\\\r\n\s]/g, '').slice(0, 2000);
}

function webFetchBlockReason(url) {
  const safeUrl = sanitizeUrl(url);
  const target = safeUrl || '<URL>';
  return 'Crabshell web-guard: WebFetch passes the page through a small summarizer model, which can drop or distort details. Read the source text directly, for example: ' +
    `(1) trafilatura -u "${target}" --markdown --links, if installed; ` +
    `(2) curl -fsSL "https://r.jina.ai/${target}" for JS-rendered pages, no key needed; ` +
    `(3) curl -fsSL --compressed "${target}" as the raw HTML fallback. ` +
    'Cite the source URL beside every factual claim.';
}

function normalizeStepEntry(entry) {
  if (typeof entry === 'string') {
    const id = entry.trim().toLowerCase();
    if (!id) return null;
    if (BUILTIN_COMMAND_STEPS[id]) return { ...BUILTIN_COMMAND_STEPS[id] };
    return { id, type: 'mcp', match: id };
  }
  if (!isObject(entry)) return null;
  const id = typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : '';
  if (!id) return null;
  const type = String(entry.type || (entry.program ? 'command' : 'mcp')).toLowerCase();
  if (type === 'command') {
    const base = BUILTIN_COMMAND_STEPS[id] || {};
    const program = typeof entry.program === 'string' && entry.program.trim()
      ? entry.program.trim().toLowerCase()
      : base.program;
    if (!program) return null;
    const rawArgs = Array.isArray(entry.argGroups) ? entry.argGroups
      : Array.isArray(entry.args) ? entry.args
        : base.argGroups || [];
    const argGroups = rawArgs
      .map(group => (Array.isArray(group) ? group : [group])
        .filter(item => typeof item === 'string' && item.trim())
        .map(item => item.trim()))
      .filter(group => group.length > 0);
    const example = typeof entry.example === 'string' && entry.example.trim()
      ? entry.example.trim()
      : base.example || `${program} ${argGroups.map(g => g[0]).join(' ')} "<query>"`.replace(/\s+/g, ' ').trim();
    return { id, type: 'command', program, argGroups, example };
  }
  const match = typeof entry.match === 'string' && entry.match.trim() ? entry.match.trim().toLowerCase() : id;
  return { id, type: 'mcp', match };
}

function searchOrderSteps(projectDir) {
  const configured = readConfig(projectDir).searchOrder;
  const custom = Array.isArray(configured) && configured.length > 0;
  const raw = custom ? configured : DEFAULT_SEARCH_ORDER;
  const seen = new Set();
  const steps = [];
  for (const entry of raw) {
    const step = normalizeStepEntry(entry);
    if (!step || seen.has(step.id)) continue;
    seen.add(step.id);
    steps.push(step);
  }
  if (!steps.length && custom) return { steps: DEFAULT_SEARCH_ORDER.map(normalizeStepEntry), custom: false };
  return { steps, custom };
}

function isFileExecutable(filePath, platform) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (platform !== 'win32') fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Check whether a command-step program is installed on PATH (or at its known install path,
// such as %LOCALAPPDATA%/agy/bin/agy.exe for agy on Windows). Pure fs checks so PreToolUse
// stays fast without spawning subprocesses.
function isCommandAvailable(program, overrides) {
  if (!program) return false;
  if (overrides && typeof overrides.isCommandAvailable === 'function') {
    return Boolean(overrides.isCommandAvailable(program));
  }
  const platform = (overrides && overrides.platform) || process.platform;
  const pathEnv = overrides && overrides.pathEnv !== undefined
    ? String(overrides.pathEnv || '')
    : String(process.env.PATH || process.env.Path || '');
  const localAppData = overrides && overrides.localAppData !== undefined
    ? String(overrides.localAppData || '')
    : String(process.env.LOCALAPPDATA || '');
  const homeDir = overrides && overrides.homeDir !== undefined
    ? String(overrides.homeDir || '')
    : os.homedir();
  const pathExt = overrides && overrides.pathExt !== undefined
    ? String(overrides.pathExt || '')
    : String(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD');
  const delimiter = platform === 'win32' ? ';' : ':';
  const dirs = pathEnv.split(delimiter).map(dir => dir.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  const exts = platform === 'win32'
    ? ['', ...pathExt.split(';').map(ext => ext.trim()).filter(Boolean)]
    : [''];
  const hasExt = platform === 'win32' && /\.[a-z0-9]+$/i.test(program);
  const candidates = hasExt ? [program] : exts.map(ext => `${program}${ext}`);
  for (const dir of dirs) {
    for (const candidate of candidates) {
      if (isFileExecutable(path.join(dir, candidate), platform)) return true;
    }
  }
  const fallback = COMMAND_INSTALL_PATHS[String(program).toLowerCase()];
  if (fallback) {
    for (const extraPath of fallback({ platform, localAppData, homeDir })) {
      if (isFileExecutable(extraPath, platform)) return true;
    }
  }
  return false;
}

function serverMatchesStep(serverName, match) {
  const lower = String(serverName || '').toLowerCase();
  return lower === match || namePattern(match).test(lower);
}

// Available search steps for this project and machine, in configured order.
// Unavailable steps (MCP step with no configured server, command step whose program is not
// installed) are skipped. When `searchOrder` is not explicitly set in config.json, any other
// configured search MCP servers recognized by searchToolNames are inserted after the default
// MCP steps so configured search servers like brave-search still participate.
function availableSearchSteps(projectDir, overrides) {
  const projectMcpJsonPath = (overrides && overrides.projectMcpJsonPath) || path.join(projectDir, '.mcp.json');
  const allRaw = collectMcpServers(userConfigFile(overrides), projectMcpJsonPath, projectDir, claudeDir(overrides));
  const seenServer = new Set();
  const allServers = allRaw.filter(item => !seenServer.has(item.name) && seenServer.add(item.name));
  const { steps: configuredSteps, custom } = searchOrderSteps(projectDir);
  const coveredServers = new Set();
  const resolved = [];

  for (const step of configuredSteps) {
    if (step.type === 'mcp') {
      const matched = allServers.filter(server => serverMatchesStep(server.name, step.match));
      if (!matched.length) continue;
      for (const server of matched) coveredServers.add(server.name);
      resolved.push({ ...step, servers: matched });
    } else if (step.type === 'command') {
      if (!isCommandAvailable(step.program, overrides)) continue;
      resolved.push({ ...step });
    }
  }

  if (!custom) {
    const order = searchToolNames(projectDir);
    const extras = allServers
      .filter(server => !coveredServers.has(server.name))
      .map((item, index) => ({ ...item, index, rank: searchRank(item.name, order) }))
      .filter(item => item.rank !== -1)
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ name, config }) => ({ id: name, type: 'mcp', match: name.toLowerCase(), servers: [{ name, config }] }));
    if (extras.length) {
      const firstCommand = resolved.findIndex(step => step.type === 'command');
      if (firstCommand === -1) resolved.push(...extras);
      else resolved.splice(firstCommand, 0, ...extras);
    }
  }

  return resolved;
}

function normalizeProgramName(word) {
  return String(word || '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.(?:exe|cmd|bat|com)$/i, '')
    .toLowerCase();
}

function shellWrapperFlag(program, token) {
  for (const [shellRe, flagRe] of SHELL_WRAPPERS) {
    if (shellRe.test(program) && flagRe.test(token)) return true;
  }
  return false;
}

// Parse a shell command into individual invocations ({ program, args }), skipping comments,
// heredocs, PowerShell here-strings, and string data while unwrapping shell -c / -Command / /c
// arguments and $(...) command substitutions.
function extractShellInvocations(command) {
  const text = String(command || '');
  const invocations = [];
  const nested = [];
  const heredocs = [];
  let tokens = [];
  let i = 0;

  const flushSegment = () => {
    if (!tokens.length) return;
    let idx = 0;
    while (idx < tokens.length) {
      const tok = tokens[idx];
      if (!tok.quoted && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value) || tok.value === 'env' || tok.value === 'command')) {
        idx++;
        continue;
      }
      break;
    }
    if (idx < tokens.length) {
      const program = normalizeProgramName(tokens[idx].value);
      const args = tokens.slice(idx + 1);
      if (program) {
        invocations.push({ program, args });
        for (let j = 0; j < args.length - 1; j++) {
          if (!args[j].quoted && shellWrapperFlag(program, args[j].value)) {
            nested.push(args[j + 1].value);
          }
        }
      }
    }
    tokens = [];
  };

  const skipHeredocBodies = () => {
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

  const readHeredocOp = () => {
    i += 2;
    const tabs = text[i] === '-';
    if (tabs) i++;
    while (text[i] === ' ' || text[i] === '\t') i++;
    let word = '';
    while (i < text.length && !/[\s;&|<>()]/.test(text[i])) {
      const ch = text[i];
      if (ch === "'" || ch === '"') {
        const end = text.indexOf(ch, i + 1) < 0 ? text.length : text.indexOf(ch, i + 1);
        word += text.slice(i + 1, end);
        i = end + 1;
      } else if (ch === '\\') {
        word += text[i + 1] || '';
        i += 2;
      } else {
        word += ch;
        i++;
      }
    }
    if (word) heredocs.push({ word, tabs });
  };

  const readCommandSub = () => {
    // Assumes positioned right after "$("
    let depth = 1;
    let body = '';
    while (i < text.length && depth > 0) {
      const ch = text[i];
      if (ch === "'") {
        const end = text.indexOf("'", i + 1) < 0 ? text.length : text.indexOf("'", i + 1) + 1;
        body += text.slice(i, end);
        i = end;
      } else if (ch === '"') {
        body += ch;
        i++;
        while (i < text.length) {
          const inner = text[i];
          body += inner;
          i++;
          if (inner === '"' ) break;
          if ((inner === '\\' || inner === '`') && i < text.length) { body += text[i]; i++; }
        }
      } else if (ch === '(') { depth++; body += ch; i++; }
      else if (ch === ')') { depth--; if (depth > 0) body += ch; i++; }
      else { body += ch; i++; }
    }
    if (body.trim()) nested.push(body);
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    if (ch === '\n') { flushSegment(); i++; skipHeredocBodies(); continue; }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '(' || ch === ')') {
      flushSegment();
      i += ((ch === '&' || ch === '|') && text[i + 1] === ch) ? 2 : 1;
      continue;
    }
    if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (text.startsWith('<<<', i)) { i += 3; continue; }
    if (text.startsWith('<<', i)) { readHeredocOp(); continue; }
    if (ch === '@' && /^['"]\r?\n/.test(text.slice(i + 1, i + 4))) {
      const q = text[i + 1];
      const end = text.indexOf(`\n${q}@`, i + 2);
      i = end < 0 ? text.length : end + 3;
      tokens.push({ value: '', quoted: true });
      continue;
    }
    if ((ch === '\\' || ch === '`') && /[\r\n]/.test(text[i + 1] || '')) {
      i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 3 : 2;
      continue;
    }
    if (ch === '$' && text[i + 1] === '(') {
      i += 2;
      readCommandSub();
      continue;
    }
    // Read one token (possibly mixing quoted and unquoted parts)
    let value = '';
    let quoted = false;
    while (i < text.length && !/[\s;|&()]/.test(text[i])) {
      const cur = text[i];
      if (cur === "'") {
        quoted = true;
        const end = text.indexOf("'", i + 1);
        if (end < 0) { value += text.slice(i + 1); i = text.length; }
        else { value += text.slice(i + 1, end); i = end + 1; }
      } else if (cur === '"') {
        quoted = true;
        i++;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === '\\' && /["\\$`]/.test(text[i + 1] || '')) {
            value += text[i + 1];
            i += 2;
          } else if (text[i] === '`' && i + 1 < text.length) {
            value += text[i + 1];
            i += 2;
          } else if (text[i] === '$' && text[i + 1] === '(') {
            i += 2;
            readCommandSub();
          } else {
            value += text[i];
            i++;
          }
        }
        if (text[i] === '"') i++;
      } else if ((cur === '\\' || cur === '`') && i + 1 < text.length) {
        if (/[\r\n]/.test(text[i + 1])) {
          i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 3 : 2;
          break;
        }
        value += text[i + 1];
        i += 2;
      } else if (cur === '$' && text[i + 1] === '(') {
        i += 2;
        readCommandSub();
      } else {
        value += cur;
        i++;
      }
    }
    if (value || quoted) tokens.push({ value, quoted });
  }
  flushSegment();

  for (const sub of nested) {
    invocations.push(...extractShellInvocations(sub));
  }
  return invocations;
}

function invocationMatchesCommandStep(inv, step) {
  if (inv.program !== step.program) return false;
  return (step.argGroups || []).every(group =>
    group.some(option => inv.args.some(arg =>
      !arg.quoted && (arg.value === option || (option.startsWith('--') && arg.value.startsWith(`${option}=`)))
    ))
  );
}

// Whether a command step was run in any shell tool call (plain Bash/PowerShell or virtual
// Code Mode REPL Bash/PowerShell tool call) in this turn.
function commandStepTried(step, turn) {
  if (!Array.isArray(turn)) return false;
  for (const item of turn) {
    if (!item || item.kind !== 'tool') continue;
    const cmd = shellCommand(transcriptCall({ name: item.name, input: item.input }));
    if (!cmd) continue;
    const invocations = extractShellInvocations(cmd);
    if (invocations.some(inv => invocationMatchesCommandStep(inv, step))) return true;
  }
  return false;
}

// The available search steps this turn has not tried yet. Unknown when the transcript
// cannot be read: then every available step counts as untried.
function untriedSearchSteps(steps, turn) {
  if (!Array.isArray(turn)) return steps;
  const calledTools = turn.filter(item => item && item.kind === 'tool').map(item => item.name);
  return steps.filter(step => {
    if (step.type === 'mcp') {
      return !step.servers.some(server => calledTools.some(toolName => serverInToolName(server.name, toolName)));
    }
    if (step.type === 'command') {
      return !commandStepTried(step, turn);
    }
    return true;
  });
}

function primaryServerOf(step) {
  if (!step || !Array.isArray(step.servers) || !step.servers.length) return null;
  return step.servers.find(server => server.name.toLowerCase() === step.id) || step.servers[0];
}

function formatStepLabel(step, states, includeHowToRun) {
  if (step.type === 'command') {
    return includeHowToRun
      ? `"${step.id}" (run: ${step.example})`
      : `"${step.id}" (\`${step.example}\`)`;
  }
  const primary = primaryServerOf(step);
  const name = primary ? primary.name : step.id;
  const state = primary && states[primary.name];
  if (name.toLowerCase() !== step.id) {
    return `"${step.id}" (${name}${state ? `, ${state}` : ''})`;
  }
  return `"${name}"${state ? ` (${state})` : ''}`;
}

function formatUntriedStep(step) {
  if (step.type === 'command') return `"${step.id}" (run: ${step.example})`;
  const primary = primaryServerOf(step);
  const name = primary ? primary.name : step.id;
  return name.toLowerCase() !== step.id ? `"${step.id}" (${name})` : `"${name}"`;
}

// states: what each MCP server runs on (serverStates), shown beside its name.
function webSearchBlockReason(steps, untried = steps, states = {}) {
  const only = steps.length === 1 ? steps[0] : null;
  const use = only
    ? (only.type === 'command'
      ? `Run ${formatStepLabel(only, states, true)} instead.`
      : `Use the ${formatStepLabel(only, states, false)} MCP search tools instead (raw results with per-result URLs).`)
    : `Use the configured search steps in order: ${steps.map(step => formatStepLabel(step, states, false)).join(', then ')}. Move to the next step when one is unavailable, hits its rate limit or finds too little.`;
  const lastResort = `Built-in WebSearch is allowed in this turn as the last resort once every available step has been tried; not tried yet: ${untried.map(formatUntriedStep).join(', ')}.`;
  return `Crabshell web-guard: built-in WebSearch summarizes results via a small model and loses source attribution. ${use} ${lastResort} Treat snippets as pointers, not evidence — fetch important pages before citing them.`;
}

// Whether a tool name belongs to an MCP server: `mcp__<server>__<tool>`; a plugin's server
// `plugin:<plugin>:<server>` gives `mcp__plugin_<plugin>_<server>__<tool>`. The host replaces
// characters a tool name cannot hold with "_".
function serverInToolName(serverName, toolName) {
  const match = /^mcp__(.+?)__/.exec(String(toolName || '').toLowerCase());
  if (!match) return false;
  const server = String(serverName).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  return match[1] === server;
}

// Legacy per-server helper (kept exported for callers/tests inspecting individual servers).
function untriedSearchMcps(serverNames, turn) {
  if (!Array.isArray(turn)) return serverNames;
  const called = turn.filter(item => item.kind === 'tool').map(item => item.name);
  return serverNames.filter(server => !called.some(name => serverInToolName(server, name)));
}

const WEBSEARCH_WARN_CONTEXT = 'Crabshell web-guard notice: built-in WebSearch results pass through a small summarizer model. Use the URLs only as pointers. Read each important source in full before citing it (for example trafilatura -u <url> --markdown, curl -fsSL https://r.jina.ai/<url>, or plain curl). Never cite a search snippet as evidence.';

const WEBSEARCH_LAST_RESORT_CONTEXT = 'Crabshell web-guard notice: every available search step was tried in this turn, so built-in WebSearch runs as the last resort. Say which searches failed or found too little. Its results pass through a small summarizer model: use the URLs only as pointers and fetch each important source directly before citing it (trafilatura -u <url> --markdown, curl -fsSL https://r.jina.ai/<url>, or plain curl).';

const WEBFETCH_WARN_CONTEXT = 'Crabshell web-guard notice: WebFetch content passes through a small summarizer model and may drop or distort details. Re-read anything you will cite from the source itself (for example trafilatura -u <url> --markdown, curl -fsSL https://r.jina.ai/<url>, or plain curl) and quote it.';

// Returns null (allow silently), { warn: <context string> }, or { block: <reason string> }.
function evaluateWebGuard(hookData, projectDir, overrides) {
  const toolName = hookData && hookData.tool_name;
  if (toolName !== 'WebFetch' && toolName !== 'WebSearch') return null;

  const mode = (overrides && overrides.mode) || getMode(projectDir);
  if (mode === 'off') return null;

  if (toolName === 'WebFetch') {
    const url = hookData.tool_input && hookData.tool_input.url;
    if (mode === 'warn') return { warn: WEBFETCH_WARN_CONTEXT };
    return { block: webFetchBlockReason(url) };
  }

  // WebSearch: block only when at least one search step is available on this machine
  // (configured MCP server or installed CLI command). Machines without any keep built-in
  // search (degraded to warn). D207 AC11: once this turn has tried every available step
  // in searchOrder, built-in WebSearch runs as the last resort.
  const steps = availableSearchSteps(projectDir, overrides);
  if (mode === 'block' && steps.length) {
    const untried = untriedSearchSteps(steps, currentTurn(hookData.transcript_path));
    if (untried.length) {
      const mcpServers = steps.flatMap(step => (step.type === 'mcp' ? step.servers : []));
      return { block: webSearchBlockReason(steps, untried, serverStates(mcpServers, signedInServers(claudeDir(overrides)))) };
    }
    return { warn: WEBSEARCH_LAST_RESORT_CONTEXT };
  }
  return { warn: WEBSEARCH_WARN_CONTEXT };
}

async function main() {
  const hookData = await readStdin();
  const result = evaluateWebGuard(hookData, getProjectDir());
  if (!result) return;
  if (result.block) {
    console.log(JSON.stringify({ decision: 'block', reason: result.block }));
    process.exitCode = 2;
    return;
  }
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      additionalContext: result.warn
    }
  }));
}

if (require.main === module) {
  main().catch(error => {
    console.error(`[WEB GUARD ERROR] ${error.message}`);
    process.exitCode = 0;
  });
}

module.exports = {
  DEFAULT_SEARCH_ORDER,
  evaluateWebGuard,
  findSearchMcps,
  getMode,
  searchToolNames,
  searchOrderSteps,
  availableSearchSteps,
  untriedSearchSteps,
  isCommandAvailable,
  extractShellInvocations,
  commandStepTried,
  sanitizeUrl,
  pluginServers,
  enabledPluginKeys,
  signedInServers,
  keyInConfig,
  serverStates,
  serverInToolName,
  untriedSearchMcps,
};
