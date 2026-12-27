'use strict';

// The plugin-managed rules block at the top of a project's instruction file
// (CLAUDE.md, AGENTS.md, or GEMINI.md): the text between MARKER_START (or
// LEGACY_MARKER_START, or CONVERTED_HEADING, written by scripts/claude-to-agents.js) and MARKER_END
// follows the rules the running plugin ships; everything outside the markers
// belongs to the user and is never touched. A rules section whose end is not
// certain is never removed either: a current block goes on top of it (D238).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_FILE_NAME = 'CLAUDE.md';
const MARKER_START = '## Crabshell Rules (Core Principles Alignment)';
// The start marker up to v21.241.0: a sync replaces it with MARKER_START in place (D244).
const LEGACY_MARKER_START = '## CRITICAL RULES (Core Principles Alignment)';
const START_MARKERS = [MARKER_START, LEGACY_MARKER_START];
const MARKER_END = '---Add your project-specific rules below this line---';
const CONVERTED_HEADING = '## Crabshell Rules Adapted For Codex';
const BOM = '\u{FEFF}';
// Every heading line a Crabshell rules section has had in an instruction file.
const RULE_HEADINGS = [...START_MARKERS, CONVERTED_HEADING, '## Memory Keeper Plugin Rules', '## [MEMORY_KEEPER] Plugin Rules'];
// Last line of the managed block while the file still holds an older copy whose end is unknown.
const OLDER_COPY_NOTE = 'Where an older copy of these rules elsewhere in this file differs, this block applies.';
// Nothing but that note, in this wording or v21.238.0's, between the rules and the end marker.
const NOTE_ONLY = /^\s*(?:Where (?:an|the) older copy of these rules [^\r\n]* this block applies\.\s*)?$/;

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const FENCE_LINE = new RegExp(`^${BOM}? {0,3}(\`{3,}|~{3,})([^\\r\\n]*)$`, 'gm');

// The fenced code blocks as { start, end, closed }: rules text quoted in one is the user's
// example. A block that is never closed runs to the end of the text.
function fencedRanges(text) {
  const ranges = [];
  let open = null;
  for (const match of text.matchAll(FENCE_LINE)) {
    const [line, mark, rest] = match;
    if (!open) open = mark[0] === '`' && rest.includes('`') ? null : { mark, start: match.index };
    else if (mark[0] === open.mark[0] && mark.length >= open.mark.length && !rest.trim()) {
      ranges.push({ start: open.start, end: match.index + line.length, closed: true });
      open = null;
    }
  }
  return open ? [...ranges, { start: open.start, end: text.length, closed: false }] : ranges;
}

const isQuoted = (ranges, index) => ranges.some(({ start, end }) => index >= start && index < end);

// A line that holds only a start marker, as ruleHeadings reads one.
const START_MARKER_LINE = new RegExp(`^(${BOM}?)(?:${START_MARKERS.map(escapeRegex).join('|')})[ \\t]*$`, 'gm');

// The first start marker outside a closed code block becomes CONVERTED_HEADING.
function replaceStartHeading(text) {
  const matches = [...text.matchAll(START_MARKER_LINE)];
  if (!matches.length) return text;
  const closed = fencedRanges(text).filter(range => range.closed);
  const found = matches.find(match => !isQuoted(closed, match.index + match[1].length));
  if (!found) return text;
  return text.slice(0, found.index + found[1].length) + CONVERTED_HEADING + text.slice(found.index + found[0].length);
}

// The rules text in the wording scripts/claude-to-agents.js gives AGENTS.md. Both start markers become
// the same heading, so shipped-conversions.json holds for either.
function convertRules(text) {
  return replaceStartHeading(text)
    .replace(/\bClaude Code\b/g, 'Codex')
    .replace(/\bClaude\b/g, 'Codex')
    .replace(/CLAUDE\.md/g, 'AGENTS.md')
    .replace(/MEMORY\.md/g, 'Codex memory notes');
}

// The lines that hold only a rules heading (one quoted inside a sentence or a closed code block is
// not one), in file order: { heading, startIdx, inOpenFence }. A code block opened above and never
// closed may be a slip or an example, so its headings are marked instead of dropped.
function ruleHeadings(text) {
  const fences = fencedRanges(text);
  const [closed, unclosed] = [true, false].map(kind => fences.filter(range => range.closed === kind));
  return RULE_HEADINGS.flatMap(heading => {
    const re = new RegExp(`^(${BOM}?)${escapeRegex(heading)}[ \\t]*$`, 'gm');
    return [...text.matchAll(re)].map(match => ({ heading, startIdx: match.index + match[1].length }));
  }).filter(({ startIdx }) => !isQuoted(closed, startIdx))
    .map(found => ({ ...found, inOpenFence: isQuoted(unclosed, found.startIdx) }))
    .sort((a, b) => a.startIdx - b.startIdx);
}

function hasRulesSection(content) {
  return ruleHeadings(String(content || '')).length > 0;
}

function conversionHash(lines) {
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

// shipped-conversions.json lists rules texts Crabshell wrote, in the converted wording, as
// [non-blank lines, hash of those lines]. A section with no end marker (every conversion up to
// v21.237.0, or a marker the user deleted) ends where its text is one of them; a line the user
// changed or added inside leaves the end unknown (-1).
function shippedRulesEnd(text, startIdx) {
  const shipped = new Map();
  for (const [count, hash] of require('./shipped-conversions.json')) shipped.set(count, [...(shipped.get(count) || []), hash]);
  const counts = [...shipped.keys()].sort((a, b) => b - a);
  const lines = [];
  const ends = [];
  const lineRe = /[^\r\n]+/g;
  lineRe.lastIndex = startIdx;
  for (let match = lineRe.exec(text); match && lines.length < counts[0]; match = lineRe.exec(text)) {
    const line = match[0].trimEnd();
    if (!line) continue;
    lines.push(convertRules(line));
    ends.push(match.index + line.length);
  }
  const found = counts.find(count => count <= lines.length && shipped.get(count).includes(conversionHash(lines.slice(0, count))));
  return found ? ends[found - 1] : -1;
}

// A level 1 or 2 heading: # or ## (up to three spaces before, a space, a tab or nothing after), or a
// line of text with = or - signs alone under it.
const SECTION_HEADING = /^ {0,3}(?:#{1,2}(?:[ \t].*)?|(?!(?:[-*+]|\d{1,9}[.)])[ \t]|[>|#])\S.*\r?\n {0,3}(?:=+|-+)[ \t]*)$/gm;

// How far the section a rules heading opens reaches into `body` (the text after the heading): to
// the next heading of level 1 or 2 outside a code block (the rules hold only ### ones), to the next
// rules heading even in one (a code block left open above may have swallowed it), or to its end.
function sectionLength(body, fences = fencedRanges(body)) {
  const next = [...body.matchAll(SECTION_HEADING)]
    .find(match => !isQuoted(fences, match.index) || RULE_HEADINGS.includes(match[0].trimEnd()));
  return next ? next.index : body.length;
}

// The managed block a rules heading opens, or null when its end is not certain. It is certain when
// the text is one Crabshell shipped or, for the file's first rules section only (a later one in
// other words may be the user's), where the end marker stands. Crabshell never wrote MARKER_END
// under its two oldest headings, so there only a shipped text counts. The user's lines between a
// shipped text and the end marker stay, and the marker under them is no longer the block's end.
function findRulesBlock(text, { heading, startIdx, inOpenFence }, isFirst) {
  const converted = heading === CONVERTED_HEADING;
  const bodyIdx = startIdx + heading.length;
  const body = text.slice(bodyIdx);
  const fences = fencedRanges(body);
  const shippedEnd = shippedRulesEnd(text, startIdx);
  const marker = (converted || START_MARKERS.includes(heading))
    && [...body.slice(0, sectionLength(body, fences)).matchAll(new RegExp(`^${escapeRegex(MARKER_END)}`, 'gm'))].find(match => !isQuoted(fences, match.index));
  const markerIdx = marker ? bodyIdx + marker.index : -1;
  if (markerIdx !== -1 && (shippedEnd === -1 ? isFirst && !inOpenFence : NOTE_ONLY.test(text.slice(shippedEnd, markerIdx)))) {
    return { startIdx, endIdx: markerIdx, nextIdx: markerIdx + MARKER_END.length, converted };
  }
  if (shippedEnd === -1) return null;
  const leftMarker = markerIdx === -1 ? null : { start: markerIdx, end: markerIdx + MARKER_END.length };
  return { startIdx, endIdx: shippedEnd, nextIdx: shippedEnd, converted, leftMarker };
}

// The managed blocks with a certain end, in file order: { startIdx, endIdx (end of the rules text),
// nextIdx (first character after the block), converted, leftMarker (an end marker further down) }.
function findManagedBlocks(content) {
  const text = String(content || '');
  return ruleHeadings(text).map((found, index) => findRulesBlock(text, found, index === 0)).filter(Boolean);
}

// The first managed block, or null when there is none with a certain end.
function findManagedBlock(content) {
  return findManagedBlocks(content)[0] || null;
}

// The rules sections in none of `blocks`, { startIdx, endIdx }: older copies the user edited.
// What the user wrote in one cannot be told apart from Crabshell's text.
function findOlderCopies(content, blocks = findManagedBlocks(content)) {
  const text = String(content || '');
  return ruleHeadings(text)
    .filter(({ startIdx }) => !blocks.some(block => startIdx >= block.startIdx && startIdx < block.nextIdx))
    .map(({ heading, startIdx }) => {
      const bodyIdx = startIdx + heading.length;
      return { startIdx, endIdx: bodyIdx + sectionLength(text.slice(bodyIdx)) };
    });
}

// `content` as a sync leaves it: `rules` in one managed block and everything the user wrote as it was.
// The block takes the place of the first one with a certain end, in the wording that one uses; it goes
// on top of the file when there is none or when an older copy stands above it. The other blocks with a
// certain end go. OLDER_COPY_NOTE closes the block while an older copy remains. The byte order mark
// and the line ending stay the file's own.
function withCurrentRules(content, rules) {
  const bom = content.startsWith(BOM) ? BOM : '';
  const text = content.slice(bom.length);
  const blocks = findManagedBlocks(text);
  const copies = findOlderCopies(text, blocks);
  const inPlace = blocks.length > 0 && copies.every(copy => copy.startIdx > blocks[0].startIdx);

  const kept = [];
  let from = 0;
  for (const { start, end } of blocks.flatMap(({ startIdx, nextIdx, leftMarker }) => [{ start: startIdx, end: nextIdx }, ...(leftMarker ? [leftMarker] : [])])) {
    kept.push(text.slice(from, start));
    from = end;
  }
  kept.push(text.slice(from));
  const before = inPlace ? kept.shift() : '';
  const after = inPlace ? kept.join('') : kept.join('').replace(/^(?:[ \t]*\r?\n)+/, '');

  const [eol] = /\r?\n/.exec(before + after) || /\r?\n/.exec(text) || ['\n'];
  const wording = inPlace && blocks[0].converted ? convertRules(rules) : rules;
  const block = [wording.trim(), ...(copies.length ? [OLDER_COPY_NOTE] : []), MARKER_END].join('\n\n').replace(/\r?\n/g, () => eol);
  if (inPlace) return bom + before + block + after;
  return bom + block + (after.trim() ? eol + eol + after : eol);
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

// The file's text. Writing back text that was not UTF-8 would destroy it, so that is an error.
function readUtf8(filePath) {
  const bytes = fs.readFileSync(filePath);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error(`${path.basename(filePath)} is not UTF-8 text, so it was left as it is`);
  return text;
}

// Brings the Claude project instructions or an explicit host file in line with `rules`. Writes
// only when the content would change. `updateOnly` restricts the write to
// a file that already holds a rules section (no file creation, nothing in other files).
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
    const exists = fs.existsSync(targetPath);
    if (!exists && options.updateOnly) {
      result.skipped = fileName === DEFAULT_FILE_NAME ? 'no-claude-md' : 'no-instruction-file';
      return result;
    }
    const content = exists ? readUtf8(targetPath) : '';
    if (options.updateOnly && !hasRulesSection(content)) {
      result.skipped = 'no-markers';
      return result;
    }
    const next = withCurrentRules(content, options.rules);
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
  LEGACY_MARKER_START,
  MARKER_START,
  MARKER_END,
  conversionHash,
  convertRules,
  findManagedBlock,
  findManagedBlocks,
  findOlderCopies,
  hasRulesSection,
  OLDER_COPY_NOTE,
  readPluginName,
  isOwnSourceCheckout,
  syncRulesToClaudeMd,
  syncRulesToFile: syncRulesToClaudeMd,
  withCurrentRules,
};
