'use strict';

const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { MARKER_START } = require('./core/claude-md-rules');

const sessionStart = path.join(__dirname, 'load-memory.js');
const userPrompt = path.join(__dirname, 'inject-rules.js');
const postToolUse = path.join(__dirname, 'adapters', 'claude', 'post-tool-use.js');
const codexUserPrompt = path.join(__dirname, 'adapters', 'codex', 'user-prompt-submit.js');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell claude preservation '));
const projectRoot = path.join(tempRoot, 'project');
const memoryDir = path.join(projectRoot, '.crabshell', 'memory');
const pluginDataRoot = path.join(tempRoot, 'claude plugin data');
const claudeConfigRoot = path.join(tempRoot, 'claude config');
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL: ${name} --- ${error.message}`);
  }
}

function treeSnapshot(root) {
  const result = {};
  function visit(current, relative = '') {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(current, entry.name);
      const childRelative = path.join(relative, entry.name);
      result[childRelative] = entry.isDirectory()
        ? '<directory>'
        : crypto.createHash('sha256').update(fs.readFileSync(child)).digest('hex');
      if (entry.isDirectory()) visit(child, childRelative);
    }
  }
  visit(root);
  return result;
}

function run(script, payload, options = {}) {
  const cwd = options.projectRoot || projectRoot;
  return spawnSync(process.execPath, [script], {
    cwd,
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: options.claudeProjectDir === undefined ? cwd : options.claudeProjectDir,
      CLAUDE_PLUGIN_DATA: options.pluginDataRoot === undefined ? pluginDataRoot : options.pluginDataRoot,
      CLAUDE_CONFIG_DIR: options.claudeConfigRoot === undefined ? claudeConfigRoot : options.claudeConfigRoot,
      ...(options.env || {}),
    },
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
}

try {
  fs.mkdirSync(memoryDir, { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '.git'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'CLAUDE.md'), '# Project instructions\n');
  fs.writeFileSync(path.join(memoryDir, 'memory-index.json'), JSON.stringify({
    deltaReady: false,
    rulesInjectionFrequency: 1,
    rulesInjectionCount: 0,
    rotatedFiles: [],
  }, null, 2));
  fs.writeFileSync(path.join(memoryDir, 'delta_temp.txt'), 'STALE_DELTA\n');
  // Claude Code creates the auto memory MEMORY.md; SessionStart only annotates an existing one (D192).
  const builtInMemoryPath = path.join(claudeConfigRoot, 'projects', projectRoot.replace(/[^a-zA-Z0-9-]/g, '-'), 'memory', 'MEMORY.md');
  fs.mkdirSync(path.dirname(builtInMemoryPath), { recursive: true });
  fs.writeFileSync(builtInMemoryPath, '- [Topic](topic.md) — a note Claude keeps\n');

  const start = run(sessionStart, { hook_event_name: 'SessionStart', source: 'startup', session_id: 'preservation-session-1' });
  const prompt = run(userPrompt, { hook_event_name: 'UserPromptSubmit', prompt: 'Implement the requested change.', session_id: 'preservation-session-1' });

  test('Claude SessionStart and the first prompt both exit successfully', () => {
    if (start.status !== 0) throw new Error(start.stderr || start.stdout);
    if (prompt.status !== 0) throw new Error(prompt.stderr || prompt.stdout);
  });

  test('the first prompt of a session cleans up a stale delta', () => {
    if (fs.existsSync(path.join(memoryDir, 'delta_temp.txt'))) throw new Error('stale delta_temp.txt remains');
  });

  test('the first file the session writes brings the rules to CLAUDE.md; the prompt before it does not (D242)', () => {
    const claudeMd = path.join(projectRoot, 'CLAUDE.md');
    if (fs.readFileSync(claudeMd, 'utf8') !== '# Project instructions\n') throw new Error('a prompt changed CLAUDE.md');
    const file = path.join(projectRoot, 'app.js');
    fs.writeFileSync(file, 'x\n');
    const written = run(postToolUse, { hook_event_name: 'PostToolUse', session_id: 'preservation-session-1', cwd: projectRoot, tool_name: 'Write', tool_input: { file_path: file, content: 'x\n' }, tool_response: { success: true } });
    if (written.status !== 0) throw new Error(written.stderr || written.stdout);
    const after = fs.readFileSync(claudeMd, 'utf8');
    if (!after.includes(MARKER_START) || !after.endsWith('# Project instructions\n')) throw new Error('CLAUDE.md was not synchronized');
  });

  test('the session leaves Claude built-in auto memory untouched (D207 AC3)', () => {
    const content = fs.readFileSync(builtInMemoryPath, 'utf8');
    if (content !== '- [Topic](topic.md) — a note Claude keeps\n') throw new Error('built-in memory was modified');
  });

  test('session marker is stored outside the project under Claude plugin data', () => {
    const markerDir = path.join(pluginDataRoot, 'session-lifecycle');
    const markers = fs.readdirSync(markerDir).filter(file => file.endsWith('.json'));
    if (markers.length !== 1) throw new Error(`expected one marker, found ${markers.length}`);
    if (JSON.stringify(markers).includes(projectRoot)) throw new Error('marker name exposes project path');
  });

  fs.writeFileSync(path.join(memoryDir, 'delta_temp.txt'), 'CURRENT_SESSION_DELTA\n');
  const repeat = run(userPrompt, { hook_event_name: 'UserPromptSubmit', prompt: 'Implement the next requested change.', session_id: 'preservation-session-1' });

  test('same session does not repeat cleanup', () => {
    if (repeat.status !== 0) throw new Error(repeat.stderr || repeat.stdout);
    if (!fs.existsSync(path.join(memoryDir, 'delta_temp.txt'))) throw new Error('current-session delta was removed');
  });

  const nextSession = run(userPrompt, { hook_event_name: 'UserPromptSubmit', prompt: 'Implement the final requested change.', session_id: 'preservation-session-2' });
  test('new Claude session runs cleanup again', () => {
    if (nextSession.status !== 0) throw new Error(nextSession.stderr || nextSession.stdout);
    if (fs.existsSync(path.join(memoryDir, 'delta_temp.txt'))) throw new Error('new-session stale delta cleanup did not run');
  });

  test('a Claude session start makes the storage folder; a question-only session changes nothing else in the project or Claude home and leaves only its marker in the plugin data (D240, D242)', () => {
    const questionProject = path.join(tempRoot, 'question project');
    const questionData = path.join(tempRoot, 'question plugin data');
    const questionConfig = path.join(tempRoot, 'question claude config');
    fs.mkdirSync(path.join(questionProject, '.git'), { recursive: true });
    fs.mkdirSync(questionData, { recursive: true });
    fs.mkdirSync(questionConfig, { recursive: true });
    fs.writeFileSync(path.join(questionProject, 'CLAUDE.md'), '# Question fixture\n');
    const before = {
      project: treeSnapshot(questionProject),
      data: treeSnapshot(questionData),
      config: treeSnapshot(questionConfig),
    };
    const options = { projectRoot: questionProject, pluginDataRoot: questionData, claudeConfigRoot: questionConfig };
    const questionStart = run(sessionStart, { hook_event_name: 'SessionStart', source: 'startup', session_id: 'question-session' }, options);
    if (!fs.existsSync(path.join(questionProject, '.crabshell', 'memory'))) throw new Error('the session start made no storage folder');
    const questionPrompt = run(userPrompt, { hook_event_name: 'UserPromptSubmit', prompt: 'What does this change do?', session_id: 'question-session', prompt_id: 'question-1' }, options);
    if (questionStart.status !== 0) throw new Error(questionStart.stderr || questionStart.stdout);
    if (questionPrompt.status !== 0) throw new Error(questionPrompt.stderr || questionPrompt.stdout);
    // Answering takes more than reads: a search a guard acts on, an opened skill, a to-do list and
    // a compaction must leave nothing outside the storage folder either.
    for (const [name, input] of [['Read', { file_path: path.join(questionProject, 'CLAUDE.md') }], ['Bash', { command: 'git log --oneline -3' }], ['WebSearch', { query: 'node hooks' }], ['WebFetch', { url: 'https://example.com', prompt: 'x' }], ['Skill', { skill: 'crabshell:search-memory' }], ['TaskCreate', { subject: 'read', description: 'read it' }]]) {
      const call = { session_id: 'question-session', prompt_id: 'question-1', cwd: questionProject, tool_name: name, tool_input: input };
      for (const [script, event] of [['adapters/claude/pre-tool-use.js', 'PreToolUse'], ['adapters/claude/post-tool-use.js', 'PostToolUse'], ['adapters/claude/post-tool-batch.js', 'PostToolBatch'], ['completion-controller.js', 'Stop']]) {
        const step = run(path.join(__dirname, script), { ...call, hook_event_name: event, tool_response: 'ok' }, options);
        if (step.status !== 0) throw new Error(`${script}: ${step.stderr || step.stdout}`);
      }
    }
    // A session that was open before the plugin was loaded has no session start: its next prompt makes the folder.
    const openProject = path.join(tempRoot, 'open project');
    fs.mkdirSync(path.join(openProject, '.git'), { recursive: true });
    run(userPrompt, { hook_event_name: 'UserPromptSubmit', prompt: 'What does this change do?', session_id: 'open-session', prompt_id: 'open-1' }, { ...options, projectRoot: openProject });
    if (!fs.existsSync(path.join(openProject, '.crabshell', 'memory'))) throw new Error('a question in an open session made no storage folder');
    // Where the folder cannot be made (here: below a file) both hooks still end normally.
    const blocked = { ...options, projectRoot: path.join(questionProject, 'CLAUDE.md', 'below') };
    for (const [script, event] of [[sessionStart, { hook_event_name: 'SessionStart', source: 'startup', session_id: 'blocked' }], [userPrompt, { hook_event_name: 'UserPromptSubmit', prompt: 'What is this?', session_id: 'blocked' }]]) {
      const step = spawnSync(process.execPath, [script], { cwd: questionProject, env: { ...process.env, CLAUDE_PROJECT_DIR: blocked.projectRoot, CLAUDE_CONFIG_DIR: questionConfig, CLAUDE_PLUGIN_DATA: questionData, CRABSHELL_NO_AUTO_SYNC: '1' }, input: JSON.stringify(event), encoding: 'utf8', timeout: 60000, windowsHide: true });
      if (step.status !== 0 || !/storage folder not created/.test(step.stderr)) throw new Error(`${script}: ${step.status} ${step.stderr}`);
    }
    const compacted = run(sessionStart, { hook_event_name: 'SessionStart', source: 'compact', session_id: 'question-session' }, options);
    if (compacted.status !== 0) throw new Error(compacted.stderr || compacted.stdout);
    fs.rmSync(path.join(questionProject, '.crabshell'), { recursive: true });
    const after = {
      project: treeSnapshot(questionProject),
      data: treeSnapshot(questionData),
      config: treeSnapshot(questionConfig),
    };
    // The plugin data gets one marker per session that sent a prompt (core/execution-lifecycle).
    const added = Object.keys(after.data).filter(key => !(key in before.data) && after.data[key] !== '<directory>');
    if (!added.length || added.some(key => path.dirname(key) !== 'session-lifecycle')) throw new Error(`plugin data: ${added}`);
    for (const name of ['project', 'config']) if (JSON.stringify(after[name]) !== JSON.stringify(before[name])) throw new Error(`a question-only session changed the ${name}`);
  });

  test('a Codex prompt uses separate plugin data and never writes Claude surfaces', () => {
    const codexProject = path.join(tempRoot, 'codex project');
    const codexMemory = path.join(codexProject, '.crabshell', 'memory');
    const codexData = path.join(tempRoot, 'codex plugin data');
    const codexClaudeConfig = path.join(tempRoot, 'codex claude config');
    fs.mkdirSync(path.join(codexProject, '.git'), { recursive: true });
    fs.mkdirSync(codexMemory, { recursive: true });
    fs.mkdirSync(codexData, { recursive: true });
    fs.mkdirSync(codexClaudeConfig, { recursive: true });
    fs.writeFileSync(path.join(codexProject, 'CLAUDE.md'), '# CODEX MUST NOT CHANGE THIS\n');
    fs.writeFileSync(path.join(codexMemory, 'delta_temp.txt'), 'STALE\n');
    fs.writeFileSync(path.join(codexMemory, 'memory-index.json'), JSON.stringify({
      deltaReady: false,
      rulesInjectionFrequency: 1,
      rotatedFiles: [],
    }, null, 2));
    const claudeBefore = fs.readFileSync(path.join(codexProject, 'CLAUDE.md'), 'utf8');
    const configBefore = treeSnapshot(codexClaudeConfig);
    const result = run(codexUserPrompt, {
      hook_event_name: 'UserPromptSubmit',
      cwd: codexProject,
      prompt: 'Implement the requested Codex change.',
      session_id: 'codex-execution-session',
    }, {
      projectRoot: codexProject,
      pluginDataRoot: '',
      claudeConfigRoot: codexClaudeConfig,
      env: { PLUGIN_DATA: codexData },
    });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout);
    if (fs.existsSync(path.join(codexMemory, 'delta_temp.txt'))) throw new Error('Codex stale delta remains');
    if (fs.readFileSync(path.join(codexProject, 'CLAUDE.md'), 'utf8') !== claudeBefore) throw new Error('Codex changed CLAUDE.md');
    if (JSON.stringify(treeSnapshot(codexClaudeConfig)) !== JSON.stringify(configBefore)) throw new Error('Codex wrote Claude built-in memory');
    const markers = fs.readdirSync(path.join(codexData, 'session-lifecycle')).filter(file => file.endsWith('.json'));
    if (markers.length !== 1) throw new Error(`expected one Codex marker, found ${markers.length}`);
  });

  console.log(`RESULT: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
