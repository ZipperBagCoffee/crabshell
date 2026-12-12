'use strict';

const fs = require('fs');
const path = require('path');
const { getStorageRoot, readJsonOrDefault } = require('../utils');
const { REGRESSING_STATE_FILE } = require('../constants');
const { WORKER_PROMPT_CONTRACT, SUBAGENT_CHECKLIST } = require('../shared-context');
const { readProjectConcept } = require('./project-memory');
const { findDocument, readSection } = require('./doc-lookup');

// This plugin's own agents (the memory summarizers, the files .claude-plugin/plugin.json declares), as the host names them in
// the SubagentStart and SubagentStop agent_type field: "<plugin name>:<agent name>" (recorded
// on Claude Code 2.1.335, scripts/fixtures/hook-payloads/subagent/). They run a fixed memory
// job for the plugin, not a task of the user's: they get no worker rules, and their stop is
// not a worker's report (core/completion-control). A bare agent name is not matched: a user's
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
// to a file (see SESSION_START_MAX_CHARS). At 6,000 an active regressing task scope
// pushed the end of the checklist off the context.
const MAX_CONTEXT_CHARS = 9500;

function readDocument(storageRoot, directory, id) {
  const filePath = findDocument(storageRoot, directory, id);
  if (!filePath) return { id, filePath: null, content: '' };
  try { return { id, filePath, content: fs.readFileSync(filePath, 'utf8') }; }
  catch { return { id, filePath, content: '' }; }
}

function compact(value, maxChars) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(0, maxChars - 3)) + '...';
}

function activeTaskScope(projectDir) {
  const storageRoot = getStorageRoot(projectDir);
  const state = readJsonOrDefault(path.join(storageRoot, 'memory', REGRESSING_STATE_FILE), null);
  if (!state || state.active !== true) return '';
  const discussionId = state.discussion || null;
  const planId = state.planId || null;
  const ticketIds = Array.isArray(state.ticketIds) ? state.ticketIds : state.ticketId ? [state.ticketId] : [];
  const discussion = readDocument(storageRoot, 'discussion', discussionId);
  const plan = readDocument(storageRoot, 'plan', planId);
  const tickets = ticketIds.map(id => readDocument(storageRoot, 'ticket', id));
  const ticketIntent = tickets.map(ticket => readSection(ticket.content, 'Intent')).filter(Boolean).join(' | ');
  const ticketAcceptance = tickets.map(ticket => readSection(ticket.content, 'Acceptance Criteria')).filter(Boolean).join(' | ');
  const planScope = readSection(plan.content, 'Scope');
  // Each ticket's own Scope (Included / Excluded) is the boundary.
  const ticketScopes = tickets.map(ticket => readSection(ticket.content, 'Scope')).filter(Boolean);
  const scopePart = (text, excluded) => { const at = text.search(/Excluded:/i); return at < 0 ? (excluded ? '' : text) : (excluded ? text.slice(at) : text.slice(0, at)).trim(); };
  const ticketIncluded = ticketScopes.map(text => scopePart(text, false)).filter(Boolean).join(' | ');
  const ticketExcluded = ticketScopes.map(text => scopePart(text, true)).filter(Boolean).join(' | ');
  const discussionConstraints = readSection(discussion.content, 'Constraints') || readSection(discussion.content, 'Non-Goals');
  const references = [discussion, plan, ...tickets]
    .filter(document => document.id)
    .map(document => document.filePath ? `${document.id} (${path.relative(projectDir, document.filePath)})` : `${document.id} (missing)`)
    .join(', ');

  return [
    '## Active Worker Task Scope',
    `Original request / governing intent: ${compact(readSection(discussion.content, 'Intent'), 500) || '<not available>'}`,
    `Exact task: ${compact(ticketIntent || readSection(plan.content, 'Intent'), 600) || '<not available>'}`,
    `Constraints: ${compact(discussionConstraints, 550) || '<not available>'}`,
    `Authoritative references: ${references || '<not available>'}`,
    `Allowed changes: ${compact(ticketIncluded || planScope, 650) || '<not available>'}`,
    `Forbidden changes: ${compact(ticketExcluded, 550) || '<not available>'}`,
    `Observable success: ${compact(ticketAcceptance || readSection(plan.content, 'Acceptance Criteria'), 900) || '<not available>'}`,
  ].join('\n');
}

// The resume of the task the parent session selected, from the SubagentStart payload's
// session id; '' without a session, a selection or a ready lookup (the context is then as before).
function parentTask(projectDir, payload) {
  const sessionId = payload && typeof payload === 'object' ? payload.session_id : null;
  if (!sessionId) return '';
  try {
    const progressContext = require('./progress-context');
    const found = progressContext.taskForSession(projectDir, sessionId);
    if (!found.ready) return '';
    const { buildTaskContext } = require('./workflow-context');
    const { RECOVERY_CONTEXT_CHARS } = require('./memory-budgets');
    const frame = buildTaskContext('.', { purpose: 'worker' }).length - 1;
    return buildTaskContext(progressContext.resumeText(found.found.progress, { maxChars: RECOVERY_CONTEXT_CHARS - frame }), { purpose: 'worker' });
  } catch {
    return '';
  }
}

// options.payload: the SubagentStart payload. One of this plugin's own agents gets no context.
function buildSubagentContext(projectDir, options = {}) {
  if (options.payload && isPluginAgent(options.payload, options.pluginRoot)) return '';
  // Parts before the worker contract and rules; trimOrder marks what may be shortened, first to last.
  const head = [];
  const nodePath = process.execPath.replace(/\\/g, '/');
  head.push({ text:
    `## Project Root Anchor\nProject root: \`${projectDir}\`\n` +
    `Node.js path: \`${nodePath}\``
  });

  const concept = readProjectConcept(projectDir);
  if (concept) head.push({ text: `## Project Concept\n${concept}`, trimOrder: 1 });

  const storageRoot = getStorageRoot(projectDir);
  const state = readJsonOrDefault(path.join(storageRoot, 'memory', REGRESSING_STATE_FILE), null);
  if (state && state.active === true) {
    let text = `## Regressing State\nPhase: ${state.phase}, Cycle: ${state.cycle}/${state.totalCycles}`;
    if (state.discussion) text += `\nDiscussion: ${state.discussion}`;
    if (state.planId) text += `\nPlan: ${state.planId}`;
    const tickets = Array.isArray(state.ticketIds) ? state.ticketIds : state.ticketId ? [state.ticketId] : [];
    if (tickets.length > 0) text += `\nTickets: ${tickets.join(', ')}`;
    head.push({ text, trimOrder: 3 });
  }

  const scope = activeTaskScope(projectDir);
  if (scope) head.push({ text: scope, trimOrder: 2 });
  // D222_T004: the parent session's selected task (its current decision, next step and
  // sources), framed so it does not widen the worker's brief; shortened last of the head parts.
  const task = parentTask(projectDir, options.payload);
  if (task) head.push({ text: task, trimOrder: 4 });
  const tail = [WORKER_PROMPT_CONTRACT.trim(), SUBAGENT_CHECKLIST.trim()];

  return fitContext(head, tail, options.maxChars || MAX_CONTEXT_CHARS);
}

// Fits the worker context under the cap (D219). The worker contract and rules at the end are
// never shortened; the head parts that carry a trimOrder are shortened in that order, each
// marked with '...', until the whole fits. Only when the fixed parts alone are over the cap
// is the end cut, as before.
function fitContext(head, tail, maxChars) {
  const texts = head.map(part => part.text);
  const assemble = () => [...texts.filter(Boolean), ...tail].join('\n\n');
  let context = assemble();
  const order = head.map((part, index) => index)
    .filter(index => head[index].trimOrder)
    .sort((a, b) => head[a].trimOrder - head[b].trimOrder);
  for (const index of order) {
    if (context.length <= maxChars) break;
    const keep = texts[index].length - (context.length - maxChars) - 3;
    texts[index] = keep > 0 ? texts[index].slice(0, keep) + '...' : '';
    context = assemble();
  }
  return context.length <= maxChars ? context : context.slice(0, maxChars - 3) + '...';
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
  activeTaskScope,
  buildSubagentContext,
  fitContext,
  compact,
  createSubagentOutput,
  isPluginAgent,
  pluginAgentTypes,
  readDocument,
  validateSubagentOutput,
};
