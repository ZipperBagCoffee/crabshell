'use strict';
// D194_T001: this plugin's own agents (agents/*.md, named "<plugin.json name>:<agent name>" in
// the hook payload's agent_type, recorded in fixtures/hook-payloads/subagent/) get no worker
// context at SubagentStart.
// Twins: a generic worker, the bare agent name and the same name under another plugin behave
// as before.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { isPluginAgent, pluginAgentTypes } = require('./core/subagent-context');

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

fs.rmSync(temp, { recursive: true, force: true });
console.log('\nResults: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
process.exit(failed > 0 ? 1 : 0);
