'use strict';

// The plugin-managed rules block at the top of a project's instruction file
// (CLAUDE.md, AGENTS.md, or GEMINI.md): the text between MARKER_START (or
// CONVERTED_HEADING, written by scripts/claude-to-agents.js) and MARKER_END
// follows the rules the running plugin ships; everything outside the markers
// belongs to the user and is never touched.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_FILE_NAME = 'CLAUDE.md';
const MARKER_START = '## CRITICAL RULES (Core Principles Alignment)';
const MARKER_END = '---Add your project-specific rules below this line---';
const CONVERTED_HEADING = '## Crabshell Rules Adapted For Codex';
const BOM = '\u{FEFF}';
// Last line of the managed block while the file still holds an older converted copy whose end is unknown.
const OLDER_COPY_NOTE = `Where the older copy of these rules under "${CONVERTED_HEADING}" elsewhere in this file differs, this block applies.`;
const LEGACY_HEADINGS = ['## Memory Keeper Plugin Rules', MARKER_START];

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The rules text in the wording scripts/claude-to-agents.js gives AGENTS.md.
function convertRules(text) {
  return text
    .replace(/^## CRITICAL RULES \(Core Principles Alignment\)/m, () => CONVERTED_HEADING)
    .replace(/\bClaude Code\b/g, 'Codex')
    .replace(/\bClaude\b/g, 'Codex')
    .replace(/CLAUDE\.md/g, 'AGENTS.md')
    .replace(/MEMORY\.md/g, 'Codex memory notes');
}

// Offsets of the lines that hold only `heading` (a heading quoted inside a sentence is not one).
function headingOffsets(text, heading) {
  const re = new RegExp(`^(${BOM}?)${escapeRegex(heading)}[ \\t]*$`, 'gm');
  return [...text.matchAll(re)].map(match => match.index + match[1].length);
}

function findOriginalBlock(text, convertedStarts) {
  for (const startIdx of headingOffsets(text, MARKER_START)) {
    const endIdx = text.indexOf(MARKER_END, startIdx + MARKER_START.length);
    if (endIdx === -1) return null;
    if (convertedStarts.some(at => at > startIdx && at < endIdx)) continue; // that end marker is the converted block's
    return { startIdx, endIdx, nextIdx: endIdx + MARKER_END.length, converted: false };
  }
  return null;
}

function conversionHash(lines) {
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

// Conversions up to v21.237.0 had no end marker. shipped-conversions.json lists each of them as
// [non-blank lines, hash of those lines]; the block ends there only when its text is one of them,
// so a line the user changed or added inside leaves the end unknown (-1) and the text is only added to.
function shippedConversionEnd(text, startIdx) {
  const shipped = require('./shipped-conversions.json');
  const longest = shipped.reduce((most, [count]) => Math.max(most, count), 0);
  const lines = [];
  const ends = [];
  const lineRe = /[^\r\n]+/g;
  lineRe.lastIndex = startIdx;
  for (let match = lineRe.exec(text); match && lines.length < longest; match = lineRe.exec(text)) {
    const line = match[0].trimEnd();
    if (!line) continue;
    lines.push(line);
    ends.push(match.index + line.length);
  }
  let end = -1;
  let found = 0;
  for (const [count, hash] of shipped) {
    if (count <= found || count > lines.length) continue;
    if (conversionHash(lines.slice(0, count)) !== hash) continue;
    found = count;
    end = ends[count - 1];
  }
  return end;
}

function findConvertedBlock(text, startIdx) {
  const shippedEnd = shippedConversionEnd(text, startIdx);
  if (shippedEnd !== -1) {
    const gap = new RegExp(`^\\s*(?:${escapeRegex(OLDER_COPY_NOTE)}\\s*)?(?=${escapeRegex(MARKER_END)})|`).exec(text.slice(shippedEnd))[0].length;
    const marked = text.startsWith(MARKER_END, shippedEnd + gap);
    const endIdx = marked ? shippedEnd + gap : shippedEnd;
    return { startIdx, endIdx, nextIdx: marked ? endIdx + MARKER_END.length : endIdx, converted: true };
  }
  const bodyIdx = startIdx + CONVERTED_HEADING.length;
  const marker = new RegExp(`^${escapeRegex(MARKER_END)}`, 'm').exec(text.slice(bodyIdx));
  // The rules hold only ### headings, so another section before the marker is not Crabshell's.
  if (!marker || /^#{1,2} /m.test(text.slice(bodyIdx, bodyIdx + marker.index))) return null;
  const endIdx = bodyIdx + marker.index;
  return { startIdx, endIdx, nextIdx: endIdx + MARKER_END.length, converted: true };
}

// Every managed block whose end is certain, in file order:
// { startIdx, endIdx (end of the rules text), nextIdx (first character after the block), converted }.
function findManagedBlocks(content) {
  const text = String(content || '');
  const convertedStarts = headingOffsets(text, CONVERTED_HEADING);
  return [findOriginalBlock(text, convertedStarts), ...convertedStarts.map(startIdx => findConvertedBlock(text, startIdx))]
    .filter(Boolean)
    .sort((a, b) => a.startIdx - b.startIdx);
}

// The first managed block, or null when there is none with a certain end.
function findManagedBlock(content) {
  return findManagedBlocks(content)[0] || null;
}

// True when a converted heading belongs to none of `blocks`: an older copy the user edited.
function hasOlderCopy(content, blocks) {
  return headingOffsets(content, CONVERTED_HEADING)
    .some(at => !blocks.some(block => at >= block.startIdx && at < block.nextIdx));
}

// The managed block `content` should carry, end marker included: `rules` in the wording its
// first block uses, plus OLDER_COPY_NOTE while an older copy remains.
function managedBlockText(content, rules, blocks = findManagedBlocks(content)) {
  const text = blocks.length && blocks[0].converted ? convertRules(rules) : rules;
  return [text.trim(), ...(hasOlderCopy(content, blocks) ? [OLDER_COPY_NOTE] : []), MARKER_END].join('\n\n');
}

// Puts the current block text in the first block and drops the later copies that syncs up to
// v21.237.0 left when they did not recognize a converted block.
function replaceManagedBlocks(content, blocks, rules) {
  let next = '';
  let from = 0;
  blocks.forEach((block, index) => {
    next += content.slice(from, block.startIdx);
    if (index === 0) next += managedBlockText(content, rules, blocks);
    from = block.nextIdx;
  });
  return next + content.slice(from);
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
    const rulesBlock = managedBlockText('', options.rules);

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
    const blocks = findManagedBlocks(content);
    let next;
    if (blocks.length) {
      next = replaceManagedBlocks(content, blocks, options.rules);
    } else if (options.updateOnly) {
      result.skipped = 'no-markers';
      return result;
    } else if (hasOlderCopy(content, blocks)) {
      // What the user wrote inside the older copy cannot be told apart: add on top, remove nothing.
      next = managedBlockText(content, options.rules, blocks) + '\n\n' + content;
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
  CONVERTED_HEADING,
  DEFAULT_FILE_NAME,
  claudeInstructionFile,
  LEGACY_HEADINGS,
  MARKER_START,
  MARKER_END,
  conversionHash,
  convertRules,
  findManagedBlock,
  findManagedBlocks,
  managedBlockText,
  OLDER_COPY_NOTE,
  removeLegacySection,
  readPluginName,
  isOwnSourceCheckout,
  syncRulesToClaudeMd,
  syncRulesToFile: syncRulesToClaudeMd,
};
