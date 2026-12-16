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

  if (opts.regressingState) {
    fs.writeFileSync(path.join(memoryDir, 'regressing-state.json'), JSON.stringify(opts.regressingState, null, 2));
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
// Test 8: Contains active regressing state
// ============================================================
test('additionalContext contains active regressing state', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    setupProject(tmpDir, {
      regressingState: {
        active: true,
        phase: 'execution',
        cycle: 1,
        totalCycles: 3,
        planId: 'P099',
        ticketIds: ['P099_T001']
      }
    });
    const { stdout } = runScript(tmpDir);
    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    assert(ctx.includes('Regressing State') || ctx.includes('execution'),
      'should include regressing state, ctx: ' + ctx.substring(0, 400));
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
      regressingState: {
        active: true,
        phase: 'execution',
        cycle: 2,
        totalCycles: 3,
        discussion: 'D082',
        planId: 'P109',
        ticketIds: ['P109_T001']
      }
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
// D137: an active regressing task scope with long documents must not push the end of
// the checklist off the context (the old 6,000-character cap did).
// ============================================================
test('Active regressing scope keeps the whole checklist under the cap', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    setupProject(tmpDir, { regressingState: { active: true, discussion: 'D900', cycle: 2, totalCycles: 10, phase: 'execution', ticketIds: ['D900_T001', 'D900_T002'] } });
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
    assert(context.includes('## Active Worker Task Scope'), 'task scope missing');
    assert(context.includes(lastLine), `checklist end cut off at ${context.length} characters`);
    assert(context.length <= MAX_CONTEXT_CHARS && MAX_CONTEXT_CHARS < 10000, `context ${context.length} over cap ${MAX_CONTEXT_CHARS}`);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// D219: a project concept longer than the cap is shortened; the worker contract and rules stay whole.
// ============================================================
test('Long concept and task scope: worker contract and rules stay whole under the cap', function() {
  const tmpDir = makeTempDir('subagent-test');
  try {
    const concept = Array.from({ length: 400 }, (_, i) => `Concept line ${i} describing the project at length.`).join('\n');
    setupProject(tmpDir, { projectConcept: concept, regressingState: { active: true, discussion: 'D901', cycle: 2, totalCycles: 10, phase: 'execution', ticketIds: ['D901_T001', 'D901_T002'] } });
    const long = label => Array.from({ length: 60 }, (_, i) => `${label} sentence ${i} with enough words to fill the field.`).join(' ');
    const crab = path.join(tmpDir, '.crabshell');
    fs.mkdirSync(path.join(crab, 'discussion'), { recursive: true });
    fs.mkdirSync(path.join(crab, 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(crab, 'discussion', 'D901-long.md'), `# D901\n\n## Intent\n${long('intent')}\n\n## Non-Goals\n${long('non-goal')}\n`);
    for (const id of ['D901_T001', 'D901_T002']) {
      fs.writeFileSync(path.join(crab, 'ticket', `${id}-long.md`), `# ${id}\n\n## Intent\n${long('task')}\n\n## Scope\nIncluded: ${long('included')}\nExcluded: ${long('excluded')}\n\n## Acceptance Criteria\n${long('criterion')}\n`);
    }
    const { buildSubagentContext } = require('./core/subagent-context');
    const { SUBAGENT_CHECKLIST, WORKER_PROMPT_CONTRACT } = require('./shared-context');
    const testCap = 6500; // D229 shrank fixed worker rules from 5,429c to ~2,455c, so test trimming at a tight cap.
    const uncapped = buildSubagentContext(tmpDir, { maxChars: Number.MAX_SAFE_INTEGER });
    assert(uncapped.length > testCap, `fixture must exceed testCap (got ${uncapped.length})`);
    const context = buildSubagentContext(tmpDir, { maxChars: testCap });
    const lastLine = SUBAGENT_CHECKLIST.trim().split('\n').pop();
    const firstContractLine = WORKER_PROMPT_CONTRACT.trim().split('\n')[0];
    assert(context.includes(lastLine), `rules end cut off at ${context.length} characters`);
    assert(context.includes(firstContractLine), 'worker contract start missing');
    assert(context.indexOf(lastLine) < context.indexOf('## Active Worker Task Scope'), 'static rules should precede dynamic task scope');
    assert(context.includes('## Active Worker Task Scope'), 'task scope dropped although only the concept needed shortening');
    assert(context.includes('...\n\n') || context.endsWith('...'), 'shortened part should be marked with ...');
    assert(context.length <= testCap, `context ${context.length} over cap ${testCap}`);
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
