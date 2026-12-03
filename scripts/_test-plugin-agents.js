'use strict';
// D194_T001: this plugin's own agents (agents/*.md, named "<plugin.json name>:<agent name>" in
// the hook payload's agent_type, recorded in fixtures/hook-payloads/subagent/) get no worker
// context at SubagentStart, and their SubagentStop leaves the parent's completion state alone.
// Twins: a generic worker, the bare agent name and the same name under another plugin behave
// as before.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { isPluginAgent, pluginAgentTypes } = require('./core/subagent-context');
const completion = require('./core/completion-control');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hook-payloads', 'subagent', 'claude-subagent-plugin-agent.json'), 'utf8')).records;
const SCRIPT = path.join(__dirname, 'subagent-context.js');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-plugin-agents-'));
const bareName = fixture.start.agent_type.split(':').slice(1).join(':');
const otherPlugin = 'other-plugin:' + bareName;
let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); passed++; console.log('PASS: ' + name); }
  catch (error) { failed++; console.log('FAIL: ' + name + ' --- ' + error.message); }
}

function pluginRoot(name, manifestName, agents) {
  const root = path.join(temp, name);
  fs.mkdirSync(path.join(root, 'agents'), { recursive: true });
  if (manifestName !== null) {
    fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: manifestName }));
  }
  for (const [file, text] of Object.entries(agents)) fs.writeFileSync(path.join(root, 'agents', file), text);
  return root;
}

test('the recorded SubagentStart and SubagentStop agent_type is one of this plugin\'s agents', () => {
  assert.strictEqual(fixture.start.agent_type, fixture.stop.agent_type);
  assert(isPluginAgent(fixture.start), [...pluginAgentTypes()].join(','));
  assert(isPluginAgent(fixture.stop));
});

test('the names come from plugin.json and the agents\' frontmatter, not from a list in the code', () => {
  const root = pluginRoot('generic', 'generic-plugin', {
    'alpha.md': '---\nname: alpha\ndescription: generic\n---\nbody',
    'beta.md': '---\r\ndescription: generic\r\nname: "beta"\r\n---\r\nbody',
    'notes.md': 'no frontmatter here',
    'gamma.txt': '---\nname: gamma\n---',
  });
  assert.deepStrictEqual([...pluginAgentTypes(root)].sort(), ['generic-plugin:alpha', 'generic-plugin:beta']);
  assert(isPluginAgent({ agent_type: 'generic-plugin:alpha' }, root));
  assert(!isPluginAgent(fixture.start, root), 'another plugin root does not know this plugin\'s agents');
});

test('no plugin.json: no names, every agent as before', () => {
  const root = pluginRoot('no-manifest', null, { 'alpha.md': '---\nname: alpha\n---' });
  assert.strictEqual(pluginAgentTypes(root).size, 0);
  assert(!isPluginAgent({ agent_type: 'alpha' }, root));
});

test('a generic worker, the bare name, another plugin\'s agent and a payload without agent_type are not this plugin\'s agents', () => {
  for (const type of ['general-purpose', bareName, otherPlugin]) assert(!isPluginAgent({ ...fixture.start, agent_type: type }), type);
  const { agent_type, ...none } = fixture.start;
  assert(!isPluginAgent(none));
  assert(!isPluginAgent(null));
});

function startContext(payload) {
  const project = fs.mkdtempSync(path.join(temp, 'start-'));
  fs.mkdirSync(path.join(project, '.crabshell', 'memory'), { recursive: true });
  const input = JSON.stringify({ ...payload, cwd: project });
  const result = spawnSync(process.execPath, [SCRIPT], { input, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, HOOK_DATA: input } });
  assert.strictEqual(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).hookSpecificOutput;
}

test('SubagentStart: this plugin\'s agent gets no worker context', () => {
  const output = startContext(fixture.start);
  assert.strictEqual(output.hookEventName, 'SubagentStart');
  assert.strictEqual(output.additionalContext, '');
});

test('SubagentStart: a generic worker, the bare name and another plugin\'s agent still get the worker context', () => {
  for (const type of ['general-purpose', bareName, otherPlugin]) {
    const output = startContext({ ...fixture.start, agent_type: type });
    assert(output.additionalContext.includes('## Worker Contract'), type);
    assert(output.additionalContext.includes('## Project Root Anchor'), type);
  }
});

// A project where the parent was authorized, a worker reported, and the parent's evidence
// state holds an observation: the state a summarizer's stop must not touch.
function completionProject(name) {
  const root = path.join(temp, name);
  fs.mkdirSync(path.join(root, '.crabshell', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(root, '.crabshell', 'memory', 'regressing-state.json'), JSON.stringify({ active: true }));
  const auth = { session_id: fixture.stop.session_id, prompt: 'Implement and verify the active task.' };
  assert.strictEqual(completion.noteExecutionAuthorization(root, auth).recorded, true);
  assert.strictEqual(completion.noteSubagentStop(root, { ...auth, agent_type: 'general-purpose', last_assistant_message: 'Ready.' }).recorded, true);
  const file = path.join(root, '.crabshell', 'memory', completion.STATE_FILE);
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const holder = (function find(value) {
    if (!value || typeof value !== 'object') return null;
    if (Object.hasOwn(value, 'pendingParentEvidence')) return value;
    for (const child of Object.values(value)) { const found = find(child); if (found) return found; }
    return null;
  })(state);
  holder.observation = { checkKey: 'generic', passed: true, conclusive: true, observedAt: '2026-12-01T10:00:00.000Z' };
  holder.checkHistory = { pending: {}, latestStarted: {}, results: { generic: { observation: holder.observation } } };
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
  return { root, file, auth };
}

test('SubagentStop: this plugin\'s agent records nothing and leaves the state file byte for byte', () => {
  const { root, file, auth } = completionProject('stop-summarizer');
  const before = fs.readFileSync(file);
  const result = completion.noteSubagentStop(root, { ...fixture.stop, session_id: auth.session_id, prompt: auth.prompt });
  assert.deepStrictEqual(result, { recorded: false, reason: 'plugin-agent' });
  assert(fs.readFileSync(file).equals(before), 'state file unchanged');
});

test('SubagentStop: a generic worker, the bare name and another plugin\'s agent are recorded as before', () => {
  for (const type of ['general-purpose', bareName, otherPlugin]) {
    const { root, file, auth } = completionProject('stop-' + type.replace(/[^a-z]/gi, '-'));
    const result = completion.noteSubagentStop(root, { ...fixture.stop, agent_type: type, session_id: auth.session_id, prompt: auth.prompt });
    assert.strictEqual(result.recorded, true, type);
    assert.strictEqual(result.state.pendingParentEvidence, true, type);
    assert.strictEqual(result.state.observation, null, type + ': a worker report clears the observation, as before');
    assert.strictEqual(result.state.childClaim.agent, type);
  }
});

fs.rmSync(temp, { recursive: true, force: true });
console.log('\nResults: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
process.exit(failed > 0 ? 1 : 0);
