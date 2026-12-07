'use strict';
// D215: edits that fix only the one case that showed a problem, leaving the assumption that
// broke in place for every other case. Four shapes are read, each from the line text alone:
//   appended-literal  an existing condition gets "&& x !== 'one'" (diff only: needs the old line)
//   bypass-ternary    x === 'one' ? A : B where A or B names 'one' again
//   list-item         a literal added to an except/skip/ignore/allow/deny/off/bypass list in place
//   path-alternation  a regex group of two or three names next to a path separator
// Ordinary branches (a type or kind compared with a literal) are not read: on past edits a
// plain "comparison with a literal" rule flagged 7.3% of 28,003 code edits, mostly normal code.

const path = require('path');

// Files with a programming language's syntax. doc-watchdog's isCodeFile counts every file
// outside .git/ and .crabshell/; these rules need code.
const CODE_EXTENSIONS = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.gd', '.cs', '.lua', '.go', '.rs',
  '.java', '.kt', '.rb', '.php', '.c', '.cc', '.cpp', '.h', '.hpp', '.swift', '.sh', '.ps1']);
// Test and fixture files: a new case there is a new test, not a patch (skipped when asked).
const TEST_PATH = /(?:^|[\\/])(?:_test-[^\\/]*|[^\\/]*\.(?:test|spec)\.[^\\/]+|test_[^\\/]*\.py|tests?|fixtures?|__tests__)(?:[\\/]|$)/i;
// Name words of lists that hold the exceptions to a rule, matched against whole words of the
// name (camelCase and snake_case split), so "offers" is not "off".
const EXCEPTION_WORD = /^(?:except|exception|exceptions|exclude|excludes|excluded|exclusions?|skip|skips|skipped|ignore|ignores|ignored|allow|allowed|allowlist|deny|denied|denylist|off|bypass|bypasses)$/i;
// Literals that mark no particular case.
const PLAIN_LITERALS = new Set(['0', '1', '-1', '', 'null', 'undefined', 'true', 'false', 'None', 'nil']);
const COMMENT = /^\s*(?:\/\/|#|--|\*|\/\*)/;

const LITERAL = String.raw`(?:'([^'\\\n]{0,80})'|"([^"\\\n]{0,80})"|(-?\d+(?:\.\d+)?))`;
const OPERATOR = String.raw`(?:===|!==|==|!=|~=)`;
const OPERAND = String.raw`[\w.$\[\]'"]+`;

const literalOf = match => (match[1] !== undefined ? match[1] : match[2] !== undefined ? match[2] : match[3]);
const isCodeFile = file => CODE_EXTENSIONS.has(path.extname(String(file || '')).toLowerCase());
const isTestFile = file => TEST_PATH.test(String(file || '').split(path.sep).join('/'));
const squash = text => String(text).replace(/\s+/g, '');
const nameWords = name => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_$-]+/).filter(Boolean);
// A list body made only of string literals: the names are written in place, not computed.
const LITERAL_LIST = /^\s*(?:(?:'[^'\n]*'|"[^"\n]*"|`[^`$\n]*`)\s*,\s*)*(?:'[^'\n]*'|"[^"\n]*"|`[^`$\n]*`)\s*,?\s*$/;

// Comparisons of an operand with a literal that marks a particular case.
function caseComparisons(text) {
  const found = [];
  const re = new RegExp(`(${OPERAND})\\s*${OPERATOR}\\s*${LITERAL}`, 'g');
  let match;
  while ((match = re.exec(text))) {
    const operand = match[1];
    const before = text.slice(0, match.index);
    if (/\btypeof\s*\(?\s*$/.test(before) || /\.length$/.test(operand) || /process\.platform/.test(operand)) continue;
    const literal = literalOf(match.slice(1));
    if (PLAIN_LITERALS.has(literal)) continue;
    found.push({ literal, index: match.index, end: re.lastIndex });
  }
  return found;
}

// A condition with one "&& x !== 'lit'" (or ||, and, or) appended or prepended, as it was
// before: the line without that comparison, or null.
function withoutAppended(text) {
  const joint = String.raw`(?:&&|\|\||\band\b|\bor\b)`;
  const piece = `${OPERAND}\\s*${OPERATOR}\\s*${LITERAL}`;
  const results = [];
  for (const re of [new RegExp(`\\s*${joint}\\s*${piece}`, 'g'), new RegExp(`${piece}\\s*${joint}\\s*`, 'g')]) {
    let match;
    while ((match = re.exec(text))) {
      const literal = literalOf(match);
      if (PLAIN_LITERALS.has(literal)) continue;
      results.push({ before: text.slice(0, match.index) + text.slice(re.lastIndex), literal });
    }
  }
  return results;
}

// The text of a ternary's two branches: from after "?" up to the "," or ";" that ends the
// expression, or the bracket that closes around it. A later field of the same line is not a branch.
function ternaryBranches(rest) {
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    const char = rest[i];
    if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) { if (depth === 0) return rest.slice(0, i); depth--; }
    else if ((char === ',' || char === ';') && depth === 0) return rest.slice(0, i);
  }
  return rest;
}

function bypassTernary(text) {
  for (const comparison of caseComparisons(text)) {
    if (/^-?\d/.test(comparison.literal)) continue;
    const rest = text.slice(comparison.end);
    const question = rest.match(/^\s*\)?\s*\?([\s\S]*)$/);
    if (question && new RegExp(`['"\`]${comparison.literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`).test(ternaryBranches(question[1]))) return comparison.literal;
  }
  return null;
}

// Exception lists written in place: [{ name, items }]. A declared constant (UPPER_CASE) is the
// place a project keeps such names on purpose, so it is not read.
function exceptionLists(text) {
  const lists = [];
  const re = /([A-Za-z_$][\w$]*)['"]?\s*[:=]\s*(?:new\s+Set\s*\(\s*)?[[({]([^\])}]*)[\])}]/g;
  let match;
  while ((match = re.exec(text))) {
    const name = match[1];
    if (!nameWords(name).some(word => EXCEPTION_WORD.test(word)) || /^[A-Z0-9_]+$/.test(name) || !LITERAL_LIST.test(match[2])) continue;
    const items = [...match[2].matchAll(/'([^'\n]+)'|"([^"\n]+)"|`([^`$\n]+)`/g)].map(item => item[1] || item[2] || item[3]);
    if (items.length) lists.push({ name, items });
  }
  return lists;
}

// Regex groups of two or three plain names next to a path separator: a class of both slashes
// ([\\/] or [/\\]) or an escaped slash (\/). A bare "[/" is a regex literal's start, not a path.
function pathAlternations(text) {
  const groups = [];
  const re = /\((?:\?:)?([\w-]+(?:\|[\w-]+){1,2})\)/g;
  let match;
  while ((match = re.exec(text))) {
    const around = text.slice(Math.max(0, match.index - 10), match.index) + text.slice(re.lastIndex, re.lastIndex + 10);
    if (/\[\\{1,2}\/\]|\[\/\\{1,2}\]|\\\//.test(around)) groups.push(match[1]);
  }
  return groups;
}

// Candidate special-case lines: [{ file, line, kind, literal, text }].
// change: { file, added: [{ text, line }], removed: [{ text, line }], newFile }; mode 'diff'
// (an edit: needs removed lines for appended-literal and reads only what is new) or 'static'
// (current text of a file: every line is read as added).
function findSpecialCases(change, options = {}) {
  const mode = options.mode || 'diff';
  const file = change && change.file;
  if (!isCodeFile(file)) return [];
  if (options.skipTests && isTestFile(file)) return [];
  if (mode === 'diff' && change.newFile) return [];
  const added = (change.added || []).filter(item => item && typeof item.text === 'string' && item.text.trim() && !COMMENT.test(item.text));
  const removed = (change.removed || []).filter(item => item && typeof item.text === 'string');
  const removedSquashed = new Set(removed.map(item => squash(item.text)));
  const removedText = removed.map(item => item.text).join('\n');
  const hits = [];
  const hit = (item, kind, literal) => hits.push({ file, line: item.line || null, kind, literal, text: item.text.trim() });
  for (const item of added) {
    const text = item.text;
    if (mode === 'diff' && removedSquashed.has(squash(text))) continue; // moved, not new
    if (mode === 'diff' && removed.length) {
      const appended = withoutAppended(text).find(variant => removedSquashed.has(squash(variant.before)));
      if (appended) { hit(item, 'appended-literal', appended.literal); continue; }
    }
    const bypass = bypassTernary(text);
    if (bypass !== null) { hit(item, 'bypass-ternary', bypass); continue; }
    const listHit = exceptionLists(text).map(list => {
      if (mode !== 'diff') return list.items[list.items.length - 1];
      const before = removed.flatMap(old => exceptionLists(old.text).filter(other => other.name === list.name).flatMap(other => other.items));
      return list.items.find(entry => !before.includes(entry)) || null;
    }).find(Boolean);
    if (listHit) { hit(item, 'list-item', listHit); continue; }
    const group = pathAlternations(text).find(entry => mode !== 'diff' || !removedText.includes(entry));
    if (group) hit(item, 'path-alternation', group);
  }
  return hits;
}

// The lines one file write adds and removes: { added, removed, newFile } for findSpecialCases.
// A single Claude Edit/Write with a structuredPatch gives line numbers; otherwise an edit's old
// and new strings are compared line by line (no numbers), a Codex Update File section gives its
// + and - lines, and a whole-file write or Add File is a new file.
function writeChanges(write, payload, single) {
  const response = payload && payload.tool_response && typeof payload.tool_response === 'object' ? payload.tool_response : null;
  const patch = single && response && Array.isArray(response.structuredPatch) && response.type !== 'create' ? response.structuredPatch : null;
  if (patch) {
    const added = [];
    const removed = [];
    for (const hunk of patch) {
      let newLine = Number(hunk && hunk.newStart) || null;
      let oldLine = Number(hunk && hunk.oldStart) || null;
      for (const line of (hunk && Array.isArray(hunk.lines) ? hunk.lines : [])) {
        if (typeof line !== 'string') continue;
        if (line.startsWith('+')) { added.push({ text: line.slice(1), line: newLine }); if (newLine) newLine++; }
        else if (line.startsWith('-')) { removed.push({ text: line.slice(1), line: oldLine }); if (oldLine) oldLine++; }
        else { if (newLine) newLine++; if (oldLine) oldLine++; }
      }
    }
    return { added, removed, newFile: false };
  }
  if (write.kind === 'edit') {
    const oldLines = String(write.oldString || '').split(/\r?\n/);
    const newLines = String(write.newString || '').split(/\r?\n/);
    const oldSet = new Set(oldLines);
    const newSet = new Set(newLines);
    return {
      added: newLines.filter(text => !oldSet.has(text)).map(text => ({ text, line: null })),
      removed: oldLines.filter(text => !newSet.has(text)).map(text => ({ text, line: null })),
      newFile: !write.oldString,
    };
  }
  if (write.kind === 'patch' && Array.isArray(write.added)) {
    return { added: write.added.map(text => ({ text, line: null })), removed: (write.removed || []).map(text => ({ text, line: null })), newFile: false };
  }
  return { added: [], removed: [], newFile: true };
}

module.exports = { CODE_EXTENSIONS, findSpecialCases, isCodeFile, isTestFile, writeChanges };
