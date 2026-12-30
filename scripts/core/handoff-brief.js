'use strict';

// D246: a command that hands work to another agent carries the originals the work rests on: the
// user's messages and, when the brief or the command names a ticket (D001_T001), that ticket's
// criteria and the skill lines of its plan. A brief written from memory drops steps of both. Before
// the command runs (PreToolUse, every host) they are put in the brief file it sends; with no file to
// put them in, the coordinator is told where they are, once per new user message.
//
// The brief then reads (D250): its heading (Orca takes a brief's first line as the task's title);
// the user's messages since this session last handed work on, those the brief names, and the
// ticket's criteria; the coordinator's own text; an appendix with every other message. A coordinator
// that is told "you made this the wrong way" tends to write a list of faults to fix in the same
// file, so the worker first settles what those new messages say.
//
// Handing work on:
//   orca orchestration worker-start | task-create   with --spec-file or --spec;
//   orca orchestration send   to a dispatch, or of type dispatch or handoff, with --body-file or --body;
//   codex exec                reading its prompt from a file (< file, or cat / Get-Content file |). A prompt written in the
//                             command (a web search, a question) is left alone, and so is agy --print;
//   any command that names a brief that starts work over (START_OVER_FILE holding START_OVER),
//                             whatever starts the worker: agy --print and claude -p read it by its path.
// Not touched: a file git tracks and a Crabshell document (they are records, not briefs), and a
// request sent again by its ID (--retry-request: Orca needs the same text). A brief written by the
// same command that sends it is not there yet when this runs: the coordinator is told.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { STORAGE_ROOT } = require('../constants');
const { findDocument, readSection } = require('./doc-lookup');
const { canonicalPath, hasUnresolvedVariables } = require('./path-policy');
const { fieldEntries, planSkills, skillKey } = require('./plan-entry');
const { readSessionState, writeSessionState } = require('./session-state');
const { commandText, shellCommand } = require('./tool-shape');
const { sessionId } = require('./turn-id');
// ./user-messages loads only for a command that hands work on: this runs before every shell call.

const BEGIN = '<!-- crabshell: user messages begin -->';
const END = '<!-- crabshell: user messages end -->';
// A brief that starts work over in a new folder (scripts/start-over.js writes it): the file's name,
// and the line under its heading. The old workspace's ticket and records are never named in it.
const START_OVER_FILE = 'BRIEF.md';
const START_OVER = '<!-- crabshell: start over -->';
const APPENDIX_BEGIN = '<!-- crabshell: other user messages begin -->';
const APPENDIX_END = '<!-- crabshell: other user messages end -->';
const NOTICE_STATE = 'handoff-notice';
const HANDED_STATE = 'handed-on';
const GIT_TIMEOUT_MS = 5000;
// Orca v1.4.326 refuses a request over this size ("message of N bytes is over the 1 MB limit"), and
// a brief travels inside one as JSON text. The room is for the rest of the request, which comes from
// the command line: Windows holds that to 32,767 characters.
const ORCA_REQUEST_BYTES = 1048576;
const REQUEST_ROOM_BYTES = 32 * 1024;
const BRIEF_MAX_BYTES = ORCA_REQUEST_BYTES - REQUEST_ROOM_BYTES;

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
const START_OVER_RUN = /\bstart-over\.js\b/;
const NAMES_START_OVER = new RegExp(`(?:^|[\\\\/])${START_OVER_FILE.replace('.', '\\.')}$`);
// A Windows path up to that name, also one with spaces inside a longer text ("Read C:/a b/BRIEF.md").
const DRIVE_PATH = new RegExp(`[A-Za-z]:[\\\\/](?:(?![A-Za-z]:[\\\\/])[^"'\\n])*?${START_OVER_FILE.replace('.', '\\.')}(?![\\w-]|\\.\\w)`, 'g');
// A host called with something to do: as the command itself, or after a wrapper with the words that
// hand it work (timeout 600 claude -p). A search for its name, or a folder of that name, starts nothing.
const HOST = '(?:codex|orca|agy|claude)(?:\\.\\w+)?["\']?[ \\t]+';
const RUNS_HOST = new RegExp(`(?:^|[;&|(\\n])[ \\t]*(?:\\w+=\\S+[ \\t]+)*(?:"[^"\\n]*[\\\\/]|'[^'\\n]*[\\\\/]|[^\\s"';&|]*[\\\\/]|["']?)${HOST}["'\\w-]`, 'i');
const HANDS_TO_HOST = new RegExp(`(?:^|[\\s"'\\\\/])${HOST}(?:[^;&|\\n]*[ \\t])?(?:exec|-p|--print|--prompt|orchestration|terminal)(?![\\w-])`, 'i');

const TICKET_ID = /\bD\d{3,}_T\d{3,}\b/g;
const SOURCES = `## The ticket and skills this brief stands for
Copied from the ticket and its plan, not written for this brief. Before you start, open the ticket and the skills your part uses, and do your part the way they say. A step of your part that the brief leaves out still counts. Name in your report anything they ask for that the brief gives to nobody.`;
const CRITERIA = '## What the result is checked against\nThe criteria in force, word for word. Paths in them belong to the workspace the work came from.';

const unquote = value => value.replace(/^(["'])([\s\S]*)\1$/, '$2');
const valuesOf = (pattern, command) => [...command.matchAll(pattern)].map(match => unquote(match[1]));

// { files: [as written], orca, send } for a command that hands work on, else null. send: to a worker
// that already runs.
function handoff(command) {
  const run = commandText(command); // quoted text is data: a grep for these words runs nothing
  const orca = ORCHESTRATION.exec(run);
  if (orca) {
    if (RETRY.test(run) || (orca[1] === 'send' && !SEND_WORK.test(command))) return null;
    const files = valuesOf(BRIEF_FILE, command);
    return files.length || BRIEF_TEXT.test(command) ? { files, orca: true, send: orca[1] === 'send' } : null;
  }
  if (!CODEX_EXEC.test(run)) return null;
  const piped = [...command.matchAll(PIPED_FILE)].flatMap(match => valuesOf(WORD, match[1]).filter(word => !word.startsWith('-')));
  const files = [...valuesOf(STDIN_FILE, command), ...piped];
  return files.length ? { files, orca: false, send: false } : null;
}

// The absolute path of what a command names, when it is there: a file, or a folder.
function resolveNamed(value, cwd, isKind) {
  if (!value || hasUnresolvedVariables(value)) return null;
  const file = path.resolve(cwd, canonicalPath(value.replace(/^~(?=[\\/])/, () => os.homedir())));
  try { return isKind(fs.statSync(file)) ? file : null; } catch { return null; }
}
const resolveFile = (value, cwd) => resolveNamed(value, cwd, stat => stat.isFile());

// The briefs that start work over which a command names, by whatever path: absolute, from the
// working folder, or from a folder the command names (cd X, codex -C X, --worktree path:X).
function startOverBriefs(command, cwd) {
  const words = [...new Set([...valuesOf(WORD, command), ...command.split(/[\s"'`=;&|<>()]+/).map(word => word.replace(/[.,:]+$/, ''))])];
  const names = [...words.filter(word => NAMES_START_OVER.test(word)), ...[...command.matchAll(DRIVE_PATH)].map(match => match[0])];
  const folders = names.every(name => path.isAbsolute(canonicalPath(name))) ? []
    : words.map(word => resolveNamed(word.replace(/^(?:--?[\w-]+=)?(?:path:)?/, ''), cwd, stat => stat.isDirectory())).filter(Boolean);
  const files = names.flatMap(name => [cwd, ...folders].map(folder => resolveFile(name, folder)));
  return [...new Set(files)].filter(file => file && startsOver(fs.readFileSync(file, 'utf8')));
}

function isRecord(file) {
  if (file.replace(/\\/g, '/').split('/').includes(STORAGE_ROOT)) return true;
  const git = spawnSync('git', ['-C', path.dirname(file), 'ls-files', '--error-unmatch', '--', path.basename(file)],
    { timeout: GIT_TIMEOUT_MS, stdio: 'ignore', windowsHide: true });
  return git.status === 0;
}

// Where the originals go in a brief: under its opening heading (and the line that says it starts
// work over), or at its very top.
const TOP = new RegExp(`^\\uFEFF?(?:[ \\t]*\\r?\\n)*(?:#[^\\n]*\\n(?:[ \\t]*\\r?\\n)*)?(?:${START_OVER}[ \\t]*(?:\\r?\\n|$)(?:[ \\t]*\\r?\\n)*)?`);
const startsOver = text => TOP.exec(text)[0].includes(START_OVER);

const plain = text => text.replace(/\r\n/g, '\n');
// A block says which session wrote it and how long it is. Another session's block (a brief handed on
// further) holds words this session does not have, so it stays where it is, as part of the brief;
// and a message that quotes such a block does not end this one early.
const writerOf = payload => crypto.createHash('sha1').update(String(sessionId(payload) || '')).digest('hex').slice(0, 8);
const WRITTEN = /^\r?\n<!-- crabshell: session (\w+), (\d+) characters -->\r?\n/;
const block = (begin, end, content, writer) => `${begin}\n<!-- crabshell: session ${writer}, ${content.length} characters -->\n${content}\n${end}`;
// The text around the block of this session, or null when there is none. One without that line is
// from before v21.246.0.
const around = (text, begin, end, writer) => {
  for (let from = text.indexOf(begin); from >= 0; from = text.indexOf(begin, from + begin.length)) {
    const written = WRITTEN.exec(text.slice(from + begin.length, from + begin.length + 100));
    if (written && written[1] !== writer) { from = text.indexOf(end, from); if (from < 0) return null; continue; }
    const exact = written ? from + begin.length + written[0].length + Number(written[2]) + 1 : -1;
    const to = written && text.startsWith(end, exact) ? exact : text.indexOf(end, from);
    return to < 0 ? null : [text.slice(0, from), text.slice(to + end.length).replace(/^(?:\r?\n)+/, '')];
  }
  return null;
};
// The brief as the coordinator wrote it. What was added under the appendix since then is kept.
const withoutBlocks = (text, writer) => {
  const top = around(text, BEGIN, END, writer);
  const own = top ? top.join('') : text;
  const appendix = around(own, APPENDIX_BEGIN, APPENDIX_END, writer);
  return appendix ? `${appendix[0].trimEnd()}\n${appendix[1] && `\n${appendix[1]}`}` : own;
};

const forward = file => file.replace(/\\/g, '/');

// Criteria (or skill lines) without what the document struck through: ~~an overturned condition~~ is
// kept there as history, with its reason after it in brackets. An item struck whole, its number
// included or nothing but its number left, goes with its reason.
const STRUCK = /[ \t]?~~[\s\S]+?~~(?:\s*\(\d{4}-\d{2}-\d{2}[^()]*(?:\([^()]*\)[^()]*)*\))?/g;
const ITEM_MARK = /^\s*(?:[-*]\s+)?(?:\[[ xX]\]\s*)?/;
const ITEM_NUMBER = /^[*\s]*AC\d+[*\s]*[:.]?[*\s]*/;
function inForce(text) {
  return text.split(/\n(?=[-*] )/).filter(item => {
    if (!item.includes('~~')) return true;
    const numberStruck = item.replace(ITEM_MARK, '').startsWith('~~') && ITEM_NUMBER.test(item.replace(ITEM_MARK, '').slice(2));
    const [left, ...below] = item.replace(STRUCK, '').replace(ITEM_MARK, '').split('\n');
    if (below.some(line => line.trim())) return true; // the lines under it were not struck
    if (numberStruck) return ITEM_NUMBER.test(left);
    return !/^(?:\(.*\)|\d{4}-\d{2}-\d{2}.*)?\s*$/.test(left.replace(ITEM_NUMBER, ''));
  }).map(item => item.replace(STRUCK, '')).join('\n');
}

// The tickets named in text that this project has: [{ id, file, criteria, skills }], as written
// there, without what was struck through.
function namedTickets(projectDir, text) {
  const root = path.join(projectDir, STORAGE_ROOT);
  const read = file => { try { return file ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; } };
  return [...new Set(text.match(TICKET_ID) || [])].map(id => {
    const file = findDocument(root, 'ticket', id);
    const plan = read(findDocument(root, 'discussion', id.split('_')[0]));
    const skills = planSkills(plan).length ? fieldEntries(plan, 'Skills', { skills: true }) : [];
    return file && { id, file: forward(file), criteria: inForce(plain(readSection(read(file), 'Acceptance Criteria'))), skills: skills.map(inForce).filter(Boolean) };
  }).filter(Boolean);
}

// What of those tickets the brief does not already hold, as text; '' when it holds everything.
function sourcesText(tickets, held) {
  const parts = tickets.filter(item => !held.includes(item.file) || !held.includes(item.criteria)).map(item => `Ticket ${item.id}: ${item.file}\n${item.criteria}`.trim());
  const skills = [...new Set(tickets.flatMap(item => item.skills))].filter(line => !held.includes(line));
  if (skills.length) parts.push(`Skills in the plan:\n${skills.map(line => `- ${line}`).join('\n')}`);
  return parts.length ? [SOURCES, ...parts].join('\n\n') : '';
}

// The same for a brief that starts work over: the criteria alone and the skills by name. The ticket
// and its plan tell how the rejected result was made, so neither is named.
function startOverSources(tickets, held) {
  const criteria = tickets.map(item => item.criteria).filter(text => text && !held.includes(text));
  const skills = [...new Set(tickets.flatMap(item => item.skills).map(line => skillKey(line.split(/:\s/)[0])))];
  return [
    criteria.length && [CRITERIA, ...criteria].join('\n\n'),
    skills.length && `Skills for this work: ${skills.join(', ')}.`,
  ].filter(Boolean).join('\n\n');
}

// Puts the originals the brief does not already hold into it. Returns what it now holds from here,
// in words, or null (the brief had them all, or it was sent before and nothing is new).
function attach(file, { data, full, since, send, limit, writer, projectDir, command }) {
  const { briefAppendix, briefTop, newestThatFit, splitMessages } = require('./user-messages');
  const text = fs.readFileSync(file, 'utf8');
  if (!data.messages.length && text.includes(BEGIN)) return null; // nothing here to put in the place of what it carries
  const brief = withoutBlocks(text, writer);
  const [head] = TOP.exec(brief);
  const restart = startsOver(brief);
  // The worker in the new folder hands on its own brief: the user's messages in it are whole already.
  if (restart && !path.relative(path.dirname(file), projectDir)) return null;
  const body = brief.slice(head.length);
  const held = plain(brief);
  const tickets = namedTickets(projectDir, `${brief}\n${command}`);
  const sources = restart ? startOverSources(tickets, held) : sourcesText(tickets, held);
  // A worker that already runs, in a session with no hand-on recorded yet: only the newest is new to it.
  const newest = data.messages.length ? data.messages[data.messages.length - 1].n : 0;
  const parts = splitMessages(data.messages, { brief, since: since || (send ? newest - 1 : 0) });
  const everyMessage = restart ? null : full; // the old workspace's records are not named in a new folder
  const compose = shown => {
    const top = [briefTop(data, parts, shown, { since, file: everyMessage, startsOver: restart }), sources].filter(Boolean).join('\n\n');
    const appendix = briefAppendix(shown.rest);
    return [
      head, top && `${block(BEGIN, END, top, writer)}\n\n`,
      appendix ? `${body.trimEnd()}\n\n${block(APPENDIX_BEGIN, APPENDIX_END, appendix, writer)}\n` : body,
    ].join('');
  };
  const size = value => Buffer.byteLength(JSON.stringify(value));
  const pathOnly = { top: parts.top, rest: [] };
  let shown = send && everyMessage ? pathOnly : parts; // a worker that runs had the others in its brief
  if (everyMessage && size(compose(shown)) > limit) shown = pathOnly;
  if (size(compose(shown)) > limit) {
    const top = newestThatFit(parts.top, limit - size(compose({ top: [], rest: [] })), size);
    shown = { top: top.kept, rest: everyMessage ? [] : newestThatFit(parts.rest, top.room, size).kept };
  }
  const next = compose(shown);
  if (next === text) return null;
  fs.writeFileSync(file, next);
  const count = items => `${items.length} original message${items.length === 1 ? '' : 's'}`;
  const added = [
    shown.top.length && `${count(shown.top)} of ${data.own ? 'the user' : 'this session'}`,
    sources && `the criteria and skills of ${tickets.map(item => item.id).join(', ')}`,
  ].filter(Boolean).join(' and ') || 'what to settle first';
  return `Put ${added} at the top of ${forward(file)}${shown.rest.length ? ` and ${shown.rest.length} older at its end` : ''}, which this command sends.`;
}

// Which messages are new to whoever gets this work: { since: the number of the last message at the
// hand-on before (0: none), fresh: this is the first hand-on after new ones }. Work handed on again
// with no message between (several workers side by side, a command sent again) gets the same ones.
function newSince(projectDir, payload, messages) {
  if (!messages.length) return { since: 0, fresh: false };
  const last = messages[messages.length - 1].n;
  const saved = readSessionState(projectDir, sessionId(payload), HANDED_STATE, null);
  const known = Boolean(saved) && Number.isInteger(saved.since) && Number.isInteger(saved.upTo);
  if (known && saved.upTo === last) return { since: saved.since, fresh: false };
  // Fewer than before: this read came from the received prompts (user-messages), numbered otherwise.
  if (known && saved.upTo > last) return { since: 0, fresh: false };
  const since = known ? saved.upTo : 0;
  writeSessionState(projectDir, sessionId(payload), HANDED_STATE, { since, upTo: last });
  return { since, fresh: since > 0 };
}

const WAY_REJECTED = '[CRABSHELL] New messages came since this session last handed work on. If they reject the way the result was made (the file it started from, its source, its method), do not hand on a list of faults to fix in that result: name what to start from instead, and use the starting-over skill, which starts it over in a new folder without the rejected result. Small corrections go on as they are.';
const NOT_THERE_YET = `[CRABSHELL] ${START_OVER_FILE} is not there yet when this command starts, so it goes without the user's messages. Run start-over.js first, then hand the brief on with a command of its own.`;

// The coordinator is told where the originals are, once per new user message.
function pointer(projectDir, payload, data, full, command) {
  const { holdsMessage } = require('./user-messages');
  const last = data.messages[data.messages.length - 1];
  const written = forward(command);
  const unquoted = text => text.replace(/["']/g, '\n'); // a message given whole as --body '…'
  if (!full || written.includes(full) || holdsMessage(unquoted(command), unquoted(last.text))) return null;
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
  if (!command) return null;
  const cwd = payload.cwd || projectDir;
  const work = handoff(command);
  const run = commandText(command);
  if (!work && RETRY.test(run)) return null;
  const starts = Boolean(work) || RUNS_HOST.test(command) || HANDS_TO_HOST.test(run);
  const makes = START_OVER_RUN.test(command); // start-over.js naming the brief it writes hands nothing on
  const restarts = starts && command.includes(START_OVER_FILE) ? startOverBriefs(command, cwd) : [];
  if (makes && starts && !restarts.length && command.includes(START_OVER_FILE)) return { context: NOT_THERE_YET };
  if (!work && !restarts.length) return null;
  const named = (work ? work.files : []).map(value => resolveFile(value, cwd));
  const { userMessages, writeMessagesFile } = require('./user-messages');
  const data = userMessages(projectDir, payload);
  const full = writeMessagesFile(projectDir, payload, data);
  const { since, fresh } = newSince(projectDir, payload, data.messages);
  const isRestart = file => restarts.includes(file) || startsOver(fs.readFileSync(file, 'utf8'));
  const files = [...new Set([...named.filter(Boolean), ...restarts])];
  const briefs = files.filter(file => !isRecord(file));
  const limit = work && work.orca ? BRIEF_MAX_BYTES : Infinity; // other hosts read the file itself
  const notices = briefs.map(file => attach(file, { data, full, since, send: Boolean(work && work.send), limit, writer: writerOf(payload), projectDir, command }))
    .filter(Boolean).map(put => `[CRABSHELL] ${put}`);
  if (work && work.orca && data.messages.length && !briefs.some(isRestart) && (!named.length || briefs.length < named.length)) {
    notices.push(pointer(projectDir, payload, data, full, command));
  }
  if (fresh && !briefs.some(isRestart)) notices.push(WAY_REJECTED);
  const context = notices.filter(Boolean).join('\n');
  return context ? { context } : null;
}

module.exports = { BEGIN, END, START_OVER, START_OVER_FILE, handoff, handoffBrief };
