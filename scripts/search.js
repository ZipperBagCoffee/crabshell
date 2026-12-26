const fs = require('fs');
const path = require('path');
const { getProjectDir, getStorageRoot, readJsonOrDefault } = require('./utils');
const { MEMORY_DIR, SESSIONS_DIR, INDEX_FILE, MEMORY_FILE, ARCHIVE_PREFIX } = require('./constants');
const { queryStems, compactText } = require('./search-docs');
const { ARCHIVE_DIR } = require('./core/session-archive');

// Archives written before the logbook rename (memory_<stamp>.md) are still searched.
const LEGACY_ARCHIVE_PREFIX = 'memory_';

// --- Helpers ---

/**
 * Creates a matcher object with a test(text) method.
 * @param {string} query - search term or regex pattern
 * @param {object} options - { regex: boolean, terms: boolean }
 *   terms: every content word of the query must appear, whatever its Korean particle and
 *   spacing ("책갈피는 저장" matches "책갈피를 기기에 저장"); a query of particles only
 *   matches nothing.
 * @returns {{ test: (text: string) => boolean }}
 */
function createMatcher(query, options = {}) {
  if (options.regex) {
    const re = new RegExp(query, 'i');
    return { test: (text) => re.test(text) };
  }
  if (options.terms) {
    const stems = queryStems(query).map(compactText);
    return { test: (text) => stems.length > 0 && stems.every(stem => compactText(text).includes(stem)) };
  }
  const q = query.toLowerCase();
  return { test: (text) => text.toLowerCase().includes(q) };
}

/**
 * The logbook files of a memory folder, newest first: the current logbook, then the
 * archives (current and legacy names) by name, newest name first. [] when the folder is missing.
 */
function listMemoryFiles(memoryDir, { strict = false } = {}) {
  let names;
  try { names = fs.readdirSync(memoryDir); } catch (e) { if (strict && e.code !== 'ENOENT') throw e; return []; }
  const archives = names
    .filter(f => (f.startsWith(ARCHIVE_PREFIX) || f.startsWith(LEGACY_ARCHIVE_PREFIX)) && f.endsWith('.md'))
    .sort((a, b) => b.localeCompare(a));
  return [...(names.includes(MEMORY_FILE) ? [MEMORY_FILE] : []), ...archives];
}

/**
 * Extracts searchable text from an L1 JSONL entry object.
 * Combines text, output, name, target, and pattern fields.
 */
function getSearchableText(entry) {
  const parts = [];
  if (entry.text) parts.push(entry.text);
  if (entry.output) parts.push(entry.output);
  if (entry.name) parts.push(entry.name);
  if (entry.target) parts.push(entry.target);
  if (entry.pattern) parts.push(entry.pattern);
  return parts.join(' ');
}

/**
 * Truncates text to maxLen characters, appending '...' if truncated.
 */
function truncate(text, maxLen) {
  if (!text || text.length <= maxLen) return text || '';
  return text.substring(0, maxLen) + '...';
}

// --- Main search ---

function searchMemory(query, options = {}) {
  const projectDir = options.projectDir ? path.resolve(options.projectDir) : getProjectDir();
  const memoryDir = path.join(getStorageRoot(projectDir), MEMORY_DIR);
  const results = [];
  const matcher = createMatcher(query, options);

  const memoryMatches = searchCurrentMemory(memoryDir, matcher);
  if (memoryMatches.length > 0) results.push({ source: MEMORY_FILE, matches: memoryMatches });

  const l3Matches = searchL3Summaries(memoryDir, matcher);
  if (l3Matches.length > 0) results.push({ source: 'L3 summaries', matches: l3Matches });

  const l2Matches = searchL2Archives(memoryDir, matcher);
  if (l2Matches.length > 0) results.push({ source: 'L2 archives', matches: l2Matches });

  if (options.deep) {
    const l1Matches = searchL1Sessions(projectDir, matcher, options);
    if (l1Matches.length > 0) results.push({ source: 'L1 sessions', matches: l1Matches });
  }

  return results;
}

// --- Layer-specific search functions ---

function searchCurrentMemory(memoryDir, matcher) {
  // Accept both matcher object and legacy string
  if (typeof matcher === 'string') matcher = createMatcher(matcher);
  const memoryPath = path.join(memoryDir, MEMORY_FILE);
  if (!fs.existsSync(memoryPath)) return [];
  const lines = fs.readFileSync(memoryPath, 'utf8').split(/\r?\n/);
  const matches = [];
  lines.forEach((line, i) => {
    if (matcher.test(line)) matches.push({ line: i + 1, text: line.trim() });
  });
  return matches;
}

function searchL3Summaries(memoryDir, matcher) {
  // Accept both matcher object and legacy string
  if (typeof matcher === 'string') matcher = createMatcher(matcher);
  const indexPath = path.join(memoryDir, INDEX_FILE);
  const index = readJsonOrDefault(indexPath, { rotatedFiles: [] });
  const matches = [];
  const rotatedFiles = Array.isArray(index.rotatedFiles) ? index.rotatedFiles : [];

  for (const entry of rotatedFiles) {
    if (!entry.summaryGenerated) continue;
    const summaryPath = path.join(memoryDir, entry.summary);
    if (!fs.existsSync(summaryPath)) continue;
    const summary = readJsonOrDefault(summaryPath, null);
    if (!summary) continue;

    if (summary.themes) {
      for (const theme of summary.themes) {
        if (matcher.test(theme.name) || matcher.test(theme.summary)) {
          matches.push({ file: entry.file, type: 'theme', content: theme.name, detail: theme.summary });
        }
      }
    }
    if (summary.keyDecisions) {
      for (const dec of summary.keyDecisions) {
        if (matcher.test(dec.decision)) {
          matches.push({ file: entry.file, type: 'decision', content: dec.decision, reason: dec.reason });
        }
      }
    }
    if (summary.issues) {
      for (const issue of summary.issues) {
        if (matcher.test(issue.issue)) {
          matches.push({ file: entry.file, type: 'issue', content: issue.issue, status: issue.status });
        }
      }
    }
    if (summary.overallSummary && matcher.test(summary.overallSummary)) {
      matches.push({ file: entry.file, type: 'summary', content: truncate(summary.overallSummary, 200) });
    }
  }
  return matches;
}

function searchL2Archives(memoryDir, matcher) {
  // Accept both matcher object and legacy string
  if (typeof matcher === 'string') matcher = createMatcher(matcher);
  const files = listMemoryFiles(memoryDir).filter(f => f !== MEMORY_FILE).sort();
  const matches = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(memoryDir, file), 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (matcher.test(line)) matches.push({ file, line: i + 1, text: line.trim() });
    });
  }
  return matches;
}

/**
 * Search L1 session JSONL files with two-pass optimization.
 * Pass 1: whole-file includes check (skip files without any match).
 * Pass 2: line-by-line JSONL parse on hits, returning structured entries + context.
 *
 * @param {string} projectDir - project root
 * @param {object|string} matcher - matcher object or query string (legacy compat)
 * @param {object} options - { contextWindow: number (default 2) }
 * @returns {Array<{ file, matchIndex, entry: {ts, role, text}, context: [{ts, role, text}] }>}
 */
function searchL1Sessions(projectDir, matcher, options = {}) {
  // Accept both matcher object and legacy string
  if (typeof matcher === 'string') matcher = createMatcher(matcher);
  const contextWindow = options.contextWindow != null ? options.contextWindow : 2;
  const maxPerFile = options.maxPerFile != null ? options.maxPerFile : 5;
  const sessionsDir = path.join(getStorageRoot(projectDir), SESSIONS_DIR);
  const logsIn = folder => {
    try { return fs.readdirSync(path.join(sessionsDir, folder)).filter(f => f.endsWith('.l1.jsonl')).map(f => folder + f); } catch { return []; }
  };
  // The archived logs too, newest first by the time in the file name
  const files = [...logsIn(''), ...logsIn(`${ARCHIVE_DIR}/`)]
    .sort((a, b) => path.basename(b).localeCompare(path.basename(a)));

  const matches = [];
  const TEXT_MAX = 200;

  for (const file of files) {
    const filePath = path.join(sessionsDir, file);
    const content = fs.readFileSync(filePath, 'utf8');

    // Pass 1: whole-file pre-check — skip if no match anywhere in the raw text
    if (!matcher.test(content)) continue;

    // Pass 2: line-by-line JSONL parse
    const lines = content.split(/\r?\n/);
    const entries = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch (e) {
        // skip malformed lines
      }
    }

    let fileMatchCount = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const searchable = getSearchableText(entry);
      if (!matcher.test(searchable)) continue;
      if (++fileMatchCount > maxPerFile) { matches[matches.length - 1].more = fileMatchCount - maxPerFile; continue; }

      // Build context window (entries before and after the match)
      const ctxStart = Math.max(0, i - contextWindow);
      const ctxEnd = Math.min(entries.length - 1, i + contextWindow);
      const context = [];
      for (let j = ctxStart; j <= ctxEnd; j++) {
        if (j === i) continue; // skip the match itself
        const ctxEntry = entries[j];
        context.push({
          ts: ctxEntry.ts,
          role: ctxEntry.role,
          text: truncate(getSearchableText(ctxEntry), TEXT_MAX)
        });
      }

      matches.push({
        file,
        matchIndex: i,
        entry: {
          ts: entry.ts,
          role: entry.role,
          text: truncate(searchable, TEXT_MAX)
        },
        context
      });
    }
  }

  return matches;
}

module.exports = { searchMemory, searchL3Summaries, searchL2Archives, searchL1Sessions, createMatcher, listMemoryFiles };
