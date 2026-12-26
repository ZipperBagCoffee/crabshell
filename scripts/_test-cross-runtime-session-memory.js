'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateSessionStartOutput } = require('./core/memory-context');
const { RULES, syncClaudeMdRules } = require('./core/rules-text');

const repoRoot = path.resolve(__dirname, '..');
const claudeAdapter = path.join(__dirname, 'load-memory.js');
const codexAdapter = path.join(__dirname, 'adapters', 'codex', 'session-start.js');
const codexPostTool = path.join(__dirname, 'adapters', 'codex', 'post-tool-use.js');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell session memory '));
const emptyProject = path.join(tempRoot, 'empty project with spaces');
const noRulesProject = path.join(tempRoot, 'no rules project with spaces');
const memoryProject = path.join(tempRoot, 'memory project with spaces');
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// D220_T003: a SessionStart with pending memory work starts the detached memory worker; its
// claude binary is a fake that fails at once (no real model call), each run waits for the
// worker to end, and the worker's own state file is not memory content.
const { STATE_FILE: WORKER_STATE, workerStatus } = require('./memory-worker');
const FAKE_CLAUDE = path.join(tempRoot, 'failing-claude.js');
fs.writeFileSync(FAKE_CLAUDE, "process.stdin.resume(); process.stdin.on('end', () => process.exit(1));\n");
// Finished: the run the latest start request asked for wrote its end time (a just-started
// worker has not taken its lock yet, so the lock alone is not enough).
function waitForWorker(projectDir) {
  const memory = path.join(projectDir, '.crabshell', 'memory');
  const finished = () => { const { live, state } = workerStatus(memory); return !live && (!state.requestedAt || (state.finishedAt || '') >= state.requestedAt); };
  const end = Date.now() + 20000;
  while (Date.now() < end && !finished()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}

function snapshot(root) {
  const result = {};
  function visit(current, relative = '') {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const childRelative = path.join(relative, entry.name);
      if (entry.name === WORKER_STATE) continue;
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) {
        result[childRelative] = '<directory>';
        visit(child, childRelative);
      } else {
        result[childRelative] = crypto.createHash('sha256').update(fs.readFileSync(child)).digest('hex');
      }
    }
  }
  visit(root);
  return result;
}

function payload(projectDir) {
  return {
    session_id: 'session-memory-fixture',
    transcript_path: null,
    cwd: projectDir,
    hook_event_name: 'SessionStart',
    source: 'startup',
    model: 'fixture-model',
    permission_mode: 'default',
  };
}

function run(adapter, projectDir) {
  const result = spawnSync(process.execPath, [adapter], {
    cwd: projectDir,
    env: { ...process.env, CLAUDE_PROJECT_DIR: adapter === claudeAdapter ? projectDir : '', CLAUDE_BIN: FAKE_CLAUDE },
    input: JSON.stringify(payload(projectDir)),
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  assert.strictEqual(result.status, 0, result.stderr || result.stdout);
  waitForWorker(projectDir);
  const output = JSON.parse(result.stdout.trim());
  assert.strictEqual(validateSessionStartOutput(output), true);
  return output.hookSpecificOutput.additionalContext;
}

function createProject(root, { withRules = true } = {}) {
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gitignore'), '.crabshell/\n');
  if (withRules) {
    syncClaudeMdRules(root);
    syncClaudeMdRules(root, { fileName: 'AGENTS.md' });
  }
}

try {
  createProject(emptyProject);
  createProject(noRulesProject, { withRules: false });
  createProject(memoryProject);
  const memoryRoot = path.join(memoryProject, '.crabshell', 'memory');
  fs.mkdirSync(path.join(memoryRoot, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(memoryProject, '.crabshell', 'project.md'), 'PROJECT_MEMORY_MARKER\n');
  fs.writeFileSync(path.join(memoryRoot, 'logbook.md'), '## Recent\nROLLING_MEMORY_MARKER\n');
  fs.writeFileSync(path.join(memoryRoot, 'latest.summary.json'), JSON.stringify({ overallSummary: 'SUMMARY_MEMORY_MARKER' }));
  fs.writeFileSync(path.join(memoryRoot, 'memory-index.json'), JSON.stringify({
    rotatedFiles: [
      { file: 'old.jsonl', summaryGenerated: false },
      { file: 'latest.jsonl', summaryGenerated: true, summary: 'latest.summary.json' },
    ],
  }));
  fs.writeFileSync(path.join(memoryRoot, 'sessions', 'latest.l1.jsonl'), JSON.stringify({
    role: 'assistant',
    text: 'UNREFLECTED_MEMORY_MARKER ' + 'context '.repeat(12),
  }) + '\n');

  const emptyBefore = snapshot(emptyProject);
  const emptyClaude = run(claudeAdapter, emptyProject);
  const emptyAfterClaude = snapshot(emptyProject);
  const emptyCodex = run(codexAdapter, emptyProject);

  test('empty Claude and Codex SessionStart use the same native memory context', () => {
    assert.strictEqual(emptyClaude, emptyCodex);
    assert.match(emptyClaude, /No memory for empty project with spaces/);
  });

  const outsideStorage = tree => Object.fromEntries(Object.entries(tree).filter(([key]) => key.split(/[\\/]/)[0] !== '.crabshell'));
  test('the first native SessionStart makes the storage folder and nothing else; the next one changes nothing (D240)', () => {
    assert.ok(fs.existsSync(path.join(emptyProject, '.crabshell', 'memory')));
    assert.deepStrictEqual(outsideStorage(emptyAfterClaude), outsideStorage(emptyBefore));
    assert.deepStrictEqual(snapshot(emptyProject), emptyAfterClaude);
  });

  const noRulesBefore = snapshot(noRulesProject);
  const noRulesCodexFirst = run(codexAdapter, noRulesProject); // the project's first session makes the folder
  const noRulesClaude = run(claudeAdapter, noRulesProject);
  const noRulesCodexAgain = run(codexAdapter, noRulesProject);
  const noRulesAfterStarts = snapshot(noRulesProject);

  test('without a project rules block, each Codex SessionStart appends the shared rules outside the memory budget and makes only the storage folder (D240, D242)', () => {
    assert.strictEqual(noRulesCodexFirst, `${noRulesClaude}\n${RULES.trim()}\n`);
    assert.strictEqual(noRulesCodexAgain, noRulesCodexFirst);
    assert.ok(fs.existsSync(path.join(noRulesProject, '.crabshell', 'memory')));
    assert.deepStrictEqual(outsideStorage(noRulesAfterStarts), outsideStorage(noRulesBefore));
  });

  test('the first file Codex writes adds only AGENTS.md; the next SessionStart sends no rules and changes nothing (D242)', () => {
    fs.writeFileSync(path.join(noRulesProject, 'app.js'), 'x\n');
    const written = spawnSync(process.execPath, [codexPostTool], {
      cwd: noRulesProject, env: { ...process.env, CLAUDE_PROJECT_DIR: '' }, encoding: 'utf8', timeout: 60000, windowsHide: true,
      input: JSON.stringify({ session_id: 'session-memory-fixture', turn_id: 'write', cwd: noRulesProject, hook_event_name: 'PostToolUse', tool_name: 'apply_patch',
        tool_input: { command: '*** Begin Patch\n*** Add File: app.js\n+x\n*** End Patch\n' }, tool_response: { exitCode: 0 } }),
    });
    assert.strictEqual(written.status, 0, written.stderr);
    const afterWrite = snapshot(noRulesProject);
    assert.deepStrictEqual(Object.keys(outsideStorage(afterWrite)).filter(key => !(key in noRulesAfterStarts)).sort(), ['AGENTS.md', 'app.js']);
    assert.strictEqual(run(codexAdapter, noRulesProject), noRulesClaude);
    assert.deepStrictEqual(snapshot(noRulesProject), afterWrite);
  });

  const memoryBefore = snapshot(memoryProject);
  const memoryClaude = run(claudeAdapter, memoryProject);
  const memoryCodex = run(codexAdapter, memoryProject);

  test('populated Claude and Codex SessionStart consume one exact memory context', () => {
    assert.strictEqual(memoryClaude, memoryCodex);
    for (const marker of ['PROJECT_MEMORY_MARKER', 'ROLLING_MEMORY_MARKER', 'SUMMARY_MEMORY_MARKER', 'UNREFLECTED_MEMORY_MARKER']) {
      assert.match(memoryClaude, new RegExp(marker));
    }
  });

  test('populated automatic memory load writes only the session\'s record of what it carried (D241)', () => {
    const sessionState = path.join('.crabshell', 'memory', 'session-state');
    assert.deepStrictEqual(Object.fromEntries(Object.entries(snapshot(memoryProject)).filter(([key]) => !key.startsWith(sessionState))), memoryBefore);
  });

  test('divergent source and wrong-event mutations are rejected', () => {
    assert.notStrictEqual(memoryClaude.replace('PROJECT_MEMORY_MARKER', 'DIVERGENT_MEMORY'), memoryCodex);
    assert.throws(() => validateSessionStartOutput({
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: memoryClaude },
    }), /SessionStart/);
  });

  test('stale-memory mutation is rejected by the current-source marker check', () => {
    const staleContext = memoryClaude.replace('ROLLING_MEMORY_MARKER', 'STALE_MEMORY_MARKER');
    assert.doesNotMatch(staleContext, /ROLLING_MEMORY_MARKER/);
    assert.notStrictEqual(staleContext, memoryCodex);
  });

  test('independent sentinel-write mutation is detected by the tree snapshot', () => {
    const sentinel = path.join(emptyProject, 'forbidden-session-write.txt');
    fs.writeFileSync(sentinel, 'mutation');
    assert.notDeepStrictEqual(snapshot(emptyProject), emptyBefore);
    fs.rmSync(sentinel);
  });

  test('test executes both source adapters from this repository', () => {
    assert.strictEqual(path.dirname(claudeAdapter), path.join(repoRoot, 'scripts'));
    assert.strictEqual(path.dirname(path.dirname(path.dirname(codexAdapter))), path.join(repoRoot, 'scripts'));
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
