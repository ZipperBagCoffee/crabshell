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

// Web search providers, matched as whole words of a server name ("brave-search",
// "mcp-exa"). A bare "search" is not enough: "codebase-search" searches local code.
// The order is the preference when several are configured (exa first, then tavily,
// D159); the block message tells Claude to follow its instructions instead when they
// rank the tools differently. A project replaces this list, and its order, with
// `searchTools` in .crabshell/memory/config.json (D169).
const DEFAULT_SEARCH_TOOLS = [
  'exa', 'tavily', 'brave', 'serper', 'perplexity', 'jina', 'firecrawl',
  'kagi', 'searxng', 'duckduckgo', 'ddg', 'websearch', 'web-search'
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
function collectMcpServerNames(userConfigPath, projectMcpJsonPath, projectDir, claudeDirPath = claudeDir()) {
  return collectMcpServers(userConfigPath, projectMcpJsonPath, projectDir, claudeDirPath).map(item => item.name);
}

// The same servers with their configuration ({ name, config }).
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

// The search server to use first, or null when none is configured.
function findSearchMcp(projectDir, overrides) {
  return findSearchMcps(projectDir, overrides)[0] || null;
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

// states: what each server runs on (serverStates), shown beside its name.
function webSearchBlockReason(serverNames, untried = serverNames, states = {}) {
  const shown = name => `"${name}"${states[name] ? ` (${states[name]})` : ''}`;
  const use = serverNames.length === 1
    ? `Use the ${shown(serverNames[0])} MCP search tools instead (raw results with per-result URLs).`
    : `Use the configured MCP search tools instead (raw results with per-result URLs), in this order unless your instructions rank them differently: ${serverNames.map(shown).join(', then ')}. Move to the next one when a tool is unavailable, hits its rate limit or finds too little.`;
  const lastResort = `Built-in WebSearch is allowed in this turn as the last resort once each of them has been tried (and any other route your instructions name before it); not tried yet: ${untried.map(name => `"${name}"`).join(', ')}.`;
  return `Crabshell web-guard: built-in WebSearch summarizes results via a small model and loses source attribution. ${use} ${lastResort} Treat snippets as pointers, not evidence — fetch important pages before citing them.`;
}

// Whether a tool name belongs to an MCP server: `mcp__<server>__<tool>`; a plugin's server
// `plugin:<plugin>:<server>` gives `mcp__plugin_<plugin>_<server>__<tool>`. The host replaces
// characters a tool name cannot hold with "_". Only the same server matches, so a user's
// `exa` and the plugin's `plugin:exa:exa` are tried apart (D171).
function serverInToolName(serverName, toolName) {
  const match = /^mcp__(.+?)__/.exec(String(toolName || '').toLowerCase());
  if (!match) return false;
  const server = String(serverName).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  return match[1] === server;
}

// The configured search servers this turn has not called yet (D161). Unknown when the
// transcript cannot be read: then every server counts as untried.
function untriedSearchMcps(serverNames, turn) {
  if (!Array.isArray(turn)) return serverNames;
  const called = turn.filter(item => item.kind === 'tool').map(item => item.name);
  return serverNames.filter(server => !called.some(name => serverInToolName(server, name)));
}

const WEBSEARCH_WARN_CONTEXT = 'Crabshell web-guard notice: built-in WebSearch results pass through a small summarizer model. Use the URLs only as pointers. Read each important source in full before citing it (for example trafilatura -u <url> --markdown, curl -fsSL https://r.jina.ai/<url>, or plain curl). Never cite a search snippet as evidence.';

const WEBSEARCH_LAST_RESORT_CONTEXT = 'Crabshell web-guard notice: every configured search MCP was tried in this turn, so built-in WebSearch runs as the last resort. Say which searches failed or found too little. Its results pass through a small summarizer model: use the URLs only as pointers and fetch each important source directly before citing it (trafilatura -u <url> --markdown, curl -fsSL https://r.jina.ai/<url>, or plain curl).';

const WEBFETCH_WARN_CONTEXT ='Crabshell web-guard notice: WebFetch content passes through a small summarizer model and may drop or distort details. Re-read anything you will cite from the source itself (for example trafilatura -u <url> --markdown, curl -fsSL https://r.jina.ai/<url>, or plain curl) and quote it.';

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

  // WebSearch: block only when a configured search MCP alternative exists.
  // Machines without one keep the built-in search (degraded to warn) — never
  // leave a user with no search path at all. D161: once this turn has called every
  // configured search MCP, the built-in search runs as the last resort.
  const servers = searchServers(projectDir, overrides);
  const searchMcps = servers.map(item => item.name);
  if (mode === 'block' && searchMcps.length) {
    const untried = untriedSearchMcps(searchMcps, currentTurn(hookData.transcript_path));
    return untried.length ? { block: webSearchBlockReason(searchMcps, untried, serverStates(servers, signedInServers(claudeDir(overrides)))) } : { warn: WEBSEARCH_LAST_RESORT_CONTEXT };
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

module.exports = { evaluateWebGuard, findSearchMcp, findSearchMcps, getMode, searchToolNames, sanitizeUrl, collectMcpServerNames, pluginServers, enabledPluginKeys, signedInServers, keyInConfig, serverStates, serverInToolName, untriedSearchMcps };
