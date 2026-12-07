#!/usr/bin/env node
'use strict';
// D215: list special-case edits for the user (the finding-special-cases skill) and for the
// plugin's own audit. Read-only; no model calls.
//   node special-cases.js --diff [base]     lines the working tree changes against base (default HEAD)
//   node special-cases.js --all [path ...]  every line of the code files under the paths (default .)
//   --json                                   one JSON array instead of text lines
// Output: "file:line  kind  'literal'" per candidate, or "No special-case candidates."

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { findSpecialCases, isCodeFile } = require('./core/special-case');
const { diffLines } = require('./home-path-notice');
const { STORAGE_ROOT } = require('./constants');

// Folders a project does not write by hand.
const SKIP_DIRS = new Set(['.git', STORAGE_ROOT, 'node_modules', 'dist', 'build', 'coverage', 'vendor', '.venv', '__pycache__']);

const DIFF_ARGS = ['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'];

function diffCandidates(cwd, base) {
  const diff = execFileSync('git', [...DIFF_ARGS, base], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const byFile = new Map();
  for (const item of diffLines(diff)) {
    if (!byFile.has(item.file)) byFile.set(item.file, { file: item.file, added: [], removed: [], newFile: item.newFile });
    byFile.get(item.file)[item.sign === '+' ? 'added' : 'removed'].push({ text: item.text, line: item.line });
  }
  return [...byFile.values()].flatMap(change => findSpecialCases(change, { mode: 'diff' }));
}

function codeFiles(root, out = []) {
  let stat;
  try { stat = fs.statSync(root); } catch { return out; }
  if (stat.isFile()) { if (isCodeFile(root)) out.push(root); return out; }
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) codeFiles(path.join(root, entry.name), out); }
    else if (entry.isFile() && isCodeFile(entry.name)) out.push(path.join(root, entry.name));
  }
  return out;
}

function staticCandidates(cwd, roots) {
  const hits = [];
  for (const root of roots) {
    for (const full of codeFiles(path.resolve(cwd, root))) {
      const file = path.relative(cwd, full).split(path.sep).join('/');
      const added = fs.readFileSync(full, 'utf8').split(/\r?\n/).map((text, index) => ({ text, line: index + 1 }));
      hits.push(...findSpecialCases({ file, added }, { mode: 'static' }));
    }
  }
  return hits;
}

function format(hits) {
  if (!hits.length) return 'No special-case candidates.';
  return hits.map(hit => `${hit.file}${hit.line ? ':' + hit.line : ''}  ${hit.kind}  '${hit.literal}'`).join('\n');
}

function main(argv = process.argv.slice(2), cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd()) {
  const json = argv.includes('--json');
  const args = argv.filter(arg => arg !== '--json');
  let hits;
  if (args[0] === '--all') hits = staticCandidates(cwd, args.slice(1).length ? args.slice(1) : ['.']);
  else if (args[0] === '--diff' || args.length === 0) hits = diffCandidates(cwd, args[1] || 'HEAD');
  else {
    process.stderr.write('Usage: special-cases.js --diff [base] | --all [path ...] [--json]\n');
    return 2;
  }
  process.stdout.write((json ? JSON.stringify(hits, null, 2) : format(hits)) + '\n');
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(); } catch (error) {
    process.stderr.write(`special-cases: ${error.message.split('\n')[0]}\n`);
    process.exitCode = 1;
  }
}

module.exports = { diffCandidates, format, main, staticCandidates };
