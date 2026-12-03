'use strict';
// D193_T002: user-quote-guard. A new [User] line in a Crabshell document holds only the user's
// quoted words: no quote, words outside the quotes, or a quote found nowhere is blocked; a
// quote from this session's typed, queued, accepted-suggestion or queued_command (human) words,
// from the file's earlier [User] lines, from a cited document or a cited earlier session passes.
// A desktop-app prompt (promptSource "sdk", turnOrigin "human") is the person's; the compact
// summary, a worker's message and a `claude -p` prompt beside the person's messages are not;
// a transcript with no person's message cannot tell and lets the quote pass. The
// transcript entries come from scripts/fixtures/hook-payloads/user-words/ (real shapes,
// neutral text). Every pass case has a twin that differs in one thing and is blocked.

const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { PROBLEMS, userQuoteDecision } = require('./core/user-quote');
const { UNKNOWN, findUserQuotes } = require('./core/user-words');
const { setSkillActive } = require('./core/skill-flag');
const FIXTURE = require('./fixtures/hook-payloads/user-words/claude-transcript-human-words.json');

const report = h.createReporter('user-quote-guard');
const check = (name, fn) => {
  let ok = false;
  let detail = '';
  try { const result = fn(); ok = result === true; if (!ok) detail = String(result); } catch (error) { detail = error.message; }
  report.check(name, ok, detail);
};

const root = h.makeWorkRoot('user-quote');
const project = h.makeProject(root, 'project');
const transcripts = path.join(root, '_claude-config', 'projects', 'project-key');
fs.mkdirSync(transcripts, { recursive: true });
const records = FIXTURE.records;
const SESSION = records.typed.sessionId;
const transcript = path.join(transcripts, `${SESSION}.jsonl`);
h.writeTranscript(transcript, Object.values(records));

// The words an entry carries after its "label: " prefix, so each test quotes the person's part.
const textOf = record => (record.message ? record.message.content : record.attachment.prompt);
const words = kind => textOf(records[kind]).split(': ').slice(1).join(': ');

// An earlier session in the same folder: one typed entry with its own words.
const EARLIER = 'abcdef12-0000-4000-8000-000000000000';
const earlierWords = 'lock the sidebar width at 240 pixels';
h.writeTranscript(path.join(transcripts, `${EARLIER}.jsonl`),
  [{ ...records.typed, sessionId: EARLIER, message: { ...records.typed.message, content: `earlier words: ${earlierWords}` } }]);

const docs = dir => path.join(project, '.crabshell', dir);
for (const dir of ['discussion', 'ticket', 'knowledge']) fs.mkdirSync(docs(dir), { recursive: true });
const D001 = path.join(docs('discussion'), 'D001-topic.md');
const D002 = path.join(docs('discussion'), 'D002-other.md');
const T001 = path.join(docs('ticket'), 'D002_T001-part.md');
const otherDocWords = 'words recorded in another document';
const ticketWords = 'words recorded in a ticket';
fs.writeFileSync(D002, ['# D002', '', '## Constraints', `- [User] 「${otherDocWords}」`, ''].join('\n'));
fs.writeFileSync(T001, ['# D002_T001', '', `- [User] 「${ticketWords}」`, ''].join('\n'));
// A discussion with an attachments folder whose name sorts before the document (D193-attachments).
const D003 = path.join(docs('discussion'), 'D003-topic.md');
const attachedDocWords = 'words recorded beside an attachments folder';
fs.mkdirSync(path.join(docs('discussion'), 'D003-attachments'), { recursive: true });
fs.writeFileSync(D003, ['# D003', '', '## Constraints', `- [User] 「${attachedDocWords}」`, ''].join('\n'));

const doc = (...lines) => ['# D001 - topic', '', '## Constraints', ...lines, ''].join('\n');
const base = { hook_event_name: 'PreToolUse', session_id: SESSION, prompt_id: 'prompt-1', transcript_path: transcript, cwd: project };
const writeCall = (file, content, extra = {}) => ({ ...base, tool_name: 'Write', tool_input: { file_path: file, content }, ...extra });
const editCall = (file, oldString, newString, replaceAll = false) => ({ ...base, tool_name: 'Edit', tool_input: { file_path: file, old_string: oldString, new_string: newString, replace_all: replaceAll } });
const decide = (payload, options) => userQuoteDecision(payload, project, options);
const writeUser = (line, extra) => decide(writeCall(D001, doc(line), extra));
const passes = (line, extra) => { const result = writeUser(line, extra); return result === null || `blocked: ${result.reason}`; };
const blockedWith = (line, cause, extra) => {
  const result = writeUser(line, extra);
  if (!result) return 'not blocked';
  if (!result.reason.startsWith('[User] line blocked: ')) return `reason does not start with the block text: ${result.reason}`;
  if (!result.reason.includes("A [User] line holds only the user's own words in 「」 or “” quotes")) return 'fixed block text missing';
  return result.reason.includes(cause) || `cause "${cause}" missing: ${result.reason}`;
};
const changed = text => text.replace(/\S+$/, 'elsewhere');

// AC1 -------------------------------------------------------------------------------------
check('AC1 a new [User] line with no quote is blocked and the reason says it has no quote',
  () => blockedWith(`- [User] ${words('typed')}`, PROBLEMS.noQuote()));
check('AC1 a quote with Claude\'s reading after it is blocked as words outside the quotes',
  () => blockedWith(`- [User] 「${words('typed')}」 — so every page shares one header`, 'It has words outside the quotes and the source: — so every page shares one header'));
check('AC1 a source in parentheses that is not an ID, session or date counts as words outside the quotes',
  () => blockedWith(`- [User] 「${words('typed')}」 (from the chat)`, PROBLEMS.outside('(from the chat)')));
check('AC1 a quote that is not in this session\'s messages is blocked and the quote is named',
  () => blockedWith(`- [User] 「${changed(words('typed'))}」`, PROBLEMS.notFound([changed(words('typed'))])));
check('AC1 an empty quote or one of only separators is no quote',
  () => blockedWith('- [User] 「 … 」', PROBLEMS.noQuote()));

// AC2 -------------------------------------------------------------------------------------
for (const kind of ['typed', 'queued', 'queuedCommandHuman']) {
  check(`AC2 a quote of this session's ${kind} words passes`, () => passes(`- [User] 「${words(kind)}」`));
  check(`AC2 twin: the ${kind} quote with one word changed is blocked`,
    () => blockedWith(`- [User] 「${changed(words(kind))}」`, 'This quote is not in'));
}
// One message's words in two parts, as a quote joins the lines of one message.
const halves = text => { const parts = text.split(' '); const middle = Math.ceil(parts.length / 2); return [parts.slice(0, middle).join(' '), parts.slice(middle).join(' ')]; };
check('AC2 “” quotes, whitespace differences, one message\'s lines joined with / and a part skipped with … pass',
  () => passes(`- [User] “${halves(words('typed'))[0].replace(/ /g, '  ')} / ${halves(words('typed'))[1]}” 「${words('queuedCommandHuman').split(' ')[0]} … ${words('queuedCommandHuman').split(' ').pop()}」`));
check('AC2 twin: a joined quote whose second line is not the user\'s is blocked',
  () => blockedWith(`- [User] 「${words('typed')} / ${changed(words('queued'))}」`, changed(words('queued'))));
check('AC2 a source note (document ID, session, date) after the quote passes',
  () => passes(`- [User] 「${words('typed')}」 (D002, 2026-12-02)`));

const OLD = 'an old quote from an earlier record';
check('AC2 a quote already in the file\'s [User] lines before the write passes on a new line', () => {
  fs.writeFileSync(D001, doc(`- [User] 「${OLD}」`));
  const result = decide(editCall(D001, `- [User] 「${OLD}」`, `- [User] 「${OLD}」 (2026-12-01)`));
  return result === null || result.reason;
});
check('AC2 twin: the same new line in a file that never held the quote is blocked', () => {
  fs.writeFileSync(D001, doc('- note'));
  const result = decide(editCall(D001, '- note', `- note\n- [User] 「${OLD}」 (2026-12-01)`));
  return Boolean(result) && result.reason.includes(PROBLEMS.notFound([OLD]));
});
check('AC2 a quote from a cited document\'s [User] lines passes', () => passes(`- [User] 「${otherDocWords}」 (D002)`));
check('AC2 twin: the same quote citing a document that does not hold it is blocked',
  () => blockedWith(`- [User] 「${otherDocWords}」 (D009)`, PROBLEMS.notFound([otherDocWords])));
check('AC2 a quote from a cited ticket\'s [User] lines passes', () => passes(`- [User] 「${ticketWords}」 (D002_T001)`));
check('AC2 a quote from a cited earlier session in the same folder passes', () => passes(`- [User] 「${earlierWords}」 (session ${EARLIER.slice(0, 8)})`));
check('AC2 twin: the earlier session\'s words without the session note are blocked',
  () => blockedWith(`- [User] 「${earlierWords}」`, PROBLEMS.notFound([earlierWords])));
check('AC2 twin: the earlier session\'s words citing another session id are blocked',
  () => blockedWith(`- [User] 「${earlierWords}」 (session 99999999)`, PROBLEMS.notFound([earlierWords])));

// AC3 -------------------------------------------------------------------------------------
const kindsWith = phrase => Object.keys(records).filter(kind => textOf(records[kind]).includes(phrase));
// A suggestion the person accepted is a message they sent (D193_T003: a real approval was
// recorded this way), so it counts like typed words.
check('AC2 a quote of a suggestion the person accepted and sent passes', () => passes(`- [User] 「${words('suggestionAccepted')}」`));
check('AC2 a quote of a prompt typed in the desktop app (promptSource sdk, turnOrigin human) passes', () => passes(`- [User] 「${words('desktopPrompt')}」`));
check('AC2 a quote from a cited document that has an attachments folder beside it passes', () => passes(`- [User] 「${attachedDocWords}」 (D003)`));
for (const [kind, label] of [['compactSummary', 'the compact summary'], ['queuedCommandPeer', 'a worker\'s message (queued_command peer)'], ['sdkPrompt', 'a claude -p prompt (sdk) beside the person\'s messages']]) {
  check(`AC3 words only in ${label} are not the user's words`, () => {
    const holders = kindsWith(words(kind));
    if (holders.join() !== kind) return `the phrase is in ${holders.join(', ')}, not only in ${kind}`;
    return blockedWith(`- [User] 「${words(kind)}」`, PROBLEMS.notFound([words(kind)]));
  });
}
check('AC3 findUserQuotes reads the fixture: the person\'s kinds found, the others not', () => {
  const kinds = Object.keys(records);
  const result = findUserQuotes(transcript, kinds.map(kind => [words(kind)]));
  if (result === UNKNOWN) return 'unknown';
  const found = kinds.filter((kind, index) => result.found.has(index)).sort().join();
  return found === ['desktopPrompt', 'queued', 'queuedCommandHuman', 'suggestionAccepted', 'typed'].sort().join() || found;
});
check('AC3 a transcript with no person\'s message (only a claude -p prompt) cannot tell: the quote passes', () => {
  const sdkOnly = path.join(transcripts, 'sdk-only.jsonl');
  h.writeTranscript(sdkOnly, [records.sdkPrompt, h.assistantLine('done')]);
  if (findUserQuotes(sdkOnly, [['words nobody wrote']]) !== UNKNOWN) return 'findUserQuotes did not answer unknown';
  return passes(`- [User] 「${changed(words('typed'))}」`, { transcript_path: sdkOnly });
});
check('AC3 twin: the same transcript with one typed message is read strictly and the quote is blocked', () => {
  const mixed = path.join(transcripts, 'sdk-and-typed.jsonl');
  h.writeTranscript(mixed, [records.sdkPrompt, records.typed, h.assistantLine('done')]);
  const line = `- [User] 「${changed(words('typed'))}」`;
  return blockedWith(line, PROBLEMS.notFound([changed(words('typed'))]), { transcript_path: mixed });
});

// AC4 -------------------------------------------------------------------------------------
check('AC4 a write with no [User] line is not blocked', () => passes('- [Inferred] my own reading of the task'));
check('AC4 a line that only mentions [User] mid-sentence, or a [User] line inside a code fence, is not checked',
  () => passes(['- the [User] tag marks the user\'s words', '```', '- [User] {template line}', '```'].join('\n')));
check('AC4 an Edit that leaves the old unquoted [User] lines as they are is not blocked', () => {
  fs.writeFileSync(D001, doc('- [User] an old line written before the rule', '- [Inferred] a reading'));
  const first = decide(editCall(D001, '- [Inferred] a reading', '- [Inferred] a better reading'));
  const second = decide(editCall(D001, '- [User] an old line written before the rule\n- [Inferred] a reading', '- [User] an old line written before the rule\n- [Inferred] another reading'));
  return (first === null && second === null) || 'blocked';
});
check('AC4 twin: an Edit that rewrites the old unquoted [User] line is blocked', () => {
  fs.writeFileSync(D001, doc('- [User] an old line written before the rule'));
  const result = decide(editCall(D001, 'an old line written before the rule', 'an old line written before the rule, reworded'));
  return Boolean(result) && result.reason.includes(PROBLEMS.noQuote());
});
check('AC4 an Edit with replace_all adds every new [User] line and is checked', () => {
  fs.writeFileSync(D001, doc('- step A', '- step A'));
  const result = decide(editCall(D001, '- step A', '- step A\n- [User] my own rule', true));
  return Boolean(result) && result.reason.includes(PROBLEMS.noQuote());
});
check('AC4 an Edit whose old text is not in the file writes nothing and is not checked', () => {
  fs.writeFileSync(D001, doc('- step A'));
  return decide(editCall(D001, '- step B', '- [User] my own rule')) === null || 'blocked';
});
check('AC4 with no transcript the quote lookup passes; a line with no quote is still blocked', () => {
  const lookup = passes(`- [User] 「${changed(words('typed'))}」`, { transcript_path: undefined });
  if (lookup !== true) return lookup;
  return blockedWith(`- [User] ${words('typed')}`, PROBLEMS.noQuote(), { transcript_path: undefined });
});
check('AC4 a transcript read that runs out of time passes the quote; read whole, the same quote is blocked', () => {
  const padded = path.join(transcripts, 'padded.jsonl');
  h.writeTranscript(padded, [records.typed, ...Array.from({ length: 200 }, (_, i) => h.assistantLine(`padding line ${i} ${'x'.repeat(200)}`))]);
  const line = `- [User] 「${changed(words('typed'))}」`;
  const noIndex = { session_id: undefined, transcript_path: padded };
  const limited = decide(writeCall(D001, doc(line), noIndex), { timeBudgetMs: 0.000001, chunkBytes: 1024 });
  const whole = decide(writeCall(D001, doc(line), noIndex));
  if (limited !== null) return `blocked when the read ran out of time: ${limited.reason}`;
  return Boolean(whole) || 'not blocked when read whole';
});
check('AC4 a file outside the document folders is not checked', () => {
  const notes = path.join(project, 'notes.md');
  return decide(writeCall(notes, '- [User] my own rule')) === null || 'blocked';
});

// D193_T007 -------------------------------------------------------------------------------
// A transcript of its own: one person's message that holds quote marks, curly apostrophes and
// full-width letters, and one more message.
const marked = path.join(transcripts, 'marked.jsonl');
const markedWords = 'keep the 「Save」 label and the “Undo” label as they are';
const apostropheWords = "don't move the ＡＢＣ panel, it stays left";
const orderWords = 'first the header then the footer and last the sidebar';
const otherWords = 'second message about the colors';
const typedWith = (content, uuid) => ({ ...records.typed, uuid, message: { ...records.typed.message, content } });
h.writeTranscript(marked, [typedWith(markedWords, 'u-1'), typedWith(apostropheWords, 'u-2'), typedWith(orderWords, 'u-3'), typedWith(otherWords, 'u-4'), h.assistantLine('ok')]);
const inMarked = { transcript_path: marked };
check('T007 AC1 a message that holds 「」 and “” is quoted whole in an outer 「」 and passes', () => passes(`- [User] 「${markedWords}」`, inMarked));
check('T007 AC1 twin: the same nested shape around words the user did not write is blocked',
  () => blockedWith(`- [User] 「${markedWords.replace('Save', 'Load')}」`, 'not in one user message', inMarked));
check('T007 AC2 a final period, a part skipped with (…) or […], parts joined with / without spaces, and a markdown escape pass', () => {
  const lines = [
    `- [User] 「${orderWords}.」`,
    '- [User] 「first the header (…) last the sidebar」',
    '- [User] 「first the header […] the sidebar」',
    '- [User] 「first the header/then the footer」',
    `- [User] 「keep the \\「Save\\」 label」`,
  ];
  const results = lines.map(line => passes(line, inMarked));
  return results.every(result => result === true) || JSON.stringify(results);
});
check('T007 AC2 twins: the same marks around words the user did not write are blocked', () => {
  const lines = ['- [User] 「first the header then the menu.」', '- [User] 「first the header (…) last the menu」', '- [User] 「first the header/then the menu」'];
  const results = lines.map(line => blockedWith(line, 'not in one user message', inMarked));
  return results.every(result => result === true) || JSON.stringify(results);
});
check('T007 AC2 full-width letters and a curly apostrophe written differently from the message pass; a changed word does not', () => {
  const pass = passes("- [User] 「don’t move the ABC panel」", inMarked);
  if (pass !== true) return pass;
  return blockedWith("- [User] 「don’t move the XYZ panel」", 'not in one user message', inMarked);
});
check('T007 AC2 a source note with a capital Session or a time after the date passes', () => {
  const results = [passes(`- [User] 「${earlierWords}」 (Session ${EARLIER.slice(0, 8)})`), passes(`- [User] 「${words('typed')}」 (2026-12-02 21:39)`)];
  return results.every(result => result === true) || JSON.stringify(results);
});
check('T007 AC3 parts in another order than the message, or from two messages, are blocked; in order they pass', () => {
  const inOrder = passes('- [User] 「first the header … last the sidebar」', inMarked);
  if (inOrder !== true) return `in order: ${inOrder}`;
  const results = [
    blockedWith('- [User] 「last the sidebar … first the header」', 'not in one user message', inMarked),
    blockedWith(`- [User] 「first the header / ${otherWords}」`, 'not in one user message', inMarked),
  ];
  return results.every(result => result === true) || JSON.stringify(results);
});
check('T007 AC3 the same order rule holds for the file\'s earlier [User] quotes and a cited document\'s', () => {
  fs.writeFileSync(D001, doc('- [User] 「alpha beta gamma delta」'));
  const earlierOk = decide(editCall(D001, '- [User] 「alpha beta gamma delta」', '- [User] 「alpha beta gamma delta」\n- [User] 「alpha … delta」'));
  const earlierFlipped = decide(editCall(D001, '- [User] 「alpha beta gamma delta」', '- [User] 「alpha beta gamma delta」\n- [User] 「delta … alpha」'));
  const citedFlipped = writeUser(`- [User] 「document … recorded」 (D002)`);
  if (earlierOk !== null) return `in order blocked: ${earlierOk.reason}`;
  return (Boolean(earlierFlipped) && Boolean(citedFlipped)) || `flipped passed: ${JSON.stringify([earlierFlipped, citedFlipped])}`;
});
check('T007 AC4 a table row and a bold tag are [User] lines: no quote is blocked, a quote of the user passes', () => {
  const results = [
    blockedWith('| [User] | my own rule |', PROBLEMS.noQuote()),
    blockedWith('- **[User]** my own rule', PROBLEMS.noQuote()),
    passes(`| [User] 「${words('typed')}」 |`),
    passes(`- **[User]** 「${words('typed')}」`),
  ];
  return results.every(result => result === true) || JSON.stringify(results);
});
check('T007 AC4 twin: a table row whose first cell is not the tag (an index row) is not checked', () => passes('| [[D001-topic\\|D001]] | [User] lines read anew | todo |'));

// AC7 and the real hook path ---------------------------------------------------------------
setSkillActive(project, 'discussing', SESSION);
const hookPayload = line => writeCall(D001, doc(line));
const runPre = (payload, env = {}) => h.runHook(root, 'adapters/claude/pre-tool-use.js', [], payload, project, env);
const decision = run => {
  const out = run.stdout.trim();
  if (!out) return null;
  try { return JSON.parse(out).hookSpecificOutput || null; } catch { return { unreadable: out }; }
};
check('real path: pre-tool-use.js denies a [User] line with no quote, naming the cause', () => {
  fs.writeFileSync(D001, doc('- note'));
  const run = runPre(hookPayload(`- [User] ${words('typed')}`));
  const output = decision(run);
  if (!output || output.permissionDecision !== 'deny') return `no deny: ${run.stdout} ${run.stderr}`;
  if (/user-quote-guard skipped/.test(run.stderr)) return run.stderr;
  return output.permissionDecisionReason.includes(PROBLEMS.noQuote()) || output.permissionDecisionReason;
});
check('real path: pre-tool-use.js allows a quote of the user\'s typed words with no deny at all', () => {
  const run = runPre(hookPayload(`- [User] 「${words('typed')}」`));
  const output = decision(run);
  if (/user-quote-guard skipped/.test(run.stderr)) return run.stderr;
  return !(output && output.permissionDecision === 'deny') || output.permissionDecisionReason;
});
check('AC7 CRABSHELL_GUARDS_OFF=user-quote-guard switches the block off', () => {
  const run = runPre(hookPayload(`- [User] ${words('typed')}`), { CRABSHELL_GUARDS_OFF: 'user-quote-guard' });
  const output = decision(run);
  return !(output && output.permissionDecision === 'deny') || output.permissionDecisionReason;
});

// Fails open --------------------------------------------------------------------------------
check('fail-open: a payload of the wrong shape is allowed', () => {
  const results = [null, {}, { tool_input: 'text' }, { tool_name: 'Write', tool_input: { file_path: 7, content: '- [User] x' } }].map(payload => decide(payload));
  return results.every(result => result === null) || JSON.stringify(results);
});

report.finish();
