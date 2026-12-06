'use strict';

// Discovers which entry names and prefixes under .crabshell/memory/ are referenced
// by the plugin's own runtime scripts (excluding _test-* files, fixtures/, testlib/).
// Classification relies solely on script references; no hardcoded leftover list is used.

const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['fixtures', 'testlib', 'node_modules']);
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete',
  'new', 'else', 'do', 'yield', 'await',
]);
const REGEX_PRECEDING_CHARS = new Set([
  '(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '%', '^', '~', '<', '>',
]);

const ENTRY_NAME_RE = /^[A-Za-z0-9._-]+$/;
const PREFIX_CANDIDATE_RE = /^[A-Za-z0-9._-]+[_-]$/;
const SUFFIX_CANDIDATE_RE = /^\.[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/;
const MEMORY_PATH_EXACT_RE = /(?:^|\/)memory\/([A-Za-z0-9._-]+)(?:\/|$)/;
const MEMORY_PATH_PREFIX_RE = /(?:^|\/)memory\/([A-Za-z0-9._-]+[_-])$/;

function listRuntimeScripts(scriptsDir, out = []) {
  if (!fs.existsSync(scriptsDir)) return out;
  const entries = fs.readdirSync(scriptsDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(scriptsDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      listRuntimeScripts(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.js') && !entry.name.startsWith('_test-')) {
      out.push(full);
    }
  }
  return out;
}

function isIdentPart(ch) {
  return /[A-Za-z0-9_$]/.test(ch);
}

function canStartRegex(lastToken) {
  if (!lastToken) return true;
  if (lastToken.type === 'punct') return REGEX_PRECEDING_CHARS.has(lastToken.value);
  if (lastToken.type === 'word') return REGEX_PRECEDING_KEYWORDS.has(lastToken.value);
  return false;
}

function decodeEscape(ch) {
  if (ch === 'n') return '\n';
  if (ch === 'r') return '\r';
  if (ch === 't') return '\t';
  return ch;
}

// Extracts string literals, template literal heads (fixed text before the
// first ${...}), and template literal tails (fixed text after the last ${...})
// from JavaScript source while skipping comments and regex literals.
function scanScriptLiterals(source) {
  const exact = [];
  const prefixes = [];
  const suffixes = [];
  const len = source.length;
  let i = 0;
  let lastToken = null;

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    // Regex literal
    if (ch === '/' && canStartRegex(lastToken)) {
      i += 1;
      let inClass = false;
      while (i < len) {
        const rc = source[i];
        if (rc === '\\') {
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          i += 1;
          while (i < len && /[a-z]/i.test(source[i])) i += 1;
          break;
        } else if (rc === '\n') {
          break;
        }
        i += 1;
      }
      lastToken = { type: 'literal', value: '/' };
      continue;
    }

    // Single- or double-quoted string literal
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i += 1;
      let value = '';
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          value += decodeEscape(source[i + 1]);
          i += 2;
        } else {
          value += source[i];
          i += 1;
        }
      }
      if (i < len) i += 1;
      exact.push(value);
      lastToken = { type: 'literal', value: quote };
      continue;
    }

    // Template literal
    if (ch === '`') {
      i += 1;
      let head = '';
      let tail = '';
      let hasExpr = false;
      while (i < len && source[i] !== '`') {
        if (source[i] === '\\' && i + 1 < len) {
          const decoded = decodeEscape(source[i + 1]);
          if (!hasExpr) head += decoded;
          else tail += decoded;
          i += 2;
          continue;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          if (!hasExpr) {
            hasExpr = true;
            prefixes.push(head);
          }
          tail = '';
          i += 2;
          // Scan nested expression until matching closing brace
          let depth = 1;
          const exprStart = i;
          while (i < len && depth > 0) {
            const ec = source[i];
            if (ec === '\'' || ec === '"') {
              const eq = ec;
              i += 1;
              while (i < len && source[i] !== eq) {
                i += source[i] === '\\' ? 2 : 1;
              }
              if (i < len) i += 1;
              continue;
            }
            if (ec === '`') {
              i += 1;
              while (i < len && source[i] !== '`') {
                i += source[i] === '\\' ? 2 : 1;
              }
              if (i < len) i += 1;
              continue;
            }
            if (ec === '/' && source[i + 1] === '/') {
              i += 2;
              while (i < len && source[i] !== '\n') i += 1;
              continue;
            }
            if (ec === '/' && source[i + 1] === '*') {
              i += 2;
              while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
              i += 2;
              continue;
            }
            if (ec === '{') depth += 1;
            else if (ec === '}') {
              depth -= 1;
              if (depth === 0) break;
            }
            i += 1;
          }
          const nested = scanScriptLiterals(source.slice(exprStart, i));
          for (const item of nested.exact) exact.push(item);
          for (const item of nested.prefixes) prefixes.push(item);
          for (const item of nested.suffixes) suffixes.push(item);
          if (i < len && source[i] === '}') i += 1;
          continue;
        }
        if (!hasExpr) head += source[i];
        else tail += source[i];
        i += 1;
      }
      if (i < len) i += 1;
      if (!hasExpr) exact.push(head);
      else if (tail) suffixes.push(tail);
      lastToken = { type: 'literal', value: '`' };
      continue;
    }

    // Identifier / keyword
    if (isIdentPart(ch)) {
      const start = i;
      while (i < len && isIdentPart(source[i])) i += 1;
      lastToken = { type: 'word', value: source.slice(start, i) };
      continue;
    }

    // Punctuation / operator
    lastToken = { type: 'punct', value: ch };
    i += 1;
  }

  return { exact, prefixes, suffixes };
}

function recordExact(map, candidate, relScript) {
  if (!candidate || candidate === '.' || candidate === '..' || candidate.startsWith('--')) return;
  if (!ENTRY_NAME_RE.test(candidate)) return;
  if (!map.has(candidate)) map.set(candidate, relScript);
}

function recordPrefix(map, candidate, relScript) {
  if (!candidate || candidate.length < 3 || candidate.startsWith('--')) return;
  if (!PREFIX_CANDIDATE_RE.test(candidate)) return;
  if (!map.has(candidate)) map.set(candidate, relScript);
}

function recordSuffix(map, candidate, relScript) {
  if (!candidate || candidate === '.bak') return;
  if (!SUFFIX_CANDIDATE_RE.test(candidate)) return;
  if (!map.has(candidate)) map.set(candidate, relScript);
}

function collectUsedNames(pluginRoot) {
  const root = path.resolve(pluginRoot || path.join(__dirname, '..', '..'));
  const scriptsDir = path.join(root, 'scripts');
  const files = listRuntimeScripts(scriptsDir);

  const exact = new Map();
  const prefixes = new Map();
  const suffixes = new Map();

  for (const filePath of files) {
    const relScript = path.relative(root, filePath).replace(/\\/g, '/');
    let source;
    try {
      source = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }
    const literals = scanScriptLiterals(source);

    for (const raw of literals.exact) {
      const normalized = raw.replace(/\\/g, '/');
      if (SUFFIX_CANDIDATE_RE.test(normalized)) {
        recordSuffix(suffixes, normalized, relScript);
      }
      if (ENTRY_NAME_RE.test(normalized) && !normalized.startsWith('--')) {
        if (normalized.endsWith('_') && normalized.length >= 3) {
          recordPrefix(prefixes, normalized, relScript);
        } else {
          recordExact(exact, normalized, relScript);
        }
        continue;
      }
      const memMatch = MEMORY_PATH_EXACT_RE.exec(normalized);
      if (memMatch) {
        recordExact(exact, memMatch[1], relScript);
      }
    }

    for (const rawPrefix of literals.prefixes) {
      const normalized = rawPrefix.replace(/\\/g, '/');
      const memMatch = MEMORY_PATH_PREFIX_RE.exec(normalized);
      if (memMatch) {
        recordPrefix(prefixes, memMatch[1], relScript);
      } else {
        recordPrefix(prefixes, normalized, relScript);
      }
    }

    for (const rawSuffix of literals.suffixes) {
      const normalized = rawSuffix.replace(/\\/g, '/');
      recordSuffix(suffixes, normalized, relScript);
    }
  }

  return { exact, prefixes, suffixes, scriptsScanned: files.length };
}

function matchUsedBase(base, used) {
  if (!base) return null;
  if (base.includes('.') && used.exact && used.exact.has(base)) {
    return { used: true, why: used.exact.get(base) };
  }
  if (used.prefixes) {
    for (const [prefix, scriptFile] of used.prefixes.entries()) {
      if (base.startsWith(prefix)) {
        return { used: true, why: scriptFile };
      }
    }
  }
  return null;
}

function matchWithCollectedSuffixes(name, used, depth = 0) {
  if (!used || !used.suffixes || depth >= 2) return null;
  for (const suffix of used.suffixes.keys()) {
    if (name.length <= suffix.length || !name.endsWith(suffix)) continue;
    const base = name.slice(0, -suffix.length);
    const direct = matchUsedBase(base, used);
    if (direct) return direct;
    // Per-process temp names built as `${filePath}.${process.pid}.tmp` (utils.js).
    const pidMatch = /^(.+)\.\d+$/.exec(base);
    if (pidMatch) {
      const pidBase = matchUsedBase(pidMatch[1], used);
      if (pidBase) return pidBase;
    }
    // Chained runtime suffixes (e.g. `completion-control.json.lock.steal`).
    const chained = matchWithCollectedSuffixes(base, used, depth + 1);
    if (chained) return chained;
  }
  return null;
}

function classifyEntry(name, used) {
  if (typeof name !== 'string' || !name) {
    return { used: false, reason: 'unused', why: '어떤 플러그인 스크립트도 쓰지 않음' };
  }
  // Backup copies (*.bak) are always cleanup targets even when the base name is used.
  if (name.endsWith('.bak')) {
    return { used: false, reason: 'backup', why: '백업 사본' };
  }
  if (used && used.exact && used.exact.has(name)) {
    return { used: true, why: used.exact.get(name) };
  }
  if (used && used.prefixes) {
    for (const [prefix, scriptFile] of used.prefixes.entries()) {
      if (name.startsWith(prefix)) {
        return { used: true, why: scriptFile };
      }
    }
  }
  const suffixMatch = matchWithCollectedSuffixes(name, used);
  if (suffixMatch) return suffixMatch;
  return { used: false, reason: 'unused', why: '어떤 플러그인 스크립트도 쓰지 않음' };
}

module.exports = {
  classifyEntry,
  collectUsedNames,
  listRuntimeScripts,
  scanScriptLiterals,
};
