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
      timeout: 30000,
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
 * Create a temporary project-like directory with .crabshell/memory/.
 * Returns { dir, cleanup }.
 */
function createTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-guard-test-'));
  const memDir = path.join(dir, '.crabshell', 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true }); } catch {} };
  return { dir, cleanup };
}

/**
 * Create a temp investigation file inside a temp project's .crabshell/investigation/ dir.
 * Returns { filePath, cleanup }.
 */
function createTempInvestigationFile(projectDir, content) {
  const invDir = path.join(projectDir, '.crabshell', 'investigation');
  fs.mkdirSync(invDir, { recursive: true });
  const filePath = path.join(invDir, 'I001-test.md');
  fs.writeFileSync(filePath, content);
  return filePath;
}

// ============================================================
// SECTION 1: Subprocess tests
// ============================================================

console.log('\n--- Subprocess: TC1 — Edit I doc WITH ## Constraints → exit 0 ---');
unitTest('TC1: Edit I doc WITH ## Constraints → allow (exit 0)', () => {
  const proj = createTempProject();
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

console.log('\n--- Subprocess: TC2 — Edit I doc WITHOUT ## Constraints → exit 2 ---');
unitTest('TC2: Edit I doc WITHOUT ## Constraints → block (exit 2)', () => {
  const proj = createTempProject();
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
  const proj = createTempProject();
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'I002-new.md');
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
  const proj = createTempProject();
  try {
    const invDir = path.join(proj.dir, '.crabshell', 'investigation');
    fs.mkdirSync(invDir, { recursive: true });
    const filePath = path.join(invDir, 'I002-new.md');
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
  const proj = createTempProject();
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
  const proj = createTempProject();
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
  const proj = createTempProject();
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
  const proj = createTempProject();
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

console.log('\n--- Subprocess: TC4 — Write to EXISTING I doc WITHOUT ## Constraints → exit 2 ---');
unitTest('TC4: Write to existing I doc WITHOUT ## Constraints → block (exit 2)', () => {
  const proj = createTempProject();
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

console.log('\n--- Subprocess: TC5 — Edit plan/ doc (not investigation) → exit 0 ---');
unitTest('TC5: Edit plan/ doc (not investigation) → allow (exit 0)', () => {
  const proj = createTempProject();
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

console.log('\n--- Subprocess: TC5b — Edit investigation/INDEX.md → exit 0 (INDEX excluded) ---');
unitTest('TC5b: Edit investigation/INDEX.md → allow (exit 0)', () => {
  const proj = createTempProject();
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

console.log('\n--- Subprocess: TC5d — Edit discussion/INDEX.md → exit 0 (INDEX excluded) ---');
unitTest('TC5d: Edit discussion/INDEX.md → allow (exit 0)', () => {
  const proj = createTempProject();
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

console.log('\n--- Subprocess: TC5e — Edit investigation/I001-test.md WITH ## Constraints → exit 0 (D207 AC4) ---');
unitTest('TC5e: Edit investigation/I001-test.md WITH ## Constraints → allow (exit 0)', () => {
  const proj = createTempProject();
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

// ============================================================
function createDiscussionProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-guard-disc-'));
  const memDir = path.join(dir, '.crabshell', 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  const discDir = path.join(dir, '.crabshell', 'discussion');
  fs.mkdirSync(discDir, { recursive: true });
  const filePath = path.join(discDir, 'D001-test.md');
  fs.writeFileSync(filePath, '# D001\n\n## Intent\nTest\n\n## Discussion Log\n\n---\n### [2026-01-01 00:00] Started\nTest\n');
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true }); } catch {} };
  return { dir, filePath, cleanup };
}

unitTest('TC_D1: ordinary discussion edits are allowed', () => {
  const proj = createDiscussionProject();
  try {
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: proj.filePath, old_string: '## Intent\nTest', new_string: '## Intent\nUpdated' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC_D4: append a discussion log', () => {
  const proj = createDiscussionProject();
  try {
    const hookData = {
      tool_name: 'Edit',
      tool_input: { file_path: proj.filePath, old_string: '## Discussion Log', new_string: '## Discussion Log\n\n---\n### [2026-01-01 01:00] Update\nNew entry' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC_D5: full discussion writes may update the body', () => {
  const proj = createDiscussionProject();
  try {
    const hookData = {
      tool_name: 'Write',
      tool_input: { file_path: proj.filePath, content: '# D001\n\n## Intent\nChanged\n\n## Discussion Log\n\n---\n### [2026-01-01 00:00] Started\nTest\n' }
    };
    const code = runScript(hookData, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});
// ============================================================

// SECTION 2: which files are investigation documents (D242), and Codex patches
// ============================================================

console.log('\n--- Subprocess: TC7 — only I### documents directly inside investigation/ ---');

// Runs a Write of `content` to a path below a new project and returns the exit code.
function writeBelow(relative, content, projectName = '') {
  const proj = createTempProject();
  try {
    const root = path.join(proj.dir, projectName);
    fs.mkdirSync(path.join(root, '.crabshell', 'memory'), { recursive: true });
    const filePath = path.join(root, relative);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    return runScript({ tool_name: 'Write', tool_input: { file_path: filePath, content } }, { CLAUDE_PROJECT_DIR: root });
  } finally { proj.cleanup(); }
}

unitTest('TC7a: a new I### document without ## Constraints → block, with either slash', () => {
  assert(writeBelow('.crabshell/investigation/I003-new.md', '# I003\nno section\n') === 2, 'backslash path (path.join) should block');
  const proj = createTempProject();
  try {
    const filePath = path.join(proj.dir, '.crabshell', 'investigation', 'I003-new.md').replace(/\\/g, '/');
    const code = runScript({ tool_name: 'Write', tool_input: { file_path: filePath, content: '# I003\nno section\n' } }, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 2, `forward-slash path should block, got ${code}`);
  } finally { proj.cleanup(); }
});

unitTest('TC7b: files kept beside the documents need no ## Constraints → allow', () => {
  for (const relative of ['.crabshell/investigation/notes.md', '.crabshell/investigation/evidence/I003-output.md', '.crabshell/investigation/I003-data.json']) {
    const code = writeBelow(relative, 'raw output\n');
    assert(code === 0, `${relative}: expected exit 0, got ${code}`);
  }
});

unitTest('TC7c: another document of a project whose own folder is named investigation → allow', () => {
  const code = writeBelow('.crabshell/discussion/D001-x.md', '# D001\n## Intent\nx\n', 'investigation');
  assert(code === 0, `expected exit 0, got ${code}`);
});

unitTest('TC7d: the words "## Constraints" inside a sentence are not the section → block', () => {
  const code = writeBelow('.crabshell/investigation/I003-new.md', '# I003\nIt has no ## Constraints yet.\n');
  assert(code === 2, `expected exit 2, got ${code}`);
});

unitTest('TC7e: a Codex patch: Add File is judged by its text, Update File by the file on disk', () => {
  const { evaluateDocsGuard } = require('./docs-guard.js');
  const proj = createTempProject();
  try {
    const filePath = createTempInvestigationFile(proj.dir, '# I001\n\n## Constraints\n- ok\n');
    const judged = patch => evaluateDocsGuard({ tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n' + patch + '\n*** End Patch' }, cwd: proj.dir }, proj.dir);
    const added = path.join(path.dirname(filePath), 'I002-new.md').replace(/\\/g, '/');
    const without = judged('*** Add File: ' + added + '\n+# I002\n+no section');
    assert(without && /## Constraints/.test(without.reason), 'Add File without the section should block');
    assert(judged('*** Add File: ' + added + '\n+# I002\n+## Constraints\n+- ok') === null, 'Add File with the section should pass');
    assert(judged('*** Update File: ' + filePath.replace(/\\/g, '/') + '\n@@\n-- ok\n+- fine') === null, 'an update of a document that has the section should pass');
  } finally { proj.cleanup(); }
});

unitTest('TC7f: an Edit of a file that cannot be read passes (fail-open)', () => {
  const proj = createTempProject();
  try {
    const code = runScript({ tool_name: 'Edit', tool_input: { file_path: path.join(proj.dir, '.crabshell', 'investigation', 'I009-missing.md'), old_string: 'a', new_string: 'b' } }, { CLAUDE_PROJECT_DIR: proj.dir });
    assert(code === 0, `expected exit 0, got ${code}`);
  } finally { proj.cleanup(); }
});

// D235 fix round: a glob is matched part by part without backtracking; a document is a .md
// file directly inside its type's folder.
unitTest('D235: a glob in a shell write is compared with the documents on disk', () => {
  const { checkShellWrite } = require('./docs-guard.js');
  const proj = createDiscussionProject();
  try {
    fs.mkdirSync(path.join(proj.dir, '.crabshell', 'discussion', 'archive'), { recursive: true });
    fs.writeFileSync(path.join(proj.dir, '.crabshell', 'discussion', 'archive', 'D000-old.md'), '# old\n');
    const judged = target => checkShellWrite({ tool_name: 'Bash', tool_input: { command: "sed -i 's/a/b/' " + target }, cwd: proj.dir }, proj.dir);
    const hits = ['.crabshell/discussion/D00?-test.md', '.crabshell/discussion/D001-[st]est.md', '.crabshell/discussion/**', '.crabshell/discussion/*test*',
      '.crabshell/disc*/D001-test.md', '.crabshell/discussion/*', '.crabshell/discussion/D001-test.md'];
    if (process.platform === 'win32') hits.push('.CRABSHELL/DISCUSSION/d001*');
    for (const glob of hits) assert(judged(glob) && /D001-test\.md/.test(judged(glob).reason), 'expected a refusal naming D001-test.md for ' + glob);
    const misses = ['.crabshell/*.md', '.crabshell/discussion/*/x.md', '.crabshell/discussion/D002*', '.crabshell/discussion/D001-[xy]est.md', '.crabshell/discussion/D00?',
      '.crabshell/discussion/archive/*.md', '.crabshell/discussion/archive/D000-old.md', '.crabshell/memory/*'];
    for (const glob of misses) assert(judged(glob) === null, 'expected no refusal for ' + glob + ', got ' + JSON.stringify(judged(glob)));
    const started = Date.now();
    assert(judged('.crabshell/discussion/' + '*'.repeat(25) + 'z') === null, 'a glob of 25 stars that matches nothing is not refused');
    assert(Date.now() - started < 1000, 'a glob of 25 stars took ' + (Date.now() - started) + ' ms');
  } finally { proj.cleanup(); }
});

// ============================================================
// Summary
// ============================================================

console.log(`\n=== Results: ${passed} passed, ${failed} failed, ${passed + failed} total ===`);
if (failed > 0) {
  process.exit(1);
}
