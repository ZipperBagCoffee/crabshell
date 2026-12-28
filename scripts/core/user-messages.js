'use strict';

// D246: the user's own messages of a session, word for word, for whoever is given its work (a
// subagent: core/subagent-context; a brief another agent gets: core/handoff-brief). A coordinator
// that restated them dropped conditions and added bans the user never gave.
//
// Whose words they are:
//   own: true   a Claude transcript says who sent each message (core/user-words): only a person's
//               count, so another session's message in the same turn is not one of them;
//   own: false  no such record (Codex, agy, claude -p): the prompts the session received, which
//               may hold a notice or another agent's brief. The text says so.
// Messages are given whole or not at all. What does not fit is named, with the file that holds
// every message whole. Kept with the session's other state and removed with it.

const fs = require('fs');
const path = require('path');
const { readSessionState, stateFile, writeSessionState } = require('./session-state');
const { sessionId } = require('./turn-id');
const { userAuthoredText } = require('./turn-intent');
const { UNKNOWN, personTexts } = require('./user-words');

const PROMPTS_STATE = 'received-prompts';
const MESSAGES_FILE = 'user-messages.md';
const HEADING = "## User's original messages";

const FOLLOW = 'Where the brief reads them differently (a ban, a limit or a goal they do not state), follow them and report the difference. Your role, your task and your read/write scope stay as the brief gives them; a message about other work does not widen your task.';
const INTRO = {
  own: `Every message the user wrote in this session, word for word, oldest first. They say what the user wants. ${FOLLOW}`,
  received: `The prompts this session received, word for word, oldest first. This host does not say who sent each one: a notice or another agent's brief among them is not the user speaking. The user's own say what the user wants. ${FOLLOW}`,
};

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

// { own, messages: [{ n, at, text }] }, oldest first; n is the message's number in the session.
function userMessages(projectDir, payload) {
  const session = sessionId(payload || {});
  const transcript = payload && payload.transcript_path;
  const numbered = (own, items) => ({ own, messages: withoutRepeats(items.filter(isMessage)).map((item, index) => ({ n: index + 1, at: item.at || null, text: item.text })) });
  if (typeof transcript === 'string' && transcript) {
    const read = personTexts(transcript, { projectDir, sessionId: session });
    // A read that ran out of time has not seen the newest messages yet: the received prompts have.
    if (read !== UNKNOWN && read.ended && read.people) return numbered(true, read.messages);
  }
  return numbered(false, session ? savedPrompts(projectDir, session) : []);
}

const forward = file => file.replace(/\\/g, '/');
const messageText = item => `--- message ${item.n}${item.at ? ` (${item.at})` : ''} ---\n${item.text}`;
const intro = own => `${HEADING}\n${own ? INTRO.own : INTRO.received}`;

// Every message whole in one file of the session's state folder; its absolute path, or null.
function writeMessagesFile(projectDir, payload, { own, messages }) {
  try {
    const state = stateFile(projectDir, sessionId(payload || {}), PROMPTS_STATE);
    if (!state || !messages.length) return null;
    const file = path.resolve(path.dirname(state), MESSAGES_FILE);
    const text = [intro(own), ...messages.map(messageText)].join('\n\n') + '\n';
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

// The messages as text of at most room characters: the newest that fit whole, in order, and one
// line naming the rest. '' when there is no message, or when not even that line fits (always:
// give the line all the same).
function renderMessages({ own, messages }, { room, file, always = false }) {
  if (!messages.length) return '';
  const build = chosen => {
    const left = messages.filter(item => !chosen.has(item.n)).map(item => item.n);
    const rest = !left.length ? null
      : file ? `Too long to put here whole: message ${left.join(', ')}. Read them in ${file} before you start.`
        : `Too long to put here whole: message ${left.join(', ')}. Ask whoever gave you the work for their text before you start.`;
    return [intro(own), rest, ...messages.filter(item => chosen.has(item.n)).map(messageText)].filter(Boolean).join('\n\n');
  };
  const chosen = new Set();
  for (const item of [...messages].reverse()) {
    chosen.add(item.n);
    if (build(chosen).length > room) chosen.delete(item.n);
  }
  const text = build(chosen);
  return always || text.length <= room ? text : '';
}

module.exports = { HEADING, MESSAGES_FILE, PROMPTS_STATE, notePrompt, renderMessages, userMessages, writeMessagesFile };
