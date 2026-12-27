#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { MARKER_END, convertRules, findManagedBlock } = require('./core/claude-md-rules');

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq === -1) args[arg.slice(2)] = true;
    else args[arg.slice(2, eq)] = arg.slice(eq + 1);
  }
  return args;
}

// `block`: whether the managed rules block was found whole; only then does its end get a marker.
// `prefix`: what the user wrote above that block.
function splitClaudeMd(text) {
  const block = findManagedBlock(text);
  if (block) {
    return {
      prefix: text.slice(0, block.startIdx).trim(),
      managed: text.slice(block.startIdx, block.endIdx).trim(),
      project: text.slice(block.nextIdx).trim(),
      block: true
    };
  }
  const idx = text.indexOf(MARKER_END);
  if (idx === -1) return { prefix: '', managed: text.trim(), project: '', block: false };
  return {
    prefix: '',
    managed: text.slice(0, idx).trim(),
    project: text.slice(idx + MARKER_END.length).trim(),
    block: false
  };
}

function convert(text) {
  const { prefix, managed, project, block } = splitClaudeMd(text);

  const parts = [
    '# AGENTS.md',
    '',
    '> Generated from CLAUDE.md by `scripts/claude-to-agents.js`.',
    '> Claude-specific hook behavior is advisory in Codex unless a Codex skill or script explicitly runs it.'
  ];
  if (prefix) parts.push('', prefix);
  parts.push('', convertRules(managed));

  // The end marker lets a later sync replace only the rules (core/claude-md-rules).
  if (block) parts.push('', MARKER_END);
  if (project) {
    if (!block) parts.push('', '---');
    parts.push('', '## Project-Specific Rules', '', project);
  }

  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const projectDir = path.resolve(args['project-dir'] || process.cwd());
  const source = path.join(projectDir, args.source || 'CLAUDE.md');
  const target = path.join(projectDir, args.target || 'AGENTS.md');
  if (!fs.existsSync(source)) {
    console.error(`Source file not found: ${source}`);
    process.exit(1);
  }
  const output = convert(fs.readFileSync(source, 'utf8'));
  if (args['dry-run']) {
    console.log(output);
    return;
  }
  if (fs.existsSync(target) && !args.force) {
    console.error(`Target already exists: ${normalizePath(target)}`);
    console.error('Re-run with --force to overwrite, or use --dry-run to inspect output.');
    process.exit(1);
  }
  fs.writeFileSync(target, output, 'utf8');
  console.log(`Wrote ${normalizePath(path.relative(projectDir, target))} from ${normalizePath(path.relative(projectDir, source))}`);
}

if (require.main === module) main();

module.exports = { convert, main, splitClaudeMd };
