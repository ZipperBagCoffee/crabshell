#!/usr/bin/env node
'use strict';

const { getProjectMemoryPath, parseProjectGoal, renderProjectGoal, stripGoalSection } = require('./core/project-memory');
const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./transcript-utils');

const { ensureMemoryStructure } = require('./init');
const { keepLast, marker } = require('./core/cut');
const { CODEX_TAIL_LINES, CODEX_SUMMARY_COUNT, CODEX_SEARCH_LIMIT } = require('./core/memory-budgets');
const { searchMemory } = require('./search');
const {
  getProjectDir,
  getStorageRoot,
  readFileOrDefault,
  readJsonOrDefault,
  ensureDir
} = require('./utils');
const {
  MEMORY_DIR,
  MEMORY_FILE,
  INDEX_FILE
} = require('./constants');

function parseArgs(argv) {
  const args = { _: [] };
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq === -1) args[arg.slice(2)] = true;
      else args[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      args._.push(arg);
    }
  }
  return args;
}

function projectDirFromArgs(args) {
  return args['project-dir'] ? path.resolve(args['project-dir']) : getProjectDir();
}

function timestamps() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return {
    utc: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}`,
    local: `${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
  };
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function tailLines(text, count) {
  return keepLast(text.split(/\r?\n/), count, { label: 'earlier lines left out' }).join('\n').trim();
}

function ensure(projectDir) {
  ensureMemoryStructure(projectDir);
  const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
  ensureDir(memoryDir);
  return memoryDir;
}

function load(args) {
  const projectDir = projectDirFromArgs(args);
  const memoryDir = ensure(projectDir);
  const tail = Number(args['tail-lines'] || CODEX_TAIL_LINES);
  const sections = [];

  // D226: a confirmed goal comes first as its own section, in full (this is a load the user
  // asked for); the goal section, confirmed or not, is never shown inside the description.
  const rawProject = readFileOrDefault(getProjectMemoryPath(projectDir), '');
  const goal = parseProjectGoal(rawProject);
  const goalText = goal && goal.confirmed ? renderProjectGoal(goal, { purpose: 'session', maxChars: Number.MAX_SAFE_INTEGER }) : '';
  if (goalText) sections.push(goalText);
  const projectText = stripGoalSection(rawProject).trim();
  if (projectText) sections.push(`## Project Memory\n${projectText}`);

  const index = readJsonOrDefault(path.join(memoryDir, INDEX_FILE), { rotatedFiles: [] });
  const generated = Array.isArray(index.rotatedFiles)
    ? index.rotatedFiles.filter(x => x.summaryGenerated && x.summary)
    : [];
  const summaries = generated.slice(-CODEX_SUMMARY_COUNT);
  const earlierSummaries = generated.length - summaries.length;
  const summaryLines = summaries.map(entry => {
    const summary = readJsonOrDefault(path.join(memoryDir, entry.summary), null);
    if (!summary) return null;
    if (summary.overallSummary) return `- ${entry.summary}: ${summary.overallSummary}`;
    return `- ${entry.summary}`;
  }).filter(Boolean);
  if (summaryLines.length && earlierSummaries > 0) summaryLines.unshift(marker(earlierSummaries, 'earlier summaries left out'));
  const summaryText = summaryLines.join('\n');
  if (summaryText) sections.push(`## Rotated Memory Summaries\n${summaryText}`);

  const logbook = readFileOrDefault(path.join(memoryDir, MEMORY_FILE), '').trim();
  if (logbook) sections.push(`## Recent Logbook Tail\n${tailLines(logbook, tail)}`);

  if (!sections.length) {
    console.log(`No Crabshell memory found for ${normalizePath(projectDir)}`);
    return;
  }
  console.log(sections.join('\n\n'));
}

function save(args) {
  const projectDir = projectDirFromArgs(args);
  const memoryDir = ensure(projectDir);
  const memoryPath = path.join(memoryDir, MEMORY_FILE);
  const title = args.title || 'Codex session note';
  const body = (args.message || readStdin()).trim();
  if (!body) {
    console.error('Usage: node scripts/codex-memory.js save --message="summary"');
    process.exit(1);
  }
  const ts = timestamps();
  const heading = `${ts.utc} (local ${ts.local})`;
  const entry = `\n## ${heading}\n### ${title}\n${body}\n`;
  // Same locks as the Claude append path, so a rotation cannot move logbook.md mid-append.
  const { withMemoryIndex, withMemoryRotation } = require('./core/memory-lock');
  try {
    withMemoryIndex(projectDir, directory => withMemoryRotation(directory, () => {
      fs.appendFileSync(memoryPath, entry, 'utf8');
    }));
  } catch (error) {
    console.error(`Crabshell memory is busy; nothing was written. Retry the save. (${error.message})`);
    process.exit(1);
  }
  // The session that saves it holds it: Codex names that session in its shell.
  require('./core/logbook-seen').addLogbookSeen(projectDir, process.env.CODEX_THREAD_ID, [heading]);
  console.log(`Saved Crabshell memory entry to ${normalizePath(path.relative(projectDir, memoryPath))}: ## ${heading}`);
  // D222_T004: after the note is saved and the locks are released, the task progress index
  // reads the changed sources again; a failure is named on stderr and the save stands.
  try { require('./core/progress-context').refreshAfterSave(projectDir); } catch {}
}

function search(args) {
  const query = args._.join(' ').trim() || args.query;
  if (!query) {
    console.error('Usage: node scripts/codex-memory.js search <query> [--deep]');
    process.exit(1);
  }
  const projectDir = projectDirFromArgs(args);
  ensure(projectDir);
  const results = searchMemory(query, { projectDir, deep: Boolean(args.deep), regex: Boolean(args.regex) });
  if (!results.length) {
    console.log(`No matches for "${query}".`);
    return;
  }
  for (const group of results) {
    console.log(`\n## ${group.source}`);
    const limit = Number(args.limit || CODEX_SEARCH_LIMIT);
    for (const match of group.matches.slice(0, limit)) {
      if (match.line) console.log(`- line ${match.line}: ${match.text}`);
      else if (match.file) console.log(`- ${normalizePath(String(match.file))}: ${match.content || match.text || JSON.stringify(match.entry)}`);
      else console.log(`- ${JSON.stringify(match)}`);
    }
    if (group.matches.length > limit) console.log(`- ${marker(group.matches.length - limit, 'more matches')}`);
  }
}

function status(args) {
  const projectDir = projectDirFromArgs(args);
  const memoryDir = ensure(projectDir);
  const index = readJsonOrDefault(path.join(memoryDir, INDEX_FILE), {});
  const memoryPath = path.join(memoryDir, MEMORY_FILE);
  const size = fs.existsSync(memoryPath) ? fs.statSync(memoryPath).size : 0;
  console.log(JSON.stringify({
    projectDir,
    memoryDir,
    logbook: MEMORY_FILE,
    logbookBytes: size,
    rotations: index.stats && index.stats.totalRotations || 0,
    rotatedFiles: Array.isArray(index.rotatedFiles) ? index.rotatedFiles.length : 0
  }, null, 2));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._.shift();
  if (command === 'load') return load(args);
  if (command === 'save') return save(args);
  if (command === 'search') return search(args);
  if (command === 'status') return status(args);
  console.error('Usage: node scripts/codex-memory.js <load|save|search|status>');
  process.exit(1);
}

if (require.main === module) main();

module.exports = { load, main, save, search, status, parseArgs };
