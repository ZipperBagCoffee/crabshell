'use strict';
// D194_T003: PostToolUse does not spin on calls that cannot matter.
//  - A read, an edit or an undeclared shell call takes no verification-state lock; a declared
//    check still records, and an interrupted shell call still invalidates the session's checks.
//  - doc-watchdog loads the runner's project-state module only when it must: never for a
//    gate while regressing is off, never for a call that writes a document.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS: ' + name); passed++; } catch (e) { console.log('FAIL: ' + name + ' - ' + e.message); failed++; }
}
function assert(condition, message) { if (!condition) throw new Error(message || 'assertion failed'); }

const RUNNER_MODULE = path.join('runner', 'project-state.js');
const runnerLoaded = () => Object.keys(require.cache).some(key => key.endsWith(RUNNER_MODULE));

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-hotpath-'));
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.crabshell', 'verification'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.crabshell', 'verification', 'manifest.json'), JSON.stringify({ tools: { unit: 'node scripts/unit.js' } }));
  return dir;
}

// ---- Child mode: doc-watchdog in a process with an empty require cache ----
if (process.argv[2] === 'watchdog') {
  const [, , , projectDir, scenario] = process.argv;
  const dw = require('./doc-watchdog');
  const base = { session_id: 'hotpath-session', prompt_id: 'hotpath-turn' };
  const code = { ...base, tool_name: 'Write', tool_input: { file_path: 'scripts/foo.js', content: 'x' } };
  const doc = { ...base, tool_name: 'Write', tool_input: { file_path: '.crabshell/ticket/T001-x.md', content: 'x' } };
  const other = { ...base, tool_name: 'Write', tool_input: { file_path: path.join(os.tmpdir(), 'outside-the-project.txt'), content: 'x' } };
  const out = {};
  if (scenario === 'gate-inactive') out.gate = dw.gateEdit(code, projectDir);
  if (scenario === 'record-doc') dw.recordEdit(doc, projectDir);
  if (scenario === 'record-other') dw.recordEdit(other, projectDir);
  if (scenario === 'record-code') dw.recordEdit(code, projectDir);
  if (scenario === 'midway') {
    for (let i = 0; i < 5; i++) dw.recordEdit(code, projectDir);
    fs.writeFileSync(path.join(projectDir, '.crabshell', 'memory', 'regressing-state.json'), JSON.stringify({ active: true, ticketIds: [] }));
    out.gate = dw.gateEdit(code, projectDir);
  }
  out.runner = runnerLoaded();
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

function runWatchdog(projectDir, scenario) {
  return JSON.parse(execFileSync(process.execPath, [__filename, 'watchdog', projectDir, scenario], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir } }));
}
function watchdogState(projectDir) {
  const stateDir = path.join(projectDir, '.crabshell', 'memory', 'session-state');
  if (!fs.existsSync(stateDir)) return [];
  const found = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full); else if (e.name === 'doc-watchdog.json') found.push(JSON.parse(fs.readFileSync(full, 'utf8')));
  });
  walk(stateDir);
  return found;
}

// ---- verification record: count the lock takes by replacing the lock module ----
const lockModule = require.resolve('./core/state-lock');
let lockTakes = 0;
require.cache[lockModule] = { id: lockModule, filename: lockModule, loaded: true, exports: { withStateLock: (file, action) => { lockTakes++; return action(); }, createStateLock: () => null } };
const { recordVerification } = require('./verification-sequence');
const { POST_CHECKS, FAILURE_CHECKS } = require('./adapters/claude/post-tool-use');
const { currentCheck } = require('./core/check-history');

const project = makeProject();
const statePath = path.join(project, '.crabshell', 'memory', 'verification-state.json');
const session = { session_id: 'hotpath-session', turn_id: 'hotpath-turn-1', cwd: project };
const shell = (command, extra = {}) => ({ ...session, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok', stderr: '', interrupted: false }, ...extra });
const takesFor = payload => { const before = lockTakes; recordVerification(payload, project, {}); return lockTakes - before; };

test('AC1 a Read call takes no verification-state lock', () => {
  assert(takesFor({ ...session, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: path.join(project, 'a.txt') }, tool_response: { content: 'x' } }) === 0, 'lock taken');
});
test('AC1 an Edit call takes no verification-state lock', () => {
  assert(takesFor({ ...session, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(project, 'a.js'), old_string: 'a', new_string: 'b' }, tool_response: { filePath: 'a.js' } }) === 0, 'lock taken');
});
test('AC1 an undeclared Bash call takes no lock and writes no state', () => {
  assert(takesFor(shell('ls -la')) === 0, 'lock taken');
  assert(!fs.existsSync(statePath), 'state file written');
});
test('AC1 a declared check still takes the lock and records', () => {
  assert(takesFor(shell('node scripts/unit.js')) === 1, 'lock not taken');
  const check = currentCheck(JSON.parse(fs.readFileSync(statePath, 'utf8')));
  assert(check && check.passed === true && check.command === 'node scripts/unit.js', 'check not recorded: ' + JSON.stringify(check));
});
test('AC1 the dispatcher routes only shell calls to verification-record', () => {
  const entry = list => list.find(check => check.name === 'verification-record');
  for (const list of [POST_CHECKS, FAILURE_CHECKS]) {
    assert(typeof entry(list).accepts === 'function', 'no accepts');
    assert(entry(list).accepts(shell('ls')) === true, 'shell refused');
    assert(entry(list).accepts({ tool_name: 'Read', tool_input: { file_path: 'a.txt' } }) === false, 'Read accepted');
  }
});
test('AC2 an interrupted shell call still invalidates the session check', () => {
  assert(currentCheck(JSON.parse(fs.readFileSync(statePath, 'utf8'))).passed === true, 'precondition');
  const take = takesFor(shell('ls', { is_interrupt: true }));
  assert(take === 1, 'interrupt did not take the lock: ' + take);
  const after = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert(!currentCheck(after) || currentCheck(after).passed !== true, 'check still valid');
});
test('AC2 an interrupted declared call (tool_response.interrupted) is handled before the manifest lookup', () => {
  const take = takesFor(shell('node scripts/unit.js', { tool_response: { stdout: '', interrupted: true } }));
  assert(take === 1, 'interrupt did not take the lock: ' + take);
});

// ---- doc-watchdog ----
test('AC3 gate with regressing inactive does not load the runner', () => {
  const dir = makeProject();
  try { const out = runWatchdog(dir, 'gate-inactive'); assert(out.gate === null && out.runner === false, JSON.stringify(out)); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AC3 recording a document write does not load the runner and resets the count', () => {
  const dir = makeProject();
  try {
    const out = runWatchdog(dir, 'record-doc');
    assert(out.runner === false, 'runner loaded');
    const states = watchdogState(dir);
    assert(states.length === 1 && states[0].editsSinceDocUpdate === 0 && states[0].lastDocUpdateFile, JSON.stringify(states));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AC3 a file that is neither a document nor project code writes no state', () => {
  const dir = makeProject();
  try { runWatchdog(dir, 'record-other'); assert(watchdogState(dir).length === 0, 'state written'); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AC3 a code edit is still recorded while regressing is off', () => {
  const dir = makeProject();
  try {
    const out = runWatchdog(dir, 'record-code');
    const states = watchdogState(dir);
    assert(out.runner === true && states.length === 1 && states[0].editsSinceDocUpdate === 1, JSON.stringify([out, states]));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AC3 (negative) edits made before regressing turned on still count in the verdict', () => {
  const dir = makeProject();
  try {
    const out = runWatchdog(dir, 'midway');
    assert(out.gate && /5 code edits/.test(out.gate.context), JSON.stringify(out));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

fs.rmSync(project, { recursive: true, force: true });
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
