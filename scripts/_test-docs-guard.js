'use strict';
// Test suite for docs-guard.js — checkInvestigationConstraints + subprocess behavior
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

// This repository's own guard and root, wherever it is checked out (D172: no machine path).
const NODE = process.execPath;
const SCRIPT = path.join(__dirname, 'docs-guard.js');
const projectDir = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function unitTest(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL: ${name} — ${e.message}`);
    failed++;
  }
}

/**
 * Run docs-guard.js as a subprocess with given hookData and env overrides.
 * Returns the exit code (0 = allow, 2 = block).
 */
function runScript(hookData, envOverrides) {
  const input = JSON.stringify(hookData);
  const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir, ...envOverrides };
  try {
    execSync(`"${NODE}" "${SCRIPT}"`, {
      input,
      timeout: 5000,
      encoding: 'utf8',
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    return 0;
  } catch (e) {
    return e.status || 1;
  }
}

/**
 * Create a temporary project-like directory with .crabshell/memory/skill-active.json.
 * Returns { dir, flagPath, cleanup }.
 */
function createTempProject(skillName) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-guard-test-'));
  const memDir = path.join(dir, '.crabshell', 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  const flagPath = path.join(memDir, 'skill-active.json');
  if (skillName) {
    fs.writeFileSync(flagPath, JSON.stringify({
      skill: skillName,
      activatedAt: new Date().toISOString(),
      ttl: 900000
    }));
  }
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true }); } catch {} };
  return { dir, flagPath, cleanup };
}

/**
 * Create a temp investigation file inside a temp project's .crabshell/investigation/ dir.
 * Returns { filePath, cleanup }.
 */
function createTempInvestigationFile(projectDir, content) {
  const invDir = path.join(projectDir, '.crabshell', 'investigation');
  fs.mkdirSync(invDir, { recursive: true });
  const filePath = path.join(invDir, 'I_test.md');
  fs.writeFileSync(filePath, content);
  return filePath;
}

// ============================================================
// SECTION 1: Subprocess tests
// ============================================================

console.log('\n--- Subprocess: TC1 — Edit I doc WITH ## Constraints + active skill → exit 0 ---');
unitTest('TC1: Edit I doc WITH ## Constraints + active skill → allow (exit 0)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\n## Constraints\n- fail-open\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC2 — Edit I doc WITHOUT ## Constraints + active skill → exit 2 ---');
unitTest('TC2: Edit I doc WITHOUT ## Constraints + active skill → block (exit 2)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\nNo constraints section here.\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC3 — Write to NON-EXISTENT I doc WITHOUT ## Constraints → exit 2 (D209_T001 B1) ---');
unitTest('TC3: Write to non-existent I doc WITHOUT ## Constraints → block (exit 2)', () => {
  const proj = createTempProject('investigating');
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'I_new_does_not_exist.md');
    try { fs.unlinkSync(filePath); } catch {}
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: filePath, content: '# I001\n## Topic\nNo constraints\n' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC3b: Write to non-existent I doc WITH ## Constraints → allow (exit 0)', () => {
  const proj = createTempProject('investigating');
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'I_new_with_constraints.md');
    try { fs.unlinkSync(filePath); } catch {}
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: filePath, content: '# I001\n\n## Constraints\n- fail-open\n' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC4b: Write adding ## Constraints to existing I doc lacking it → allow (exit 0)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\n## Topic\nNo constraints yet.\n');
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: filePath, content: '# I001\n\n## Constraints\n- ok\n\n## Topic\nFixed.\n' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC4c: Edit adding ## Constraints to existing I doc lacking it → allow (exit 0)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\n## Topic\nNo constraints yet.\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: '## Topic', new_string: '## Constraints\n- ok\n\n## Topic' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC4d: Write deleting ## Constraints from existing valid I doc → block (exit 2)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I002\n\n## Constraints\n- ok\n');
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: filePath, content: '# I002\n\nConstraints removed.\n' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC4e: Edit deleting ## Constraints from existing valid I doc → block (exit 2)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I002\n\n## Constraints\n- ok\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: '## Constraints\n- ok\n', new_string: '' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC4 — Write to EXISTING I doc WITHOUT ## Constraints + active skill → exit 2 ---');
unitTest('TC4: Write to existing I doc WITHOUT ## Constraints + active skill → block (exit 2)', () => {
  const proj = createTempProject('investigating');
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\nExisting file, no constraints.\n');
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: filePath, content: 'x' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC5 — Edit plan/ doc (not investigation) + active skill → exit 0 ---');
unitTest('TC5: Edit plan/ doc (not investigation) + active skill → allow (exit 0)', () => {
  const proj = createTempProject('planning');
  try {
    const planDir = path.join(proj.dir, '.crabshell', 'plan');
    fs.mkdirSync(planDir, { recursive: true });
    const filePath = path.join(planDir, 'P001.md');
    fs.writeFileSync(filePath, '# P001\n\nNo constraints needed here.\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC5b — Edit investigation/INDEX.md + active skill → exit 0 (INDEX excluded) ---');
unitTest('TC5b: Edit investigation/INDEX.md + active skill → allow (exit 0)', () => {
  const proj = createTempProject('investigating');
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'INDEX.md');
    fs.writeFileSync(filePath, '| ID | Topic | Status |\n| I001 | test | open |\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC5c — Edit investigation/INDEX.md + NO skill-active → exit 0 (INDEX bypasses skill check) ---');
unitTest('TC5c: Edit investigation/INDEX.md + NO skill-active → allow (exit 0)', () => {
  const proj = createTempProject(null); // no skill flag
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'INDEX.md');
    fs.writeFileSync(filePath, '| ID | Topic | Status |\n| I001 | test | open |\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC5d — Edit discussion/INDEX.md + NO skill-active → exit 0 (INDEX bypasses skill check) ---');
unitTest('TC5d: Edit discussion/INDEX.md + NO skill-active → allow (exit 0)', () => {
  const proj = createTempProject(null); // no skill flag
  try {
    const discDir = path.join(proj.dir, '.crabshell', 'discussion');
    fs.mkdirSync(discDir, { recursive: true });
    const filePath = path.join(discDir, 'INDEX.md');
    fs.writeFileSync(filePath, '| ID | Topic | Status |\n| D001 | test | open |\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC5e — Edit investigation/I001-test.md WITH ## Constraints + NO skill-active → exit 0 (D207 AC4) ---');
unitTest('TC5e: Edit investigation/I001-test.md WITH ## Constraints + NO skill-active → allow (exit 0)', () => {
  const proj = createTempProject(null); // no skill flag
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'I001-test.md');
    fs.writeFileSync(filePath, '# I001\n\n## Constraints\n- fail-open\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'fail-open', new_string: 'fail-open updated' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- Subprocess: TC6 — Edit I doc WITHOUT ## Constraints + NO active skill → exit 2 ---');
unitTest('TC6: Edit I doc WITHOUT ## Constraints + NO active skill → block (exit 2)', () => {
  const proj = createTempProject(null); // no skill flag
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\nNo constraints, no skill.\n');
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: filePath, old_string: 'old', new_string: 'new' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

// ============================================================
// SECTION 1b: Subprocess tests — Discussion Edit + regressing state
// ============================================================

/**
 * Create a temp project with optional regressing-state.json and optional skill-active flag.
 * Returns { dir, cleanup }.
 */
function createTempProjectWithState(skillName, regressingState) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-guard-disc-'));
  const memDir = path.join(dir, '.crabshell', 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  if (skillName) {
    fs.writeFileSync(path.join(memDir, 'skill-active.json'), JSON.stringify({
      skill: skillName,
      activatedAt: new Date().toISOString(),
      ttl: 900000
    }));
  }
  if (regressingState !== undefined) {
    fs.writeFileSync(path.join(memDir, 'regressing-state.json'), JSON.stringify(regressingState));
  }
  const discDir = path.join(dir, '.crabshell', 'discussion');
  fs.mkdirSync(discDir, { recursive: true });
  const filePath = path.join(discDir, 'D001-test.md');
  fs.writeFileSync(filePath, '# D001\n\n## Intent\nTest\n\n## Discussion Log\n\n---\n### [2026-01-01 00:00] Started\nTest\n');
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true }); } catch {} };
  return { dir, filePath, cleanup };
}

console.log('\n--- TC_D1: Discussion Edit + no regressing-state.json → exit 0 (allow) ---');
unitTest('TC_D1: Discussion Edit + no regressing state → allow (exit 0)', () => {
  const proj = createTempProjectWithState('planning', undefined);
  try {
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: proj.filePath, old_string: '## Intent\nTest', new_string: '## Intent\nUpdated' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- TC_D2: Discussion Edit + regressing active=false → exit 0 (allow) ---');
unitTest('TC_D2: Discussion Edit + regressing active=false → allow (exit 0)', () => {
  const proj = createTempProjectWithState('planning', { active: false, discussion: 'D001', cycle: 1 });
  try {
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: proj.filePath, old_string: '## Intent\nTest', new_string: '## Intent\nUpdated' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- TC_D3: Discussion Edit + regressing active=true (non-discussing skill) → exit 2 (block) ---');
unitTest('TC_D3: Discussion Edit + regressing active=true → block (exit 2)', () => {
  const proj = createTempProjectWithState('planning', { active: true, discussion: 'D001', cycle: 1 });
  try {
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: proj.filePath, old_string: '## Intent\nTest', new_string: '## Intent\nUpdated' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- TC_D4: Discussion Edit + regressing active=true + discussing skill → exit 0 (allow log append) ---');
unitTest('TC_D4: Discussion Edit + regressing active=true + discussing skill → allow (exit 0)', () => {
  const proj = createTempProjectWithState('discussing', { active: true, discussion: 'D001', cycle: 1 });
  try {
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: proj.filePath, old_string: '## Discussion Log', new_string: '## Discussion Log\n\n---\n### [2026-01-01 01:00] Update\nNew entry' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

console.log('\n--- TC_D5: Discussion Write replacing body during regressing → exit 2 (E7) ---');
unitTest('TC_D5: Discussion full Write changing body + regressing active=true → block (exit 2)', () => {
  const proj = createTempProjectWithState(null, { active: true, discussion: 'D001', cycle: 1 });
  try {
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: proj.filePath, content: '# D001\n\n## Intent\nChanged\n\n## Discussion Log\n\n---\n### [2026-01-01 00:00] Started\nTest\n' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `expected exit 2, got ${code}`);
  } finally { proj.cleanup(); }
});
// ============================================================

const { checkInvestigationConstraints } = require('./docs-guard.js');

console.log('\n--- Unit: TC7 — checkInvestigationConstraints ---');

unitTest('TC7a: non-investigation path → null (skip)', () => {
  const result = checkInvestigationConstraints('/some/.crabshell/plan/P001.md', 'edit');
  assert(result === null, `expected null, got ${result}`);
});

unitTest('TC7b: investigation path with ## Constraints → null (OK)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-test-'));
  try {
    const fp = path.join(tmp, 'I001.md');
    fs.writeFileSync(fp, '# Test\n\n## Constraints\n- foo\n');
    const result = checkInvestigationConstraints(fp.replace(/\\/g, '/') + '/../investigation/I001.md', 'edit');
    // Test with actual path containing 'investigation/'
    const invDir = path.join(tmp, 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const invFile = path.join(invDir, 'I001.md');
    fs.writeFileSync(invFile, '# Test\n\n## Constraints\n- foo\n');
    const r2 = checkInvestigationConstraints(invFile, 'edit');
    assert(r2 === null, `expected null for file with Constraints, got ${r2}`);
  } finally { try { fs.rmSync(tmp, { recursive: true }); } catch {} }
});

unitTest('TC7c: investigation path WITHOUT ## Constraints → error string', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-test-'));
  try {
    const invDir = path.join(tmp, 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const fp = path.join(invDir, 'I001.md');
    fs.writeFileSync(fp, '# Test\n\nNo constraints section.\n');
    const result = checkInvestigationConstraints(fp, 'edit');
    assert(typeof result === 'string', `expected error string, got ${result}`);
    assert(result.includes('## Constraints'), `expected mention of ## Constraints in: ${result}`);
  } finally { try { fs.rmSync(tmp, { recursive: true }); } catch {} }
});

unitTest('TC7d: Write object to non-existent investigation file judges incoming content', () => {
  const fp = path.join(os.tmpdir(), 'investigation', 'I_nonexistent_xyz.md');
  try { fs.unlinkSync(fp); } catch {}
  const blocked = checkInvestigationConstraints(fp, { kind: 'whole', content: '# I_new\nNo constraints\n' });
  assert(typeof blocked === 'string' && blocked.includes('## Constraints'), `expected block string, got ${blocked}`);
  const allowed = checkInvestigationConstraints(fp, { kind: 'whole', content: '# I_new\n\n## Constraints\n- ok\n' });
  assert(allowed === null, `expected null when incoming content has Constraints, got ${allowed}`);
});

unitTest('TC7e: Write object to existing investigation file judges incoming content (fix allowed, removal blocked)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-test-'));
  try {
    const invDir = path.join(tmp, 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const fp = path.join(invDir, 'I001.md');
    fs.writeFileSync(fp, '# Test\n\nNo constraints.\n');
    const stillMissing = checkInvestigationConstraints(fp, { kind: 'whole', content: '# Test\nStill missing.\n' });
    assert(typeof stillMissing === 'string', `expected error string, got ${stillMissing}`);
    const fixed = checkInvestigationConstraints(fp, { kind: 'whole', content: '# Test\n\n## Constraints\n- added\n' });
    assert(fixed === null, `expected null when Write adds Constraints, got ${fixed}`);
    const editFixed = checkInvestigationConstraints(fp, { kind: 'edit', oldString: 'No constraints.', newString: '## Constraints\n- added' });
    assert(editFixed === null, `expected null when Edit adds Constraints, got ${editFixed}`);
  } finally { try { fs.rmSync(tmp, { recursive: true }); } catch {} }
});

unitTest('TC7f: investigation path (backslash) WITHOUT ## Constraints → error string', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-test-'));
  try {
    const invDir = path.join(tmp, 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const fp = path.join(invDir, 'I001.md'); // path.join on Windows uses backslashes
    fs.writeFileSync(fp, '# Test\n\nNo constraints.\n');
    // Simulate Windows backslash path
    const backslashPath = fp.replace(/\//g, '\\');
    const result = checkInvestigationConstraints(backslashPath, 'edit');
    assert(typeof result === 'string', `expected error string for backslash path, got ${result}`);
  } finally { try { fs.rmSync(tmp, { recursive: true }); } catch {} }
});

unitTest('TC7g: investigation/INDEX.md without Constraints → error string (INDEX exclusion is main() responsibility, not this function)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-test-'));
  try {
    const invDir = path.join(tmp, 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const fp = path.join(invDir, 'INDEX.md');
    fs.writeFileSync(fp, '| ID | Topic | Status |\n| I001 | test | open |\n');
    const result = checkInvestigationConstraints(fp, 'edit');
    // INDEX.md exclusion is handled by main()'s early return (line ~101), not by this function.
    // The function itself sees a missing ## Constraints and returns an error string.
    assert(typeof result === 'string', `expected error string (no Constraints), got ${result}`);
  } finally { try { fs.rmSync(tmp, { recursive: true }); } catch {} }
});

unitTest('TC7h: unreadable file (non-existent) on Edit → null (fail-open)', () => {
  const fp = '/nonexistent/investigation/I001.md';
  const result = checkInvestigationConstraints(fp, 'edit');
  assert(result === null, `expected null (fail-open) for unreadable file, got ${result}`);
});

// ============================================================
// Summary
// ============================================================

console.log(`\n=== Results: ${passed} passed, ${failed} failed, ${passed + failed} total ===`);
if (failed > 0) {
  process.exit(1);
}
