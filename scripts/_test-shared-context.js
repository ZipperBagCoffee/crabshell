'use strict';

/**
 * _test-shared-context.js — Unit tests for shared-context.js (D207 single-source rules),
 * core/first-turn-context getPostCompactWarning, and core/project-memory readProjectConcept.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); console.log('PASS: ' + name); passed++; }
  catch (e) { console.log('FAIL: ' + name + ' --- ' + e.message); failed++; }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix + '-'));
}

function cleanupDir(dirPath) {
  try { fs.rmSync(dirPath, { recursive: true, force: true }); } catch (e) {}
}

const { ORCHESTRATION_DEFAULTS, WORKER_PROMPT_CONTRACT, SUBAGENT_CHECKLIST } = require('./shared-context');
const { RULES, WORKER_RULE_LINES } = require('./core/rules-text');
const { getPostCompactWarning } = require('./core/first-turn-context');
const { readProjectConcept } = require('./core/project-memory');

test('SUBAGENT_CHECKLIST is derived verbatim from core/rules-text WORKER_RULE_LINES without parent-only lines', function() {
  assert(typeof SUBAGENT_CHECKLIST === 'string' && SUBAGENT_CHECKLIST.length > 0, 'non-empty string');
  assert(SUBAGENT_CHECKLIST.includes('## Worker Rules'), 'has Worker Rules heading');
  for (const line of WORKER_RULE_LINES) {
    assert(SUBAGENT_CHECKLIST.includes(line), 'missing shared line: ' + line.slice(0, 40));
    assert(RULES.includes(line), 'WORKER_RULE_LINES must come from RULES: ' + line.slice(0, 40));
  }
  assert(!SUBAGENT_CHECKLIST.includes('Simple Communication'), 'parent-only communication rule excluded');
  assert(!SUBAGENT_CHECKLIST.includes('Before every answer'), 'parent-only best-answer rule excluded');
});

test('WORKER_PROMPT_CONTRACT has no duplicate batching/gap text or conflicting image rule and stays compact', function() {
  assert(typeof WORKER_PROMPT_CONTRACT === 'string' && WORKER_PROMPT_CONTRACT.includes('## Worker Contract'));
  assert(!WORKER_PROMPT_CONTRACT.includes('Work in batches:'), 'batching rule not duplicated in contract');
  assert(!WORKER_PROMPT_CONTRACT.includes('gives it to a separate short-lived worker'), 'conflicting image rule removed');
  assert(!WORKER_PROMPT_CONTRACT.includes('Do not start other workers.'), 'replaced by brief-gated phrasing');
  assert(WORKER_PROMPT_CONTRACT.includes('spawn sub-workers only if the brief allows it'));
  assert(WORKER_PROMPT_CONTRACT.includes("Work toward the brief's goal") && WORKER_PROMPT_CONTRACT.includes('If its suggested method misses the goal, use another within scope and say why.'), 'the goal comes before the suggested method');
  assert(WORKER_PROMPT_CONTRACT.includes('What the user wants is what their own messages say') && WORKER_PROMPT_CONTRACT.includes('within your role and read/write scope'), 'the user\'s messages decide what is wanted, not the role or scope');
  assert(WORKER_PROMPT_CONTRACT.includes('Look once per batch of changes, as one combined sheet, at what you make for people to see.'), 'a worker looks at what it makes, with or without a ticket');
  assert(WORKER_RULE_LINES.length === 9, 'worker checklist keeps the 9 core execution rules (including Rare errors, Working against a reference, No sabotage, User\'s words and Other agents)');
  assert(SUBAGENT_CHECKLIST.includes("- **User's words**:") && SUBAGENT_CHECKLIST.includes('where nobody can answer (a worker), write it marked as a guess.'), 'worker checklist includes User\'s words');
  // D232: cap = previous 2800 + 792 chars of the restored No sabotage line; D237_T004: + 393 chars of the Other agents line;
  // D239_T001: + 321 chars of the Rare errors line and the goal-first contract; D246: + 674 chars of the user's own messages;
  // D248: + 47 chars, skills are opened again after a compaction; D251_T001: + 1,146 chars of the reference line;
  // D253_T001: + 260 chars, skill files are read to the last line, one per tool call.
  assert(WORKER_PROMPT_CONTRACT.trim().length + SUBAGENT_CHECKLIST.trim().length <= 6433, 'fixed worker context stays compact');
});

test('ORCHESTRATION_DEFAULTS comes from core/rules-text', function() {
  assert(RULES.includes(ORCHESTRATION_DEFAULTS.trim()), 'ORCHESTRATION_DEFAULTS embedded in RULES');
});

test('getPostCompactWarning returns string containing projectDir and POST-COMPACTION WARNING without behavioral rule copy', function() {
  const warning = getPostCompactWarning('/test/dir');
  assert(typeof warning === 'string', 'should be string');
  assert(warning.includes('/test/dir'), 'should contain projectDir');
  assert(warning.includes('POST-COMPACTION WARNING'), 'should contain header');
  assert(!warning.includes("Wait for user's next instruction"), 'compaction alone is not a new approval gate');
  assert(!warning.includes('## Rules Quick-Check'), 'no duplicate rules checklist after compaction');
});

test('readProjectConcept returns empty string when file does not exist', function() {
  const tmpDir = makeTempDir('shared-context-test');
  try {
    fs.mkdirSync(path.join(tmpDir, '.crabshell'), { recursive: true });
    assert(readProjectConcept(tmpDir) === '', 'expected empty string');
  } finally { cleanupDir(tmpDir); }
});

test('readProjectConcept reads first 20 lines up to 1000 chars', function() {
  const tmpDir = makeTempDir('shared-context-test');
  try {
    const crabshellDir = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(crabshellDir, { recursive: true });
    const lines = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}: content here`);
    fs.writeFileSync(path.join(crabshellDir, 'project.md'), lines.join('\n'));
    const result = readProjectConcept(tmpDir);
    assert(result.split(/\r?\n/).length <= 20, 'at most 20 lines');
    assert(result.includes('Line 1:') && !result.includes('Line 21:'));
  } finally { cleanupDir(tmpDir); }
});

test('readProjectConcept respects maxChars limit', function() {
  const tmpDir = makeTempDir('shared-context-test');
  try {
    const crabshellDir = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(crabshellDir, { recursive: true });
    fs.writeFileSync(path.join(crabshellDir, 'project.md'), 'A'.repeat(200));
    assert(readProjectConcept(tmpDir, 20, 100).length <= 100);
  } finally { cleanupDir(tmpDir); }
});

test('readProjectConcept default maxLines=20 maxChars=1000', function() {
  const tmpDir = makeTempDir('shared-context-test');
  try {
    const crabshellDir = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(crabshellDir, { recursive: true });
    fs.writeFileSync(path.join(crabshellDir, 'project.md'), 'Short project description.');
    assert(readProjectConcept(tmpDir) === 'Short project description.');
  } finally { cleanupDir(tmpDir); }
});

test('readProjectConcept returns empty string for empty file', function() {
  const tmpDir = makeTempDir('shared-context-test');
  try {
    const crabshellDir = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(crabshellDir, { recursive: true });
    fs.writeFileSync(path.join(crabshellDir, 'project.md'), '   \n\n  ');
    assert(readProjectConcept(tmpDir) === '');
  } finally { cleanupDir(tmpDir); }
});

console.log('\n' + '='.repeat(50));
console.log('Results: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
console.log('='.repeat(50));
if (failed > 0) process.exit(1);
