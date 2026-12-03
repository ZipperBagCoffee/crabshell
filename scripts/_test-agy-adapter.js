'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { validateAgyHookConfig } = require('./adapters/agy/hook-contract');
const { refineRawSync } = require('./refine-raw');
const { inspectSessionTranscript } = require('./core/session-intent');
const { getLastUserMessage } = require('./core/transcript');
const { extractDelta } = require('./extract-delta');

const repoRoot = path.resolve(__dirname, '..');
const agyDir = path.join(__dirname, 'adapters', 'agy');
const sessionStartScript = path.join(agyDir, 'session-start.js');
const preInvocationScript = path.join(agyDir, 'pre-invocation.js');
const preToolUseScript = path.join(agyDir, 'pre-tool-use.js');
const postToolUseScript = path.join(agyDir, 'post-tool-use.js');
const stopScript = path.join(agyDir, 'stop.js');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-agy-test-'));
let passed = 0;

function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function makeProject(name) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  return dir;
}

function runHook(script, payload, extraEnv = {}) {
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [script], {
    cwd: repoRoot,
    env: { ...process.env, PLUGIN_ROOT: repoRoot, ...extraEnv },
    input,
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  });
}

try {
  test('manifest and root hooks.json satisfy agy plugin contract', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, '.antigravity-plugin', 'plugin.json'), 'utf8'));
    const claudeManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.strictEqual(manifest.name, 'crabshell');
    assert.strictEqual(manifest.version, claudeManifest.version);
    assert.ok(manifest.author);
    assert.ok(manifest.repository);
    assert.ok(manifest.homepage);

    const hooks = JSON.parse(fs.readFileSync(path.join(repoRoot, 'hooks.json'), 'utf8'));
    assert.strictEqual(validateAgyHookConfig(hooks), true);
  });

  test('SessionStart injects Crabshell project memory as systemMessage step', () => {
    const proj = makeProject('mem-proj');
    const memDir = path.join(proj, '.crabshell', 'memory');
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'project.md'), 'AGY_PROJECT_MEMORY_TOKEN\n');
    fs.writeFileSync(path.join(memDir, 'logbook.md'), '## 2026-12-03_0100 (local 12-03_0100)\nLOGBOOK_MEMORY_TOKEN\n');

    const res = runHook(sessionStartScript, {
      conversationId: 'agy-sess-0001',
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'SessionStart',
      lastUserInput: 'hello',
    });
    assert.strictEqual(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout.trim());
    assert.ok(Array.isArray(out.injectSteps) && out.injectSteps.length === 1);
    const msg = out.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg, /AGY_PROJECT_MEMORY_TOKEN/);
    assert.match(msg, /LOGBOOK_MEMORY_TOKEN/);
  });

  test('PreInvocation injects turn contract on invocationNum 0 and {} on invocationNum > 0', () => {
    const proj = makeProject('turn-proj');
    const first = runHook(preInvocationScript, {
      conversationId: 'agy-sess-0002',
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput: 'Implement feature X',
    });
    assert.strictEqual(first.status, 0, first.stderr);
    const firstOut = JSON.parse(first.stdout.trim());
    assert.ok(Array.isArray(firstOut.injectSteps) && firstOut.injectSteps.length === 1);
    const msg = firstOut.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg, /## Crabshell Turn Contract/);
    assert.match(msg, /## Project Root Anchor/);

    const second = runHook(preInvocationScript, {
      conversationId: 'agy-sess-0002',
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PreInvocation',
      invocationNum: 1,
      initialNumSteps: 3,
      lastUserInput: 'Implement feature X',
    });
    assert.strictEqual(second.status, 0, second.stderr);
    assert.deepStrictEqual(JSON.parse(second.stdout.trim()), {});
  });

  test('PreToolUse returns ask for normal read_file and denies direct .crabshell/discussion/X.md write', () => {
    const proj = makeProject('guard-proj');
    const sid = 'agy-sess-0003';

    const readRes = runHook(preToolUseScript, {
      conversationId: sid,
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PreToolUse',
      toolCall: { id: 'c1', name: 'read_file', args: { Path: path.join(proj, 'hello.txt') } },
    });
    assert.strictEqual(readRes.status, 0, readRes.stderr);
    assert.deepStrictEqual(JSON.parse(readRes.stdout.trim()), { decision: 'ask' });

    const discWriteRes = runHook(preToolUseScript, {
      conversationId: sid,
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PreToolUse',
      toolCall: {
        id: 'c2',
        name: 'write_file',
        args: { Path: path.join(proj, '.crabshell', 'discussion', 'X.md'), Content: '# Direct write\n' },
      },
    });
    assert.strictEqual(discWriteRes.status, 0, discWriteRes.stderr);
    const discOut = JSON.parse(discWriteRes.stdout.trim());
    assert.strictEqual(discOut.decision, 'deny');
    assert.match(discOut.reason, /Direct write to \.crabshell\/discussion\/ blocked/);

    // Other-project .crabshell write via run_command is denied by path-policy
    const otherProj = path.join(os.homedir(), 'crabshell-agy-other-project', '.crabshell', 'memory', 'logbook.md');
    const cmdRes = runHook(preToolUseScript, {
      conversationId: sid,
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PreToolUse',
      toolCall: { id: 'c3', name: 'run_command', args: { CommandLine: `echo hi >> "${otherProj}"` } },
    });
    assert.strictEqual(cmdRes.status, 0, cmdRes.stderr);
    const cmdOut = JSON.parse(cmdRes.stdout.trim());
    assert.strictEqual(cmdOut.decision, 'deny');
    assert.match(cmdOut.reason, /Wrong \.crabshell\/ path/);

    // Reading discussing SKILL.md via PostToolUse activates the skill and unlocks writes
    const postRes = runHook(postToolUseScript, {
      conversationId: sid,
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PostToolUse',
      toolCall: { id: 'c4', name: 'read_file', args: { Path: path.join(repoRoot, 'skills', 'discussing', 'SKILL.md') } },
    });
    assert.strictEqual(postRes.status, 0, postRes.stderr);
    assert.deepStrictEqual(JSON.parse(postRes.stdout.trim()), {});

    const allowedDiscRes = runHook(preToolUseScript, {
      conversationId: sid,
      workspacePaths: [proj],
      cwd: proj,
      hookEventName: 'PreToolUse',
      toolCall: {
        id: 'c5',
        name: 'write_file',
        args: { Path: path.join(proj, '.crabshell', 'discussion', 'D001-topic.md'), Content: '# D001\n' },
      },
    });
    assert.strictEqual(allowedDiscRes.status, 0, allowedDiscRes.stderr);
    assert.deepStrictEqual(JSON.parse(allowedDiscRes.stdout.trim()), { decision: 'ask' });
  });

  test('agy transcript reader feeds refineRawSync, inspectSessionTranscript, getLastUserMessage, and extractDelta', () => {
    const proj = makeProject('transcript-proj');
    const rawPath = path.join(tempRoot, 'agy_transcript_full.jsonl');
    const l1Path = path.join(tempRoot, 'agy_out.l1.jsonl');
    const rawEntries = [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-12-03T16:21:05Z',
        content: '<USER_REQUEST>\nCreate note.txt with hello.\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-03T16:21:06Z',
        model: 'gemini-4-neon-high',
        tool_calls: [{ name: 'write_file', args: { Path: path.join(proj, 'note.txt'), Content: 'hello' } }],
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'GENERIC',
        status: 'DONE',
        created_at: '2026-12-03T16:21:07Z',
        content: 'Created file.',
      },
      {
        step_index: 3,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-03T16:21:08Z',
        model: 'gemini-4-neon-high',
        content: 'Created note.txt with hello.',
        thinking: 'hidden chain of thought',
      },
    ];
    fs.writeFileSync(rawPath, rawEntries.map(e => JSON.stringify(e)).join('\n') + '\n');

    assert.strictEqual(getLastUserMessage(rawPath), 'Create note.txt with hello.');
    const intent = inspectSessionTranscript(rawPath);
    assert.strictEqual(intent.persist, true);
    assert.strictEqual(intent.reason, 'execution-prompt');

    const count = refineRawSync(rawPath, l1Path);
    assert.strictEqual(count, 3);
    const l1Entries = fs.readFileSync(l1Path, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.strictEqual(l1Entries[0].role, 'user');
    assert.strictEqual(l1Entries[0].text, 'Create note.txt with hello.');
    assert.strictEqual(l1Entries[1].role, 'tool');
    assert.strictEqual(l1Entries[1].name, 'write_file');
    assert.strictEqual(l1Entries[1].target, path.join(proj, 'note.txt'));
    assert.strictEqual(l1Entries[2].role, 'assistant');
    assert.strictEqual(l1Entries[2].text, 'Created note.txt with hello.');

    // Verify extractDelta consumes the L1 file cleanly
    const sessionsDir = path.join(proj, '.crabshell', 'memory', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.copyFileSync(l1Path, path.join(sessionsDir, '2026-12-03_1621_agydelta.l1.jsonl'));
    process.env.CLAUDE_PROJECT_DIR = proj;
    const deltaRes = extractDelta('agydelta');
    assert.strictEqual(deltaRes.success, true, deltaRes.reason);
    const deltaText = fs.readFileSync(path.join(proj, '.crabshell', 'memory', 'delta_temp.txt'), 'utf8');
    assert.match(deltaText, /Create note\.txt with hello\./);
    assert.match(deltaText, /Tool\(write_file\)/);
  });

  test('Stop captures execution session into L1 and logbook.md without duplicating on repeat', () => {
    const proj = makeProject('stop-proj');
    const transcriptPath = path.join(tempRoot, 'stop_transcript.jsonl');
    const sid = 'agy-stop-12345678';
    const entries = [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-12-03T17:00:00Z',
        content: '<USER_REQUEST>\nCreate alpha.txt with secret-token-42.\n</USER_REQUEST>',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-03T17:00:02Z',
        content: 'Created alpha.txt containing secret-token-42.',
        tool_calls: [{ name: 'write_file', args: { Path: path.join(proj, 'alpha.txt'), Content: 'secret-token-42' } }],
      },
    ];
    fs.writeFileSync(transcriptPath, entries.map(e => JSON.stringify(e)).join('\n') + '\n');

    const payload = {
      conversationId: sid,
      workspacePaths: [proj],
      cwd: proj,
      transcriptPath,
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      lastUserInput: 'Create alpha.txt with secret-token-42.',
    };

    const res1 = runHook(stopScript, payload);
    assert.strictEqual(res1.status, 0, res1.stderr);
    assert.deepStrictEqual(JSON.parse(res1.stdout.trim()), { decision: 'allow' });

    const logbookPath = path.join(proj, '.crabshell', 'memory', 'logbook.md');
    assert.ok(fs.existsSync(logbookPath), 'logbook.md should be created');
    const log1 = fs.readFileSync(logbookPath, 'utf8');
    assert.match(log1, /secret-token-42/);
    assert.match(log1, /write_file\(alpha\.txt\)/);

    // Repeat Stop with same transcript must not duplicate the entry
    const res2 = runHook(stopScript, payload);
    assert.strictEqual(res2.status, 0, res2.stderr);
    const log2 = fs.readFileSync(logbookPath, 'utf8');
    assert.strictEqual(log2, log1);
  });

  test('Stop makes no writes for question-only session', () => {
    const proj = makeProject('question-proj');
    const transcriptPath = path.join(tempRoot, 'question_transcript.jsonl');
    fs.writeFileSync(transcriptPath, [
      JSON.stringify({
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-12-03T17:10:00Z',
        content: '<USER_REQUEST>\nWhat does this project do?\n</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-03T17:10:02Z',
        content: 'It is a test project.',
      }),
    ].join('\n') + '\n');

    const res = runHook(stopScript, {
      conversationId: 'agy-q-0001',
      workspacePaths: [proj],
      cwd: proj,
      transcriptPath,
      hookEventName: 'Stop',
      terminationReason: 'NO_TOOL_CALL',
      lastUserInput: 'What does this project do?',
    });
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(fs.existsSync(path.join(proj, '.crabshell')), false);
  });

  test('all agy hook adapters fail open on broken stdin JSON', () => {
    for (const [script, expected] of [
      [sessionStartScript, {}],
      [preInvocationScript, {}],
      [preToolUseScript, { decision: 'ask' }],
      [postToolUseScript, {}],
      [stopScript, { decision: 'allow' }],
    ]) {
      const res = runHook(script, '{not-valid-json');
      assert.strictEqual(res.status, 0, `${path.basename(script)}: ${res.stderr}`);
      assert.deepStrictEqual(JSON.parse(res.stdout.trim()), expected, path.basename(script));
    }
  });

  console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
