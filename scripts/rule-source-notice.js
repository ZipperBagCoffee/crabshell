'use strict';

// D193 IA-4: a later session reads rule files as rules, and a document's
// [Project] lines as the project's constraints. After a write adds lines to one of them, the
// model is told once per file and prompt where such a line must come from. A notice; it
// never blocks (those files have no "the user's words" format to check against).
//   (a) a rule file: a file named in RULE_FILE_NAMES; a .md file under a project's
//       .claude/rules|agents|commands or under the configuration folder's rules|agents|
//       commands; the project description file (.crabshell/project.md or its earlier place
//       .crabshell/memory/project.md, core/project-memory, read without moving it);
//   (b) a document (core/doc-types folders, documentPath below) whose added
//       [Project] line is not, word for word, in its sources: the ## Constraints section of
//       the project description file, or the project instruction files outside Crabshell's
//       rules (core/claude-md-rules findManagedBlocks and findOlderCopies). Compared in
//       core/user-words squeeze form with markdown emphasis marks (EMPHASIS) removed on both
//       sides; a trailing note in parentheses that names a source file (SOURCE_NOTE_NAMES) is
//       a source note and is left out of the comparison (D193 Plan revision: a [Project] line
//       copies a sentence or clause of the rule, optionally followed by its source). A note
//       that names no source file is compared as part of the line, so a constraint of
//       Claude's own in parentheses is noticed. The discussing and investigating skills' line
//       for a project with no constraints (NONE_DECLARED) has no source to be in and is not
//       noticed.
// D252: a skill file (SKILL_FILE) created without a MUST_DO list gets one more sentence
// pointing to the making-skills skill. A change to an existing skill file gets none: adding the
// list there is work nobody asked for.
// Added lines: the '+' lines of tool_response.structuredPatch; without a patch, the lines
// only in an Edit's new text, or a Write's content (a create, whose patch is empty). Blank
// lines do not count, so a write that only removes lines is silent. Paths compare with
// forward slashes, and case-insensitively on Windows.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('./constants');
const { claudeConfigDir } = require('./core/claude-config-dir');
const { CONVERTED_HEADING, LEGACY_MARKER_START, MARKER_START, findManagedBlocks, findOlderCopies } = require('./core/claude-md-rules');
const { HOST_INSTRUCTION_FILES } = require('./core/rules-text');
const { readSection } = require('./core/doc-lookup');
const { projectMemoryLocations, readableProjectMemoryPath } = require('./core/project-memory');
const { saveShownKeys, shownKeys } = require('./core/once-notice');
const { fileWrites } = require('./core/tool-shape');
const { sessionId, turnId } = require('./core/turn-id');
const { documentPathIn } = require('./core/doc-types');

// The document a path is in: { storageRoot, folder } (forward slashes), or null. The path must
// end at the document (core/doc-types documentPathIn, D215).
function documentPath(filePath) {
  const found = documentPathIn(filePath);
  if (!found || found.before + found.path !== String(filePath).replace(/[\\/]+/g, '/')) return null;
  return { storageRoot: found.before + STORAGE_ROOT, folder: found.folder };
}
const { squeeze } = require('./core/user-words');

// Instruction, skill and rule files the hosts load as rules.
const SKILL_FILE = 'SKILL.md';
const RULE_FILE_NAMES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'GEMINI.md', SKILL_FILE];
// The list of steps that must not be skipped (the making-skills skill): its heading, and a list
// line before the next heading. An example inside a code block is no list.
const CODE_BLOCK = /^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1/gm;
const MUST_DO = /^ {0,3}##[ \t]+Must Do[ \t]*\n(?:(?! {0,3}#{1,2}[ \t]).*\n)*?[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/m;
// Rule folders: under a project's .claude folder, and under the configuration folder itself.
const CLAUDE_FOLDER = '.claude';
const RULE_SUBDIRS = ['rules', 'agents', 'commands'];
const RULE_DIRS = RULE_SUBDIRS.map(name => `${CLAUDE_FOLDER}/${name}`);
const RULE_EXTENSION = '.md';
// The project instruction files a [Project] line may come from (the discussing and
// investigating skills read the same ones), and the description file's section.
const PROJECT_INSTRUCTION_FILES = [...new Set(Object.values(HOST_INSTRUCTION_FILES).flat())];
const CONSTRAINTS_SECTION = 'Constraints';
const PROJECT_TAG = '[Project]';
// Markdown emphasis marks a copied rule may keep or drop: bold or italic asterisks, backticks.
const EMPHASIS = /[*`]/g;
// A trailing note in parentheses at the end of a line, without nested parentheses.
const TRAILING_NOTE = /\s*\(([^()]*)\)\s*$/u;
// What the discussing and investigating skills' template writes when a project declares no
// constraint ("- [Project] none declared"); compared without punctuation and case.
const NONE_DECLARED = 'none declared';
const bare = text => squeeze(text).replace(/\p{P}/gu, '').toLowerCase();
const STATE_NAME = 'rule-source-notice';

const LINE_START = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/;
const WORDY = /[\p{L}\p{N}]/u;

const forward = value => String(value).replace(/\\/g, '/').replace(/\/+$/, '');
const comparable = value => (process.platform === 'win32' ? forward(value).toLowerCase() : forward(value));
const linesOf = text => String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
const readText = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

const RULE_NOTICE = file => `[CRABSHELL] ${file} is read by later sessions as rules. Each rule you added there must come from the user's words or a decision they confirmed; a standard of your own is written as yours ("Claude's judgment, not the user's") or left out.`;
const MUST_DO_NOTICE = ' This new skill has no "## Must Do" list. Unless it is only looked up or the user gave its exact text, open the crabshell:making-skills skill and add the steps that must not be skipped, each saying what to count, measure, run or open, what to hold it against, and what it leaves.';
// D220: a line copied from Crabshell's managed rules block is in the file, but it is Crabshell's
// rule, not the project's; saying it is "not in the file" sent sessions looking for a typo.
const MANAGED_NOTICE = file => `[CRABSHELL] The new [Project] line in ${file} comes from Crabshell's managed rules block (headed "${MARKER_START}", "${CONVERTED_HEADING}" or, up to v21.241.0, "${LEGACY_MARKER_START}"), which every session already loads; it is not a project constraint. Leave it out, or put the project's own rule there.`;
// D238: an edited older copy of the rules mixes Crabshell's lines with the user's.
const OLDER_COPY_NOTICE = file => `[CRABSHELL] The new [Project] line in ${file} is only in an older copy of Crabshell's rules in the project instruction file. Leave it out if it is Crabshell's own rule; keep it if the user wrote it for this project.`;
const PROJECT_NOTICE = (file, projectFile) => `[CRABSHELL] The new [Project] line in ${file} is not word for word in ${projectFile} or the project instruction file. A [Project] line copies the rule's own words (a whole sentence or a clause of it, optionally followed by its source in parentheses); a reworded, summarized or translated rule, or a constraint of your own, goes on an [Inferred] line.`;

// The lines a write added (blank lines left out).
function addedLines(payload, write) {
  const response = payload.tool_response && typeof payload.tool_response === 'object' ? payload.tool_response : null;
  const patch = response && Array.isArray(response.structuredPatch) ? response.structuredPatch : null;
  let added;
  if (patch && (patch.length || response.type !== 'create')) {
    added = patch.flatMap(hunk => (hunk && Array.isArray(hunk.lines) ? hunk.lines : []))
      .filter(line => typeof line === 'string' && line.startsWith('+')).map(line => line.slice(1));
  } else if (write.kind === 'edit') {
    const old = new Set(linesOf(write.oldString));
    added = linesOf(write.newString).filter(line => !old.has(line));
  } else if (typeof write.content === 'string') {
    added = linesOf(write.content);
  } else {
    added = [];
  }
  return added.filter(line => line.trim());
}

// What kind of file a path is: 'rule', 'document' (with its storage root), or null.
function fileKind(file, projectDir, env) {
  const target = comparable(file);
  const config = comparable(claudeConfigDir(env));
  const name = target.split('/').pop();
  if (RULE_FILE_NAMES.some(rule => comparable(rule) === name)) return { kind: 'rule' };
  if (target.endsWith(comparable(RULE_EXTENSION))) {
    const inProject = RULE_DIRS.some(dir => `/${target}`.includes(`/${comparable(dir)}/`));
    const inConfig = RULE_SUBDIRS.some(dir => target.startsWith(`${config}/${comparable(dir)}/`));
    if (inProject || inConfig) return { kind: 'rule' };
  }
  const { canonical, legacy } = projectMemoryLocations(projectDir);
  if ([canonical, legacy].some(file => target === comparable(file)) || target.endsWith(`/${comparable(projectFileLabel(projectDir))}`)) return { kind: 'rule' };
  const doc = documentPath(file);
  return doc ? { kind: 'document', storageRoot: doc.storageRoot } : null;
}

// The project description file relative to its project (".crabshell/project.md").
function projectFileLabel(projectDir) {
  return forward(path.relative(projectDir, projectMemoryLocations(projectDir).canonical));
}

// Where a [Project] line may be found, in comparison form: project (the description file's
// constraints and the instruction files outside Crabshell's rules), managed (the managed blocks)
// and older (edited older copies of the rules, up to the next section).
function lineSources(projectRoot) {
  const sources = { project: [readSection(readText(readableProjectMemoryPath(projectRoot)), CONSTRAINTS_SECTION)], managed: [], older: [] };
  for (const name of PROJECT_INSTRUCTION_FILES) {
    const text = readText(path.join(projectRoot, name));
    const blocks = findManagedBlocks(text);
    const copies = findOlderCopies(text, blocks);
    for (const block of blocks) sources.managed.push(text.slice(block.startIdx, block.endIdx));
    for (const copy of copies) sources.older.push(text.slice(copy.startIdx, copy.endIdx));
    let from = 0;
    for (const { startIdx, end } of [...blocks.map(b => ({ startIdx: b.startIdx, end: b.nextIdx })), ...copies.map(c => ({ startIdx: c.startIdx, end: c.endIdx }))].sort((a, b) => a.startIdx - b.startIdx)) {
      sources.project.push(text.slice(from, startIdx));
      from = end;
    }
    sources.project.push(text.slice(from));
  }
  return Object.fromEntries(Object.entries(sources).map(([kind, texts]) => [kind, texts.map(plain).filter(Boolean)]));
}

// The comparison form of a [Project] line or a source: squeeze form, emphasis marks removed.
function plain(text) {
  return squeeze(text).replace(EMPHASIS, '');
}

// The names a source note may carry: the project description file's name and the project
// instruction files (compared without case).
function sourceNoteNames(projectRoot) {
  return [path.basename(projectMemoryLocations(projectRoot).canonical), ...PROJECT_INSTRUCTION_FILES].map(name => name.toLowerCase());
}

// The forms of a [Project] line body to look up: the whole body, and the body without a
// trailing note that names a source file.
function lineForms(body, noteNames) {
  const forms = [plain(body)];
  const note = TRAILING_NOTE.exec(body);
  if (note && noteNames.some(name => note[1].toLowerCase().includes(name))) forms.push(plain(body.slice(0, note.index)));
  return forms.filter(form => WORDY.test(form));
}

// What to say about the added [Project] lines, or null when each is in a project source. The
// Crabshell notices need every unsourced line to come from its rules.
function projectLineNotice(lines, projectRoot, shownPath) {
  const bodies = [];
  for (const line of lines) {
    const start = LINE_START.exec(line)[0].length;
    if (!line.startsWith(PROJECT_TAG, start)) continue;
    const body = line.slice(start + PROJECT_TAG.length);
    if (WORDY.test(body) && bare(body) !== bare(NONE_DECLARED)) bodies.push(body);
  }
  if (!bodies.length) return null;
  const sources = lineSources(projectRoot);
  const noteNames = sourceNoteNames(projectRoot);
  const isIn = (body, texts) => lineForms(body, noteNames).some(form => texts.some(source => source.includes(form)));
  const unsourced = bodies.filter(body => !isIn(body, sources.project));
  if (!unsourced.length) return null;
  if (unsourced.every(body => isIn(body, sources.managed))) return MANAGED_NOTICE(shownPath);
  if (unsourced.every(body => isIn(body, [...sources.managed, ...sources.older]))) return OLDER_COPY_NOTICE(shownPath);
  return PROJECT_NOTICE(shownPath, projectFileLabel(projectRoot));
}

// True for a skill file this write created without a Must Do list.
function lacksMustDo(file, payload, write) {
  if (comparable(path.basename(file)) !== comparable(SKILL_FILE)) return false;
  const response = payload.tool_response;
  return Boolean(response) && response.type === 'create' && typeof write.content === 'string'
    && !MUST_DO.test(linesOf(write.content).join('\n').replace(CODE_BLOCK, ''));
}

function displayPath(file, projectDir) {
  const relative = path.relative(projectDir, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? forward(relative) : forward(file);
}

// payload: a PostToolUse payload. options.env: where the configuration folder is read.
// Returns the notice text, or null. Never throws. The files noticed are kept per session and
// prompt (core/turn-id) in session state; with no session id nothing is kept, so every
// adding write is noticed; with no prompt id the session's notices count as one prompt.
function ruleSourceNotice(payload, projectDir, options = {}) {
  try {
    if (!payload || typeof payload !== 'object' || payload.agent_id) return null;
    const env = options.env || process.env;
    const base = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : projectDir;
    const session = sessionId(payload);
    const prompt = turnId(payload);
    let noticed = null; // the files noticed in this prompt, read once a write is a candidate
    const notices = [];
    for (const write of fileWrites(payload)) {
      const file = path.resolve(base || '.', write.path);
      const kind = fileKind(file, projectDir, env);
      if (!kind) continue;
      const lines = addedLines(payload, write);
      if (!lines.length) continue;
      if (!noticed) noticed = shownKeys(projectDir, session, STATE_NAME, prompt);
      const key = comparable(file);
      if (noticed.has(key)) continue;
      let notice = null;
      if (kind.kind === 'rule') {
        notice = RULE_NOTICE(displayPath(file, projectDir)) + (lacksMustDo(file, payload, write) ? MUST_DO_NOTICE : '');
      } else {
        notice = projectLineNotice(lines, path.dirname(kind.storageRoot), displayPath(file, projectDir));
      }
      if (!notice) continue;
      notices.push(notice);
      noticed.add(key);
    }
    if (!notices.length) return null;
    saveShownKeys(projectDir, session, STATE_NAME, prompt, noticed); // unsaved: the next write of the file in this prompt is noticed again
    return notices.join('\n');
  } catch {
    return null;
  }
}

module.exports = {
  NONE_DECLARED,
  PROJECT_INSTRUCTION_FILES,
  MANAGED_NOTICE,
  MUST_DO_NOTICE,
  OLDER_COPY_NOTICE,
  PROJECT_NOTICE,
  RULE_DIRS,
  RULE_FILE_NAMES,
  RULE_NOTICE,
  RULE_SUBDIRS,
  STATE_NAME,
  addedLines,
  fileKind,
  ruleSourceNotice,
};
