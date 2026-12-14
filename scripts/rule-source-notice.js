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
//       managed rules block (core/claude-md-rules MARKER_START..MARKER_END). Compared in
//       core/user-words squeeze form with markdown emphasis marks (EMPHASIS) removed on both
//       sides; a trailing note in parentheses that names a source file (SOURCE_NOTE_NAMES) is
//       a source note and is left out of the comparison (D193 Plan revision: a [Project] line
//       copies a sentence or clause of the rule, optionally followed by its source). A note
//       that names no source file is compared as part of the line, so a constraint of
//       Claude's own in parentheses is noticed. The discussing and investigating skills' line
//       for a project with no constraints (NONE_DECLARED) has no source to be in and is not
//       noticed.
// Added lines: the '+' lines of tool_response.structuredPatch; without a patch, the lines
// only in an Edit's new text, or a Write's content (a create, whose patch is empty). Blank
// lines do not count, so a write that only removes lines is silent. Paths compare with
// forward slashes, and case-insensitively on Windows.

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('./constants');
const { claudeConfigDir } = require('./core/claude-config-dir');
const { MARKER_END, MARKER_START } = require('./core/claude-md-rules');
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
const RULE_FILE_NAMES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'GEMINI.md', 'SKILL.md'];
// Rule folders: under a project's .claude folder, and under the configuration folder itself.
const CLAUDE_FOLDER = '.claude';
const RULE_SUBDIRS = ['rules', 'agents', 'commands'];
const RULE_DIRS = RULE_SUBDIRS.map(name => `${CLAUDE_FOLDER}/${name}`);
const RULE_EXTENSION = '.md';
// The project instruction files a [Project] line may come from (the discussing and
// investigating skills read the same two), and the description file's section.
const PROJECT_INSTRUCTION_FILES = ['CLAUDE.md', 'AGENTS.md'];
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
// D220: a line copied from Crabshell's managed rules block is in the file, but it is Crabshell's
// rule, not the project's; saying it is "not in the file" sent sessions looking for a typo.
const MANAGED_NOTICE = file => `[CRABSHELL] The new [Project] line in ${file} comes from Crabshell's managed rules block (between "${MARKER_START}" and "${MARKER_END}"), which every session already loads; it is not a project constraint. Leave it out, or put the project's own rule there.`;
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

// The places a [Project] line may come from, in comparison form.
// The managed rules block of each project instruction file, in comparison form.
function managedSources(projectRoot) {
  const sources = [];
  for (const name of PROJECT_INSTRUCTION_FILES) {
    const text = readText(path.join(projectRoot, name));
    const start = text.indexOf(MARKER_START);
    const end = start === -1 ? -1 : text.indexOf(MARKER_END, start);
    if (end !== -1) sources.push(text.slice(start, end));
  }
  return sources.map(plain).filter(Boolean);
}

function projectSources(projectRoot) {
  const sources = [readSection(readText(readableProjectMemoryPath(projectRoot)), CONSTRAINTS_SECTION)];
  for (const name of PROJECT_INSTRUCTION_FILES) {
    const text = readText(path.join(projectRoot, name));
    const start = text.indexOf(MARKER_START);
    const end = start === -1 ? -1 : text.indexOf(MARKER_END, start);
    sources.push(end === -1 ? text : text.slice(0, start) + text.slice(end + MARKER_END.length));
  }
  return sources.map(plain).filter(Boolean);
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

// The added [Project] lines whose words are in none of the sources.
function unsourcedProjectLines(lines, projectRoot) {
  const bodies = [];
  for (const line of lines) {
    const start = LINE_START.exec(line)[0].length;
    if (!line.startsWith(PROJECT_TAG, start)) continue;
    const body = line.slice(start + PROJECT_TAG.length);
    if (WORDY.test(body) && bare(body) !== bare(NONE_DECLARED)) bodies.push(body);
  }
  if (!bodies.length) return [];
  const sources = projectSources(projectRoot);
  const noteNames = sourceNoteNames(projectRoot);
  return bodies.filter(body => !lineForms(body, noteNames).some(form => sources.some(source => source.includes(form))));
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
        notice = RULE_NOTICE(displayPath(file, projectDir));
      } else {
        const projectRoot = path.dirname(kind.storageRoot);
        const unsourced = unsourcedProjectLines(lines, projectRoot);
        if (unsourced.length) {
          const managed = managedSources(projectRoot);
          const noteNames = sourceNoteNames(projectRoot);
          const fromManaged = body => lineForms(body, noteNames).some(form => managed.some(source => source.includes(form)));
          notice = unsourced.every(fromManaged) ? MANAGED_NOTICE(displayPath(file, projectDir)) : PROJECT_NOTICE(displayPath(file, projectDir), projectFileLabel(projectRoot));
        }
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
