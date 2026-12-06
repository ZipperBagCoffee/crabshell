'use strict';
// A session that started before the 12-character session key (21.205.0) keeps
// its L1 file and memory-index entry under the old 8-character key. Its first
// save after the update must queue only the conversation written since the last
// save, not the whole transcript again (D210).
const fs = require('fs');
const path = require('path');
const { createReporter, makeProject, makeWorkRoot, memoryPath, runHook, userLine, assistantLine, writeTranscript } = require('./testlib/hook-harness');
const { sessionKey, legacySessionKey } = require('./core/session-state');

const report = createReporter('session-key-upgrade');
const root = makeWorkRoot('key-upgrade');
const project = makeProject(root, 'p');
const sessionId = '41175e10-1b86-401e-8e61-7bab3cacb6b4';
const newKey = sessionKey(sessionId);
const oldKey = legacySessionKey(sessionId);
const transcript = path.join(root, 'transcript.jsonl');
const sessionsDir = memoryPath(project, 'sessions');
const indexPath = memoryPath(project, 'memory-index.json');
const readIndex = () => JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const payload = { session_id: sessionId, transcript_path: transcript, tool_name: 'Read', tool_input: {} };
const save = () => runHook(root, 'counter.js', ['check'], payload, project);

fs.writeFileSync(memoryPath(project, 'config.json'), JSON.stringify({ saveInterval: 1 }));
writeTranscript(transcript, [
  userLine('OLD-001 first request', '2026-12-01T00:00:01.000Z'),
  assistantLine('OLD-002 first answer', '2026-12-01T00:00:02.000Z'),
  userLine('OLD-003 second request', '2026-12-01T00:00:03.000Z'),
]);
save();

// The earlier save was summarized: commit its watermark and clear the queue.
const index = readIndex();
const entry = index.sessionDelta[newKey];
entry.committedTs = entry.pendingTs || entry.committedTs;
delete entry.pendingTs;
index.lastMemoryUpdateTs = entry.committedTs;
delete index.pendingLastProcessedTs;
index.deltaReady = false;
// Lay the state out as 21.204.0 wrote it: everything under the 8-character key.
index.sessionDelta[oldKey] = entry;
delete index.sessionDelta[newKey];
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2));
fs.rmSync(memoryPath(project, 'delta_temp.txt'), { force: true });
for (const file of fs.readdirSync(sessionsDir).filter(f => f.endsWith(`_${newKey}.l1.jsonl`))) {
  fs.renameSync(path.join(sessionsDir, file), path.join(sessionsDir, file.replace(`_${newKey}.`, `_${oldKey}.`)));
}
const stateRoot = memoryPath(project, 'session-state');
fs.renameSync(path.join(stateRoot, newKey), path.join(stateRoot, oldKey));

// After the update the conversation goes on.
writeTranscript(transcript, [
  userLine('NEW-001 request after the update', '2026-12-01T00:10:01.000Z'),
  assistantLine('NEW-002 answer after the update', '2026-12-01T00:10:02.000Z'),
], true);
save();

const delta = fs.existsSync(memoryPath(project, 'delta_temp.txt')) ? fs.readFileSync(memoryPath(project, 'delta_temp.txt'), 'utf8') : '';
report.check('the update save queues the new conversation', delta.includes('NEW-001') && delta.includes('NEW-002'), delta.slice(0, 300));
report.check('the update save does not queue the already saved conversation again', !/OLD-00\d/.test(delta), delta.slice(0, 300));
const l1 = fs.readdirSync(sessionsDir).filter(f => f.endsWith('.l1.jsonl'));
report.check('the session keeps one L1 file, named with the new key', l1.length === 1 && l1[0].endsWith(`_${newKey}.l1.jsonl`), l1.join(', '));
const after = readIndex();
report.check('the index entry moved to the new key', Boolean(after.sessionDelta[newKey]) && !after.sessionDelta[oldKey], JSON.stringify(after.sessionDelta));
report.finish();
