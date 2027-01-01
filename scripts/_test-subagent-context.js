'use strict';

/**
 * _test-subagent-context.js — Tests for subagent-context.js
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');

const NODE = process.execPath;
const SCRIPT = path.join(__dirname, 'subagent-context.js');
const { MAX_CONTEXT_CHARS } = require('./core/subagent-context');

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

function setupProject(tmpDir, opts = {}) {
  const crabshellDir = path.join(tmpDir, '.crabshell');
  const memoryDir = path.join(crabshellDir, 'memory');
  fs.mkdirSync(memoryDir, { recursive: true });

  if (opts.projectConcept) {
    fs.writeFileSync(path.join(crabshellDir, 'project.md'), opts.projectConcept);
  }
}

function runScript(projectDir, hookData = {}) {
  const input = JSON.stringify(hookData);
  try {
    const result = execSync(`"${NODE}" "${SCRIPT}"`, {
      input,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...process.env, HOOK_DATA: input, CLAUDE_PROJECT_DIR: projectDir },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    return { exitCode: 0, stdout: result, stderr: '' };
  } catch (e) {
    return { exitCode: e.status || 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

// ============================================================
// Test 1: Exits 0 (fail-open)
// ============================================================
test('Exits 0 (fail-open)', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const { exitCode } = runScript(tmpDir);
    assert(exitCode === 0, 'expected exit 0, got ' + exitCode);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 2: Outputs valid JSON
// ============================================================
test('Outputs valid JSON', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const { exitCode, stdout } = runScript(tmpDir);
    assert(exitCode === 0, 'expected exit 0');
    let parsed;
    try { parsed = JSON.parse(stdout.trim()); } catch (e) { throw new Error('output is not valid JSON: ' + stdout.substring(0, 200)); }
    assert(typeof parsed === 'object', 'output should be JSON object');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 3: JSON has correct hookSpecificOutput structure
// ============================================================
test('JSON has hookSpecificOutput.hookEventName = SubagentStart', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    assert(parsed.hookSpecificOutput, 'should have hookSpecificOutput');
    assert(parsed.hookSpecificOutput.hookEventName === 'SubagentStart',
      'hookEventName should be SubagentStart, got: ' + parsed.hookSpecificOutput.hookEventName);
    assert(typeof parsed.hookSpecificOutput.additionalContext === 'string',
      'additionalContext should be string');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 4: additionalContext under 2000 chars
// ============================================================
test('additionalContext is under the native hook budget', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    setupProject(tmpDir, { projectConcept: 'Test project with a very long description. '.repeat(50) });
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    assert(ctx.length <= MAX_CONTEXT_CHARS, 'additionalContext should be <= ' + MAX_CONTEXT_CHARS + ' chars, got ' + ctx.length);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 5: Contains the worker contract and the worker checklist, not the parent-only lines
// ============================================================
test('additionalContext contains the worker contract and the worker checklist, without parent-only lines', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    // Every line of the worker contract and the worker checklist reaches the worker (taken from
    // the source, so a reworded line still passes — D151_T005). The parent-only lines (the user's
    // approval, the Plan, starting workers, the reply format) stay out (D188_T002).
    const { WORKER_PROMPT_CONTRACT, SUBAGENT_CHECKLIST } = require('./shared-context');
    const toLines = text => text.split('\n').map(line => line.trim()).filter(Boolean);
    const workerLines = toLines(SUBAGENT_CHECKLIST);
    const missing = toLines(WORKER_PROMPT_CONTRACT + '\n' + SUBAGENT_CHECKLIST).filter(line => !ctx.includes(line));
    const notWorker = ['- **Anti-Deception**:', '- **Code**:'].filter(label => !workerLines.some(line => line.startsWith(label)));
    assert(missing.length === 0, 'missing from the worker context: ' + missing.slice(0, 2).join(' | '));
    assert(!ctx.includes('Simple Communication'), 'parent-only communication rule in worker context');
    assert(!ctx.includes('Before every answer'), 'parent-only best-answer rule in worker context');
    assert(notWorker.length === 0, 'worker rules missing: ' + notWorker.join(' | '));
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 6: Contains project root anchor
// ============================================================
test('additionalContext contains project root anchor', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    // Should mention the project dir (normalized with forward slashes)
    const expectedDir = tmpDir.replace(/\\/g, '/');
    assert(ctx.includes(expectedDir) || ctx.includes(tmpDir),
      'should contain project root, ctx: ' + ctx.substring(0, 300));
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 7: Contains project concept when project.md exists
// ============================================================
test('additionalContext contains project concept', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    setupProject(tmpDir, { projectConcept: 'UniqueProjectConceptXYZ789' });
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    assert(ctx.includes('UniqueProjectConceptXYZ789'), 'should include project concept, ctx: ' + ctx.substring(0, 400));
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 9: Logs to stderr with [CRABSHELL] SubagentStart prefix
// ============================================================
test('Logs SubagentStart to stderr', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const input = JSON.stringify({});
    const { spawnSync } = require('child_process');
    const result = spawnSync(NODE, [SCRIPT], {
      input,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...process.env, HOOK_DATA: input, CLAUDE_PROJECT_DIR: tmpDir }
    });
    const stderrOut = result.stderr || '';
    assert(stderrOut.includes('[CRABSHELL] SubagentStart'), 'stderr should contain [CRABSHELL] SubagentStart, got: ' + stderrOut);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 10: additionalContext contains model routing
// ============================================================
test('additionalContext omits standalone Model Routing table from worker injection (D207 Gap A f4)', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const padding = Array.from({ length: 22 }, (_, i) => `Concept detail line ${i + 1}.`).join('\n');
    setupProject(tmpDir, {
      projectConcept: padding + '\n\n## Model Routing\n| Tier | Model | When |\n|------|-------|------|\n| T1 | Opus | Analysis |\n| T2 | Sonnet | Implementation |\n| T3 | Haiku | Summarization |'
    });
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    assert(!ctx.includes('## Model Routing'), 'should not inject standalone Model Routing table to workers');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 11: model routing stays within 2000 char budget
// ============================================================
test('model routing stays within the native hook budget', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const routingSection = '\n\n## Model Routing\n| Tier | Model | When |\n|------|-------|------|\n| T1 | Opus | Analysis, planning, judgment, cross-review |\n| T2 | Sonnet | Implementation, verification, mechanical tasks |\n| T3 | Haiku | Summarization (memory pipeline only) |';
    setupProject(tmpDir, {
      projectConcept: 'Full project with all sections.' + routingSection,
    });
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    assert(ctx.length <= MAX_CONTEXT_CHARS, 'additionalContext should be <= ' + MAX_CONTEXT_CHARS + ' chars with routing, got ' + ctx.length);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Test 12: missing model routing section handled gracefully
// ============================================================
test('missing model routing section handled gracefully', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    // project.md exists but has NO Model Routing section
    setupProject(tmpDir, {
      projectConcept: 'Project without model routing section. Just a normal description.'
    });
    const { exitCode, stdout } = runScript(tmpDir);
    assert(exitCode === 0, 'expected exit 0 when Model Routing section is missing, got ' + exitCode);
    let parsed;
    try { parsed = JSON.parse(stdout.trim()); } catch (e) { throw new Error('output is not valid JSON: ' + stdout.substring(0, 200)); }
    assert(typeof parsed.hookSpecificOutput.additionalContext === 'string',
      'additionalContext should still be a string when Model Routing is missing');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// ============================================================
test('Unselected documents do not supply scope or displace the checklist', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    setupProject(tmpDir);
    const long = label => Array.from({ length: 60 }, (_, i) => `${label} sentence ${i} with enough words to fill the field.`).join(' ');
    const crab = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(path.join(crab, 'discussion'), { recursive: true });
    fs.mkdirSync(path.join(crab, 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(crab, 'discussion', 'D900-long.md'), `# D900\n\n## Intent\n${long('intent')}\n\n## Non-Goals\n${long('non-goal')}\n`);
    for (const id of ['D900_T001', 'D900_T002']) {
      fs.writeFileSync(path.join(crab, 'ticket', `${id}-long.md`), `# ${id}\n\n## Intent\n${long('task')}\n\n## Scope\nIncluded: ${long('included')}\nExcluded: ${long('excluded')}\n\n## Acceptance Criteria\n${long('criterion')}\n`);
    }
    const { buildSubagentContext } = require('./core/subagent-context');
    const { SUBAGENT_CHECKLIST } = require('./shared-context');
    const context = buildSubagentContext(tmpDir);
    const lastLine = SUBAGENT_CHECKLIST.trim().split('\n').pop();
    assert(!context.includes('## Active Worker Task Scope') && !context.includes('criterion sentence'));
    assert(context.includes(lastLine), `checklist end cut off at ${context.length} characters`);
    assert(context.length <= MAX_CONTEXT_CHARS && MAX_CONTEXT_CHARS < 10000, `context ${context.length} over cap ${MAX_CONTEXT_CHARS}`);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// D219: a project concept longer than the cap is shortened; the worker contract and rules stay whole.
// ============================================================
test('Long concept: worker contract and rules stay whole under the cap', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const concept = Array.from({ length: 400 }, (_, i) => `Concept line ${i} describing the project at length.`).join('\n');
    setupProject(tmpDir, { projectConcept: concept });
    const { buildSubagentContext } = require('./core/subagent-context');
    const { SUBAGENT_CHECKLIST, WORKER_PROMPT_CONTRACT } = require('./shared-context');
    // Leave room for only half of the actual concept to exercise trimming.
    const raw = buildSubagentContext(tmpDir, { maxChars: Number.MAX_SAFE_INTEGER });
    const testCap = Math.floor((raw.length + raw.indexOf('## Project Concept')) / 2);
    const uncapped = buildSubagentContext(tmpDir, { maxChars: Number.MAX_SAFE_INTEGER });
    assert(uncapped.length > testCap, `fixture must exceed testCap (got ${uncapped.length})`);
    const context = buildSubagentContext(tmpDir, { maxChars: testCap });
    const lastLine = SUBAGENT_CHECKLIST.trim().split('\n').pop();
    const firstContractLine = WORKER_PROMPT_CONTRACT.trim().split('\n')[0];
    assert(context.includes(lastLine), `rules end cut off at ${context.length} characters`);
    assert(context.includes(firstContractLine), 'worker contract start missing');
    assert(context.indexOf(lastLine) < context.indexOf('## Project Concept'));
    assert(context.includes('...\n\n') || context.endsWith('...'), 'shortened part should be marked with ...');
    assert(context.length <= testCap, `context ${context.length} over cap ${testCap}`);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// D232_T006 AC2: long confirmed project goal + long parent task still keep the full User's words line uncut.
// ============================================================
test("Long goal and parent task keep the full User's words rule uncut in worker context", function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const longOutcome = Array.from({ length: 40 }, (_, i) => `Outcome detail ${i} explaining the enduring project objective.`).join(' ');
    const longCriteria = Array.from({ length: 12 }, (_, i) => `- G${i + 1}: milestone ${i + 1} with detailed observable exit criterion for verification`).join('\n');
    const projectMd = [
      '# Project',
      Array.from({ length: 25 }, (_, i) => `Concept line ${i} describing architecture and runtime guarantees.`).join('\n'),
      '',
      '## Goal',
      `Outcome: ${longOutcome}`,
      'Done when:',
      longCriteria,
      'Now: G2 — exit: full verification across all hosts (since 2026-12-10)',
      'Not now: out-of-scope legacy migrations',
      'Confirmed: user, 2026-12-16 (rev 1)',
    ].join('\n');
    setupProject(tmpDir, { projectConcept: projectMd });

    const crab = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(path.join(crab, 'discussion'), { recursive: true });
    fs.writeFileSync(path.join(crab, 'discussion', 'INDEX.md'),
      '| ID | Title | Status | Created | Related |\n|---|---|---|---|---|\n| [[D902-long-parent|D902]] | Long parent task for worker context | open | 2026-12-16 | - |\n');
    const longDecision = Array.from({ length: 40 }, (_, i) => `Decision clause ${i} specifying constraints and next actions.`).join(' ');
    fs.writeFileSync(path.join(crab, 'discussion', 'D902-long-parent.md'),
      `---\ntype: discussion\nid: D902\ntitle: "Long parent task for worker context"\nstatus: open\ncreated: 2026-12-16\n---\n\n# D902 - Long parent task\n\n## Intent\n${longDecision}\n\n**Goal:** G2 — milestone 2\n\n## Discussion Log\n\n---\n### [2026-12-16 09:00] Decision\n${longDecision}\n`);

    const sessionId = 'parent-session-d232-t006';
    require('./core/progress-context').refresh(tmpDir);
    require('./core/session-state').writeSelection(tmpDir, sessionId, 'D902');
    // D222_T008: the worker gets the held work only in a turn about it.
    require('./core/turn-state').noteTurnItems(tmpDir, sessionId, ['D902']);

    const { buildSubagentContext } = require('./core/subagent-context');
    const { TASK_HEADING } = require('./core/workflow-context');
    const { WORKER_RULE_LINES } = require('./core/rules-text');
    const userWordsLine = WORKER_RULE_LINES.find(line => line.startsWith("- **User's words**:"));
    assert(userWordsLine && userWordsLine.endsWith('where nobody can answer (a worker), write it marked as a guess.'), 'User\'s words line present in WORKER_RULE_LINES');

    const fullContext = buildSubagentContext(tmpDir, { payload: { session_id: sessionId } });
    assert(fullContext.includes('## Project Goal'), 'long project goal included');
    assert(fullContext.includes(TASK_HEADING) && fullContext.includes('D902'), 'parent task included');
    assert(fullContext.includes(userWordsLine), 'full User\'s words line present with long goal and parent task');
    assert(fullContext.length <= MAX_CONTEXT_CHARS, `context ${fullContext.length} over cap ${MAX_CONTEXT_CHARS}`);

    // Tight cap forces trimming of concept, parent task, and goal; fixed rules including User's words remain uncut.
    // D232: previous 3600 + 792 chars of the restored No sabotage line in the fixed worker rules.
    // D239_T001: + 80 chars, a worker looks once at what it makes for people to see.
    // D246: + 674 chars, handed-out work carries the user's own messages (User's words, Scope, contract).
    // D251_T001: + 1,146 chars, workers get the reference rule; it stays uncut like the other fixed rules.
    // and 11 chars more: looking once per batch of changes.
    // D253_T001: + 260 chars, skill files are read to the last line, one per tool call.
    const tightCap = 4392 + 80 + 674 + 1146 + 11 + 260;
    const referenceLine = WORKER_RULE_LINES.find(line => line.startsWith('- **Working against a reference**:'));
    assert(referenceLine && fullContext.includes(referenceLine), 'the whole reference line reaches a worker with a long goal and parent task');
    assert(fullContext.length > tightCap, `fixture must exceed tightCap (got ${fullContext.length})`);
    const tightContext = buildSubagentContext(tmpDir, { payload: { session_id: sessionId }, maxChars: tightCap });
    assert(tightContext.includes(userWordsLine), 'full User\'s words line stays uncut even under tight cap');
    assert(tightContext.includes(referenceLine), 'the reference line stays uncut even under tight cap');
    assert(tightContext.length <= tightCap, `tight context ${tightContext.length} over tightCap ${tightCap}`);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// Summary
// ============================================================
console.log('\n' + '='.repeat(50));
console.log('Results: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
console.log('='.repeat(50));
if (failed > 0) process.exit(1);
