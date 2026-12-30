'use strict';

// D246: the user's own messages of a session, word for word, for whoever is given its work (a
// subagent: core/subagent-context; a brief another agent gets: core/handoff-brief). A coordinator
// that restated them dropped conditions and added bans the user never gave.
//
// Whose words they are:
//   own: true   a Claude transcript says who sent each message (core/user-words): only a person's
//               count, so another session's message in the same turn is not one of them;
//   own: false  no such record (Codex, agy, claude -p): the prompts the session received, which
//               may hold a notice or another agent's brief. The text says so. On agy they come
//               from its transcript: its prompt hook sees only the message that starts a turn, so
//               the ones typed while it worked were lost (D249).
// Messages are given whole or not at all. What does not fit is named, with the file that holds
// every message whole. Kept with the session's other state and removed with it.
// Orca's notices typed into the session are not the user's words and are left out (D250).

const fs = require('fs');
const path = require('path');
const { getStorageRoot } = require('../utils');
const { wholeTranscript } = require('./agy-transcript');
const { readSessionState, stateFile, writeSessionState } = require('./session-state');
const { sessionId } = require('./turn-id');
const { userAuthoredText, withoutOrcaNotices } = require('./turn-intent');
const { UNKNOWN, personTexts } = require('./user-words');

const PROMPTS_STATE = 'received-prompts';
const SHORTENED_STATE = 'shortened-notice';
const MESSAGES_FILE = 'user-messages.md';
// Half of agy's hook time limit (10 s, hooks.json): a read that is not done by then saves its
// place and the next call goes on, where a hook ended by the host would start over each time.
const READ_BUDGET_MS = 5000;
const HEADING = "## User's original messages";

const FOLLOW = 'Where the brief reads them differently (a ban, a limit or a goal they do not state), follow them and report the difference. Your role, your task and your read/write scope stay as the brief gives them; a message about other work does not widen your task.';
// when: '' for the whole session, SINCE for what came after the last hand-on.
const INTRO = {
  own: when => `Every message the user wrote in this session${when}, word for word, oldest first. They say what the user wants. ${FOLLOW}`,
  received: when => `The prompts this session received${when}, word for word, oldest first. This host does not say who sent each one: a notice or another agent's brief among them is not the user speaking. The user's own say what the user wants. ${FOLLOW}`,
};
const SINCE = ' after it last handed work on';
const GAPS = 'A missing number was only an automatic notice from Orca.';

// D250: coordinators turned "you made this the wrong way" into a list of faults to fix in the same
// file, so whoever gets the work reads the user's words for that before the list. Real workers given
// such a list left it and built from the original the user had named, so one that can does that.
const QUESTION = `Settle this before you read the brief below, from the user's own words and not from the brief's reading of them: do the new messages in this section reject the way the thing was made (the file it started from, its source, its method), or do they ask for corrections to a result whose way stands?
- Corrections, or other work: go on with the brief. Most messages are this.
- They reject the way: do not patch the rejected result, whatever the brief lists to fix in it. If the right starting point is at hand (the user's words or the brief name it, you can open it, and the new work stays inside your write scope), make the thing anew from there without building on the rejected files. If it is not at hand, change nothing and report that. Either way, say in your report which message decided it, by its number.`;
const REJECTED = 'If the latest of them about this work rejects the way it was made (the file it started from, its source, its method), do not patch that result: make it anew from the right starting point if they or the brief name one and it stays inside your write scope, else change nothing, and report which message decided it; small corrections go on as the brief says.';
const NEW_FOLDER = 'Paths in these messages belong to the workspace the work came from: work only in the folder of this file.';
const APPENDIX = "## Appendix: the user's other messages\nThe rest of this session's messages, word for word, oldest first. What a later message changed no longer holds.";

const isMessage = item => Boolean(item) && typeof item === 'object' && typeof item.text === 'string' && Boolean(item.text.trim());

// A message recorded twice in a row (queued, then sent) is one message.
const withoutRepeats = messages => messages.filter((item, index) => index === 0 || item.text !== messages[index - 1].text);

function savedPrompts(projectDir, session) {
  const saved = readSessionState(projectDir, session, PROMPTS_STATE, null);
  return saved && Array.isArray(saved.items) ? saved.items.filter(isMessage) : [];
}

// The prompt hook of every host calls this with the prompt as received. Text that is only another
// session's message or a task report is not kept. Never throws.
function notePrompt(projectDir, payload, prompt) {
  try {
    const session = sessionId(payload || {});
    if (!session || typeof prompt !== 'string' || !userAuthoredText(prompt).trim()) return false;
    const items = savedPrompts(projectDir, session);
    if (items.length && items[items.length - 1].text === prompt) return false;
    return writeSessionState(projectDir, session, PROMPTS_STATE, { items: [...items, { at: new Date().toISOString(), text: prompt }] });
  } catch {
    return false;
  }
}

// { own, messages: [{ n, at, text }], shortened }, oldest first; n is the message's number in the
// session (given before Orca's notices are left out, so it stays what it was), shortened the step at
// which its transcript was last cut to a summary (agy), or null.
function userMessages(projectDir, payload) {
  const session = sessionId(payload || {});
  const transcript = payload && payload.transcript_path;
  const numbered = (own, items) => ({ own, messages: withoutRepeats(items.filter(isMessage)).map((item, index) => ({ n: index + 1, at: item.at || null, text: withoutOrcaNotices(item.text) })).filter(isMessage) });
  if (typeof transcript === 'string' && transcript) {
    const read = personTexts(wholeTranscript(transcript), { projectDir, sessionId: session, timeBudgetMs: READ_BUDGET_MS });
    // A read that ran out of time has not seen the newest messages yet: the received prompts have.
    if (read !== UNKNOWN && read.ended && read.people) return { ...numbered(read.signed, read.messages), shortened: read.shortened };
  }
  return numbered(false, session ? savedPrompts(projectDir, session) : []);
}

const forward = file => file.replace(/\\/g, '/');
const messageText = item => `--- message ${item.n}${item.at ? ` (${item.at})` : ''} ---\n${item.text}`;
const hasGaps = messages => messages.length < messages[messages.length - 1].n;
const introText = ({ own, messages }, when = '') => [(own ? INTRO.own : INTRO.received)(when), hasGaps(messages) && GAPS].filter(Boolean).join(' ');

// Every message whole in one file of the session's state folder; its absolute path, or null.
function writeMessagesFile(projectDir, payload, { own, messages }) {
  try {
    const state = stateFile(projectDir, sessionId(payload || {}), PROMPTS_STATE);
    // Made by core/init, with its .gitignore line; a folder made here would keep that from running.
    if (!state || !messages.length || !fs.existsSync(getStorageRoot(projectDir))) return null;
    const file = path.resolve(path.dirname(state), MESSAGES_FILE);
    const text = [`${HEADING}\n${introText({ own, messages })}`, ...messages.map(messageText)].join('\n\n') + '\n';
    let before = null;
    try { before = fs.readFileSync(file, 'utf8'); } catch {}
    if (before !== text) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    return forward(file);
  } catch {
    return null;
  }
}

// Where the messages are, once after each time the host cut the conversation to a summary; else
// null. agy's summary lists only the requests of the part it cut last, so an earlier ban was gone
// from the summary and from every brief written after it (D249).
function shortenedNotice(projectDir, payload) {
  const session = sessionId(payload || {});
  const data = userMessages(projectDir, payload);
  if (!session || !Number.isInteger(data.shortened)) return null;
  const saved = readSessionState(projectDir, session, SHORTENED_STATE, null);
  if (saved && saved.step === data.shortened) return null;
  const file = writeMessagesFile(projectDir, payload, data);
  if (!file || !writeSessionState(projectDir, session, SHORTENED_STATE, { step: data.shortened })) return null;
  return `[CRABSHELL] This conversation was shortened, and the summary may leave out what the user said before. Every message this session received is in ${file}, word for word, oldest first. Read the ones about the work in hand before you go on: what the user asked for or ruled out there holds unless a later message changed it.`;
}

const tooLong = (items, file) => `Too long to put here whole: message ${items.map(item => item.n).join(', ')}. ${file ? `Read them in ${file} before you start.` : 'Ask whoever gave you the work for their text before you start.'}`;

// For a subagent: the messages as text of at most room characters: the newest that fit whole, in
// order, and one line naming the rest. '' when there is no message, or when not even that line fits
// (always: give the line all the same).
function renderMessages({ own, messages }, { room, file, always = false }) {
  if (!messages.length) return '';
  const build = chosen => {
    const left = messages.filter(item => !chosen.has(item.n));
    return [`${HEADING}\n${introText({ own, messages })} ${REJECTED}`, left.length && tooLong(left, file), ...messages.filter(item => chosen.has(item.n)).map(messageText)].filter(Boolean).join('\n\n');
  };
  const chosen = new Set();
  for (const item of [...messages].reverse()) {
    chosen.add(item.n);
    if (build(chosen).length > room) chosen.delete(item.n);
  }
  const text = build(chosen);
  return always || text.length <= room ? text : '';
}

// The messages a brief names by number: "message 12", "messages 3, 5 and 7-9", "메시지 12", "12번 메시지".
const NAMED = /(?:\bmessages?|메시지)\s*#?(\d+(?:(?:\s*(?:,|&|-|–|~|and|및|와|과|번)\s*#?)+\d+)*)|(\d+)번\s*메시지/gi;
function namedIn(brief) {
  const ranges = [...brief.matchAll(NAMED)].flatMap(match => [...(match[1] || match[2]).matchAll(/(\d+)(?:\s*[-–~]\s*#?(\d+))?/g)])
    .map(([, from, to]) => [Number(from), Number(to || from)]);
  return n => ranges.some(([from, to]) => n >= from && n <= to);
}

// Whether text already holds a message: its lines stand there as whole lines, in order. A short one
// ("yes") inside another word or sentence is not that message.
const wholeLines = text => `\n${text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '')}\n`;
const holdsMessage = (text, message) => wholeLines(text).includes(wholeLines(message));

// The messages for a brief (core/handoff-brief), in parts: held (the brief has them already), top
// (new since the last hand-on, or named by the brief) and rest (every other one). since: the
// number of the last message at the hand-on before this one, 0 when there was none.
function splitMessages(messages, { brief, since }) {
  const lines = wholeLines(brief);
  const named = namedIn(brief);
  const parts = { held: [], top: [], rest: [] };
  for (const item of messages) {
    const part = lines.includes(wholeLines(item.text)) ? 'held' : item.n > since || named(item.n) ? 'top' : 'rest';
    parts[part].push(item);
  }
  return parts;
}

// The newest of items whose size fits in room, whole, in order: { kept, room: what is left }.
function newestThatFit(items, room, size) {
  const kept = new Set();
  for (const item of [...items].reverse()) {
    const need = size(`${messageText(item)}\n\n`);
    if (need > room) continue;
    kept.add(item);
    room -= need;
  }
  return { kept: items.filter(item => kept.has(item)), room };
}

// What a brief says above its own text. shown: the messages of parts it carries ({ top, rest });
// file: the file with every message, null when the worker is not to get its path; startsOver: the
// brief starts the work over in a new folder, which answers the question already.
function briefTop(data, parts, shown, { since, file, startsOver }) {
  const question = since > 0 && !startsOver;
  if (!question && !parts.top.length && !parts.rest.length) return '';
  const numbers = items => items.map(item => item.n).join(', ');
  const older = since > 0 ? shown.top.filter(item => item.n <= since) : [];
  const unseen = [...parts.top, ...(file ? [] : parts.rest)].filter(item => !shown.top.includes(item) && !shown.rest.includes(item));
  const notes = [
    older.length && `From before, named in the brief: message ${numbers(older)}.`,
    parts.held.length && `Standing in the brief itself: message ${numbers(parts.held)}.`,
    startsOver && NEW_FOLDER,
    shown.rest.length ? 'The other messages are in the appendix at the end of this file.'
      : parts.rest.length && file && `The other messages are in ${file}, word for word.`,
    unseen.length && tooLong(unseen, file),
  ].filter(Boolean).join(' ');
  return [`${HEADING}${question ? `\n${QUESTION}\n` : ''}\n${introText(data, since > 0 ? SINCE : '')}`, notes, ...shown.top.map(messageText)].filter(Boolean).join('\n\n');
}

const briefAppendix = items => (items.length ? [APPENDIX, ...items.map(messageText)].join('\n\n') : '');

module.exports = {
  HEADING,
  MESSAGES_FILE,
  PROMPTS_STATE,
  briefAppendix,
  briefTop,
  holdsMessage,
  newestThatFit,
  notePrompt,
  renderMessages,
  shortenedNotice,
  splitMessages,
  userMessages,
  writeMessagesFile,
};
