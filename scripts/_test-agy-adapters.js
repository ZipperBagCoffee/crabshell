'use strict';

// Basic payload tests for all 5 Antigravity CLI (agy) hook adapters,
// root hooks.json wiring, and scripts/install-agy.js --dry-run (D209_T004 T1).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sessionKey } = require('./core/session-state');

const repoRoot = path.resolve(__dirname, '..');
const agyDir = path.join(__dirname, 'adapters', 'agy');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-agy-adapters-'));

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL: ${name}: ${error.message}`);
  }
}

function runAdapter(name, payload, envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.PROJECT_DIR;
  const res = spawnSync(process.execPath, [path.join(agyDir, name)], {
    cwd: repoRoot,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
    env,
  });
  assert.strictEqual(res.status, 0, `${name} exited ${res.status}: ${res.stderr}`);
  return { res, json: JSON.parse(res.stdout.trim()) };
}

function makeProject(name) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory', 'sessions'), { recursive: true });
  return dir;
}

try {
  test('root hooks.json wires all 5 agy lifecycle events to existing adapter scripts', () => {
    const hooksConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'hooks.json'), 'utf8'));
    const entry = hooksConfig.crabshell;
    assert.ok(entry && typeof entry === 'object', 'hooks.json must define crabshell');
    const expected = {
      SessionStart: 'scripts/adapters/agy/session-start.js',
      PreInvocation: 'scripts/adapters/agy/pre-invocation.js',
      PreToolUse: 'scripts/adapters/agy/pre-tool-use.js',
      PostToolUse: 'scripts/adapters/agy/post-tool-use.js',
      Stop: 'scripts/adapters/agy/stop.js',
    };
    for (const [eventName, scriptRel] of Object.entries(expected)) {
      const list = entry[eventName];
      assert.ok(Array.isArray(list) && list.length > 0, `missing ${eventName} hooks`);
      const serialized = JSON.stringify(list);
      assert.ok(serialized.includes(scriptRel), `${eventName} must reference ${scriptRel}`);
      assert.ok(fs.existsSync(path.join(repoRoot, scriptRel)), `${scriptRel} must exist`);
    }
  });

  test('agy session-start.js injects memory, and RULES until the first written file puts them in AGENTS.md', () => {
    const project = makeProject('session-start');
    fs.writeFileSync(path.join(project, '.crabshell', 'memory', 'logbook.md'), '## 2026-12-05_0000\n- AGY-MEM-MARKER\n');
    const payload = {
      hookEventName: 'SessionStart',
      conversationId: 'agy-sess-1111',
      workspacePaths: [project],
    };
    const first = runAdapter('session-start.js', payload).json;
    const text1 = first.injectSteps && first.injectSteps[0] && first.injectSteps[0].systemMessage && first.injectSteps[0].systemMessage.systemMessage;
    assert.ok(typeof text1 === 'string' && text1.includes('AGY-MEM-MARKER'), 'first start includes memory');
    assert.ok(text1.includes('## CRITICAL RULES (Core Principles Alignment)'), 'first start includes RULES');
    assert.strictEqual(fs.existsSync(path.join(project, 'AGENTS.md')), false, 'a start makes no AGENTS.md');

    const file = path.join(project, 'app.js');
    fs.writeFileSync(file, 'x\n');
    runAdapter('post-tool-use.js', {
      hookEventName: 'PostToolUse', conversationId: 'agy-sess-1111', workspacePaths: [project],
      toolCall: { id: 'tc0', name: 'write_file', args: { Path: file, Content: 'x\n' } },
    });
    assert.ok(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8').includes('## CRITICAL RULES (Core Principles Alignment)'), 'the first written file brings the rules to AGENTS.md');

    const second = runAdapter('session-start.js', payload).json;
    const text2 = second.injectSteps && second.injectSteps[0] && second.injectSteps[0].systemMessage && second.injectSteps[0].systemMessage.systemMessage;
    assert.ok(text2.includes('AGY-MEM-MARKER'), 'second start keeps memory');
    assert.ok(!text2.includes('## CRITICAL RULES (Core Principles Alignment)'), 'second start omits RULES');
  });

  test('agy pre-invocation.js injects runtime anchors on invocationNum 0 and returns {} on later tool-loop calls', () => {
    const project = makeProject('pre-invocation');
    const first = runAdapter('pre-invocation.js', {
      hookEventName: 'PreInvocation',
      conversationId: 'agy-inv-2222',
      workspacePaths: [project],
      invocationNum: 0,
      lastUserInput: 'What does counter.js do?',
    }).json;
    const text = first.injectSteps && first.injectSteps[0] && first.injectSteps[0].systemMessage && first.injectSteps[0].systemMessage.systemMessage;
    assert.ok(typeof text === 'string' && text.includes('## Project Root Anchor'), 'invocation 0 injects runtime anchors');
    assert.ok(text.includes(project), 'invocation 0 names project root');

    const second = runAdapter('pre-invocation.js', {
      hookEventName: 'PreInvocation',
      conversationId: 'agy-inv-2222',
      workspacePaths: [project],
      invocationNum: 1,
      lastUserInput: 'What does counter.js do?',
    }).json;
    assert.deepStrictEqual(second, {}, 'invocation > 0 returns empty {}');
  });

  test('agy pre-tool-use.js returns ask on benign calls and malformed input, deny on cross-project writes and invalid investigations', () => {
    const project = makeProject('pre-tool-use');
    const otherLogbook = path.join(os.homedir(), 'crabshell-agy-other-project', '.crabshell', 'memory', 'logbook.md');

    const benign = runAdapter('pre-tool-use.js', {
      hookEventName: 'PreToolUse',
      conversationId: 'agy-pre-3333',
      workspacePaths: [project],
      toolCall: { id: 'tc1', name: 'read_file', args: { Path: path.join(project, 'README.md') } },
    }).json;
    assert.deepStrictEqual(benign, { decision: 'ask' });

    const malformed = runAdapter('pre-tool-use.js', { hookEventName: 'PreToolUse', workspacePaths: [project] }).json;
    assert.deepStrictEqual(malformed, { decision: 'ask' });

    const crossWrite = runAdapter('pre-tool-use.js', {
      hookEventName: 'PreToolUse',
      conversationId: 'agy-pre-3333',
      workspacePaths: [project],
      toolCall: { id: 'tc2', name: 'write_file', args: { Path: otherLogbook, Content: 'bad' } },
    }).json;
    assert.strictEqual(crossWrite.decision, 'deny');
    assert.match(crossWrite.reason, /Wrong \.crabshell\/ path/);

    const invFile = path.join(project, '.crabshell', 'investigation', 'I001-check.md');
    const badInv = runAdapter('pre-tool-use.js', {
      hookEventName: 'PreToolUse',
      conversationId: 'agy-pre-3333',
      workspacePaths: [project],
      toolCall: { id: 'tc3', name: 'write_file', args: { Path: invFile, Content: '# I001\n\n## Topic\nMissing constraints\n' } },
    }).json;
    assert.strictEqual(badInv.decision, 'deny');
    assert.match(badInv.reason, /## Constraints/);
  });

  test('agy makes no storage folder for reading another project or for a document command without a title (D238)', () => {
    const project = path.join(tempRoot, 'question-only');
    fs.mkdirSync(path.join(project, '.git'), { recursive: true });
    const before = (id, name, args) => runAdapter('pre-tool-use.js', { hookEventName: 'PreToolUse', conversationId: 'agy-ask-7777', workspacePaths: [project], toolCall: { id, name, args } }).json;
    const docs = path.join(repoRoot, 'scripts', 'codex-docs.js').replace(/\\/g, '/');
    before('q1', 'read_file', { Path: path.join(os.homedir(), 'crabshell-agy-other-project', '.crabshell', 'project.md') });
    before('q2', 'run_command', { CommandLine: `node "${docs}" discussion --help` });
    assert.deepStrictEqual(fs.readdirSync(project), ['.git']);
    before('w1', 'run_command', { CommandLine: `node "${docs}" discussion "New work" --project-dir="${project.replace(/\\/g, '/')}"` });
    assert.ok(fs.existsSync(path.join(project, '.crabshell')), 'a command that writes a document is recorded');
  });

  test('agy records the opened skill and increments the session counter', () => {
    const project = makeProject('post-tool-use');
    const convId = 'agy-post-4444';

    const out = runAdapter('post-tool-use.js', {
      hookEventName: 'PostToolUse',
      conversationId: convId,
      workspacePaths: [project],
      toolCall: {
        id: 'tc4',
        name: 'read_file',
        args: { Path: path.join(repoRoot, 'skills', 'discussing', 'SKILL.md') },
      },
    }).json;
    assert.deepStrictEqual(out, {});

    assert.deepStrictEqual(require('./core/skill-flag').loadedSkills(project, convId), ['discussing']);

    const counterPath = path.join(project, '.crabshell', 'memory', 'session-state', sessionKey(convId), 'counter.json');
    assert.strictEqual(JSON.parse(fs.readFileSync(counterPath, 'utf8')).counter, 1);
  });

  test('agy captures work and allows Stop even with an open ticket', () => {
    const project = makeProject('stop-capture');
    const transcript = path.join(tempRoot, 'agy-stop-transcript.jsonl');
    fs.writeFileSync(transcript, [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        source: 'USER_EXPLICIT',
        created_at: '2026-12-05T10:00:00Z',
        content: '<USER_REQUEST>Add helper function in app.js</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-05T10:01:00Z',
        content: 'Added helper function in app.js.',
        tool_calls: [{ name: 'write_file', args: { Path: path.join(project, 'app.js'), Content: 'module.exports = 1;\n' } }],
      }),
    ].join('\n') + '\n');

    const allowRes = runAdapter('stop.js', {
      hookEventName: 'Stop',
      conversationId: 'agy-stop-5555',
      workspacePaths: [project],
      transcriptPath: transcript,
      terminationReason: 'NO_TOOL_CALL',
    }).json;
    assert.deepStrictEqual(allowRes, { decision: 'allow' });
    const logbook = fs.readFileSync(path.join(project, '.crabshell', 'memory', 'logbook.md'), 'utf8');
    assert.ok(logbook.includes('### Agy session'), 'working session appended to logbook.md');
    assert.ok(!logbook.includes('Add helper function in app.js'), 'user request not copied into the logbook (D211)');

    // A session that only asked a question is saved too (D240).
    const askProject = makeProject('stop-question');
    const askTranscript = path.join(tempRoot, 'agy-stop-question.jsonl');
    fs.writeFileSync(askTranscript, [
      { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-05T10:00:00Z', content: '<USER_REQUEST>What does app.js do?</USER_REQUEST>' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-05T10:01:00Z', content: 'It exports the number one.' },
    ].map(line => JSON.stringify(line)).join('\n') + '\n');
    runAdapter('stop.js', { hookEventName: 'Stop', conversationId: 'agy-stop-7777', workspacePaths: [askProject], transcriptPath: askTranscript, terminationReason: 'NO_TOOL_CALL' });
    assert.match(fs.readFileSync(path.join(askProject, '.crabshell', 'memory', 'logbook.md'), 'utf8'), /It exports the number one\./);
    // That conversation already holds what it just said (D241).
    const [saved] = [...fs.readFileSync(path.join(askProject, '.crabshell', 'memory', 'logbook.md'), 'utf8').matchAll(/^## (.+)$/gm)].map(match => match[1]);
    assert.ok(require('./core/logbook-seen').readLogbookSeen(askProject, 'agy-stop-7777').has(saved), 'the save is on the session\'s own record');

    const openProject = makeProject('stop-open-ticket');
    fs.mkdirSync(path.join(openProject, '.crabshell', 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(openProject, '.crabshell', 'ticket', 'INDEX.md'), '| D001_T001 | task | in-progress |');
    const convId = 'agy-stop-6666';
    runAdapter('pre-invocation.js', {
      hookEventName: 'PreInvocation',
      conversationId: convId,
      workspacePaths: [openProject],
      invocationNum: 0,
      lastUserInput: 'Implement D001_T001 now.',
    });
    const openRes = runAdapter('stop.js', {
      hookEventName: 'Stop',
      conversationId: convId,
      workspacePaths: [openProject],
      terminationReason: 'NO_TOOL_CALL',
      lastUserInput: 'Implement D001_T001 now.',
    }).json;
    assert.strictEqual(openRes.decision, 'allow');
  });

  test('scripts/install-agy.js --dry-run validates manifest and hooks.json without executing agy', () => {
    const res = spawnSync(process.execPath, [
      path.join(__dirname, 'install-agy.js'),
      '--dry-run',
      `--plugin-root=${repoRoot}`,
      '--agy=agy',
    ], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);
    assert.ok(res.stdout.includes('plugin root:'), res.stdout);
    assert.ok(res.stdout.includes('agy plugin install'), res.stdout);
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
