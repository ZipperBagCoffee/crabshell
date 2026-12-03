'use strict';
// D194_T003: doc-watchdog gates only when regressing is active, records code edits
// while regressing is off, resets on document writes, and skips outside files.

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

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-hotpath-'));
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
  return dir;
}

// ---- Child mode: doc-watchdog in a fresh process ----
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

// ---- doc-watchdog ----
test('AC3 gate with regressing inactive returns null', () => {
  const dir = makeProject();
  try { const out = runWatchdog(dir, 'gate-inactive'); assert(out.gate === null, JSON.stringify(out)); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AC3 recording a document write resets the count', () => {
  const dir = makeProject();
  try {
    runWatchdog(dir, 'record-doc');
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
    runWatchdog(dir, 'record-code');
    const states = watchdogState(dir);
    assert(states.length === 1 && states[0].editsSinceDocUpdate === 1, JSON.stringify(states));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('AC3 (negative) edits made before regressing turned on still count in the verdict', () => {
  const dir = makeProject();
  try {
    const out = runWatchdog(dir, 'midway');
    assert(out.gate && /5 code edits/.test(out.gate.context), JSON.stringify(out));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
