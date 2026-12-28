'use strict';

// D246: a command that hands work to another agent carries the originals the work rests on: the
// user's messages and, when the brief or the command names a ticket (D001_T001), that ticket's
// criteria and the skill lines of its plan. A brief written from memory drops steps of both. Before
// the command runs (PreToolUse, every host) they are put at the top of the brief file it sends,
// under its heading (Orca takes a brief's first line as the task's title); with no file to put them in, the coordinator is told where they are, once per new user message.
//
// Handing work on:
//   orca orchestration worker-start | task-create   with --spec-file or --spec;
//   orca orchestration send   to a dispatch, or of type dispatch or handoff, with --body-file or --body;
//   codex exec                reading its prompt from a file (< file, or cat / Get-Content file |). A prompt written in the
//                             command (a web search, a question) is left alone, and so is agy --print.
// Not touched: a file git tracks and a Crabshell document (they are records, not briefs), and a
// request sent again by its ID (--retry-request: Orca needs the same text). A brief written by the
// same command that sends it is not there yet when this runs: the coordinator is told.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { STORAGE_ROOT } = require('../constants');
const { findDocument, readSection } = require('./doc-lookup');
const { canonicalPath, hasUnresolvedVariables } = require('./path-policy');
const { fieldEntries, planSkills } = require('./plan-entry');
const { readSessionState, writeSessionState } = require('./session-state');
const { commandText, shellCommand } = require('./tool-shape');
const { sessionId } = require('./turn-id');
// ./user-messages and ./subagent-context load only for a command that hands work on: this runs
// before every shell call.

const BEGIN = '<!-- crabshell: user messages begin -->';
const END = '<!-- crabshell: user messages end -->';
const NOTICE_STATE = 'handoff-notice';
const GIT_TIMEOUT_MS = 5000;

const VALUE = '("[^"]*"|\'[^\']*\'|[^\\s;&|<>]+)';
const WORD = new RegExp(VALUE, 'g');
const ORCHESTRATION = /\borchestration[ \t]+(worker-start|task-create|send)\b/;
const RETRY = /\s--retry-request\b/;
const SEND_WORK = /\s--(?:to[=\s]+["']?dispatch:|type[=\s]+["']?(?:dispatch|handoff)\b)/;
const BRIEF_FILE = new RegExp(`\\s--(?:spec|body)-file(?:=|\\s+)${VALUE}`, 'g');
const BRIEF_TEXT = /\s--(?:spec|body)(?:=|\s)/;
const CODEX_EXEC = /\bcodex(?:\.\w+)?["']?(?:[ \t]+[^\s;&|]+)*?[ \t]+exec\b/;
const STDIN_FILE = new RegExp(`(?:^|[^<])<(?![<(&])\\s*${VALUE}`, 'g');
const PIPED_FILE = /\b(?:Get-Content|gc|cat|type)\b([^|;&]*)\|/gi;

const TICKET_ID = /\bD\d{3,}_T\d{3,}\b/g;
const SOURCES = `## The ticket and skills this brief stands for
Copied from the ticket and its plan, not written for this brief. Before you start, open the ticket and the skills your part uses, and do your part the way they say. A step of your part that the brief leaves out still counts. Name in your report anything they ask for that the brief gives to nobody.`;

const unquote = value => value.replace(/^(["'])([\s\S]*)\1$/, '$2');
const valuesOf = (pattern, command) => [...command.matchAll(pattern)].map(match => unquote(match[1]));

// { files: [as written], orca } for a command that hands work on, else null.
function handoff(command) {
  const run = commandText(command); // quoted text is data: a grep for these words runs nothing
  const orca = ORCHESTRATION.exec(run);
  if (orca) {
    if (RETRY.test(run) || (orca[1] === 'send' && !SEND_WORK.test(command))) return null;
    const files = valuesOf(BRIEF_FILE, command);
    return files.length || BRIEF_TEXT.test(command) ? { files, orca: true } : null;
  }
  if (!CODEX_EXEC.test(run)) return null;
  const piped = [...command.matchAll(PIPED_FILE)].flatMap(match => valuesOf(WORD, match[1]).filter(word => !word.startsWith('-')));
  const files = [...valuesOf(STDIN_FILE, command), ...piped];
  return files.length ? { files, orca: false } : null;
}

function resolveFile(value, cwd) {
  if (hasUnresolvedVariables(value)) return null;
  const file = path.resolve(cwd, canonicalPath(value.replace(/^~(?=[\\/])/, () => os.homedir())));
  try { return fs.statSync(file).isFile() ? file : null; } catch { return null; }
}

function isRecord(file) {
  if (file.replace(/\\/g, '/').split('/').includes(STORAGE_ROOT)) return true;
  const git = spawnSync('git', ['-C', path.dirname(file), 'ls-files', '--error-unmatch', '--', path.basename(file)],
    { timeout: GIT_TIMEOUT_MS, stdio: 'ignore', windowsHide: true });
  return git.status === 0;
}

// Where the originals go in a brief: under its opening heading, or at its very top.
const TOP = /^(?:[ \t]*\r?\n)*(?:#[^\n]*\n(?:[ \t]*\r?\n)*)?/;

const plain = text => text.replace(/\r\n/g, '\n');
const withoutBlock = text => {
  const from = text.indexOf(BEGIN);
  const to = text.indexOf(END, from);
  return from < 0 || to < 0 ? text : text.slice(0, from) + text.slice(to + END.length).replace(/^(?:\r?\n)+/, '');
};

const forward = file => file.replace(/\\/g, '/');

// The tickets named in text that this project has: [{ id, file, criteria, skills }], as written there.
function namedTickets(projectDir, text) {
  const root = path.join(projectDir, STORAGE_ROOT);
  const read = file => { try { return file ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; } };
  return [...new Set(text.match(TICKET_ID) || [])].map(id => {
    const file = findDocument(root, 'ticket', id);
    const plan = read(findDocument(root, 'discussion', id.split('_')[0]));
    return file && { id, file: forward(file), criteria: plain(readSection(read(file), 'Acceptance Criteria')), skills: planSkills(plan).length ? fieldEntries(plan, 'Skills', { skills: true }) : [] };
  }).filter(Boolean);
}

// What of those tickets the brief does not already hold, as text; '' when it holds everything.
function sourcesText(tickets, held) {
  const parts = tickets.filter(item => !held.includes(item.file) || !held.includes(item.criteria)).map(item => `Ticket ${item.id}: ${item.file}\n${item.criteria}`.trim());
  const skills = [...new Set(tickets.flatMap(item => item.skills))].filter(line => !held.includes(line));
  if (skills.length) parts.push(`Skills in the plan:\n${skills.map(line => `- ${line}`).join('\n')}`);
  return parts.length ? [SOURCES, ...parts].join('\n\n') : '';
}

// Puts the originals the brief does not already hold at its top. Returns what it now holds from
// here, in words, or null (the brief had them all, or it was sent before and nothing is new).
function attach(file, { data, full, projectDir, command }) {
  const { MAX_CONTEXT_CHARS } = require('./subagent-context');
  const { renderMessages } = require('./user-messages');
  const text = fs.readFileSync(file, 'utf8');
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const brief = withoutBlock(text.slice(bom.length));
  const held = plain(brief);
  const missing = data.messages.filter(item => !held.includes(plain(item.text).trim()));
  const tickets = namedTickets(projectDir, `${brief}\n${command}`);
  const sources = sourcesText(tickets, held);
  if (!missing.length && !sources) return null;
  const messages = renderMessages({ own: data.own, messages: missing }, { room: MAX_CONTEXT_CHARS - sources.length, file: full, always: true });
  const at = TOP.exec(brief)[0].length;
  const next = `${bom}${brief.slice(0, at)}${BEGIN}\n${[messages, sources].filter(Boolean).join('\n\n')}\n${END}\n\n${brief.slice(at)}`;
  if (next === text) return null;
  fs.writeFileSync(file, next);
  return [
    missing.length && `${missing.length} original message${missing.length === 1 ? '' : 's'} of ${data.own ? 'the user' : 'this session'}`,
    sources && `the criteria and skills of ${tickets.map(item => item.id).join(', ')}`,
  ].filter(Boolean).join(' and ');
}

// The coordinator is told where the originals are, once per new user message.
function pointer(projectDir, payload, data, full, command) {
  const last = data.messages[data.messages.length - 1];
  const written = forward(command);
  if (!full || written.includes(full) || plain(command).includes(plain(last.text).trim())) return null;
  const session = sessionId(payload);
  const key = `${last.n} ${last.at}`;
  const saved = readSessionState(projectDir, session, NOTICE_STATE, null);
  if (saved && saved.key === key) return null;
  writeSessionState(projectDir, session, NOTICE_STATE, { key });
  const tickets = namedTickets(projectDir, command).filter(item => !written.includes(item.file));
  return [
    `[CRABSHELL] This command hands work on without the user's own messages. They are in ${full}, word for word. Give the worker that path, or put the messages about this work first in the brief, above your own reading of them.`,
    tickets.length && `Give it the ticket too, as its path: ${tickets.map(item => item.file).join(', ')}.`,
    'Crabshell adds them itself to a --spec-file or --body-file that git does not track.',
  ].filter(Boolean).join(' ');
}

// PreToolUse check: { context } or null.
function handoffBrief(payload, projectDir) {
  const command = shellCommand(payload);
  const work = command && handoff(command);
  if (!work) return null;
  const { userMessages, writeMessagesFile } = require('./user-messages');
  const data = userMessages(projectDir, payload);
  const full = writeMessagesFile(projectDir, payload, data);
  const files = work.files.map(value => resolveFile(value, payload.cwd || projectDir));
  const briefs = files.filter(file => file && !isRecord(file));
  const notices = briefs.map(file => ({ file, added: attach(file, { data, full, projectDir, command }) })).filter(item => item.added)
    .map(({ file, added }) => `[CRABSHELL] Put ${added} at the top of ${forward(file)}, which this command sends.`);
  if (work.orca && data.messages.length && (!files.length || briefs.length < files.length)) notices.push(pointer(projectDir, payload, data, full, command));
  const context = notices.filter(Boolean).join('\n');
  return context ? { context } : null;
}

module.exports = { BEGIN, END, handoff, handoffBrief };
