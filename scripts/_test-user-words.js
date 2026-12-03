'use strict';
// D193_T006: core/user-words. The words a person wrote are found in a session transcript:
// compared in squeeze() form (NFKC, quote marks unified, no whitespace), a quote's pieces in
// order inside one person's text, from typed and queued prompts, AskUserQuestion answers, the
// note typed when denying a tool call and the arguments of a typed slash command. Every source
// has a twin of the same shape that Claude or a program wrote and that is not counted. The
// transcript is indexed in session state: later calls read only appended bytes, a spent time
// budget answers 'unknown' and the next call resumes, an index of another version or a file
// shorter than the saved offset is rebuilt. Transcript entries come from
// scripts/fixtures/hook-payloads/user-words/ (recorded shapes, neutral text); entries marked
// "constructed" have no recorded example.

const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { stateFile } = require('./core/session-state');
const words = require('./core/user-words');
const { INDEX_VERSION, STATE_NAME, UNKNOWN, findUserQuotes, findUserWords, squeeze } = words;
const HUMAN = require('./fixtures/hook-payloads/user-words/claude-transcript-human-words.json').records;
const NEW = require('./fixtures/hook-payloads/user-words/claude-transcript-new-sources.json').records;

const report = h.createReporter('user-words');
const check = (name, fn) => {
  let ok = false;
  let detail = '';
  try { const result = fn(); ok = result === true; if (!ok) detail = String(result); } catch (error) { detail = error.stack || error.message; }
  report.check(name, ok, detail);
};

const root = h.makeWorkRoot('user-words');
const project = h.makeProject(root, 'project');
const transcripts = path.join(root, 'transcripts');
fs.mkdirSync(transcripts, { recursive: true });
const SESSION = HUMAN.typed.sessionId;
let fileCount = 0;
const transcript = (entries, name) => {
  const file = path.join(transcripts, name || `t${++fileCount}.jsonl`);
  h.writeTranscript(file, entries);
  return file;
};
const clone = value => JSON.parse(JSON.stringify(value));
const typed = text => ({ ...clone(HUMAN.typed), message: { role: 'user', content: text } });
const find = (file, quotes, options) => findUserQuotes(file, quotes, options);
// 'found' / 'missing' / 'unknown' for one quote.
const lookup = (file, pieces, options) => {
  const result = find(file, [pieces], options);
  if (result === UNKNOWN) return 'unknown';
  return result.found.has(0) ? 'found' : 'missing';
};
const expect = (actual, wanted) => actual === wanted || `expected ${wanted}, got ${actual}`;

// AC1 comparison form ------------------------------------------------------------------------
const formFile = transcript([
  typed('don’t move the ＳＡＶＥ button'),
  typed('call it ″draft″ for now'),
  typed("keep the 'beta' label"),
]);
check('AC1 full-width letters and a curly apostrophe in the person\'s message match plain ones',
  () => expect(lookup(formFile, ["don't move the SAVE button"]), 'found'));
check('AC1 a double prime (U+2033) matches a straight double quote',
  () => expect(lookup(formFile, ['call it "draft" for now']), 'found'));
check('AC1 curly quotes in the quote match straight ones in the message',
  () => expect(lookup(formFile, ['keep the ‘beta’ label']), 'found'));
check('AC1 twin: a different word is not found', () => expect(lookup(formFile, ["don't move the LOAD button"]), 'missing'));
check('AC1 squeeze is the comparison form other modules call', () => expect(squeeze(' a ’b’ ＡＢ\n″c″ '), "a'b'AB\"c\""));

// AC2 pieces in order inside one message ------------------------------------------------------
const orderFile = transcript([
  typed('keep the header blue on every page'),
  typed('first part alpha'),
  typed('second part beta'),
  typed('the red car'),
]);
check('AC2 pieces in order inside one message are found', () => expect(lookup(orderFile, ['keep the header', 'on every page']), 'found'));
check('AC2 twin: the same pieces out of order are not found', () => expect(lookup(orderFile, ['on every page', 'keep the header']), 'missing'));
check('AC2 twin: pieces split across two messages are not found', () => {
  const each = [lookup(orderFile, ['first part']), lookup(orderFile, ['second part'])].join();
  if (each !== 'found,found') return `each piece alone: ${each}`;
  return expect(lookup(orderFile, ['first part', 'second part']), 'missing');
});
check('AC2 twin: a piece may not start inside the one before it', () => expect(lookup(orderFile, ['red', 'red car']), 'missing'));
check('AC2 several quotes in one call: each judged on its own', () => {
  const result = find(orderFile, [['keep the header'], ['nobody wrote this'], [' ', '']]);
  if (result === UNKNOWN) return 'unknown';
  return expect([...result.found].sort().join() + '|' + result.complete, '0|false');
});

// AC3 sources -------------------------------------------------------------------------------
const answer = Object.values(NEW.askAnswer.toolUseResult.answers)[0];
const question = Object.keys(NEW.askAnswer.toolUseResult.answers)[0];
const feedback = NEW.denialFeedback.userFeedback;
const argsOf = record => /<command-args>([\s\S]*?)<\/command-args>/.exec(record.message.content)[1];
const commandEntry = (args, extra = {}) => ({ ...clone(NEW.commandTyped), ...extra, message: { role: 'user', content: NEW.commandTyped.message.content.replace(argsOf(NEW.commandTyped), args) } });
const withoutKeys = (record, keys) => { const copy = clone(record); for (const key of keys) delete copy[key]; return copy; };

// A Bash call whose result echoes the denial wording (the person's words are not in it).
const bashUse = { ...clone(NEW.askToolUse), message: { ...clone(NEW.askToolUse.message), content: [{ type: 'tool_use', id: 'toolu_bash_0001', name: 'Bash', input: { command: 'generic' } }] } };
const bashEcho = text => ({
  ...clone(NEW.denialPlain),
  message: { role: 'user', content: [{ type: 'tool_result', content: text, is_error: true, tool_use_id: 'toolu_bash_0001' }] },
  toolUseResult: { stdout: text, stderr: '', interrupted: false, isImage: false },
});
const denialWords = 'bash echo words after the marker';
const denialEcho = NEW.denialFeedback.message.content[0].content.replace(feedback, denialWords);
// An answers-shaped result of a tool that is not AskUserQuestion (constructed).
const otherAnswers = { ...clone(NEW.askAnswer), message: { role: 'user', content: [{ type: 'tool_result', content: 'generic', tool_use_id: 'toolu_bash_0001' }] }, toolUseResult: { questions: [], answers: { q: 'answer from another tool' } } };
// The exact denial text without the fields Claude Code sets from the person's answer (constructed).
const forgedDenialWords = 'a tool error that copies the denial text';
const forgedDenial = { ...withoutKeys(NEW.denialFeedback, ['userFeedback', 'toolDenialKind', 'permissionDecision']) };
forgedDenial.message.content[0].content = NEW.denialFeedback.message.content[0].content.replace(feedback, forgedDenialWords);
forgedDenial.toolUseResult = `Error: ${forgedDenial.message.content[0].content}`;
// Command entries Claude or a schedule made (constructed: no recorded example has arguments).
const skillArgs = 'skill arguments Claude wrote';
const skillCommand = { ...commandEntry(skillArgs, { promptId: NEW.skillLoad.promptId }), isMeta: true, turnCompanion: true, sourceToolUseID: NEW.skillLoad.sourceToolUseID };
const skillCommandNotMeta = withoutKeys(skillCommand, ['isMeta']);
const scheduledArgs = 'scheduled command arguments';
const scheduledPrompt = id => ({ ...clone(HUMAN.typed), promptId: id, isMeta: true, promptSource: 'system', turnOrigin: 'scheduled', origin: undefined, message: { role: 'user', content: 'generic scheduled prompt' } });
const scheduledAfter = 'scheduled-prompt-after';
const scheduledBefore = 'scheduled-prompt-before';
const scheduledArgsBefore = 'scheduled arguments with the turn first';
// The command-tag entry a skill load writes, as recorded (isMeta, turnCompanion, no
// sourceToolUseID), with arguments added (constructed).
const skillRecordedArgs = 'arguments of a skill load entry';
const skillRecorded = { ...withoutKeys(NEW.skillLoad, ['sourceToolUseID']), message: { role: 'user', content: `<command-message>helper</command-message>\n<command-name>helper</command-name>\n<skill-format>true</skill-format>\n<command-args>${skillRecordedArgs}</command-args>` } };
// The same sources in a session a program runs (entrypoint sdk-cli; constructed).
const programAnswer = 'answer given by a program';
const programAsk = { ...clone(NEW.askToolUse), entrypoint: 'sdk-cli' };
programAsk.message.content[0].id = 'toolu_program_ask_1';
const programAnswerEntry = { ...clone(NEW.askAnswer), entrypoint: 'sdk-cli', toolUseResult: { questions: [], answers: { 'a question': programAnswer } } };
programAnswerEntry.message.content[0].tool_use_id = 'toolu_program_ask_1';
const programNote = 'note given by a program';
const programDenial = { ...clone(NEW.denialFeedback), entrypoint: 'sdk-cli', userFeedback: programNote };
programDenial.message.content[0].content = NEW.denialFeedback.message.content[0].content.replace(feedback, programNote);
programDenial.toolUseResult = `Error: ${programDenial.message.content[0].content}`;
// A command entry another session sent (origin peer; constructed).
const peerArgs = 'peer command arguments';

const sourcesFile = transcript([
  typed('a typed message so the file has a person'),
  NEW.askToolUse, NEW.askAnswer,
  NEW.denialFeedback, NEW.denialPlain,
  bashUse, bashEcho(denialEcho), bashEcho(`Exit code 1\n${denialEcho}`), otherAnswers, forgedDenial,
  NEW.commandTyped, NEW.commandTypedTurn,
  NEW.commandSdk,
  NEW.skillLoad, skillCommand, skillCommandNotMeta, skillRecorded,
  programAsk, programAnswerEntry, programDenial,
  commandEntry(peerArgs, { promptId: 'peer-prompt', origin: { kind: 'peer' } }),
  commandEntry(scheduledArgs, { promptId: scheduledAfter }), scheduledPrompt(scheduledAfter),
  scheduledPrompt(scheduledBefore), commandEntry(scheduledArgsBefore, { promptId: scheduledBefore }),
  HUMAN.queuedCommandPeer,
]);
check('AC3 an AskUserQuestion answer value is the person\'s words (recorded shape, 2.1.308)', () => expect(lookup(sourcesFile, [answer]), 'found'));
check('AC3 twin: the question text (the answers key, Claude\'s words) is not', () => expect(lookup(sourcesFile, [question]), 'missing'));
check('AC3 twin: an answers-shaped result of a tool that is not AskUserQuestion is not (constructed)', () => expect(lookup(sourcesFile, ['answer from another tool']), 'missing'));
check('AC3 the note typed when denying a tool call is the person\'s words (recorded shape, 2.1.316)', () => expect(lookup(sourcesFile, [feedback]), 'found'));
check('AC3 twin: a Bash result echoing the denial wording (toolUseResult an object; content not starting with the denial text) is not',
  () => expect(lookup(sourcesFile, [denialWords]), 'missing'));
check('AC3 twin: the exact denial text and marker without userFeedback (a tool error) is not (constructed)', () => expect(lookup(sourcesFile, [forgedDenialWords]), 'missing'));
check('AC3 the arguments of a slash command the person typed are the person\'s words (recorded shape, 2.1.296)', () => expect(lookup(sourcesFile, [argsOf(NEW.commandTyped)]), 'found'));
check('AC3 twin: the same kind of command run by claude -p (entrypoint sdk-cli, turnOrigin sdk) is not', () => expect(lookup(sourcesFile, [argsOf(NEW.commandSdk)]), 'missing'));
check('AC3 twin: a command entry made by Claude\'s Skill call (sourceToolUseID; with or without isMeta) is not (constructed)', () => expect(lookup(sourcesFile, [skillArgs]), 'missing'));
check('AC3 twin: a command whose prompt is a scheduled turn is not, the turn after or before it (constructed)', () => {
  const results = [lookup(sourcesFile, [scheduledArgs]), lookup(sourcesFile, [scheduledArgsBefore])].join();
  return expect(results, 'missing,missing');
});
check('AC3 twin: a skill load\'s command-tag entry as recorded (isMeta, no sourceToolUseID) with arguments is not (constructed)', () => expect(lookup(sourcesFile, [skillRecordedArgs]), 'missing'));
check('AC3 twin: an AskUserQuestion answer in a session a program runs (entrypoint sdk-cli) is not (constructed)', () => expect(lookup(sourcesFile, [programAnswer]), 'missing'));
check('AC3 twin: a denial note in a session a program runs (entrypoint sdk-cli) is not (constructed)', () => expect(lookup(sourcesFile, [programNote]), 'missing'));
check('AC3 twin: command arguments in an entry another session sent (origin peer) are not (constructed)', () => expect(lookup(sourcesFile, [peerArgs]), 'missing'));
check('AC3 twin: an entry with turnOrigin human but no promptSource (command output) is not', () => expect(lookup(sourcesFile, ['generic command output']), 'missing'));
check('AC3 twin: a worker\'s queued_command (origin peer) is not', () => expect(lookup(sourcesFile, [HUMAN.queuedCommandPeer.attachment.prompt.split(': ').pop()]), 'missing'));
check('AC3 the person-typed command without a later turn entry still counts (a local command)', () => {
  const file = transcript([typed('generic'), commandEntry('words of a local command', { promptId: 'local-prompt' })]);
  return expect(lookup(file, ['words of a local command']), 'found');
});
check('AC3 the earlier sources still count: typed, queued, accepted suggestion, desktop, queued_command (human)', () => {
  const file = transcript(Object.values(HUMAN));
  const kinds = ['typed', 'queued', 'suggestionAccepted', 'desktopPrompt', 'queuedCommandHuman'];
  const text = kind => { const record = HUMAN[kind]; return (record.message ? record.message.content : record.attachment.prompt).split(': ').slice(1).join(': '); };
  const result = find(file, kinds.map(kind => [text(kind)]).concat([[text('compactSummary')], [text('sdkPrompt')]]));
  if (result === UNKNOWN) return 'unknown';
  return expect([...result.found].sort().join(), '0,1,2,3,4');
});

// AC4 index ---------------------------------------------------------------------------------
const LIMIT = 64 * 1024 * 1024;
// Lines of Claude's text until the file is past size bytes.
function addFiller(file, size) {
  const line = JSON.stringify(h.assistantLine(`filler ${'x'.repeat(4000)}`)) + '\n';
  const block = line.repeat(Math.ceil((1024 * 1024) / line.length));
  const fd = fs.openSync(file, 'a');
  try { while (fs.fstatSync(fd).size <= size) fs.writeSync(fd, block); } finally { fs.closeSync(fd); }
}
const indexOptions = (extra = {}) => ({ projectDir: project, sessionId: SESSION, debug: {}, ...extra });
const statePath = stateFile(project, SESSION, STATE_NAME);

const bigFile = transcript([typed('the first words of a long session')], 'big.jsonl');
addFiller(bigFile, LIMIT + 1024 * 1024);
const bigSize = fs.statSync(bigFile).size;
const first = indexOptions();
check('AC4 a person\'s quote at the very start of a transcript larger than 64 MiB is found', () => {
  if (bigSize <= LIMIT) return `file only ${bigSize} bytes`;
  const found = lookup(bigFile, ['the first words of a long session'], first);
  if (found !== 'found') return found;
  if (first.debug.bytesRead !== bigSize) return `read ${first.debug.bytesRead} of ${bigSize}`;
  return first.debug.saved === true || 'the index was not saved';
});
check('AC4 a second call reads only the appended bytes and finds the words in them', () => {
  const appended = JSON.stringify(typed('words added at the end')) + '\n';
  fs.appendFileSync(bigFile, appended);
  const second = indexOptions();
  const found = lookup(bigFile, ['words added at the end'], second);
  if (found !== 'found') return found;
  if (second.debug.bytesRead !== Buffer.byteLength(appended)) return `read ${second.debug.bytesRead} bytes, appended ${Buffer.byteLength(appended)}`;
  return lookup(bigFile, ['the first words of a long session'], indexOptions()) === 'found' || 'the first words were lost';
});
fs.unlinkSync(bigFile);

check('AC4 a spent time budget answers unknown for a missing quote; the next call resumes and finds it', () => {
  const file = transcript([typed('generic opening words')], 'budget.jsonl');
  addFiller(file, 8 * 1024 * 1024);
  h.writeTranscript(file, [typed('words near the end of the file')], true);
  const size = fs.statSync(file).size;
  const spent = indexOptions({ timeBudgetMs: 0, chunkBytes: 1024 * 1024 });
  const early = lookup(file, ['words near the end of the file'], spent);
  if (early !== 'unknown') return `first call: ${early}`;
  if (spent.debug.ended || spent.debug.bytesRead >= size) return `first call read ${spent.debug.bytesRead} of ${size}`;
  const later = indexOptions();
  const found = lookup(file, ['words near the end of the file'], later);
  if (found !== 'found') return `later call: ${found}`;
  const resumed = later.debug.bytesRead === size - spent.debug.offset;
  fs.unlinkSync(file);
  return resumed || `later call read ${later.debug.bytesRead}, expected ${size - spent.debug.offset}`;
});

const smallFile = transcript([typed('words in the original file'), typed('more original words')], 'small.jsonl');
check('AC4 an index of another INDEX_VERSION is rebuilt; words only in the old index are not found', () => {
  if (lookup(smallFile, ['words in the original file'], indexOptions()) !== 'found') return 'not found before';
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const key = Object.keys(state.files).find(name => name.endsWith('/small.jsonl'));
  state.version = INDEX_VERSION - 1;
  state.files[key].texts.push(squeeze('words only in an old index'));
  fs.writeFileSync(statePath, JSON.stringify(state));
  const options = indexOptions();
  const found = lookup(smallFile, ['words only in an old index'], options);
  if (!options.debug.rebuilt || options.debug.bytesRead !== fs.statSync(smallFile).size) return `rebuilt ${options.debug.rebuilt}, read ${options.debug.bytesRead}`;
  return expect(found, 'missing');
});
check('AC4 a file now shorter than the saved offset is rebuilt; words only in the old content are not found', () => {
  if (lookup(smallFile, ['more original words'], indexOptions()) !== 'found') return 'not found before';
  h.writeTranscript(smallFile, [typed('new short')]);
  const options = indexOptions();
  const old = lookup(smallFile, ['more original words'], options);
  if (!options.debug.rebuilt) return 'not rebuilt';
  if (old !== 'missing') return `old words: ${old}`;
  return expect(lookup(smallFile, ['new short'], indexOptions()), 'found');
});
check('AC4 a person\'s line longer than the read buffer is found; a small buffer reads the same as the default', () => {
  const long = `${'a long pasted note '.repeat(400)}the quoted end`;
  const file = transcript([typed('generic'), h.assistantLine('y'.repeat(5000)), typed(long), h.assistantLine('done')]);
  const small = lookup(file, ['the quoted end'], { chunkBytes: 1024 });
  const whole = lookup(file, ['the quoted end']);
  return expect(small + ',' + whole, 'found,found');
});
check('AC4 a last line without its newline counts for this call and is read again later', () => {
  const file = path.join(transcripts, 'unfinished.jsonl');
  fs.writeFileSync(file, JSON.stringify(typed('generic')) + '\n' + JSON.stringify(typed('words without a newline yet')));
  const options = indexOptions();
  const found = lookup(file, ['words without a newline yet'], options);
  if (found !== 'found') return found;
  return options.debug.offset < fs.statSync(file).size || `offset ${options.debug.offset} moved past the unfinished line`;
});
check('AC4 without projectDir and sessionId the file is read and nothing is saved', () => {
  const options = { debug: {} };
  const found = lookup(orderFile, ['first part alpha'], options);
  return expect(found + ',' + options.debug.saved, 'found,false');
});

// Rules kept --------------------------------------------------------------------------------
check('kept: a transcript with no person\'s message answers unknown for a missing quote', () => {
  const file = transcript([HUMAN.sdkPrompt, h.assistantLine('done')]);
  return expect(lookup(file, ['words nobody wrote']), 'unknown');
});
check('kept: a transcript that cannot be read answers unknown', () => expect(lookup(path.join(transcripts, 'missing.jsonl'), ['anything']), 'unknown'));
check('kept: findUserWords returns { found: Set of the given pieces, complete }', () => {
  const result = findUserWords(orderFile, ['first part alpha', 'not there', '   ']);
  if (result === UNKNOWN) return 'unknown';
  return expect([...result.found].join('|') + ',' + result.complete, 'first part alpha,false');
});
// Options that are not an object are ignored: the file is still read.
check('kept: a bad argument answers unknown or a plain result, never throws', () => {
  const results = [findUserQuotes(null, [['x']]), findUserQuotes(orderFile, null), findUserQuotes(orderFile, [['x']], 'options'), findUserWords(7, ['x'])];
  return expect(JSON.stringify(results.map(result => (result === UNKNOWN ? UNKNOWN : [...result.found].length + ':' + result.complete))), '["unknown","0:true","0:false","unknown"]');
});

report.finish();
