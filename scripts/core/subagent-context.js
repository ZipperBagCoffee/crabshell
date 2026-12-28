'use strict';

const fs = require('fs');
const path = require('path');
const { WORKER_PROMPT_CONTRACT, SUBAGENT_CHECKLIST } = require('../shared-context');
const { readDocGoal, readProjectConcept, readProjectGoal, renderProjectGoal } = require('./project-memory');
const { GOAL_WORKER_MIN_CHARS } = require('./memory-budgets');
const { keepHead } = require('./cut');

// This plugin's own agents (the memory summarizers, the files .claude-plugin/plugin.json declares), as the host names them in
// the SubagentStart and SubagentStop agent_type field: "<plugin name>:<agent name>" (recorded
// on Claude Code 2.1.335, scripts/fixtures/hook-payloads/subagent/). They run a fixed memory
// job for the plugin, not a task of the user's: they get no worker rules. A bare agent name is not matched: a user's
// own agent may have the same name. The names come from the plugin's own files, read from this
// script's location; any read error gives no names, so every agent is treated as before.
const PLUGIN_ROOT = path.join(__dirname, '..', '..');
const PLUGIN_MANIFEST = path.join('.claude-plugin', 'plugin.json');
const DEFAULT_AGENTS_DIR = 'agents';
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const FRONTMATTER_NAME = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m;
const pluginAgentCache = new Map(); // plugin root -> Set of agent types

// The agent files the manifest declares ("agents": a path or a list of paths, files or
// folders), else the host's default agents/ folder.
function pluginAgentFiles(root, manifest) {
  const declared = manifest.agents === undefined ? [DEFAULT_AGENTS_DIR]
    : (Array.isArray(manifest.agents) ? manifest.agents : [manifest.agents]);
  const files = [];
  for (const entry of declared) {
    if (typeof entry !== 'string' || !entry) continue;
    const target = path.join(root, entry);
    if (fs.statSync(target).isDirectory()) {
      for (const name of fs.readdirSync(target).filter(n => n.endsWith('.md'))) files.push(path.join(target, name));
    } else {
      files.push(target);
    }
  }
  return files;
}

function pluginAgentTypes(root = PLUGIN_ROOT) {
  if (pluginAgentCache.has(root)) return pluginAgentCache.get(root);
  const types = new Set();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, PLUGIN_MANIFEST), 'utf8'));
    const plugin = manifest.name;
    if (typeof plugin === 'string' && plugin) {
      for (const file of pluginAgentFiles(root, manifest)) {
        const head = FRONTMATTER.exec(fs.readFileSync(file, 'utf8'));
        const name = head && FRONTMATTER_NAME.exec(head[1]);
        if (name) types.add(`${plugin}:${name[1].trim()}`);
      }
    }
  } catch {
    types.clear();
  }
  pluginAgentCache.set(root, types);
  return types;
}

// Whether a SubagentStart/SubagentStop payload is about one of this plugin's own agents.
function isPluginAgent(payload, root = PLUGIN_ROOT) {
  const type = payload && typeof payload === 'object' ? payload.agent_type : null;
  return typeof type === 'string' && pluginAgentTypes(root).has(type);
}

// Below the host cap: Claude Code moves hook additionalContext over 10,000 characters
// to a file (see SESSION_START_MAX_CHARS). Keep the checklist inline.
const MAX_CONTEXT_CHARS = 9500;
const PART_SEPARATOR = '\n\n';

// The resume of the task the parent session selected, from the SubagentStart payload's
// session id; '' without a session, a selection or a ready lookup (the context is then as before).
function parentTask(projectDir, payload) {
  const sessionId = payload && typeof payload === 'object' ? payload.session_id : null;
  if (!sessionId) return '';
  try {
    // D222_T008: the held work, only when the parent's current turn is about it (core/held-work
    // heldInTurn), so a worker for something else gets no old conditions.
    const heldWork = require('./held-work');
    const held = heldWork.readHeld(projectDir, sessionId);
    if (!heldWork.heldInTurn(projectDir, sessionId, held)) return '';
    const { buildTaskContext } = require('./workflow-context');
    const { RECOVERY_CONTEXT_CHARS } = require('./memory-budgets');
    const frame = buildTaskContext('.', { purpose: 'worker' }).length - 1;
    const task = require('./progress-context').heldTask(projectDir, sessionId, { maxChars: RECOVERY_CONTEXT_CHARS - frame, projectGoal: false });
    return task ? buildTaskContext(task.body, { purpose: 'worker' }) : '';
  } catch {
    return '';
  }
}

// Only the parent session's held work, in a turn about it, identifies the worker's task.
function workerTaskId(projectDir, payload) {
  const sessionId = payload && typeof payload === 'object' ? payload.session_id : null;
  try {
    if (!sessionId) return '';
    const heldWork = require('./held-work');
    const held = heldWork.readHeld(projectDir, sessionId);
    return heldWork.heldInTurn(projectDir, sessionId, held) ? held.id : '';
  } catch { return ''; }
}

// D226: the confirmed project goal as a worker part (outcome, this task's line and Now, whole).
// shrink(limit) never returns more than limit: the goal is re-rendered by priority within it,
// then cut down to its outcome, and below GOAL_WORKER_MIN_CHARS it is dropped, so a full
// context never takes room from the rules. null without a confirmed goal.
function goalPart(projectDir, payload) {
  const goal = readProjectGoal(projectDir);
  if (!goal || !goal.confirmed) return null;
  const id = workerTaskId(projectDir, payload);
  const taskGoal = id ? readDocGoal(projectDir, id) : null;
  const render = maxChars => renderProjectGoal(goal, maxChars == null ? { purpose: 'worker', taskGoal } : { purpose: 'worker', maxChars, taskGoal });
  const text = render();
  if (!text) return null;
  return {
    text,
    shrink: limit => {
      if (!(limit >= GOAL_WORKER_MIN_CHARS)) return '';
      const shorter = render(limit);
      if (shorter && shorter.length <= limit) return shorter;
      const brief = keepHead(`## Project Goal\nOutcome: ${goal.outcome}`, limit);
      return brief.length <= limit ? brief : '';
    },
  };
}

// D246: the user's own messages of the parent session, whole, in the room the other parts leave.
// They give way last (highest trimOrder); a message that does not fit is named with its file.
function messagesPart(projectDir, payload, room) {
  try {
    const { renderMessages, userMessages, writeMessagesFile } = require('./user-messages');
    const data = userMessages(projectDir, payload);
    if (!data.messages.length) return null;
    const file = writeMessagesFile(projectDir, payload, data);
    return { text: renderMessages(data, { room, file, always: true }), shrink: limit => renderMessages(data, { room: limit, file }) };
  } catch {
    return null;
  }
}

// options.payload: the SubagentStart payload. One of this plugin's own agents gets no context.
function buildSubagentContext(projectDir, options = {}) {
  if (options.payload && isPluginAgent(options.payload, options.pluginRoot)) return '';
  // D230: share the stable prefix across workers. Display order is independent of
  // D226's trim priority (concept, parent task, goal).
  const nodePath = process.execPath.replace(/\\/g, '/');
  const parts = [
    { text: `## Project Root Anchor\nProject root: \`${projectDir}\`\nNode.js path: \`${nodePath}\`` },
    { text: WORKER_PROMPT_CONTRACT.trim() },
    { text: SUBAGENT_CHECKLIST.trim() },
  ];

  const concept = readProjectConcept(projectDir);
  if (concept) parts.push({ text: `## Project Concept\n${concept}`, trimOrder: 1 });

  const goal = goalPart(projectDir, options.payload);
  if (goal) parts.push({ ...goal, trimOrder: 3 });
  // D222_T004: the parent session's selected task (its current decision, next step and
  // sources), framed so it does not widen the worker's brief.
  const task = parentTask(projectDir, options.payload);
  if (task) parts.push({ text: task, trimOrder: 2 });

  const maxChars = options.maxChars || MAX_CONTEXT_CHARS;
  const used = parts.reduce((sum, part) => sum + part.text.length + PART_SEPARATOR.length, 0);
  const messages = messagesPart(projectDir, options.payload, maxChars - used);
  if (messages) parts.push({ ...messages, trimOrder: 4 });

  return fitContext(parts, maxChars);
}

// D219: only numbered parts may shrink. Even an undersized caller-supplied
// budget cannot cut the root anchor, contract or checklist.
function fitContext(parts, maxChars) {
  const texts = parts.map(part => part.text);
  const assemble = () => texts.filter(Boolean).join(PART_SEPARATOR);
  let context = assemble();
  const order = parts.map((part, index) => index)
    .filter(index => parts[index].trimOrder)
    .sort((a, b) => parts[a].trimOrder - parts[b].trimOrder);
  for (const index of order) {
    if (context.length <= maxChars) break;
    const keep = texts[index].length - (context.length - maxChars) - 3;
    if (typeof parts[index].shrink === 'function') texts[index] = parts[index].shrink(Math.max(0, keep + 3));
    else texts[index] = keep > 0 ? texts[index].slice(0, keep) + '...' : '';
    context = assemble();
  }
  return context;
}

function createSubagentOutput(context) {
  return {
    hookSpecificOutput: {
      hookEventName: 'SubagentStart',
      additionalContext: context,
    },
  };
}

function validateSubagentOutput(output, requiredMarkers = []) {
  const specific = output && output.hookSpecificOutput;
  if (!specific || specific.hookEventName !== 'SubagentStart') throw new Error('Expected SubagentStart hook output.');
  const context = specific.additionalContext;
  if (typeof context !== 'string' || !context.includes('## Worker Contract') || !context.includes('## Project Root Anchor')) {
    throw new Error('SubagentStart output is missing the shared worker context.');
  }
  for (const marker of requiredMarkers) {
    if (!context.includes(marker)) throw new Error(`SubagentStart output is missing required task marker: ${marker}`);
  }
  return true;
}

module.exports = {
  MAX_CONTEXT_CHARS,
  buildSubagentContext,
  fitContext,
  createSubagentOutput,
  isPluginAgent,
  pluginAgentTypes,
  validateSubagentOutput,
};
