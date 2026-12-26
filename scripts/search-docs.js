'use strict';
const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { STORAGE_ROOT, TICKET_DIR } = require('./constants');
const { DOC_TYPES, TICKET_ID_SOURCE } = require('./core/doc-types');
const { readIndexRows } = require('./core/index-rows');

// Document search over the Crabshell document folders. The functions below only read files,
// so the progress board (core/progress.js), the search-docs skill and hooks share one search;
// the CLI at the bottom only parses arguments and prints.

// ---------------------------------------------------------------------------
// Stopwords
// ---------------------------------------------------------------------------
const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'to',
  'for', 'of', 'and', 'or', 'but', 'not', 'with', 'from', 'by', 'as',
  'this', 'that', 'it', 'be', 'have', 'do', 'will', 'can', 'has',
]);

// ---------------------------------------------------------------------------
// Korean particles (조사) that attach to a word without a space. A word keeps its own form
// and also gets the form without its trailing particle, so "책갈피는" and "책갈피를" both
// reach "책갈피". Longest first. A stem keeps at least two syllables: "추가" never becomes "추".
// ---------------------------------------------------------------------------
const PARTICLES = [
  '에서부터', '으로부터', '에게서', '이라고', '이라는', '에서는', '에서도', '으로는', '까지는',
  '에서', '에게', '한테', '까지', '부터', '으로', '이랑', '하고', '처럼', '보다', '이나', '이며',
  '라고', '라는', '은', '는', '이', '가', '을', '를', '에', '의', '도', '만', '로', '와', '과',
  '랑', '요',
].sort((a, b) => b.length - a.length);
const MIN_STEM = 2;
const HANGUL_RUN = /[가-힣]+/g;
const ENDS_HANGUL = /[가-힣]$/;

// ---------------------------------------------------------------------------
// Document IDs in free text. A bare ticket number (T001) is ambiguous outside its parent,
// so free text accepts a ticket only in its full <parent>_T<NNN> form.
// ---------------------------------------------------------------------------
const FREE_PREFIXES = DOC_TYPES.filter(type => type.dir !== TICKET_DIR).map(type => type.prefix).join('');
const ID_IN_TEXT = new RegExp(`(?<![A-Za-z0-9_])(${TICKET_ID_SOURCE}|[${FREE_PREFIXES}]\\d{3})(?![A-Za-z0-9])`, 'gi');

// Document IDs named in a text, upper-cased, first mention first, without repeats.
function idsIn(text) {
  const found = [];
  for (const match of String(text == null ? '' : text).normalize('NFC').matchAll(ID_IN_TEXT)) {
    const id = match[1].toUpperCase();
    if (!found.includes(id)) found.push(id);
  }
  return found;
}

// ---------------------------------------------------------------------------
// tokenize(text): NFC, lowercase, split on delimiters, filter length>1, no stopwords.
// Some tools write decomposed Hangul (NFD) file names; NFC makes them match typed text.
// ---------------------------------------------------------------------------
function tokenize(text) {
  if (!text) return [];
  return String(text)
    .normalize('NFC')
    .toLowerCase()
    .split(/[\s\-_/\\.,;:!?()\[\]{}"'`*#|<>=~…·→]+/)
    .filter(t => t.length > 1 && !STOPWORDS.has(t));
}

// The word and what is left as its trailing Korean particles go one by one (two at most, for
// stacked ones such as "화면에서는"). Every step counts: "호감도는" is also "호감도".
function wordForms(token) {
  const forms = [String(token || '')];
  while (forms.length < 3 && ENDS_HANGUL.test(forms.at(-1))) {
    const word = forms.at(-1);
    const particle = PARTICLES.find(p => word.endsWith(p) && word.length - p.length >= MIN_STEM);
    if (!particle) break;
    forms.push(word.slice(0, -particle.length));
  }
  return forms;
}

// The word without its trailing particles, or the word itself.
function stemToken(token) {
  return wordForms(token).at(-1);
}

// The search terms of a text: each token in all its forms, without repeats.
function queryTerms(text) {
  return [...new Set(tokenize(text).flatMap(wordForms))];
}

// The content stems of a text (particles removed), for "does this text talk about X" checks.
function queryStems(text) {
  const stems = [];
  for (const token of tokenize(text)) {
    const stem = stemToken(token);
    if (stem.length >= MIN_STEM && !stems.includes(stem)) stems.push(stem);
  }
  return stems;
}

// Two-syllable pieces of the Hangul runs in a text, so "책갈피저장" and "책갈피 저장" share
// terms whatever the spacing.
function hangulBigrams(text) {
  const grams = [];
  for (const run of String(text || '').normalize('NFC').match(HANGUL_RUN) || []) {
    for (let i = 0; i + 2 <= run.length; i++) grams.push(run.slice(i, i + 2));
  }
  return grams;
}

// Lowercase NFC text without whitespace, for spacing-insensitive containment.
function compactText(text) {
  return String(text == null ? '' : text).normalize('NFC').toLowerCase().replace(/\s+/g, '');
}

// ---------------------------------------------------------------------------
// parseFrontmatter(content): id, title, status, tags, and every simple "key: value" line
// ---------------------------------------------------------------------------
function frontmatterEnd(content) {
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) return -1;
  return content.indexOf('\n---', 4);
}

function parseFrontmatter(content) {
  const text = String(content || '');
  const end = frontmatterEnd(text);
  if (end === -1) return { id: '', title: '', status: '', tags: [], fields: {} };
  const block = text.slice(4, end);

  const fields = {};
  for (const line of block.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z][\w-]*):\s*(.*?)\s*$/);
    if (match) fields[match[1]] = match[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
  const list = value => {
    const inner = String(value || '').match(/^\[([^\]]*)\]$/);
    return inner ? inner[1].split(',').map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
  };

  return {
    id: fields.id || '',
    title: fields.title || '',
    status: fields.status || '',
    tags: list(fields.tags),
    fields,
  };
}

// The body after the frontmatter, and the 1-based file line it starts on.
function documentBody(content) {
  const text = String(content || '');
  const end = frontmatterEnd(text);
  if (end === -1) return { body: text, firstLine: 1 };
  const after = end + 4;
  return { body: text.slice(after), firstLine: text.slice(0, after).split('\n').length };
}

// ---------------------------------------------------------------------------
// scanDocs(projectDir): every .md document of every document folder, with its frontmatter,
// body, and the status its folder's INDEX.md gives (the authoritative status record).
// ---------------------------------------------------------------------------
function scanDocs(projectDir) {
  const crabshellDir = path.join(path.resolve(projectDir), STORAGE_ROOT);
  const docs = [];

  for (const type of DOC_TYPES) {
    const dirPath = path.join(crabshellDir, type.dir);
    let files;
    try {
      files = fs.readdirSync(dirPath).filter(f => f.endsWith('.md'));
    } catch (e) {
      continue;
    }

    const indexStatus = new Map();
    if (files.includes('INDEX.md')) {
      try {
        for (const row of readIndexRows(fs.readFileSync(path.join(dirPath, 'INDEX.md'), 'utf8').normalize('NFC'))) {
          if (!indexStatus.has(row.id)) indexStatus.set(row.id, row.status);
        }
      } catch (e) { /* unreadable index: document statuses only */ }
    }

    for (const filename of files.filter(f => f !== 'INDEX.md').sort()) {
      const filePath = path.join(dirPath, filename);
      let content;
      try {
        content = fs.readFileSync(filePath, 'utf8').normalize('NFC');
      } catch (e) {
        continue;
      }

      const fm = parseFrontmatter(content);
      const { body } = documentBody(content);

      // Fall back to filename-derived id if frontmatter id is empty
      const id = fm.id || idsIn(path.basename(filename.normalize('NFC'), '.md').split('-')[0])[0] || '';

      docs.push({
        id,
        title: fm.title,
        status: fm.status,
        indexStatus: indexStatus.get(id) || '',
        tags: fm.tags,
        body: body.trim(),
        filePath,
      });
    }
  }

  return docs;
}

// ---------------------------------------------------------------------------
// buildIndex(docs): inverted index Map<term, Map<docIdx, fieldFreqs>>
// Also computes per-doc total token count for BM25 avgdl. grams: false leaves the
// two-syllable pieces out.
// ---------------------------------------------------------------------------
function buildIndex(docs, { grams = true } = {}) {
  // Map<term, Map<docIdx, {titleFreq, tagsFreq, idFreq, bodyFreq, gramFreq}>>
  const index = new Map();
  const docLengths = new Array(docs.length).fill(0);
  const withStems = tokens => tokens.flatMap(wordForms);

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];

    const titleTokens = withStems(tokenize(doc.title));
    const tagsTokens  = withStems((doc.tags || []).flatMap(t => tokenize(t)));
    const idTokens    = tokenize(doc.id);
    const bodyTokens  = withStems(tokenize(doc.body));
    const gramTokens  = grams ? hangulBigrams(`${doc.title} ${doc.body}`) : [];

    docLengths[i] = titleTokens.length + tagsTokens.length + idTokens.length + bodyTokens.length;

    const addTokens = (tokens, field) => {
      for (const term of tokens) {
        if (!index.has(term)) index.set(term, new Map());
        const postings = index.get(term);
        if (!postings.has(i)) {
          postings.set(i, { titleFreq: 0, tagsFreq: 0, idFreq: 0, bodyFreq: 0, gramFreq: 0 });
        }
        postings.get(i)[field]++;
      }
    };

    addTokens(titleTokens, 'titleFreq');
    addTokens(tagsTokens,  'tagsFreq');
    addTokens(idTokens,    'idFreq');
    addTokens(bodyTokens,  'bodyFreq');
    addTokens(gramTokens,  'gramFreq');
  }

  return { index, docLengths };
}

// ---------------------------------------------------------------------------
// bm25Score: BM25 with field boosts
// k1=1.5, b=0.75; boosts: title 3x, tags 2x, id 1.5x, body 1x. Two-syllable pieces (the
// spacing fallback) weigh least, so a whole-word match outranks them.
// ---------------------------------------------------------------------------
function bm25Score(queryStr, index, docs, docLengths, { grams = true, terms = queryTerms(queryStr) } = {}) {
  const k1 = 1.5;
  const b  = 0.75;
  const N  = docs.length;

  const FIELD_BOOST = { titleFreq: 3, tagsFreq: 2, idFreq: 1.5, bodyFreq: 1, gramFreq: 0.5 };

  const avgdl = docLengths.reduce((s, l) => s + l, 0) / (N || 1);
  const scores = new Array(N).fill(0);

  const queryTermList = [...new Set([...terms, ...(grams ? hangulBigrams(queryStr) : [])])];

  for (const term of queryTermList) {
    const postings = index.get(term);
    if (!postings) continue;

    const df = postings.size;
    const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);

    for (const [docIdx, freqs] of postings) {
      const dl = docLengths[docIdx];
      // Combine weighted freq across all fields
      let weightedFreq = 0;
      for (const [field, boost] of Object.entries(FIELD_BOOST)) {
        weightedFreq += (freqs[field] || 0) * boost;
      }

      const norm = k1 * (1 - b + b * dl / (avgdl || 1));
      const termScore = idf * (weightedFreq * (k1 + 1)) / (weightedFreq + norm);
      scores[docIdx] += termScore;
    }
  }

  return scores;
}

// ---------------------------------------------------------------------------
// rankByWords(query, texts): the texts ({ body }) that share a whole word with the
// query, best first, the later one first on an equal score. The two-syllable pieces are left
// out: on the logbook's few long entries they match nearly every prompt (419 of 646, D242).
// ---------------------------------------------------------------------------
function rankByWords(query, texts) {
  const { index, docLengths } = buildIndex(texts, { grams: false });
  // A Korean word starts with its stem, so its beginnings count too: "배포했어" finds "배포".
  const terms = [...new Set(queryTerms(query).flatMap(term => (/^[가-힣]+$/.test(term)
    ? Array.from({ length: term.length - MIN_STEM + 1 }, (_, cut) => term.slice(0, term.length - cut)) : [term])))];
  return bm25Score(query, index, texts, docLengths, { grams: false, terms })
    .map((score, at) => ({ score, at }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.at - a.at)
    .map(entry => texts[entry.at]);
}

// ---------------------------------------------------------------------------
// searchDocs(projectDir, query, {top, docs}): ranked [{doc, score, exact}]. A document whose
// ID the query names comes first (exact: true), in the order the query names them; the rest
// follow by BM25 score, equal scores in file path order. docs: an earlier scanDocs result.
// ---------------------------------------------------------------------------
function searchDocs(projectDir, query, { top = 5, docs = null } = {}) {
  const all = docs || scanDocs(projectDir);
  const exact = [];
  for (const id of idsIn(query)) {
    for (const doc of all) if (String(doc.id).toUpperCase() === id && !exact.includes(doc)) exact.push(doc);
  }
  const { index, docLengths } = buildIndex(all);
  const scores = bm25Score(query, index, all, docLengths);
  const ranked = scores
    .map((score, idx) => ({ doc: all[idx], score, exact: false }))
    .filter(x => x.score > 0 && !exact.includes(x.doc))
    // Equal scores: file path order, so ties never depend on folder scan order.
    .sort((a, b) => b.score - a.score || a.doc.filePath.localeCompare(b.doc.filePath));
  const results = [...exact.map(doc => ({ doc, score: scores[all.indexOf(doc)], exact: true })), ...ranked];
  return results.slice(0, Math.max(top, exact.length));
}

// ---------------------------------------------------------------------------
// formatResults: numbered list. When the folder's INDEX.md and the document header disagree
// on the status, both are shown with where each comes from.
// ---------------------------------------------------------------------------
function formatResults(results, projectDir) {
  if (results.length === 0) {
    return 'No matching documents found.';
  }

  return results.map((r, i) => {
    const doc = r.doc;
    const rel = normalizePath(path.relative(projectDir, doc.filePath));
    const status = doc.indexStatus && doc.status && doc.indexStatus !== doc.status.toLowerCase()
      ? `${doc.indexStatus} in INDEX.md, ${doc.status} in the document`
      : (doc.indexStatus || doc.status || 'unknown');
    const score = r.exact ? 'exact ID' : `score: ${r.score.toFixed(2)}`;
    return `${i + 1}. [${doc.id}] ${doc.title || '(no title)'} (${status}) — ${rel} (${score})`;
  }).join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function main(argv) {
  let query = '';
  let top = 5;
  let projectDir = process.cwd();

  for (const arg of argv) {
    if (arg.startsWith('--query=')) {
      query = arg.slice('--query='.length).replace(/^["']|["']$/g, '');
    } else if (arg.startsWith('--top=')) {
      const n = parseInt(arg.slice('--top='.length), 10);
      if (!isNaN(n) && n > 0) top = n;
    } else if (arg.startsWith('--project-dir=')) {
      projectDir = arg.slice('--project-dir='.length).replace(/^["']|["']$/g, '');
    }
  }

  projectDir = path.resolve(projectDir);
  const crabshellDir = path.join(projectDir, STORAGE_ROOT);

  try {
    if (!fs.existsSync(crabshellDir)) {
      console.log(`No ${STORAGE_ROOT}/ directory found under ${normalizePath(projectDir)}. Nothing to search.`);
      return;
    }

    if (!query) {
      console.log('Usage: search-docs.js --query=STRING [--top=N] [--project-dir=PATH]');
      return;
    }

    const docs = scanDocs(projectDir);

    if (docs.length === 0) {
      console.log(`No documents with frontmatter found in ${STORAGE_ROOT}/ directories.`);
      return;
    }

    const results = searchDocs(projectDir, query, { top, docs });
    console.log(`Search results for "${query}" (top ${top}):\n`);
    console.log(formatResults(results, projectDir));
  } catch (e) {
    // Fail-open: exit 0 on any error
    console.error('search-docs error:', e.message || e);
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
  PARTICLES,
  idsIn,
  tokenize,
  stemToken,
  queryTerms,
  queryStems,
  hangulBigrams,
  compactText,
  parseFrontmatter,
  documentBody,
  scanDocs,
  buildIndex,
  bm25Score,
  rankByWords,
  searchDocs,
  formatResults,
};
