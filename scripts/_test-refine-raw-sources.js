'use strict';
// D194_T001: what the L1 keeps of each transcript entry (refine-raw.js processLine), from
// recorded entry shapes (scripts/fixtures/hook-payloads/user-words/ and refine-raw/), and how
// extract-delta shows the new lines. Twin cases: each changed source beside one that must not
// change.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { processLine } = require('./refine-raw');

const fixtureDir = path.join(__dirname, 'fixtures', 'hook-payloads');
const read = file => JSON.parse(fs.readFileSync(path.join(fixtureDir, file), 'utf8')).records;
const HUMAN = read(path.join('user-words', 'claude-transcript-human-words.json'));
const NEW = read(path.join('user-words', 'claude-transcript-new-sources.json'));
const L1 = read(path.join('refine-raw', 'claude-transcript-l1-sources.json'));
const BULLET = '\u{25c6}'; // the delta line mark (extract-delta.js)

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS: ' + name); }
  catch (error) { failed++; console.log('FAIL: ' + name + ' --- ' + error.message); }
}

const refine = entry => processLine(JSON.stringify(entry));
const textOf = content => (typeof content === 'string' ? content
  : content.filter(part => part.type === 'text').map(part => part.text).join('\n'));

test('a typed, a queued and an accepted-suggestion prompt stay user lines with their text', () => {
  for (const entry of [HUMAN.typed, HUMAN.queued, HUMAN.suggestionAccepted]) {
    const line = refine(entry);
    assert.deepStrictEqual(line, { ts: entry.timestamp, role: 'user', text: textOf(entry.message.content) });
  }
});

test('the compact summary is left out', () => {
  assert.strictEqual(refine(HUMAN.compactSummary), null);
});

test('a skill body (isMeta) is left out', () => {
  assert.strictEqual(NEW.skillLoad.isMeta, true);
  assert.strictEqual(refine(NEW.skillLoad), null);
});

test('a task notification becomes one notice line with its kind and no markup', () => {
  const entry = L1.taskNotification;
  const line = refine(entry);
  assert.strictEqual(line.role, 'notice');
  assert.strictEqual(line.kind, entry.origin.kind);
  assert.strictEqual(line.ts, entry.timestamp);
  assert(!line.text.includes('\n'), 'one line');
  assert(!/<\/?[A-Za-z]/.test(line.text), 'no markup tags: ' + line.text);
  assert(line.text.length < entry.message.content.length, 'shorter than the envelope');
  assert(line.text.startsWith('Agent "generic worker" completed'), 'starts with the first worded line: ' + line.text);
  assert(!line.text.includes('a0000000000000002'), 'one-word lines (ids, paths) left out: ' + line.text);
});

test('a long task notification is cut with a marker, never silently', () => {
  const entry = { ...L1.taskNotification, message: { role: 'user', content: '<task-notification>\n<result>' + 'word '.repeat(400) + '</result>\n</task-notification>' } };
  const line = refine(entry);
  assert.strictEqual(line.role, 'notice');
  assert(/\[\u{2026} \d+ chars cut\]$/u.test(line.text), 'cut marker: ' + line.text.slice(-40));
});

test('another sender of unknown kind (origin present, no kind) is a notice too', () => {
  const line = refine({ ...L1.taskNotification, origin: {} });
  assert.strictEqual(line.role, 'notice');
  assert.strictEqual(line.kind, 'other');
});

test('a notice whose lines are all single words keeps them', () => {
  const line = refine({ ...L1.taskNotification, message: { role: 'user', content: '<event>\n<id>generic-id</id>\n<status>done</status>\n</event>' } });
  assert.strictEqual(line.text, 'generic-id done');
});

test('a prompt the person typed while a turn ran (human queued_command) becomes a user line', () => {
  const entry = HUMAN.queuedCommandHuman;
  assert.deepStrictEqual(refine(entry), { ts: entry.timestamp, role: 'user', text: entry.attachment.prompt });
});

test('a worker\'s queued_command (origin peer) and other attachments are left out', () => {
  assert.strictEqual(refine(HUMAN.queuedCommandPeer), null);
  assert.strictEqual(refine({ type: 'attachment', timestamp: '2026-12-01T10:00:00.000Z', attachment: { type: 'hook_success', content: 'generic' } }), null);
});

test('an older user entry without promptSource or origin stays a user line unchanged', () => {
  const entry = { type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'generic older prompt' } };
  assert.deepStrictEqual(refine(entry), { ts: entry.timestamp, role: 'user', text: 'generic older prompt' });
  const list = { ...entry, message: { role: 'user', content: [{ type: 'text', text: 'generic list prompt' }] } };
  assert.deepStrictEqual(refine(list), { ts: entry.timestamp, role: 'user', text: 'generic list prompt' });
});

test('a claude -p prompt (no origin, promptSource sdk) stays a user line', () => {
  const entry = HUMAN.sdkPrompt;
  assert.deepStrictEqual(refine(entry), { ts: entry.timestamp, role: 'user', text: textOf(entry.message.content) });
});

test('a skill call keeps the skill name; another generic tool call does not get one', () => {
  const skill = refine(L1.skillToolUse);
  assert.strictEqual(skill.role, 'tool');
  assert.strictEqual(skill.name, 'Skill');
  assert.strictEqual(skill.skill, L1.skillToolUse.message.content[0].input.skill);
  const other = refine({ ...L1.skillToolUse, message: { ...L1.skillToolUse.message, content: [{ type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { prompt: 'generic', description: 'generic' } }] } });
  assert.strictEqual(other.skill, undefined);
  // D195: a described call keeps its description instead of its key names.
  assert.strictEqual(other.desc, 'generic');
  assert.strictEqual(other.params, undefined);
});

test('extract-delta shows the notice, the queued prompt and the skill name', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-refine-sources-'));
  const previous = process.env.CLAUDE_PROJECT_DIR;
  try {
    const memory = path.join(dir, '.crabshell', 'memory');
    fs.mkdirSync(path.join(memory, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(memory, 'memory-index.json'), JSON.stringify({ version: 1, current: 'logbook.md', rotatedFiles: [], stats: {}, lastMemoryUpdateTs: '2000-01-01T00:00:00.000Z' }));
    const lines = [HUMAN.typed, L1.taskNotification, HUMAN.queuedCommandHuman, L1.skillToolUse, HUMAN.compactSummary].map(refine).filter(Boolean);
    fs.writeFileSync(path.join(memory, 'sessions', '20261201_100000_generic1.l1.jsonl'), lines.map(line => JSON.stringify(line)).join('\n'));
    process.env.CLAUDE_PROJECT_DIR = dir;
    const result = require('./extract-delta').extractDelta();
    assert.strictEqual(result.success, true, JSON.stringify(result));
    const delta = fs.readFileSync(path.join(memory, 'delta_temp.txt'), 'utf8');
    assert(delta.includes(BULLET + ' Notice(task-notification): Agent "generic worker" completed'), delta);
    assert(delta.includes(BULLET + ' User: ' + HUMAN.queuedCommandHuman.attachment.prompt), delta);
    assert(delta.includes(BULLET + ' Tool(Skill): ' + L1.skillToolUse.message.content[0].input.skill), delta);
    assert(!delta.includes(HUMAN.compactSummary.message.content.slice(0, 40)), 'no compact summary');
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a message typed while a turn ran, delivered after later lines, gets a time after them and keeps its typed time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-refine-late-'));
  try {
    const typed = HUMAN.queuedCommandHuman;
    const later = new Date(Date.parse(typed.timestamp) + 5000).toISOString();
    const l1 = path.join(dir, 'session.l1.jsonl');
    fs.writeFileSync(l1, JSON.stringify({ ts: later, role: 'tool', name: 'Bash', cmd: 'echo' }));
    const transcript = path.join(dir, 'transcript.jsonl');
    const olderAssistant = { type: 'assistant', timestamp: typed.timestamp, message: { role: 'assistant', content: [{ type: 'text', text: 'an answer with an older time' }] } };
    fs.writeFileSync(transcript, JSON.stringify(typed) + '\n' + JSON.stringify(olderAssistant) + '\n');
    const { refineRawSync } = require('./refine-raw');
    refineRawSync(transcript, l1, 0);
    const lines = fs.readFileSync(l1, 'utf8').split('\n').map(line => JSON.parse(line));
    const queued = lines.find(line => line.role === 'user');
    assert.strictEqual(queued.text, typed.attachment.prompt);
    assert(queued.ts > later, 'after the latest line before it: ' + queued.ts);
    assert.strictEqual(queued.typedAt, typed.timestamp);
    // Twin: another line with an older time is not moved, so nothing saved is queued again.
    const answer = lines.find(line => line.role === 'assistant');
    assert.strictEqual(answer.ts, typed.timestamp);
    assert.strictEqual(answer.typedAt, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a late-delivered message after a save still reaches the delta', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-refine-late-delta-'));
  const previous = process.env.CLAUDE_PROJECT_DIR;
  try {
    const typed = HUMAN.queuedCommandHuman;
    const saved = new Date(Date.parse(typed.timestamp) + 5000).toISOString();
    const memory = path.join(dir, '.crabshell', 'memory');
    const sessions = path.join(memory, 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    // The last save took every line up to `saved`, which is after the message was typed.
    fs.writeFileSync(path.join(memory, 'memory-index.json'), JSON.stringify({ version: 1, current: 'logbook.md', rotatedFiles: [], stats: {}, lastMemoryUpdateTs: saved }));
    const l1 = path.join(sessions, '20261201_100000_generic1.l1.jsonl');
    fs.writeFileSync(l1, JSON.stringify({ ts: saved, role: 'tool', name: 'Bash', cmd: 'echo saved' }));
    const transcript = path.join(dir, 'transcript.jsonl');
    fs.writeFileSync(transcript, JSON.stringify(typed) + '\n');
    require('./refine-raw').refineRawSync(transcript, l1, 0);
    process.env.CLAUDE_PROJECT_DIR = dir;
    const result = require('./extract-delta').extractDelta();
    assert.strictEqual(result.success, true, JSON.stringify(result));
    const delta = fs.readFileSync(path.join(memory, 'delta_temp.txt'), 'utf8');
    assert(delta.includes(BULLET + ' User: ' + typed.attachment.prompt), delta);
    assert(!delta.includes('echo saved'), 'the saved line is not queued again');
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the latest time is found even when the L1 ends in one line longer than the end read first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-refine-late-long-'));
  try {
    const typed = HUMAN.queuedCommandHuman;
    const earlier = new Date(Date.parse(typed.timestamp) + 5000).toISOString();
    const latest = new Date(Date.parse(typed.timestamp) + 6000).toISOString();
    const l1 = path.join(dir, 'session.l1.jsonl');
    const longAnswer = { ts: latest, role: 'assistant', text: 'x'.repeat(200 * 1024) };
    fs.writeFileSync(l1, JSON.stringify({ ts: earlier, role: 'tool', name: 'Bash', cmd: 'echo' }) + '\n' + JSON.stringify(longAnswer));
    const transcript = path.join(dir, 'transcript.jsonl');
    fs.writeFileSync(transcript, JSON.stringify(typed) + '\n');
    require('./refine-raw').refineRawSync(transcript, l1, 0);
    const queued = fs.readFileSync(l1, 'utf8').split('\n').map(line => JSON.parse(line)).find(line => line.role === 'user');
    assert(queued.ts > latest, 'after the long last line: ' + queued.ts);
    assert.strictEqual(queued.typedAt, typed.timestamp);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the host note every notification carries is left out of the notice; the result shows', () => {
  const line = refine(L1.taskNotification);
  assert(!line.text.includes('generic note'), 'host note left out: ' + line.text);
  assert(line.text.includes('generic report line one'), 'result kept: ' + line.text);
});

test('a call with a description keeps it; a call with no input makes no line; other calls keep key names', () => {
  const call = input => ({ type: 'assistant', timestamp: '2026-12-01T11:02:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_generic', name: 'GenericTool', input }] } });
  const described = refine(call({ code: 'run()', description: 'Run the generic tests' }));
  assert.strictEqual(described.desc, 'Run the generic tests');
  assert.strictEqual(described.params, undefined);
  assert.strictEqual(refine(call({})), null, 'no input: no line');
  const named = refine(call({ name: 'generic' }));
  assert.strictEqual(named.params, 'name');
  assert.strictEqual(named.desc, undefined);
  const blank = refine(call({ description: '   ' }));
  assert.strictEqual(blank.params, 'description', 'a blank description is not text');
});

test('the delta shows a described call by its description', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-refine-desc-'));
  const previous = process.env.CLAUDE_PROJECT_DIR;
  try {
    const memory = path.join(dir, '.crabshell', 'memory');
    fs.mkdirSync(path.join(memory, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(memory, 'memory-index.json'), JSON.stringify({ version: 1, current: 'logbook.md', rotatedFiles: [], stats: {}, lastMemoryUpdateTs: '2000-01-01T00:00:00.000Z' }));
    const entry = { type: 'assistant', timestamp: '2026-12-01T11:02:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_generic', name: 'GenericTool', input: { code: 'run()', description: 'Run the generic tests' } }] } };
    fs.writeFileSync(path.join(memory, 'sessions', '20261201_100000_generic2.l1.jsonl'), JSON.stringify(refine(entry)));
    process.env.CLAUDE_PROJECT_DIR = dir;
    const result = require('./extract-delta').extractDelta();
    assert.strictEqual(result.success, true, JSON.stringify(result));
    const delta = fs.readFileSync(path.join(memory, 'delta_temp.txt'), 'utf8');
    assert(delta.includes(BULLET + ' Tool(GenericTool): Run the generic tests'), delta);
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log('\nResults: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
process.exit(failed > 0 ? 1 : 0);
