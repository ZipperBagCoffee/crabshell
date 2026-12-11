'use strict';
// D220_T003: the memory save runs in a detached worker started by hooks (scripts/memory-worker.js).
// A fake claude binary (a .js file given as the claude binary parameter) stands in for
// claude -p: it logs its arguments, environment names and working folder, and answers per a
// mode file (ok, fail, error, hang, badjson). Covered: prepare/summarize/finalize end to end,
// archive summaries, the lock and a stale lock, the failure record, the timeout, the argument
// and environment contract (no plugin hooks, no session-bound variables), and the starts from
// the real hook entry points (PostToolUse adapter, SessionStart, SessionEnd).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { MEMORY_DIR, INDEX_FILE, DELTA_TEMP_FILE, MEMORY_FILE } = require('./constants');

let worker;
try { worker = require('./memory-worker'); } catch (error) { worker = { loadError: error }; }

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('PASS: ' + name); } catch (error) { failed++; console.log('FAIL: ' + name + ' -- ' + (error && error.stack || error)); }
}

const evidence = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-memory-worker-'));
const FAKE = path.join(evidence, 'fake-claude.js');
fs.writeFileSync(FAKE, [
  "'use strict';",
  "const fs = require('fs'), path = require('path');",
  "const dir = __dirname;",
  "let mode = 'ok'; try { mode = fs.readFileSync(path.join(dir, 'mode.txt'), 'utf8').trim(); } catch {}",
  "const args = process.argv.slice(2);",
  "const prompt = args[args.indexOf('--system-prompt') + 1] || '';",
  "let input = '';",
  "process.stdin.on('data', chunk => { input += chunk; });",
  "process.stdin.on('end', () => {",
  "  fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ args, envNames: Object.keys(process.env), cwd: process.cwd(), pid: process.pid, input }) + '\\n');",
  "  if (mode === 'fail') { process.stderr.write('fake failure'); process.exit(3); }",
  "  if (mode === 'error') { process.stdout.write('ERROR: input not found or empty\\n'); return; }",
  "  if (mode === 'hang') { setInterval(() => {}, 1000); return; }",
  "  if (prompt.includes('dateRange')) { const f = String.fromCharCode(96).repeat(3); process.stdout.write(mode === 'badjson' ? 'not json at all' : f + 'json\\n' + JSON.stringify({ dateRange: { first: '2026-01-01', last: '2026-01-02' }, overallSummary: 'archive summary' }) + '\\n' + f + '\\n'); return; }",
  "  const lines = input.split('\\n').filter(line => line.startsWith('line '));",
  "  const name = line => (line || 'none').split(' ').slice(0, 2).join(' ');",
  "  process.stdout.write('SUMMARY ' + name(lines[0]) + ' .. ' + name(lines[lines.length - 1]) + ' (' + lines.length + ' lines)\\n');",
  "});",
].join('\n'));
const setMode = mode => fs.writeFileSync(path.join(evidence, 'mode.txt'), mode);
const calls = () => { const file = path.join(evidence, 'calls.jsonl'); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []; };
const resetCalls = () => fs.rmSync(path.join(evidence, 'calls.jsonl'), { force: true });

let caseNo = 0;
function project({ lines = 300, rotated = [], config } = {}) {
  const root = path.join(evidence, 'case-' + (++caseNo));
  const memory = path.join(root, '.crabshell', MEMORY_DIR);
  fs.mkdirSync(memory, { recursive: true });
  const index = { deltaReady: lines > 0, lastMemoryUpdateTs: '2026-08-01T00:00:00Z', pendingLastProcessedTs: '2026-09-01T00:00:00Z' };
  if (lines > 0) {
    // 300 lines pass the pending-save size (core/memory-notice MIN_DELTA_SIZE, 20 KB); 1500
    // of them stay under one summarizer part's byte limit (core/delta-transaction PART_BYTES).
    const pad = 'x'.repeat(80);
    fs.writeFileSync(path.join(memory, DELTA_TEMP_FILE), Array.from({ length: lines }, (_, i) => 'line ' + (i + 1) + ' ' + pad).join('\n') + '\n');
  }
  if (rotated.length) {
    index.rotatedFiles = rotated.map(file => ({ file, rotatedAt: new Date().toISOString(), summary: file.replace(/\.md$/, '.summary.json'), summaryGenerated: false }));
    for (const file of rotated) fs.writeFileSync(path.join(memory, file), '## 2026-01-01_1000\nArchived work on a.js.\n');
  }
  fs.writeFileSync(path.join(memory, INDEX_FILE), JSON.stringify(index));
  if (config) fs.writeFileSync(path.join(memory, 'config.json'), JSON.stringify(config));
  return { root, memory, index: () => JSON.parse(fs.readFileSync(path.join(memory, INDEX_FILE), 'utf8')), logbook: () => (fs.existsSync(path.join(memory, MEMORY_FILE)) ? fs.readFileSync(path.join(memory, MEMORY_FILE), 'utf8') : '') };
}

const run = (p, extra = {}) => worker.runWorker(p.root, { claudeBin: FAKE, timeoutMs: 8000, ...extra });
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await sleep(100); }
  return false;
}
function hookEnv(root) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, CLAUDE_BIN: FAKE, CRABSHELL_BACKGROUND: '' };
  delete env.CRABSHELL_HOOK_CAPTURE_DIR;
  return env;
}
function runHook(root, script, payload, args = []) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [script, ...args], { cwd: root, env: hookEnv(root), input: JSON.stringify({ ...payload, cwd: root }), encoding: 'utf8', timeout: 30000 });
  return { ...result, ms: Date.now() - started };
}

(async () => {
  await test('module loads with the worker entry points', () => {
    assert.ok(!worker.loadError, worker.loadError && worker.loadError.message);
    for (const name of ['runWorker', 'startMemoryWorker', 'needsModel', 'workerStatus', 'recordFailure']) assert.strictEqual(typeof worker[name], 'function', name);
  });

  // AC1: prepare, one summarizer per part in order, one finalize.
  await test('a two-part delta is summarized per part in order and finalized into the logbook', async () => {
    setMode('ok'); resetCalls();
    const p = project({ lines: 1600 });
    const result = await run(p);
    assert.ok(result.ran, JSON.stringify(result));
    const log = p.logbook();
    const first = log.indexOf('SUMMARY line 1 .. line 1500 (1500 lines)');
    const second = log.indexOf('SUMMARY line 1501 .. line 1600 (100 lines)');
    assert.ok(first >= 0 && second > first, log.slice(0, 400));
    assert.strictEqual(calls().length, 2);
    const index = p.index();
    assert.strictEqual(index.deltaJob.status, 'complete');
    assert.strictEqual(index.lastMemoryUpdateTs, '2026-09-01T00:00:00Z');
    assert.ok(!fs.existsSync(path.join(p.memory, DELTA_TEMP_FILE)));
    const status = worker.workerStatus(p.memory);
    assert.strictEqual(status.live, false);
    assert.ok(!(status.state.failures && status.state.failures.delta), JSON.stringify(status.state));
  });

  // AC5: no plugin hooks in the summarizer session and no session-bound variables.
  await test('the summarizer runs claude -p --safe-mode with no tools, the agent model and prompt, a stripped environment and a folder outside the project', async () => {
    setMode('ok'); resetCalls();
    process.env.CRABSHELL_T003_MARK = '1'; process.env.CLAUDE_CODE_T003_MARK = '1'; process.env.CLAUDECODE = '1';
    try {
      const p = project();
      await run(p);
      const [call] = calls();
      assert.ok(call, 'no call');
      const args = call.args;
      assert.strictEqual(args[0], '-p');
      for (const flag of ['--safe-mode', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
      assert.strictEqual(args[args.indexOf('--tools') + 1], '');
      assert.strictEqual(args[args.indexOf('--model') + 1], 'haiku');
      const body = fs.readFileSync(path.join(__dirname, '..', 'claude-agents', 'delta-summarizer.md'), 'utf8').replace(/^---[\s\S]*?\n---\n/, '').trim();
      assert.ok(args[args.indexOf('--system-prompt') + 1].startsWith(body), 'system prompt is the delta-summarizer body');
      const bound = call.envNames.filter(name => /^CRABSHELL_|^CLAUDE_CODE_|^CLAUDECODE$|^CLAUDE_PROJECT_DIR$|^CLAUDE_PLUGIN_/i.test(name));
      assert.deepStrictEqual(bound, []);
      const relative = path.relative(p.root, call.cwd);
      assert.ok(relative.startsWith('..') || path.isAbsolute(relative), call.cwd);
      assert.ok(!fs.existsSync(call.cwd), 'temporary folder removed');
    } finally { delete process.env.CRABSHELL_T003_MARK; delete process.env.CLAUDE_CODE_T003_MARK; delete process.env.CLAUDECODE; }
  });

  await test('pending archive summaries are written as validated JSON and marked generated', async () => {
    setMode('ok'); resetCalls();
    const file = 'logbook_20260101_000000.md';
    const p = project({ lines: 0, rotated: [file] });
    const result = await run(p);
    assert.ok(result.ran);
    const summary = JSON.parse(fs.readFileSync(path.join(p.memory, file.replace(/\.md$/, '.summary.json')), 'utf8'));
    assert.strictEqual(summary.overallSummary, 'archive summary');
    assert.strictEqual(p.index().rotatedFiles[0].summaryGenerated, true);
    const prompt = calls()[0].args[calls()[0].args.indexOf('--system-prompt') + 1];
    assert.ok(prompt.includes('dateRange'), 'memory-summarizer body');
  });

  // AC2: failures keep the prepared job, are recorded and bring the notice back.
  await test('a failing summarizer leaves the job prepared, writes nothing to the logbook and records the failure', async () => {
    setMode('fail'); resetCalls();
    const p = project();
    await run(p);
    const index = p.index();
    assert.ok(index.deltaJob && index.deltaJob.status !== 'complete', JSON.stringify(index.deltaJob));
    assert.ok(fs.existsSync(path.join(p.memory, 'delta-jobs', index.deltaJob.id, 'input.txt')));
    assert.strictEqual(p.logbook(), '');
    const failure = worker.workerStatus(p.memory).state.failures.delta;
    assert.ok(failure && failure.at && /exit 3|fake failure/.test(failure.reason), JSON.stringify(failure));
    assert.strictEqual(worker.needsModel(p.memory, 'delta', index), true);
    const notice = require('./core/memory-notice').memoryNotices(p.root, { session_id: 'aaaaaaaa-0000-4000-8000-000000000001' }, { host: 'claude', index });
    assert.ok(notice.context.includes('[CRABSHELL_DELTA]'), notice.context);
  });

  await test('an ERROR: answer counts as a failure', async () => {
    setMode('error'); resetCalls();
    const p = project();
    await run(p);
    assert.strictEqual(p.logbook(), '');
    assert.ok(/ERROR/.test(worker.workerStatus(p.memory).state.failures.delta.reason));
  });

  await test('a hanging summarizer is killed at the timeout, its process is gone, and the failure names the timeout', async () => {
    setMode('hang'); resetCalls();
    const p = project();
    const started = Date.now();
    await run(p, { timeoutMs: 1500 });
    const ms = Date.now() - started;
    assert.ok(ms < 1500 + 8000, 'took ' + ms + ' ms');
    const [call] = calls();
    assert.ok(call, 'no call');
    assert.ok(await until(() => !alive(call.pid), 5000), 'fake still alive');
    assert.ok(/timed out/.test(worker.workerStatus(p.memory).state.failures.delta.reason));
    assert.ok(p.index().deltaJob.status !== 'complete');
  });

  await test('an archive summary that is not JSON is a failure and leaves the archive pending', async () => {
    setMode('badjson'); resetCalls();
    const file = 'logbook_20260102_000000.md';
    const p = project({ lines: 0, rotated: [file] });
    await run(p);
    assert.strictEqual(p.index().rotatedFiles[0].summaryGenerated, false);
    assert.ok(worker.workerStatus(p.memory).state.failures.rotate);
    assert.ok(!fs.existsSync(path.join(p.memory, file.replace(/\.md$/, '.summary.json'))));
  });

  // Lock.
  await test('a live worker lock makes a second worker skip and hides the notice even after a failure', async () => {
    setMode('ok'); resetCalls();
    const p = project();
    worker.recordFailure(p.memory, 'delta', 'earlier failure');
    fs.writeFileSync(path.join(p.memory, worker.LOCK_FILE), JSON.stringify({ pid: process.pid, token: 'other', startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), timeoutMs: 60000 }));
    const result = await run(p);
    assert.strictEqual(result.ran, false);
    assert.strictEqual(calls().length, 0);
    assert.strictEqual(worker.workerStatus(p.memory).live, true);
    assert.strictEqual(worker.needsModel(p.memory, 'delta', p.index()), false);
  });

  await test('a lock whose process is gone, or whose heartbeat is older than its timeout, is taken over', async () => {
    setMode('ok'); resetCalls();
    const gone = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
    const p = project();
    fs.writeFileSync(path.join(p.memory, worker.LOCK_FILE), JSON.stringify({ pid: gone, token: 'dead', startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), timeoutMs: 60000 }));
    assert.strictEqual(worker.workerStatus(p.memory).live, false);
    assert.ok((await run(p)).ran);
    assert.ok(p.logbook().includes('SUMMARY'));
    const q = project();
    const old = new Date(Date.now() - 120000).toISOString();
    fs.writeFileSync(path.join(q.memory, worker.LOCK_FILE), JSON.stringify({ pid: process.pid, token: 'old', startedAt: old, heartbeatAt: old, timeoutMs: 60000 }));
    assert.strictEqual(worker.workerStatus(q.memory).live, false);
    assert.ok((await run(q)).ran);
    assert.ok(!fs.existsSync(path.join(q.memory, worker.LOCK_FILE)), 'lock released');
  });

  await test('start: nothing pending starts nothing; a spawn that throws is recorded as a failure', () => {
    const p = project({ lines: 0 });
    assert.strictEqual(worker.startMemoryWorker(p.root).started, false);
    const q = project();
    const out = worker.startMemoryWorker(q.root, { spawnImpl: () => { throw new Error('spawn refused'); } });
    assert.strictEqual(out.started, false);
    assert.ok(/spawn refused/.test(worker.workerStatus(q.memory).state.failures.delta.reason));
    assert.strictEqual(worker.needsModel(q.memory, 'delta', q.index()), true);
  });

  // AC1/AC3 through the real hook entry points; the worker outlives the hook process.
  await test('PostToolUse hook: starts the worker, exits at once, and the logbook gains the entry with no save notice', async () => {
    setMode('ok'); resetCalls();
    const p = project({ config: { saveInterval: 1 } });
    const out = runHook(p.root, path.join(__dirname, 'adapters', 'claude', 'post-tool-use.js'), {
      hook_event_name: 'PostToolUse', session_id: 'bbbbbbbb-0000-4000-8000-000000000002', tool_name: 'Bash', tool_input: { command: 'echo hi' }, tool_response: { stdout: 'hi' }, tool_use_id: 't003-hook',
    });
    assert.strictEqual(out.status, 0, out.stderr);
    assert.ok(!/CRABSHELL_DELTA/.test(out.stdout), out.stdout);
    assert.ok(await until(() => p.logbook().includes('SUMMARY')), 'logbook has no entry; state: ' + JSON.stringify(worker.workerStatus(p.memory)));
    assert.ok(await until(() => !worker.workerStatus(p.memory).live));
    const prompt = runHook(p.root, path.join(__dirname, 'inject-rules.js'), { hook_event_name: 'UserPromptSubmit', session_id: 'bbbbbbbb-0000-4000-8000-000000000002', prompt: '진행해' });
    assert.strictEqual(prompt.status, 0, prompt.stderr);
    assert.ok(!/CRABSHELL_DELTA/.test(prompt.stdout + prompt.stderr), 'save notice shown');
    console.log('  hook exit ' + out.ms + ' ms');
  });

  await test('SessionStart hook: a leftover pending save is picked up by the worker', async () => {
    setMode('ok'); resetCalls();
    const p = project();
    const out = runHook(p.root, path.join(__dirname, 'load-memory.js'), { hook_event_name: 'SessionStart', source: 'startup', session_id: 'cccccccc-0000-4000-8000-000000000003' });
    assert.strictEqual(out.status, 0, out.stderr);
    assert.ok(await until(() => p.logbook().includes('SUMMARY')), 'logbook has no entry');
    assert.ok(await until(() => !worker.workerStatus(p.memory).live));
  });

  await test('SessionEnd hook: the session\'s pending save is started by counter.js final', async () => {
    setMode('ok'); resetCalls();
    const p = project();
    const transcript = path.join(p.root, 'transcript.jsonl');
    fs.writeFileSync(transcript, [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'Fix the bug in a.js and run the tests' } }),
      JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x1', name: 'Edit', input: { file_path: path.join(p.root, 'a.js'), old_string: 'a', new_string: 'b' } }] } }),
    ].join('\n') + '\n');
    const out = runHook(p.root, path.join(__dirname, 'counter.js'), { hook_event_name: 'SessionEnd', session_id: 'dddddddd-0000-4000-8000-000000000004', transcript_path: transcript, reason: 'other' }, ['final']);
    assert.strictEqual(out.status, 0, out.stderr);
    assert.ok(await until(() => p.logbook().includes('SUMMARY')), 'logbook has no entry');
    assert.ok(await until(() => !worker.workerStatus(p.memory).live));
  });

  if (failed) console.log('retained evidence: ' + evidence);
  else fs.rmSync(evidence, { recursive: true, force: true });
  console.log('\nmemory-worker: ' + passed + ' passed, ' + failed + ' failed out of ' + (passed + failed));
  process.exitCode = failed ? 1 : 0;
})();
