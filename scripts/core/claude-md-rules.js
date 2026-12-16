'use strict';

// The plugin-managed rules block at the top of a project's instruction file
// (CLAUDE.md, AGENTS.md, or GEMINI.md): the text between MARKER_START and
// MARKER_END follows the rules the running plugin ships; everything outside
// the markers belongs to the user and is never touched.

const fs = require('fs');
const path = require('path');

const DEFAULT_FILE_NAME = 'CLAUDE.md';
const MARKER_START = '## CRITICAL RULES (Core Principles Alignment)';
const MARKER_END = '---Add your project-specific rules below this line---';
const LEGACY_HEADINGS = ['## Memory Keeper Plugin Rules', MARKER_START];

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Finds a valid managed block where MARKER_END appears after MARKER_START.
// Returns { startIdx, endIdx } or null when either marker is missing or ordered wrong.
function findManagedBlock(content) {
  const text = String(content || '');
  const startIdx = text.indexOf(MARKER_START);
  if (startIdx === -1) return null;
  const endIdx = text.indexOf(MARKER_END, startIdx + MARKER_START.length);
  if (endIdx === -1) return null;
  return { startIdx, endIdx };
}

// Removes a legacy Crabshell section matching ONLY the exact heading line.
// Any user heading that merely starts with the same prefix (e.g.
// "## CRITICAL RULES FOR DEPLOYMENT") is left untouched.
function removeLegacySection(content, sectionHeader) {
  const re = new RegExp(`(^|\\r?\\n)${escapeRegex(sectionHeader)}[ \\t]*(?=\\r?\\n|$)`);
  const match = re.exec(content);
  if (!match) return content;

  const headingStart = match.index + match[1].length;
  const headingEnd = match.index + match[0].length;
  const afterHeader = content.slice(headingEnd);
  const nextSection = afterHeader.search(/\r?\n## /);
  const end = nextSection === -1 ? content.length : headingEnd + nextSection;

  const before = content.slice(0, headingStart).trimEnd();
  const after = nextSection === -1 ? '' : content.slice(end);
  if (!before) return after.replace(/^\r?\n+/, '');
  return after ? `${before}\n${after}` : before;
}

// The plugin name a folder declares in .claude-plugin/plugin.json, or null.
function readPluginName(root) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof manifest.name === 'string' && manifest.name ? manifest.name : null;
  } catch {
    return null;
  }
}

// Same folder, whatever the spelling: Windows paths arrive as both "c:\" and "C:\".
function samePath(a, b) {
  const normalize = value => {
    let resolved = path.resolve(value);
    try { resolved = fs.realpathSync.native(resolved); } catch {}
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(a) === normalize(b);
}

// True when projectDir is a source checkout of the running plugin and the
// running copy lives elsewhere (an installed copy). That checkout's own rules
// are the newer ones during a release, so an installed copy must not rewrite them.
function isOwnSourceCheckout(projectDir, pluginRoot) {
  if (!projectDir || !pluginRoot) return false;
  if (samePath(projectDir, pluginRoot)) return false;
  const projectName = readPluginName(projectDir);
  return projectName !== null && projectName === readPluginName(pluginRoot);
}

// Creating CLAUDE.md would hide an existing AGENTS.md under Claude Code's
// default instruction setting (https://code.claude.com/docs/en/memory).
function claudeInstructionFile(projectDir) {
  if (fs.existsSync(path.join(projectDir, DEFAULT_FILE_NAME))) return DEFAULT_FILE_NAME;
  return fs.existsSync(path.join(projectDir, 'AGENTS.md')) ? 'AGENTS.md' : DEFAULT_FILE_NAME;
}

// Brings the Claude project instructions or an explicit host file in line with `rules`. Writes
// only when the content would change. `updateOnly` restricts the write to
// replacing an existing valid block (no file creation, no prepending).
// Returns { written, skipped, error }; never throws.
function syncRulesToClaudeMd(projectDir, options = {}) {
  const result = { written: false, skipped: null, error: null };
  try {
    if (typeof options.rules !== 'string' || !options.rules.trim()) throw new Error('rules text missing');
    if (isOwnSourceCheckout(projectDir, options.pluginRoot)) {
      result.skipped = 'own-source-checkout';
      return result;
    }
    const fileName = typeof options.fileName === 'string' && options.fileName.trim()
      ? options.fileName.trim()
      : claudeInstructionFile(projectDir);
    const targetPath = path.join(projectDir, fileName);
    const rulesBlock = options.rules.trim() + '\n\n' + MARKER_END;

    if (!fs.existsSync(targetPath)) {
      if (options.updateOnly) {
        result.skipped = fileName === DEFAULT_FILE_NAME ? 'no-claude-md' : 'no-instruction-file';
        return result;
      }
      fs.writeFileSync(targetPath, rulesBlock + '\n');
      result.written = true;
      return result;
    }

    const content = fs.readFileSync(targetPath, 'utf8');
    const block = findManagedBlock(content);
    let next;
    if (block) {
      next = content.slice(0, block.startIdx) + rulesBlock + content.slice(block.endIdx + MARKER_END.length);
    } else if (options.updateOnly) {
      result.skipped = 'no-markers';
      return result;
    } else {
      const startIdx = content.indexOf(MARKER_START);
      const anyEndIdx = content.indexOf(MARKER_END);
      const wrongOrder = startIdx !== -1 && anyEndIdx !== -1 && anyEndIdx < startIdx;
      let remaining;
      if (wrongOrder) {
        // Wrong marker order: treat as no markers (prepend, keep the file's text intact).
        remaining = content.trim();
      } else {
        // Legacy migration: remove only exact Crabshell heading lines, prepend the rules block.
        remaining = content;
        for (const heading of LEGACY_HEADINGS) {
          remaining = removeLegacySection(remaining, heading);
        }
        remaining = remaining.trim();
      }
      next = remaining && remaining !== '# Project Notes'
        ? rulesBlock + '\n\n' + remaining + '\n'
        : rulesBlock + '\n';
    }
    if (next !== content) {
      fs.writeFileSync(targetPath, next);
      result.written = true;
    }
  } catch (error) {
    result.error = error.message;
  }
  return result;
}

module.exports = {
  DEFAULT_FILE_NAME,
  claudeInstructionFile,
  LEGACY_HEADINGS,
  MARKER_START,
  MARKER_END,
  findManagedBlock,
  removeLegacySection,
  readPluginName,
  isOwnSourceCheckout,
  syncRulesToClaudeMd,
  syncRulesToFile: syncRulesToClaudeMd,
};
