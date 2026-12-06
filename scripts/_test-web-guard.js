// web-guard.js test suite
// Tests: subprocess block/warn/off behavior for WebFetch and WebSearch,
// conditional WebSearch blocking (search MCP present vs absent), fail-open,
// and unit-level exports (sanitizeUrl, evaluateWebGuard).
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const scriptPath = path.join(__dirname, 'web-guard.js');
const nodePath = process.execPath;

let passed = 0;
let failed = 0;

// Every temp folder this test creates is removed when the process exits, pass or fail.
const tempDirs = [];
function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
process.on('exit', () => {
  for (const dir of tempDirs) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
});

function makeTempProject(config) {
  const dir = makeTempDir('webguard-test-');
  if (config) {
    const memDir = path.join(dir, '.crabshell', 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(memDir, 'config.json'), JSON.stringify(config));
  }
  return dir;
}

function makeUserConfig(mcpServers) {
  const file = path.join(makeTempDir('webguard-cfg-'), 'claude.json');
  fs.writeFileSync(file, JSON.stringify({ mcpServers: mcpServers || {} }));
  return file;
}

// D171: web-guard also reads the enabled plugins' servers from Claude Code's configuration
// folder; every check here gets an empty one, so this machine's plugins do not count.
// D207 AC11: isolate PATH/LOCALAPPDATA in MCP-only tests so host-installed CLIs (agy, codex)
// do not leak into tests expecting no search steps.
process.env.CLAUDE_CONFIG_DIR = makeTempDir('webguard-claude-');
const EMPTY_BIN_DIR = makeTempDir('webguard-empty-bin-');
const NO_CLI_ENV = { PATH: EMPTY_BIN_DIR, Path: EMPTY_BIN_DIR, LOCALAPPDATA: EMPTY_BIN_DIR };
const NO_CLI_OVERRIDE = { isCommandAvailable: () => false };

const EMPTY_USER_CONFIG = makeUserConfig({});
const TAVILY_USER_CONFIG = makeUserConfig({ tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' } });

// expect: 'block' | 'allow-warn' | 'allow-silent'
function runTest(name, hookData, expect, opts) {
  const options = opts || {};
  const projectDir = options.projectDir || makeTempProject(null);
  const env = {
    ...process.env,
    ...NO_CLI_ENV,
    ...(options.env || {}),
    CLAUDE_PROJECT_DIR: projectDir,
    CRABSHELL_WEBGUARD_USER_CONFIG: options.userConfig || EMPTY_USER_CONFIG
  };
  delete env.CRABSHELL_BACKGROUND;
  try {
    const stdout = execSync(`"${nodePath}" "${scriptPath}"`, {
      input: JSON.stringify(hookData),
      env,
      timeout: 5000,
      encoding: 'utf8'
    });
    if (expect === 'block') {
      console.log(`FAIL: ${name} — expected block but exited 0. stdout: ${stdout}`);
      failed++;
    } else if (expect === 'allow-warn') {
      if (stdout.includes('additionalContext')) {
        console.log(`PASS: ${name} — allowed with warning`);
        passed++;
      } else {
        console.log(`FAIL: ${name} — expected warning context, got: ${stdout || '(empty)'}`);
        failed++;
      }
    } else {
      if (stdout.trim() === '') {
        console.log(`PASS: ${name} — allowed silently`);
        passed++;
      } else {
        console.log(`FAIL: ${name} — expected silent allow, got: ${stdout}`);
        failed++;
      }
    }
  } catch (e) {
    if (e.status === 2 && expect === 'block') {
      console.log(`PASS: ${name} — blocked (exit 2)`);
      passed++;
    } else {
      console.log(`FAIL: ${name} — unexpected exit ${e.status}. stdout: ${e.stdout}`);
      failed++;
    }
  }
}

// 1. WebFetch is blocked by default (fallbacks are universally available)
runTest('WebFetch blocked by default',
  { tool_name: 'WebFetch', tool_input: { url: 'https://example.com/page' } }, 'block');

// 2. WebFetch block message contains the ready-to-run fallback commands
(function () {
  try {
    execSync(`"${nodePath}" "${scriptPath}"`, {
      input: JSON.stringify({ tool_name: 'WebFetch', tool_input: { url: 'https://example.com/a' } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: makeTempProject(null), CRABSHELL_WEBGUARD_USER_CONFIG: EMPTY_USER_CONFIG },
      timeout: 5000, encoding: 'utf8'
    });
    console.log('FAIL: WebFetch block message — expected exit 2');
    failed++;
  } catch (e) {
    const out = String(e.stdout || '');
    if (out.includes('r.jina.ai/https://example.com/a') && out.includes('trafilatura') && out.includes('curl')) {
      console.log('PASS: WebFetch block message carries URL-substituted fallback ladder');
      passed++;
    } else {
      console.log(`FAIL: WebFetch block message missing fallbacks: ${out}`);
      failed++;
    }
  }
})();

// 3. WebSearch with NO search MCP configured -> allowed with warning (fallback preserved)
runTest('WebSearch allowed+warned when no search MCP exists',
  { tool_name: 'WebSearch', tool_input: { query: 'anything' } }, 'allow-warn',
  { userConfig: EMPTY_USER_CONFIG });

// 4. WebSearch WITH a search MCP configured -> blocked with redirect to that MCP
(function () {
  try {
    execSync(`"${nodePath}" "${scriptPath}"`, {
      input: JSON.stringify({ tool_name: 'WebSearch', tool_input: { query: 'anything' } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: makeTempProject(null), CRABSHELL_WEBGUARD_USER_CONFIG: TAVILY_USER_CONFIG },
      timeout: 5000, encoding: 'utf8'
    });
    console.log('FAIL: WebSearch with tavily configured — expected block');
    failed++;
  } catch (e) {
    const out = String(e.stdout || '');
    if (e.status === 2 && out.includes('tavily')) {
      console.log('PASS: WebSearch blocked and redirected to configured tavily MCP');
      passed++;
    } else {
      console.log(`FAIL: WebSearch block missing MCP redirect (exit ${e.status}): ${out}`);
      failed++;
    }
  }
})();

// 5. Mode 'warn' downgrades WebFetch block to warning
runTest('webGuard=warn downgrades WebFetch to warning',
  { tool_name: 'WebFetch', tool_input: { url: 'https://example.com' } }, 'allow-warn',
  { projectDir: makeTempProject({ webGuard: 'warn' }) });

// 6. Mode 'off' silences the guard entirely
runTest('webGuard=off allows WebFetch silently',
  { tool_name: 'WebFetch', tool_input: { url: 'https://example.com' } }, 'allow-silent',
  { projectDir: makeTempProject({ webGuard: 'off' }) });

// 7. Mode 'off' silences WebSearch too, even with search MCP present
runTest('webGuard=off allows WebSearch silently despite tavily',
  { tool_name: 'WebSearch', tool_input: { query: 'q' } }, 'allow-silent',
  { projectDir: makeTempProject({ webGuard: 'off' }), userConfig: TAVILY_USER_CONFIG });

// 8. Unrelated tools pass silently
runTest('Bash passes through silently',
  { tool_name: 'Bash', tool_input: { command: 'ls' } }, 'allow-silent');

// 9. Fail-open: empty/garbage stdin exits 0
runTest('Empty hook data fails open', {}, 'allow-silent');

// 10. Fail-open: unreadable user config -> WebSearch degrades to warn, never crashes
runTest('Missing user config file degrades WebSearch to warn',
  { tool_name: 'WebSearch', tool_input: { query: 'q' } }, 'allow-warn',
  { userConfig: path.join(os.tmpdir(), 'nonexistent-claude.json') });

// 11. CRABSHELL_BACKGROUND=1 bypasses the guard
(function () {
  try {
    const stdout = execSync(`"${nodePath}" "${scriptPath}"`, {
      input: JSON.stringify({ tool_name: 'WebFetch', tool_input: { url: 'https://example.com' } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: makeTempProject(null), CRABSHELL_BACKGROUND: '1' },
      timeout: 5000, encoding: 'utf8'
    });
    if (stdout.trim() === '') {
      console.log('PASS: CRABSHELL_BACKGROUND=1 bypasses guard');
      passed++;
    } else {
      console.log(`FAIL: background bypass produced output: ${stdout}`);
      failed++;
    }
  } catch (e) {
    console.log(`FAIL: background bypass exited ${e.status}`);
    failed++;
  }
})();

// Unit tests on exports
const guard = require('./web-guard.js');

(function () {
  const dirty = guard.sanitizeUrl('https://a.com/"x"; rm -rf `y` \n z');
  if (!dirty.includes('"') && !dirty.includes('`') && !dirty.includes(' ') && !dirty.includes('\n')) {
    console.log('PASS: sanitizeUrl strips shell-breaking characters');
    passed++;
  } else {
    console.log(`FAIL: sanitizeUrl left dangerous characters: ${dirty}`);
    failed++;
  }
})();

(function () {
  // D159: several configured search servers are all named, in the default order (exa
  // before tavily) whatever order the configuration lists them in; a server that only
  // searches local code is not one of them.
  const project = 'C:/nonexistent-project';
  const noProjectFile = { projectMcpJsonPath: 'C:/nonexistent-project/.mcp.json' };
  const both = makeUserConfig({ tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' }, exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' } });
  const local = makeUserConfig({ 'codebase-search': { command: 'x' }, tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' } });
  const reason = (guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' } }, project,
    { mode: 'block', userConfigPath: both, ...noProjectFile, ...NO_CLI_OVERRIDE }) || {}).block || '';
  const localReason = (guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' } }, project,
    { mode: 'block', userConfigPath: local, ...noProjectFile, ...NO_CLI_OVERRIDE }) || {}).block || '';
  if (reason.indexOf('"exa"') !== -1 && reason.indexOf('"exa"') < reason.indexOf('"tavily"')
    && localReason.includes('"tavily"') && !localReason.includes('codebase-search')) {
    console.log('PASS: every configured search server is named, exa before tavily; local code search is not one');
    passed++;
  } else {
    console.log(`FAIL: reason=${reason} localReason=${localReason}`);
    failed++;
  }
})();

(function () {
  // D169 / D209 B9: a project's `searchTools` list in .crabshell/memory/config.json replaces
  // the built-in search server list and order (including exa and tavily) in evaluateWebGuard;
  // without it the built-in order applies. Local code search counts in neither case.
  const servers = makeUserConfig({
    'mycorp-search': { type: 'http', url: 'https://search.mycorp.example/mcp' },
    exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' },
    tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' },
    'codebase-search': { command: 'x' },
  });
  const configured = makeTempProject({ searchTools: ['mycorp-search', 'tavily'] });
  const plain = makeTempProject(null);
  const configuredRes = guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' } }, configured, {
    mode: 'block', userConfigPath: servers, projectMcpJsonPath: path.join(configured, '.mcp.json'), ...NO_CLI_OVERRIDE,
  }) || {};
  const plainRes = guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' } }, plain, {
    mode: 'block', userConfigPath: servers, projectMcpJsonPath: path.join(plain, '.mcp.json'), ...NO_CLI_OVERRIDE,
  }) || {};
  const cfgBlock = configuredRes.block || '';
  const plainBlock = plainRes.block || '';
  if (cfgBlock.includes('"mycorp-search"') && cfgBlock.includes('"tavily"')
    && cfgBlock.indexOf('"mycorp-search"') < cfgBlock.indexOf('"tavily"')
    && !cfgBlock.includes('"exa"') && !cfgBlock.includes('codebase-search')
    && plainBlock.indexOf('"exa"') !== -1 && plainBlock.indexOf('"exa"') < plainBlock.indexOf('"tavily"')
    && !plainBlock.includes('mycorp-search') && !plainBlock.includes('codebase-search')) {
    console.log('PASS: searchTools in config.json replaces the built-in search server list and order in evaluateWebGuard');
    passed++;
  } else {
    console.log(`FAIL: cfgBlock=${cfgBlock} plainBlock=${plainBlock}`);
    failed++;
  }
})();

(function () {
  // D161: once this turn has called every configured search MCP, WebSearch runs as the
  // last resort; a call made before the person's last prompt does not count.
  const project = 'C:/nonexistent-project';
  const options = { mode: 'block', projectMcpJsonPath: 'C:/nonexistent-project/.mcp.json', ...NO_CLI_OVERRIDE,
    userConfigPath: makeUserConfig({ tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' }, exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' } }) };
  const prompt = text => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text } });
  const call = name => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name, name, input: {} }] } });
  const result = name => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: name, content: 'nothing' }] } });
  const transcript = entries => {
    const file = path.join(makeTempDir('webguard-turn-'), 'session.jsonl');
    fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
    return file;
  };
  const search = file => guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' }, transcript_path: file }, project, options) || {};
  const both = search(transcript([prompt('find it'), call('mcp__exa__web_search_exa'), result('mcp__exa__web_search_exa'),
    call('mcp__tavily__tavily_search'), result('mcp__tavily__tavily_search')]));
  const one = search(transcript([prompt('find it'), call('mcp__exa__web_search_exa'), result('mcp__exa__web_search_exa')]));
  const earlier = search(transcript([prompt('first'), call('mcp__exa__web_search_exa'), call('mcp__tavily__tavily_search'), prompt('second')]));
  if (!both.block && /last resort/.test(both.warn || '')
    && one.block && /not tried yet: "tavily"\./.test(one.block) && earlier.block) {
    console.log('PASS: WebSearch runs as the last resort only after every configured search MCP was called in this turn');
    passed++;
  } else {
    console.log(`FAIL: both=${JSON.stringify(both)} one=${JSON.stringify(one)} earlier=${JSON.stringify(earlier)}`);
    failed++;
  }
})();

(function () {
  // D171: the enabled plugins' MCP servers count, read as Claude Code reads them (the plugin's
  // .mcp.json, then plugin.json `mcpServers` on top: servers, a file, or a list of both), named
  // plugin:<plugin>:<server>, after the user's own servers. A server is tried only by its own
  // tools, so the user's `exa` and the plugin's `plugin:exa:exa` stay apart. Servers Claude Code
  // does not start do not count: disabled plugins, another project's install, servers switched
  // off for the project, a plugin server repeating a user server, every plugin server under
  // CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS; nor do broken plugin files.
  const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  const claude = makeTempDir('webguard-plugins-');
  const pluginRoot = name => path.join(claude, 'plugins', 'cache', 'market', name, '1.0.0');
  const installs = {};
  const install = (name, files, extra = {}) => {
    for (const [rel, value] of Object.entries(files)) writeJson(path.join(pluginRoot(name), rel), value);
    installs[`${name}@market`] = [{ scope: 'user', installPath: pluginRoot(name), ...extra }];
  };
  const manifest = (name, mcpServers) => ({ '.claude-plugin/plugin.json': mcpServers === undefined ? { name } : { name, mcpServers } });
  install('exa', manifest('exa', { exa: { type: 'http', url: 'https://mcp.exa.ai/mcp?client=claude-code-plugin' } }));
  install('pathsearch', { ...manifest('pathsearch', './servers.json'), 'servers.json': { mcpServers: { tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' } } } });
  install('rootfile', { ...manifest('rootfile'), '.mcp.json': { mcpServers: { 'brave-search': { command: 'b' } } } });
  install('both', { ...manifest('both', { firecrawl: { command: 'f' } }), '.mcp.json': { perplexity: { command: 'p' } } });
  install('mixed', { ...manifest('mixed', ['./a.json', { searxng: { command: 's' } }]), 'a.json': { ddg: { command: 'd' } } });
  install('dupe', manifest('dupe', { duckduckgo: { type: 'http', url: 'https://mcp.exa.ai/mcp' } }));
  install('offuser', manifest('offuser', { serper: { command: 'x' } }));
  install('offproject', manifest('offproject', { kagi: { command: 'x' } }));
  install('elsewhere', manifest('elsewhere', { jina: { command: 'x' } }), { scope: 'project', projectPath: 'C:/another-project' });
  writeJson(path.join(claude, 'plugins', 'installed_plugins.json'), { version: 2, plugins: installs });
  const on = ['exa', 'pathsearch', 'rootfile', 'both', 'mixed', 'dupe', 'offuser', 'offproject', 'elsewhere'];
  writeJson(path.join(claude, 'settings.json'), { enabledPlugins: { ...Object.fromEntries(on.map(name => [`${name}@market`, true])), 'offuser@market': false } });
  const project = makeTempProject(null);
  writeJson(path.join(project, '.claude', 'settings.local.json'), { enabledPlugins: { 'offproject@market': false } });
  const userConfig = path.join(makeTempDir('webguard-cfg-'), 'claude.json');
  writeJson(userConfig, { mcpServers: { exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' } },
    projects: { [project]: { disabledMcpServers: ['plugin:pathsearch:tavily'] } } });
  const options = { claudeDir: claude, projectMcpJsonPath: path.join(project, '.mcp.json'), userConfigPath: userConfig, ...NO_CLI_OVERRIDE };
  const serverNamesOf = (proj, opts) => guard.availableSearchSteps(proj, opts)
    .flatMap(step => (step.type === 'mcp' ? step.servers.map(s => s.name) : []));
  const found = serverNamesOf(project, options);
  const expected = 'exa,plugin:exa:exa,plugin:rootfile:brave-search,plugin:both:perplexity,plugin:both:firecrawl,plugin:mixed:searxng,plugin:mixed:ddg';
  const evalBlock = (proj, opts, transcriptPath) => (guard.evaluateWebGuard(
    { tool_name: 'WebSearch', tool_input: { query: 'q' }, transcript_path: transcriptPath },
    proj,
    { mode: 'block', ...opts }
  ) || {}).block || '';
  // A searchTools entry that is exactly a server's name places it apart from the word match,
  // and each step is tried only by its own tools.
  const placed = makeTempProject({ searchTools: ['exa', 'brave', 'plugin:exa:exa'] });
  const placedOpts = { ...options, projectMcpJsonPath: path.join(placed, '.mcp.json') };
  const placedOrder = serverNamesOf(placed, placedOpts);
  const placedBlock = evalBlock(placed, placedOpts);
  const turnTranscript = calls => {
    const file = path.join(makeTempDir('webguard-plugin-turn-'), 'session.jsonl');
    const entries = [
      { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'search' } },
      ...calls.map(name => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name, name, input: {} }] } })),
    ];
    fs.writeFileSync(file, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
    return file;
  };
  const afterPluginBlock = evalBlock(placed, placedOpts, turnTranscript(['mcp__plugin_exa_exa__web_search_exa']));
  const afterUserBlock = evalBlock(placed, placedOpts, turnTranscript(['mcp__exa__web_search_exa']));
  process.env.CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS = '1';
  const skipped = serverNamesOf(project, options);
  delete process.env.CLAUDE_CODE_SKIP_PLUGIN_MCP_SERVERS;
  // With a configuration folder and no explicit user config, .claude.json is read from it.
  writeJson(path.join(claude, '.claude.json'), { mcpServers: { tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' } } });
  const fromFolder = serverNamesOf(project, { claudeDir: claude, projectMcpJsonPath: path.join(project, '.mcp.json'), ...NO_CLI_OVERRIDE });
  writeJson(path.join(claude, 'plugins', 'installed_plugins.json'), '{ broken');
  let broken = null;
  try { broken = serverNamesOf(project, options); } catch (error) { broken = error.message; }
  const envFile = process.env.CRABSHELL_WEBGUARD_USER_CONFIG;
  const afterPluginUntried = (afterPluginBlock.split('not tried yet:')[1] || '');
  const afterUserUntried = (afterUserBlock.split('not tried yet:')[1] || '');
  if (found.join() === expected
    && placedOrder.join() === 'exa,plugin:rootfile:brave-search,plugin:exa:exa'
    && placedBlock.indexOf('"exa"') < placedBlock.indexOf('plugin:rootfile:brave-search')
    && placedBlock.indexOf('plugin:rootfile:brave-search') < placedBlock.indexOf('"plugin:exa:exa"')
    && afterPluginUntried.includes('"exa"') && !afterPluginUntried.includes('"plugin:exa:exa"')
    && afterUserUntried.includes('"plugin:exa:exa"') && !afterUserUntried.includes('"exa"')
    && skipped.join() === 'exa'
    && (envFile !== undefined || (fromFolder.includes('tavily') && !fromFolder.includes('exa')))
    && Array.isArray(broken) && broken.join() === 'exa') {
    console.log('PASS: enabled plugins\' search servers count as Claude Code loads them, after the user\'s, each tried by its own tools; servers Claude Code does not start and broken plugin files do not');
    passed++;
  } else {
    console.log(`FAIL: found=${found} placed=${placedOrder} afterPluginUntried=${afterPluginUntried} afterUserUntried=${afterUserUntried} skipped=${skipped} fromFolder=${fromFolder} broken=${broken}`);
    failed++;
  }
})();

(function () {
  // D174: the block message says what each search server runs on — signed in through
  // Claude Code's login (a token in the credential store), an API key in its own
  // configuration, or neither — without ever showing a token. When the credential store
  // cannot be read, it says nothing about sign-in.
  const claude = makeTempDir('webguard-login-');
  const project = makeTempProject(null);
  const userConfig = makeUserConfig({
    exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' },
    tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' },
    'brave-search': { type: 'http', url: 'https://brave.example/mcp', headers: { 'X-API-Key': 'k' } },
  });
  const options = { mode: 'block', claudeDir: claude, userConfigPath: userConfig, projectMcpJsonPath: path.join(project, '.mcp.json'), ...NO_CLI_OVERRIDE };
  const message = () => (guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' } }, project, options) || {}).block || '';
  const withoutStore = message();
  fs.writeFileSync(path.join(claude, '.credentials.json'), JSON.stringify({ mcpOAuth: {
    'tavily|abc123': { serverName: 'tavily', accessToken: 'SECRET-TOKEN-VALUE', refreshToken: 'SECRET-REFRESH' },
    'gone|def456': { serverName: 'gone' },
  } }));
  const withStore = message();
  if (withStore.includes('"exa" (no sign-in or key), then "tavily" (signed in), then "brave-search" (API key)')
    && !/SECRET/.test(withStore)
    && withoutStore.includes('"exa", then "tavily", then "brave-search" (API key)')) {
    console.log('PASS: the block message says each search server\'s sign-in or key, shows no token, and says nothing about sign-in without a readable store');
    passed++;
  } else {
    console.log(`FAIL: withStore=${withStore.slice(150, 420)} withoutStore=${withoutStore.slice(150, 400)}`);
    failed++;
  }
})();

(function () {
  const res = guard.evaluateWebGuard(
    { tool_name: 'WebSearch', tool_input: { query: 'q' } },
    'C:/nonexistent-project',
    { mode: 'block', userConfigPath: EMPTY_USER_CONFIG, projectMcpJsonPath: 'C:/nonexistent-project/.mcp.json', ...NO_CLI_OVERRIDE }
  );
  if (res && res.warn && !res.block) {
    console.log('PASS: evaluateWebGuard degrades WebSearch to warn without search MCP');
    passed++;
  } else {
    console.log(`FAIL: evaluateWebGuard unexpected result: ${JSON.stringify(res)}`);
    failed++;
  }
})();

// D207 AC11: ordered search steps (exa -> tavily -> gemini -> gpt -> built-in WebSearch),
// plugin:exa:exa grouped with exa, virtual REPL and plain Bash/PowerShell command detection,
// uninstalled command skipping (PATH + LOCALAPPDATA), and project config.json searchOrder.
(function () {
  const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const prompt = text => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text } });
  const call = (name, input = {}, extra = {}) => ({
    type: 'assistant',
    ...extra,
    message: { role: 'assistant', content: [{ type: 'tool_use', id: `${name}-${Math.random().toString(36).slice(2, 6)}`, name, input }] },
  });
  const result = id => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id || 'x', content: 'ok' }] } });
  const transcript = entries => {
    const file = path.join(makeTempDir('webguard-ac11-turn-'), 'session.jsonl');
    fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
    return file;
  };

  // Set up user exa + plugin:exa:exa + user tavily + fake installed agy (LOCALAPPDATA) + codex (PATH).
  const claude = makeTempDir('webguard-ac11-claude-');
  const pluginRoot = path.join(claude, 'plugins', 'cache', 'market', 'exa', '1.0.0');
  writeJson(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), {
    name: 'exa',
    mcpServers: { exa: { type: 'http', url: 'https://mcp.exa.ai/mcp?client=claude-code-plugin' } },
  });
  writeJson(path.join(claude, 'plugins', 'installed_plugins.json'), {
    version: 2,
    plugins: { 'exa@market': [{ scope: 'user', installPath: pluginRoot }] },
  });
  writeJson(path.join(claude, 'settings.json'), { enabledPlugins: { 'exa@market': true } });

  const userConfig = makeUserConfig({
    exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' },
    tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' },
  });

  const fakePathDir = makeTempDir('webguard-ac11-path-');
  const fakeLocalAppData = makeTempDir('webguard-ac11-localappdata-');
  const codexBin = path.join(fakePathDir, process.platform === 'win32' ? 'codex.cmd' : 'codex');
  fs.writeFileSync(codexBin, '@echo off\n');
  if (process.platform !== 'win32') fs.chmodSync(codexBin, 0o755);

  const agyExe = process.platform === 'win32'
    ? path.join(fakeLocalAppData, 'agy', 'bin', 'agy.exe')
    : path.join(fakeLocalAppData, '.local', 'bin', 'agy');
  fs.mkdirSync(path.dirname(agyExe), { recursive: true });
  fs.writeFileSync(agyExe, 'stub');
  if (process.platform !== 'win32') fs.chmodSync(agyExe, 0o755);

  const project = makeTempProject(null);
  const fullOptions = {
    mode: 'block',
    claudeDir: claude,
    userConfigPath: userConfig,
    projectMcpJsonPath: path.join(project, '.mcp.json'),
    pathEnv: fakePathDir,
    localAppData: fakeLocalAppData,
    homeDir: fakeLocalAppData,
  };
  const evalSearch = (entries, opts = fullOptions, proj = project) =>
    guard.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' }, transcript_path: transcript(entries) }, proj, opts) || {};

  // AC11-1: exa only -> blocked, message names tavily next (and lists gemini/gpt run commands),
  // and does NOT demand plugin:exa:exa.
  const exaOnly = evalSearch([prompt('find it'), call('mcp__exa__web_search_exa'), result('e')]);
  const untriedPart = (exaOnly.block || '').split('not tried yet:')[1] || '';
  if (exaOnly.block
    && untriedPart.trim().startsWith('"tavily"')
    && untriedPart.includes('"gemini" (run: agy --print "<query>")')
    && untriedPart.includes('"gpt" (run: codex --search exec "<query>")')
    && !untriedPart.includes('exa')) {
    console.log('PASS: AC11 exa only blocks WebSearch, names tavily next, lists command steps, and counts exa without plugin:exa:exa');
    passed++;
  } else {
    console.log(`FAIL: AC11 exa only unexpected block=${JSON.stringify(exaOnly)}`);
    failed++;
  }

  // AC11-2: exa + tavily + agy --print + codex --search exec (plain Bash & PowerShell) -> allowed
  const allPlain = evalSearch([
    prompt('find it'),
    call('mcp__exa__web_search_exa'),
    call('mcp__tavily__tavily_search'),
    call('Bash', { command: 'agy --print "latest node lts"' }),
    call('PowerShell', { command: 'codex --search exec "latest node lts"' }),
  ]);
  if (!allPlain.block && /last resort/.test(allPlain.warn || '')) {
    console.log('PASS: AC11 exa+tavily+agy --print+codex --search exec allows WebSearch as last resort');
    passed++;
  } else {
    console.log(`FAIL: AC11 all plain unexpected=${JSON.stringify(allPlain)}`);
    failed++;
  }

  // AC11-3: Code Mode REPL virtual Bash/PowerShell calls + plugin:exa:exa alias + agy -p + codex exec --search -> allowed
  const allVirtual = evalSearch([
    prompt('find it'),
    call('mcp__plugin_exa_exa__web_search_exa', {}, { isVirtual: true }),
    call('mcp__tavily__tavily_search', {}, { isVirtual: true }),
    call('PowerShell', { command: '& "$env:LOCALAPPDATA\\agy\\bin\\agy.exe" -p "find it"' }, { isVirtual: true }),
    call('Bash', { command: 'cd repo && codex exec --search "find it"' }, { isVirtual: true }),
  ]);
  if (!allVirtual.block && /last resort/.test(allVirtual.warn || '')) {
    console.log('PASS: AC11 virtual REPL Bash/PowerShell calls, plugin:exa:exa, agy -p, and codex exec --search satisfy steps');
    passed++;
  } else {
    console.log(`FAIL: AC11 virtual REPL unexpected=${JSON.stringify(allVirtual)}`);
    failed++;
  }

  // AC11-4: non-matching shell commands (echo, missing flags, earlier turn) do NOT satisfy gemini/gpt
  const fakeCmds = evalSearch([
    prompt('earlier turn'),
    call('Bash', { command: 'agy --print "old"' }),
    call('Bash', { command: 'codex --search exec "old"' }),
    prompt('current turn'),
    call('mcp__exa__web_search_exa'),
    call('mcp__tavily__tavily_search'),
    call('Bash', { command: 'echo "agy --print fake" && agy --version' }),
    call('Bash', { command: 'codex exec "missing search" && codex --search "quoted exec"' }),
  ]);
  if (fakeCmds.block && fakeCmds.block.includes('"gemini"') && fakeCmds.block.includes('"gpt"')) {
    console.log('PASS: AC11 quoted echo, missing flags, and earlier-turn commands do not satisfy command steps');
    passed++;
  } else {
    console.log(`FAIL: AC11 fake commands unexpected=${JSON.stringify(fakeCmds)}`);
    failed++;
  }

  // AC11-5: uninstalled command steps are skipped (only agy via LOCALAPPDATA -> codex skipped; neither -> both skipped)
  const onlyAgyOpts = { ...fullOptions, pathEnv: EMPTY_BIN_DIR };
  const skipCodex = evalSearch([
    prompt('find it'),
    call('mcp__exa__web_search_exa'),
    call('mcp__tavily__tavily_search'),
    call('Bash', { command: 'agy --print "q"' }),
  ], onlyAgyOpts);
  const noCliOpts = { ...fullOptions, pathEnv: EMPTY_BIN_DIR, localAppData: EMPTY_BIN_DIR, homeDir: EMPTY_BIN_DIR };
  const skipBothCli = evalSearch([
    prompt('find it'),
    call('mcp__exa__web_search_exa'),
    call('mcp__tavily__tavily_search'),
  ], noCliOpts);
  if (!skipCodex.block && /last resort/.test(skipCodex.warn || '')
    && !skipBothCli.block && /last resort/.test(skipBothCli.warn || '')) {
    console.log('PASS: AC11 uninstalled command steps are skipped while LOCALAPPDATA agy is detected');
    passed++;
  } else {
    console.log(`FAIL: AC11 skip uninstalled skipCodex=${JSON.stringify(skipCodex)} skipBothCli=${JSON.stringify(skipBothCli)}`);
    failed++;
  }

  // AC11-6: project config.json searchOrder overrides step list and order
  const customProj = makeTempProject({ searchOrder: ['tavily', 'gpt'] });
  const customOpts = { ...fullOptions, projectMcpJsonPath: path.join(customProj, '.mcp.json') };
  const customBlocked = evalSearch([prompt('find it')], customOpts, customProj);
  const customAllowed = evalSearch([
    prompt('find it'),
    call('mcp__tavily__tavily_search'),
    call('Bash', { command: 'codex --search exec "q"' }),
  ], customOpts, customProj);
  if (customBlocked.block
    && !customBlocked.block.includes('"exa"')
    && !customBlocked.block.includes('"gemini"')
    && customBlocked.block.indexOf('"tavily"') < customBlocked.block.indexOf('"gpt"')
    && !customAllowed.block && /last resort/.test(customAllowed.warn || '')) {
    console.log('PASS: AC11 config.json searchOrder overrides step list and order');
    passed++;
  } else {
    console.log(`FAIL: AC11 custom searchOrder blocked=${JSON.stringify(customBlocked)} allowed=${JSON.stringify(customAllowed)}`);
    failed++;
  }
})();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
