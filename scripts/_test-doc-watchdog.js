// Integration tests for doc-watchdog.js
'use strict';

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const scriptPath = path.join(__dirname, 'doc-watchdog.js');
const nodePath = 'C:/Program Files/nodejs/node.exe';
const projectDir = 'C:\\Users\\user\\Documents\\memory-keeper-plugin';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL: ${name} — ${e.message}`);
    failed++;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label || ''} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// --- Integration test helper ---

// D147_T004: the edit record is per session (core/session-state), so every hook call here
// carries one session and one turn, as the host sends them.
const { MEMORY_DIR, SESSION_STATE_DIR } = require('./constants');
const TEST_SESSION = 'dwtest01-session';
const TEST_TURN = 'dw-turn-1';

function runScript(mode, hookData, env) {
  const json = JSON.stringify({ session_id: TEST_SESSION, prompt_id: TEST_TURN, ...hookData });
  try {
    const result = execSync(
      `"${nodePath}" "${scriptPath}" ${mode}`,
      {
        input: json,
        env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir, ...(env || {}) },
        timeout: 5000,
        encoding: 'utf8'
      }
    );
    return { exitCode: 0, stdout: result };
  } catch (e) {
    return { exitCode: e.status, stdout: e.stdout || '' };
  }
}

// --- Temp project helpers ---

function makeTmpProject() {
  const tmpDir = path.join(os.tmpdir(), 'doc-watchdog-test-' + process.pid + '-' + Date.now());
  const memDir = path.join(tmpDir, '.crabshell', 'memory');
  const ticketDir = path.join(tmpDir, '.crabshell', 'ticket');
  fs.mkdirSync(memDir, { recursive: true });
  fs.mkdirSync(ticketDir, { recursive: true });
  return { tmpDir, memDir, ticketDir };
}

function cleanupTmpProject(tmpDir) {
  try { fs.rmSync(tmpDir, { recursive: true }); } catch {}
}

const { sessionKey } = require('./core/session-state');

function sessionStateFile(memDir, sessionId = TEST_SESSION) {
  return path.join(memDir, SESSION_STATE_DIR, sessionKey(sessionId), 'doc-watchdog.json');
}

function readWatchdogState(memDir, sessionId) {
  try { return JSON.parse(fs.readFileSync(sessionStateFile(memDir, sessionId), 'utf8')); } catch { return null; }
}

function writeWatchdogState(memDir, state, sessionId) {
  const file = sessionStateFile(memDir, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
}

// ============================================================
// TEST 1: record — code file edit → editsSinceDocUpdate increments
// ============================================================

test('record: code file edit → editsSinceDocUpdate increments', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: 'scripts/foo.js', content: 'console.log("hi")' }
    };
    const result = runScript('record', hookData, { CLAUDE_PROJECT_DIR: tmpDir });
    assertEqual(result.exitCode, 0, 'exit code');

    const state = readWatchdogState(memDir);
    assert(state !== null, 'state file should exist');
    assertEqual(state.editsSinceDocUpdate, 1, 'editsSinceDocUpdate');
    assert(state.lastCodeEditFile !== null, 'lastCodeEditFile should be set');
  } finally {
    cleanupTmpProject(tmpDir);
  }
});

// ============================================================
// TEST 2: record — doc file edit → editsSinceDocUpdate resets to 0
// ============================================================

test('record: doc file edit → editsSinceDocUpdate resets to 0', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    // Seed state with 3 edits
    writeWatchdogState(memDir, { editsSinceDocUpdate: 3, lastCodeEditAt: new Date().toISOString(), lastCodeEditFile: 'scripts/bar.js' });
    // D222_T008: a document counts when it exists after the edit, as after a real Edit.
    fs.mkdirSync(path.join(tmpDir, '.crabshell', 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.crabshell', 'ticket', 'P001_T001-some-ticket.md'), 'new\n');

    const hookData = {
      tool_name: 'Edit',
      tool_input: {
        file_path: '.crabshell/ticket/P001_T001-some-ticket.md',
        old_string: 'old',
        new_string: 'new'
      }
    };
    const result = runScript('record', hookData, { CLAUDE_PROJECT_DIR: tmpDir });
    assertEqual(result.exitCode, 0, 'exit code');

    const state = readWatchdogState(memDir);
    assert(state !== null, 'state file should exist');
    assertEqual(state.editsSinceDocUpdate, 0, 'editsSinceDocUpdate should be reset to 0');
    assert(state.lastDocUpdateAt !== null, 'lastDocUpdateAt should be set');
  } finally {
    cleanupTmpProject(tmpDir);
  }
});

// ============================================================
// TEST 3: record — non-code non-doc file → no change to counter
// ============================================================

test('record: non-code non-doc file → no change to counter', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    writeWatchdogState(memDir, { editsSinceDocUpdate: 2, lastCodeEditAt: null, lastCodeEditFile: null });

    // D143_T013: a code file is any project file the runner sees (README included); a
    // file in Crabshell's own storage that is not a workflow document is neither.
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: '.crabshell/memory/notes.md', content: '# Hello' }
    };
    const result = runScript('record', hookData, { CLAUDE_PROJECT_DIR: tmpDir });
    assertEqual(result.exitCode, 0, 'exit code');

    const state = readWatchdogState(memDir);
    // neither code nor a workflow document — counter should stay at 2
    assertEqual(state.editsSinceDocUpdate, 2, 'editsSinceDocUpdate should be unchanged');
  } finally {
    cleanupTmpProject(tmpDir);
  }
});

// ============================================================
// TEST 4: record — INDEX.md edit → does NOT reset counter
// ============================================================

test('record: INDEX.md edit → does NOT reset counter', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    writeWatchdogState(memDir, { editsSinceDocUpdate: 4, lastCodeEditAt: null, lastCodeEditFile: null });

    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: '.crabshell/ticket/INDEX.md', content: '# Index' }
    };
    const result = runScript('record', hookData, { CLAUDE_PROJECT_DIR: tmpDir });
    assertEqual(result.exitCode, 0, 'exit code');

    const state = readWatchdogState(memDir);
    // INDEX.md is excluded — counter should stay at 4
    assertEqual(state.editsSinceDocUpdate, 4, 'editsSinceDocUpdate should be unchanged for INDEX.md');
  } finally {
    cleanupTmpProject(tmpDir);
  }
});

test('T004: a recorded edit needs a session; a call without one records nothing', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    require('./doc-watchdog').recordEdit({ tool_name: 'Write', tool_input: { file_path: path.join(tmpDir, 'scripts', 'foo.js'), content: 'x' } }, tmpDir);
    assertEqual(fs.existsSync(path.join(memDir, SESSION_STATE_DIR)), false, 'no session state');
    assertEqual(fs.existsSync(path.join(memDir, 'doc-watchdog.json')), false, 'no shared file');
  } finally { cleanupTmpProject(tmpDir); }
});

test('D205: recordEdit skips payloads with agent_id while main session edits still count', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    const dw = require('./doc-watchdog');
    dw.recordEdit({ session_id: TEST_SESSION, agent_id: 'worker-1', tool_name: 'Edit', tool_input: { file_path: 'scripts/foo.js', old_string: 'a', new_string: 'b' } }, tmpDir);
    assertEqual(readWatchdogState(memDir), null, 'worker edit creates no watchdog state');
    dw.recordEdit({ session_id: TEST_SESSION, tool_name: 'Edit', tool_input: { file_path: 'scripts/foo.js', old_string: 'a', new_string: 'b' } }, tmpDir);
    assertEqual(readWatchdogState(memDir).editsSinceDocUpdate, 1, 'main edit counts');
    dw.recordEdit({ session_id: TEST_SESSION, agent_id: 'worker-1', tool_name: 'Edit', tool_input: { file_path: 'scripts/bar.js', old_string: 'a', new_string: 'b' } }, tmpDir);
    assertEqual(readWatchdogState(memDir).editsSinceDocUpdate, 1, 'later worker edit does not increment');
  } finally { cleanupTmpProject(tmpDir); }
});

test('a document written by a command belongs to the writing session', () => {
  const { tmpDir, memDir } = makeTmpProject();
  try {
    const file = '.crabshell/ticket/D001_T001-test.md';
    require('./doc-watchdog').recordDocWrite({ session_id: TEST_SESSION }, tmpDir, file);
    assert(readWatchdogState(memDir).docsWritten[file], 'command recorded');
    assertEqual(readWatchdogState(memDir, 'other-session'), null, 'other session stays empty');
  } finally { cleanupTmpProject(tmpDir); }
});

// ============================================================
// SUMMARY
// ============================================================

console.log('');
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
