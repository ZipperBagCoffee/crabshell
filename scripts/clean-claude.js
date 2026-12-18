#!/usr/bin/env node
'use strict';

// Crabshell /crabshell:clean-claude helper script (D207).
// Stage 1 (default / --list): reads <configDir>/CLAUDE.md, <configDir>/rules/**/*.md,
//   and <configDir>/settings.json status without modifying any file.
// Stage 2 (--apply <cleanedClaudeMd> [--rule <rel>=<cleanedFile>...] | --settings-only):
//   validates settings.json first (missing or corrupt JSON -> exits 1, writes nothing),
//   copies originals to <configDir>/crabshell-backup/<timestamp>/, writes cleaned files,
//   saves settings.json.bak, and merges autoMemoryEnabled:false + permissions.deny
//   without duplicating entries or dropping other keys. Never touches auto memory folders.

const fs = require('fs');
const path = require('path');
const { claudeConfigDir, CONFIG_DIR_ENV, DEFAULT_FOLDER } = require('./core/claude-config-dir');
const { backupDirPath, copyFileToBackup } = require('./core/claude-backup');
const { writeJson } = require('./utils');

const forward = value => String(value).replace(/\\/g, '/').replace(/\/+$/, '');

// Claude Code permissions docs (code.claude.com/docs/en/permissions):
// Read/Edit rules use gitignore syntax where "//path" is an absolute path from
// the filesystem root and "~/path" is relative to the home directory.
function denyPrefix(configDir, env = process.env) {
  if (env && env[CONFIG_DIR_ENV]) {
    const normalized = forward(path.resolve(configDir)).replace(/^\/+/, '');
    return `//${normalized}`;
  }
  return `~/${DEFAULT_FOLDER}`;
}

function requiredDenyRules(configDir, env = process.env) {
  const prefix = denyPrefix(configDir, env);
  return [`Edit(${prefix}/CLAUDE.md)`, `Edit(${prefix}/rules/**)`];
}

function readStrictSettings(settingsPath) {
  if (!fs.existsSync(settingsPath)) {
    return { ok: false, error: `settings.json not found at ${settingsPath}. No files were modified.` };
  }
  let raw;
  try {
    raw = fs.readFileSync(settingsPath, 'utf8');
  } catch (error) {
    return { ok: false, error: `Could not read ${settingsPath}: ${error.message}. No files were modified.` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    return { ok: false, error: `Invalid JSON in ${settingsPath}: ${error.message}. No files were modified.` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: `Expected a JSON object in ${settingsPath}. No files were modified.` };
  }
  return { ok: true, data: parsed };
}

function collectRuleFiles(rulesDir, prefix = '') {
  if (!fs.existsSync(rulesDir)) return [];
  const entries = fs.readdirSync(rulesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(rulesDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectRuleFiles(full, rel));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      files.push({ rel, full });
    }
  }
  return files;
}

function listConfigFiles(configDir, env = process.env) {
  const claudeMdPath = path.join(configDir, 'CLAUDE.md');
  const rulesDir = path.join(configDir, 'rules');
  const settingsPath = path.join(configDir, 'settings.json');
  const claudeMd = fs.existsSync(claudeMdPath) ? fs.readFileSync(claudeMdPath, 'utf8') : null;
  const rules = collectRuleFiles(rulesDir).map(item => ({
    rel: item.rel,
    path: item.full,
    content: fs.readFileSync(item.full, 'utf8'),
  }));
  const settings = readStrictSettings(settingsPath);
  const expectedDeny = requiredDenyRules(configDir, env);
  return { configDir, claudeMdPath, claudeMd, rulesDir, rules, settingsPath, settings, expectedDeny };
}

function resolveRuleTarget(rulesDir, relPath) {
  const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..')) return null;
  const resolvedRoot = path.resolve(rulesDir);
  const resolvedTarget = path.resolve(resolvedRoot, cleanRel);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) return null;
  return { rel: cleanRel, target: resolvedTarget };
}

function applyClean(configDir, options = {}) {
  const env = options.env || process.env;
  const settingsPath = path.join(configDir, 'settings.json');
  const settingsResult = readStrictSettings(settingsPath);
  if (!settingsResult.ok) return { ok: false, error: settingsResult.error };

  let cleanedClaudeText = null;
  if (options.applyFile) {
    const src = path.resolve(options.applyFile);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
      return { ok: false, error: `Cleaned file not found: ${src}. No files were modified.` };
    }
    cleanedClaudeText = fs.readFileSync(src, 'utf8');
  }

  const rulesDir = path.join(configDir, 'rules');
  const ruleWrites = [];
  for (const spec of options.ruleSpecs || []) {
    const eq = spec.indexOf('=');
    if (eq <= 0) {
      return { ok: false, error: `Invalid --rule argument "${spec}". Expected <relativePath>=<cleanedFile>. No files were modified.` };
    }
    const resolved = resolveRuleTarget(rulesDir, spec.slice(0, eq));
    if (!resolved) {
      return { ok: false, error: `Invalid rule target path in "${spec}". No files were modified.` };
    }
    const src = path.resolve(spec.slice(eq + 1));
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
      return { ok: false, error: `Cleaned rule file not found: ${src}. No files were modified.` };
    }
    ruleWrites.push({ ...resolved, content: fs.readFileSync(src, 'utf8') });
  }

  if (cleanedClaudeText === null && ruleWrites.length === 0 && !options.settingsOnly) {
    return { ok: false, error: 'Nothing to apply: pass --apply <file>, --rule <rel>=<file>, or --settings-only.' };
  }

  // Validation complete; now execute in clean -> deny order.
  const backupDir = backupDirPath(configDir, options.now);
  const backedUp = [];
  const written = [];

  if (cleanedClaudeText !== null) {
    const claudeMdPath = path.join(configDir, 'CLAUDE.md');
    if (fs.existsSync(claudeMdPath)) {
      const dest = path.join(backupDir, 'CLAUDE.md');
      copyFileToBackup(claudeMdPath, dest);
      backedUp.push(dest);
    }
    fs.mkdirSync(path.dirname(claudeMdPath), { recursive: true });
    fs.writeFileSync(claudeMdPath, cleanedClaudeText, 'utf8');
    written.push(claudeMdPath);
  }

  for (const item of ruleWrites) {
    if (fs.existsSync(item.target)) {
      const dest = path.join(backupDir, 'rules', item.rel);
      copyFileToBackup(item.target, dest);
      backedUp.push(dest);
    }
    fs.mkdirSync(path.dirname(item.target), { recursive: true });
    fs.writeFileSync(item.target, item.content, 'utf8');
    written.push(item.target);
  }

  // Copy settings.json into the timestamped crabshell-backup/<time>/ folder every run
  // so earlier backups are never overwritten. Keep settings.json.bak for doc
  // compatibility, creating it only when absent so the original copy is never lost.
  const settingsBackupPath = path.join(backupDir, 'settings.json');
  copyFileToBackup(settingsPath, settingsBackupPath);
  backedUp.push(settingsBackupPath);

  const settingsBakPath = `${settingsPath}.bak`;
  if (!fs.existsSync(settingsBakPath)) {
    fs.copyFileSync(settingsPath, settingsBakPath);
  }

  const settings = settingsResult.data;
  settings.autoMemoryEnabled = false;
  if (!settings.permissions || typeof settings.permissions !== 'object' || Array.isArray(settings.permissions)) {
    settings.permissions = {};
  }
  if (!Array.isArray(settings.permissions.deny)) {
    settings.permissions.deny = [];
  }
  const addedDeny = [];
  for (const rule of requiredDenyRules(configDir, env)) {
    if (!settings.permissions.deny.includes(rule)) {
      settings.permissions.deny.push(rule);
      addedDeny.push(rule);
    }
  }
  writeJson(settingsPath, settings);

  return {
    ok: true,
    configDir,
    backupDir,
    backedUp,
    written,
    settingsPath,
    settingsBackupPath,
    settingsBakPath,
    addedDeny,
    deny: settings.permissions.deny,
  };
}

function parseArgs(argv) {
  const parsed = { list: false, applyFile: null, ruleSpecs: [], settingsOnly: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') parsed.list = true;
    else if (arg === '--settings-only') parsed.settingsOnly = true;
    else if (arg === '--help' || arg === '-h') parsed.help = true;
    else if (arg === '--apply') {
      const next = argv[++i];
      if (!next || next.startsWith('--')) {
        throw new Error('--apply requires a cleaned CLAUDE.md file path.');
      }
      parsed.applyFile = next;
    } else if (arg.startsWith('--apply=')) {
      const value = arg.slice('--apply='.length);
      if (!value) throw new Error('--apply requires a cleaned CLAUDE.md file path.');
      parsed.applyFile = value;
    } else if (arg === '--rule') {
      const next = argv[++i];
      if (!next || next.startsWith('--')) {
        throw new Error('--rule requires <relativePath>=<cleanedFile>.');
      }
      parsed.ruleSpecs.push(next);
    } else if (arg.startsWith('--rule=')) {
      const value = arg.slice('--rule='.length);
      if (!value) throw new Error('--rule requires <relativePath>=<cleanedFile>.');
      parsed.ruleSpecs.push(value);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

function printListing(info) {
  console.log(`Config directory: ${forward(info.configDir)}`);
  if (info.settings.ok) {
    const autoMem = info.settings.data.autoMemoryEnabled;
    const deny = (info.settings.data.permissions && Array.isArray(info.settings.data.permissions.deny))
      ? info.settings.data.permissions.deny
      : [];
    const missingDeny = info.expectedDeny.filter(rule => !deny.includes(rule));
    console.log(`settings.json: ok (autoMemoryEnabled=${String(autoMem)}, missingDeny=${missingDeny.length ? missingDeny.join(', ') : 'none'})`);
  } else {
    console.log(`settings.json: ERROR — ${info.settings.error}`);
  }
  console.log('');
  if (info.claudeMd === null) {
    console.log(`CLAUDE.md: not found (${forward(info.claudeMdPath)})`);
  } else {
    const lines = info.claudeMd.replace(/\r\n/g, '\n').split('\n');
    console.log(`=== CLAUDE.md (${forward(info.claudeMdPath)}, ${lines.length} lines, ${info.claudeMd.length} chars) ===`);
    lines.forEach((line, idx) => console.log(`${idx + 1}: ${line}`));
  }
  if (info.rules.length === 0) {
    console.log(`\nrules/*.md: none found under ${forward(info.rulesDir)}`);
  } else {
    for (const rule of info.rules) {
      const lines = rule.content.replace(/\r\n/g, '\n').split('\n');
      console.log(`\n=== rules/${rule.rel} (${forward(rule.path)}, ${lines.length} lines) ===`);
      lines.forEach((line, idx) => console.log(`${idx + 1}: ${line}`));
    }
  }
}

function main(argv = process.argv.slice(2), env = process.env) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`clean-claude: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  if (args.help) {
    console.log('Usage: node scripts/clean-claude.js [--list] [--apply <cleaned-claude-md>] [--rule <rel>=<cleaned-file>] [--settings-only]');
    return;
  }
  const configDir = claudeConfigDir(env);
  if (!args.applyFile && args.ruleSpecs.length === 0 && !args.settingsOnly) {
    printListing(listConfigFiles(configDir, env));
    return;
  }
  const result = applyClean(configDir, {
    env,
    applyFile: args.applyFile,
    ruleSpecs: args.ruleSpecs,
    settingsOnly: args.settingsOnly,
  });
  if (!result.ok) {
    console.error(`clean-claude: ${result.error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Applied clean-claude to ${forward(result.configDir)}`);
  console.log(`Backup: ${forward(result.backupDir)} (${result.backedUp.length} file(s), includes settings.json)`);
  if (result.written.length) console.log(`Updated: ${result.written.join(', ')}`);
  console.log(`Settings updated: autoMemoryEnabled=false, deny added=${result.addedDeny.length ? result.addedDeny.join(', ') : 'none (already present)'}`);
}

if (require.main === module) {
  main();
}

module.exports = {
  applyClean,
  collectRuleFiles,
  denyPrefix,
  listConfigFiles,
  main,
  readStrictSettings,
  requiredDenyRules,
};
