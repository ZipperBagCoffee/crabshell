#!/usr/bin/env node
'use strict';

// Crabshell /crabshell:clear-claude-memory helper script (D207).
// Targets ONLY Claude Code's built-in auto memory folders:
//   <configDir>/projects/<projectFolder>/memory/
// Never touches Crabshell memory (.crabshell/memory/), <configDir>/memory/
// (legacy memory-keeper directory), or any sibling files under projects/*/.
// Stage 1 (default): prints each target path and file count without moving anything.
// Stage 2 ("확인" or --confirm): moves each memory/ folder to
//   <configDir>/crabshell-backup/<timestamp>/memory/<projectFolder>/ (never deletes).

const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { claudeConfigDir } = require('./core/claude-config-dir');
const { backupDirPath, moveDirToBackup } = require('./core/claude-backup');

const PROJECTS_DIR = 'projects';
const MEMORY_DIR = 'memory';

function countFiles(dir) {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countFiles(full);
    else count += 1;
  }
  return count;
}

function findAutoMemoryDirs(configDir) {
  const projectsDir = path.join(configDir, PROJECTS_DIR);
  if (!fs.existsSync(projectsDir)) return [];
  const entries = fs.readdirSync(projectsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
  const targets = [];
  for (const entry of entries) {
    const memDir = path.join(projectsDir, entry.name, MEMORY_DIR);
    let stat = null;
    try { stat = fs.lstatSync(memDir); } catch { continue; }
    if (!stat.isDirectory()) continue;
    targets.push({
      projectFolder: entry.name,
      memoryDir: memDir,
      fileCount: countFiles(memDir),
    });
  }
  return targets;
}

function clearAutoMemory(configDir, options = {}) {
  const targets = findAutoMemoryDirs(configDir);
  if (targets.length === 0) {
    return { ok: true, empty: true, configDir, targets: [], moved: [], backupDir: null };
  }
  if (!options.confirm) {
    return { ok: true, empty: false, configDir, targets, moved: [], backupDir: null };
  }
  const backupDir = backupDirPath(configDir, options.now);
  const moved = [];
  for (const target of targets) {
    const dest = path.join(backupDir, MEMORY_DIR, target.projectFolder);
    moveDirToBackup(target.memoryDir, dest);
    moved.push({ ...target, destination: dest });
  }
  return { ok: true, empty: false, configDir, targets, moved, backupDir };
}

function parseArgs(argv) {
  const parsed = { confirm: false, help: false };
  for (const arg of argv) {
    if (arg === '--confirm' || arg === '--apply' || arg === '확인' || arg === 'confirm') {
      parsed.confirm = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

function main(argv = process.argv.slice(2), env = process.env) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`clear-claude-memory: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  if (args.help) {
    console.log('Usage: node scripts/clear-claude-memory.js [확인|--confirm]');
    return;
  }
  const configDir = claudeConfigDir(env);
  const result = clearAutoMemory(configDir, { confirm: args.confirm });
  if (result.empty) {
    console.log(`None (없음): no Claude Code auto memory folders found under ${normalizePath(path.join(configDir, PROJECTS_DIR))}.`);
    return;
  }
  const totalFiles = result.targets.reduce((sum, item) => sum + item.fileCount, 0);
  if (!args.confirm) {
    console.log(`Found ${result.targets.length} Claude Code auto memory folder(s) (${totalFiles} file(s) total):`);
    for (const item of result.targets) {
      console.log(`- ${normalizePath(String(item.memoryDir))} (${item.fileCount} file(s))`);
    }
    console.log('Nothing moved. Re-run with "확인" (or --confirm) to move them to crabshell-backup.');
    return;
  }
  console.log(`Moved ${result.moved.length} Claude Code auto memory folder(s) (${totalFiles} file(s)) to ${normalizePath(path.join(result.backupDir, MEMORY_DIR))}:`);
  for (const item of result.moved) {
    console.log(`- ${item.projectFolder}: ${item.fileCount} file(s) -> ${normalizePath(String(item.destination))}`);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  clearAutoMemory,
  countFiles,
  findAutoMemoryDirs,
  main,
};
