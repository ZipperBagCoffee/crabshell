'use strict';

const { STORAGE_ROOT, TICKET_DIR } = require('../constants');

// Document types, one row per folder under STORAGE_ROOT. Each flag names a
// feature that covers the folder, so consumers derive their list from here:
//   workflow    D/P/T/I/H documents (doc watchdog, INDEX log guard, docs guard)
//   creatable   types Crabshell creates today (D/T/I/H/K; P/W are read/log-only)
//   linked      Obsidian link lint and frontmatter migration
//   tracked     listed as active work in compaction recovery context
//   regressing  its skill advances the regressing phase
// indexColumns is the INDEX.md header the shared document tool writes.
const DOC_TYPES = [
  { dir: 'discussion', prefix: 'D', title: 'Discussion', skill: 'discussing', workflow: true, creatable: true, linked: true, tracked: true, regressing: true, indexColumns: ['ID', 'Title', 'Status', 'Created', 'Related'] },
  { dir: 'plan', prefix: 'P', title: 'Plan', skill: 'planning', workflow: true, creatable: false, linked: true, tracked: true, regressing: true, indexColumns: ['ID', 'Plan', 'Status', 'Date', 'Related'] },
  { dir: 'ticket', prefix: 'T', title: 'Ticket', skill: 'ticketing', workflow: true, creatable: true, linked: true, tracked: true, regressing: true, indexColumns: ['ID', 'Ticket', 'Status', 'Date', 'Parent'] },
  { dir: 'investigation', prefix: 'I', title: 'Investigation', skill: 'investigating', workflow: true, creatable: true, linked: true, tracked: true, regressing: true, indexColumns: ['ID', 'Title', 'Status', 'Created', 'Related'] },
  { dir: 'hotfix', prefix: 'H', title: 'Hotfix', skill: 'hotfix', workflow: true, creatable: true, linked: true, indexColumns: ['ID', 'Title', 'Status', 'Date'] },
  { dir: 'worklog', prefix: 'W', title: 'Worklog', creatable: false, linked: true, indexColumns: ['ID', 'Task', 'Status', 'Date', 'Related'] },
  { dir: 'knowledge', prefix: 'K', title: 'Knowledge', creatable: true, indexColumns: ['ID', 'Title', 'Cat', 'Tags', 'Source'] },
];

// Ticket IDs are <parent>_T<NNN>. The parent is a discussion (D###, the current
// form: the discussion carries the plan) or a plan (P###, kept for existing
// documents). Regex sources, so every guard derives the same shape.
const TICKET_PARENT_SOURCE = '[DP]\\d{3}';
const TICKET_ID_SOURCE = TICKET_PARENT_SOURCE + '_T\\d{3}';

// Shared document status sets (single source of truth across workflow, compaction,
// log-guard, doc-watchdog and ticket-status checks).
const TERMINAL_STATUSES = new Set(['done', 'verified', 'concluded', 'abandoned', 'closed']);
const COMPLETION_STATUSES = new Set(['done', 'verified', 'concluded']);
const FINISHED_TICKET_STATUSES = new Set(['verified', 'abandoned']);
const ACTIVE_TICKET_STATUSES = new Set(['todo', 'in-progress']);

// Shared emergency diagnostic-reset keywords (inject-rules and core/turn-intent).
const EMERGENCY_KEYWORDS = ['아시발멈춰', 'BRAINMELT'];

// Regex source for "<STORAGE_ROOT>/(<dir>|...)" over the document types a
// filter keeps (DOC_TYPES above), so guards never retype the folder list.
function docDirsPattern(filter) {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `${escape(STORAGE_ROOT)}\\/(${DOC_TYPES.filter(filter).map(type => escape(type.dir)).join('|')})`;
}

// Regex source for a ticket document path "<STORAGE_ROOT>/ticket/<ticket id>"
// (TICKET_ID_SOURCE above: a discussion or plan parent).
function ticketDocPattern() {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `${escape(STORAGE_ROOT)}\\/${escape(TICKET_DIR)}\\/${TICKET_ID_SOURCE}`;
}

// The first document path in a text: { path, folder, before } with forward slashes, where path
// is "<STORAGE_ROOT>/<folder>/<name>.md" and before is the text ahead of it; or null. Any run
// of / or \ counts as one separator, as hosts, shells and JSON print paths (D215). filter: the
// DOC_TYPES rows to accept, every row by default.
function documentPathIn(text, filter = () => true) {
  return documentPathsIn(text, filter)[0] || null;
}

function documentPathsIn(text, filter = () => true) {
  const normalized = String(text == null ? '' : text).replace(/[\\/]+/g, '/');
  const pattern = new RegExp(`(?:^|(?<=[/\\s"'(=]))(${docDirsPattern(filter)}\\/[^\\s"<>|]+?\\.md)(?=$|[\\s"'<>|)])`, 'ig');
  return Array.from(normalized.matchAll(pattern), match => ({
    path: match[1], folder: match[2], before: normalized.slice(0, match.index),
  }));
}

const SKILLS_HINT = 'Next: open skills before editing: ';

// The CLI and agy's output-less snapshot must interpret the same argv.
function documentArgs(argv) {
  const args = { _: [] };
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq === -1) args[arg.slice(2)] = true;
      else args[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      args._.push(arg);
    }
  }
  if (args._[0] === 'investigating') args._[0] = 'investigation';
  return args;
}

// The parent ID (a discussion D### or a legacy plan P###) in a bare ID or a wikilink.
function parentIdFromLink(input) {
  const match = String(input || '').trim().match(new RegExp(`\\b${TICKET_PARENT_SOURCE}\\b`));
  return match ? match[0] : null;
}

// Recognize the command itself, not a search for its name or paths in stderr.
// Parse only candidate shell calls. agy also uses the arguments before execution.
function documentCommand(payload) {
  const { shellCommand, isToolFailure } = require('./tool-shape');
  const command = shellCommand(payload);
  if (!command || !/codex-docs\.js/i.test(command)) return null;
  const { parseShell, parsePowerShell } = require('./shell-writes');
  const parse = process.platform === 'win32' ? parsePowerShell : parseShell;
  for (const segment of parse(command).flat()) {
    const words = segment.words.filter(word => !word.redirect).map(word => word.text);
    if (words[0] === '&') words.shift();
    // shell-writes' describe() is internal. Only env and assignments apply here.
    while (words.length) {
      if (/^[A-Za-z_]\w*=/.test(words[0])) { words.shift(); continue; }
      if (!/(?:^|[\\/])env(?:\.exe)?$/i.test(words[0])) break;
      words.shift();
      while (words[0]?.startsWith('-')) {
        if (['-u', '--unset', '-C', '--chdir'].includes(words.shift())) words.shift();
      }
    }
    if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(words[0]) || !/(?:^|[\\/])codex-docs\.js$/i.test(words[1])) continue;
    const response = payload.tool_response;
    const output = typeof response === 'string' ? response : response?.stdout ?? response?.output ?? response?.result?.stdout ?? response?.result?.output ?? response?.result;
    const stdout = typeof output === 'string' ? output : '';
    const failed = isToolFailure(response) || isToolFailure(stdout);
    // Only a relative path occupying the whole line is CLI output.
    const documents = stdout.split(/\r?\n/).map(line => line.trim().replace(/[\\/]+/g, '/'))
      .filter(line => line.startsWith(STORAGE_ROOT + '/') && documentPathIn(line)?.path === line).join('\n');
    return { args: words.slice(2), failed, stdout: failed ? '' : documents };
  }
  return null;
}

module.exports = {
  DOC_TYPES,
  TICKET_ID_SOURCE,
  TERMINAL_STATUSES,
  COMPLETION_STATUSES,
  FINISHED_TICKET_STATUSES,
  ACTIVE_TICKET_STATUSES,
  EMERGENCY_KEYWORDS,
  docDirsPattern,
  documentPathIn,
  documentPathsIn,
  SKILLS_HINT,
  documentArgs,
  parentIdFromLink,
  documentCommand,
  ticketDocPattern,
};
