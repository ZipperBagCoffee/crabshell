'use strict';
// D209_T003 regression tests: AC1-AC7 covering Poll save-count skipping,
// per-session snippet dedup, SessionEnd mutating-tool persistence, agy B4-B6,
// Codex apply_patch logbook protection (B7), UUIDv7 session keys + legacy 8-char
// read compatibility (B10/F12), and web-guard searchTools ordering/exclusion (B9).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-d209-t003-'));
let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (err) { failed++; console.log(`FAIL: ${name} --- ${err.message}`); }
}

function runScript(relScript, payload, projectDir, extraArgs = []) {
  return spawnSync(process.execPath, [path.join(__dirname, ...relScript.split('/')), ...extraArgs], {
    cwd: projectDir,
    input: payload === undefined ? '' : JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir, CRABSHELL_BACKGROUND: '' },
  });
}

try {
  // AC1: Poll skipped by default; saveCountSkipTools [] counts Poll.
  test('AC1: Poll is skipped by default and counted when saveCountSkipTools is []', () => {
    const { readSessionState } = require('./core/session-state');
    const p1 = path.join(root, 'ac1-default');
    fs.mkdirSync(path.join(p1, '.crabshell', 'memory'), { recursive: true });
    const sid = 'ac1-session-0001';
    for (const tool of ['Poll', 'Poll', 'REPL', 'Read']) {
      const r = runScript('adapters/claude/post-tool-use.js', {
        hook_event_name: 'PostToolUse', session_id: sid, tool_name: tool, tool_input: {}, tool_response: {}, cwd: p1,
      }, p1);
      assert.strictEqual(r.status, 0, r.stderr);
    }
    assert.strictEqual(readSessionState(p1, sid, 'counter').counter, 2);

    const p2 = path.join(root, 'ac1-empty');
    fs.mkdirSync(path.join(p2, '.crabshell', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(p2, '.crabshell', 'memory', 'config.json'), JSON.stringify({ saveCountSkipTools: [] }));
    for (const tool of ['Poll', 'Poll', 'REPL', 'Read']) {
      const r = runScript('adapters/claude/post-tool-use.js', {
        hook_event_name: 'PostToolUse', session_id: sid, tool_name: tool, tool_input: {}, tool_response: {}, cwd: p2,
      }, p2);
      assert.strictEqual(r.status, 0, r.stderr);
    }
    assert.strictEqual(readSessionState(p2, sid, 'counter').counter, 4);
  });

  // AC2: Three prompts matching the same snippet in one session inject it once.
  test('AC2: three prompts matching the same snippet in one session inject it once', () => {
    const p = path.join(root, 'ac2');
    fs.mkdirSync(path.join(p, '.crabshell', 'memory'), { recursive: true });
    const filler = '## 2026-12-05_0000\n' + Array.from({ length: 55 }, (_, i) => `- filler ${i}`).join('\n');
    fs.writeFileSync(path.join(p, '.crabshell', 'memory', 'logbook.md'),
      '## 2026-11-01_0000\nFixed widget calibration pipeline.\n\n' + filler + '\n');
    const sid = 'ac2-session-0001';
    let hits = 0;
    for (const pid of ['t1', 't2', 't3']) {
      const r = runScript('inject-rules.js', {
        hook_event_name: 'UserPromptSubmit', session_id: sid, prompt_id: pid,
        prompt: 'check the widget calibration pipeline', cwd: p,
      }, p);
      assert.strictEqual(r.status, 0, r.stderr);
      const ctx = JSON.parse(r.stdout.trim()).hookSpecificOutput.additionalContext;
      if (ctx.includes('widget calibration')) hits++;
    }
    assert.strictEqual(hits, 1);
  });

  // AC3: Korean question + Edit persists at SessionEnd.
  test('AC3: Korean question-shaped prompt with Edit persists at SessionEnd', () => {
    const p = path.join(root, 'ac3');
    fs.mkdirSync(path.join(p, '.git'), { recursive: true });
    const tr = path.join(root, 'ac3-tr.jsonl');
    fs.writeFileSync(tr, [
      JSON.stringify({ type: 'user', timestamp: '2026-12-05T10:00:00Z', message: { role: 'user', content: 'README 오타 좀 바꿔줄래?' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-12-05T10:00:05Z', message: { role: 'assistant', content: [
        { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'README.md', old_string: 'teh', new_string: 'the' } },
      ] } }),
    ].join('\n') + '\n');
    const r = runScript('counter.js', {
      hook_event_name: 'SessionEnd', session_id: 'ac3-session-0001', transcript_path: tr, cwd: p, reason: 'exit',
    }, p, ['final', `--project-dir=${p}`]);
    assert.strictEqual(r.status, 0, r.stderr);
    const sessions = fs.readdirSync(path.join(p, '.crabshell', 'memory', 'sessions')).filter(f => f.endsWith('.l1.jsonl'));
    assert.strictEqual(sessions.length, 1);
  });

  // AC4 (B4): agy Stop clears delta_temp/deltaReady, rotates when over threshold, never falls back to another session's L1.
  test('AC4/B4: agy Stop clears queued delta, checks rotation, and never reads another session L1', () => {
    const p1 = path.join(root, 'b4-p1');
    fs.mkdirSync(path.join(p1, '.git'), { recursive: true });
    fs.mkdirSync(path.join(p1, '.crabshell', 'memory', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(p1, '.crabshell', 'memory', 'config.json'),
      JSON.stringify({ saveInterval: 2, deltaMinBytes: 50, memoryRotation: { thresholdTokens: 10, carryoverTokens: 5 } }));
    const t1 = path.join(root, 'b4-t1.jsonl');
    fs.writeFileSync(t1, [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-05T10:00:00Z', content: '<USER_REQUEST>Implement feature X in app.js</USER_REQUEST>' }),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-05T10:01:00Z', content: 'Implemented feature X in app.js with full coverage.', tool_calls: [{ name: 'write_file', args: { Path: path.join(p1, 'app.js'), Content: '1' } }] }),
    ].join('\n') + '\n');
    for (let i = 0; i < 2; i++) {
      runScript('adapters/agy/post-tool-use.js', {
        hookEventName: 'PostToolUse', conversationId: 'aaaaaaaa-1111', workspacePaths: [p1], transcriptPath: t1,
        toolCall: { name: 'write_file', args: { Path: path.join(p1, 'app.js'), Content: '1' } },
      }, p1);
    }
    runScript('adapters/agy/stop.js', {
      hookEventName: 'Stop', conversationId: 'aaaaaaaa-1111', workspacePaths: [p1], transcriptPath: t1, terminationReason: 'COMPLETE',
    }, p1);
    const idx = JSON.parse(fs.readFileSync(path.join(p1, '.crabshell', 'memory', 'memory-index.json'), 'utf8'));
    assert.strictEqual(fs.existsSync(path.join(p1, '.crabshell', 'memory', 'delta_temp.txt')), false, 'delta_temp removed');
    assert.strictEqual(idx.deltaReady, false, 'deltaReady cleared');
    assert.ok(Array.isArray(idx.rotatedFiles) && idx.rotatedFiles.length >= 1, 'rotation check ran');
    const claude = runScript('inject-rules.js', {
      hook_event_name: 'UserPromptSubmit', session_id: 'cccccccc-2222', prompt_id: 'p1', prompt: 'status?', cwd: p1,
    }, p1).stdout;
    assert.ok(!claude.includes('[CRABSHELL_DELTA]'), 'no duplicate delta notice');

    // No fallback to another session's L1 (even with legacy 8-char cursor folder).
    const p2 = path.join(root, 'b4-p2');
    fs.mkdirSync(path.join(p2, '.git'), { recursive: true });
    fs.mkdirSync(path.join(p2, '.crabshell', 'memory', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(p2, '.crabshell', 'memory', 'sessions', '2026-12-05_0900_bbbbbbbb.l1.jsonl'),
      JSON.stringify({ ts: '2026-12-05T09:00:00Z', role: 'user', text: 'OTHER_SESSION_SECRET_PROMPT' }) + '\n');
    const t2 = path.join(root, 'b4-t2.jsonl');
    fs.writeFileSync(t2, JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-05T11:00:00Z', content: '<USER_REQUEST>Fix bug in index.js</USER_REQUEST>' }) + '\n');
    const st = fs.statSync(t2);
    fs.mkdirSync(path.join(p2, '.crabshell', 'memory', 'session-state', 'dddddddd'), { recursive: true });
    fs.writeFileSync(path.join(p2, '.crabshell', 'memory', 'session-state', 'dddddddd', 'l1-cursor.json'),
      JSON.stringify({ transcriptPath: t2, offset: st.size, mtime: st.mtimeMs, size: st.size }));
    runScript('adapters/agy/stop.js', {
      hookEventName: 'Stop', conversationId: 'dddddddd-3333', workspacePaths: [p2], transcriptPath: t2, terminationReason: 'COMPLETE',
    }, p2);
    const lb2 = fs.existsSync(path.join(p2, '.crabshell', 'memory', 'logbook.md'))
      ? fs.readFileSync(path.join(p2, '.crabshell', 'memory', 'logbook.md'), 'utf8') : '';
    assert.ok(!lb2.includes('OTHER_SESSION_SECRET_PROMPT'), 'must not leak other session L1');
  });

  // AC4 (B5): agy PostToolUse passes skillArgs so regressing phase advances.
  test('AC4/B5: agy PostToolUse advances regressing phase on SKILL.md read', () => {
    const p = path.join(root, 'b5');
    fs.mkdirSync(path.join(p, '.git'), { recursive: true });
    fs.mkdirSync(path.join(p, '.crabshell', 'memory'), { recursive: true });
    const sf = path.join(p, '.crabshell', 'memory', 'regressing-state.json');
    fs.writeFileSync(sf, JSON.stringify({
      active: true, phase: 'planning', discussion: 'D001', cycle: 1, totalCycles: 3, lastUpdatedAt: new Date().toISOString(),
    }));
    runScript('adapters/agy/post-tool-use.js', {
      hookEventName: 'PostToolUse', conversationId: 's-b5-session', workspacePaths: [p],
      toolCall: { name: 'read_file', args: { Path: path.resolve(__dirname, '..', 'skills', 'discussing', 'SKILL.md') } },
    }, p);
    assert.strictEqual(JSON.parse(fs.readFileSync(sf, 'utf8')).phase, 'ticketing');
  });

  // AC4 (B6): agy edit_file checks every hunk in Edits.
  test('AC4/B6: agy edit_file multi-hunk Edits[1] tampering is denied by docs-guard', () => {
    const p = path.join(root, 'b6');
    fs.mkdirSync(path.join(p, '.git'), { recursive: true });
    fs.mkdirSync(path.join(p, '.crabshell', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(p, '.crabshell', 'discussion'), { recursive: true });
    fs.writeFileSync(path.join(p, '.crabshell', 'memory', 'regressing-state.json'),
      JSON.stringify({ active: true, phase: 'execution', discussion: 'D001', cycle: 1, totalCycles: 3 }));
    const df = path.join(p, '.crabshell', 'discussion', 'D001-test.md');
    fs.writeFileSync(df, '# D001\n\n## Intent\nOriginal\n\n## Discussion Log\n\n---\n### [2026-01-01 00:00] Started\nInit\n');
    const r = runScript('adapters/agy/pre-tool-use.js', {
      hookEventName: 'PreToolUse', conversationId: 's-b6-session', workspacePaths: [p],
      toolCall: {
        name: 'edit_file',
        args: {
          Path: df,
          Edits: [
            { Target: '### [2026-01-01 00:00] Started\nInit', Replacement: '### [2026-01-01 00:00] Started\nInit\n\n---\n### [2026-01-02 00:00] Log\nOk' },
            { Target: '## Intent\nOriginal', Replacement: '## Intent\nTAMPERED' },
          ],
        },
      },
    }, p);
    const out = JSON.parse(r.stdout.trim());
    assert.strictEqual(out.decision, 'deny', r.stdout);
  });

  // AC4 (B7): Codex apply_patch Delete/Update/shrink on logbook.md is blocked.
  test('AC4/B7: Codex apply_patch Delete/Update/Add-shrink on logbook.md is blocked', () => {
    const p = path.join(root, 'b7');
    fs.mkdirSync(path.join(p, '.git'), { recursive: true });
    fs.mkdirSync(path.join(p, '.crabshell', 'memory'), { recursive: true });
    const lb = path.join(p, '.crabshell', 'memory', 'logbook.md').replace(/\\/g, '/');
    fs.writeFileSync(lb, '## 2026-01-01_0000\n- entry 1\n- entry 2\n');
    for (const patch of [
      `*** Begin Patch\n*** Delete File: ${lb}\n*** End Patch`,
      `*** Begin Patch\n*** Update File: ${lb}\n@@\n-- entry 2\n*** End Patch`,
      `*** Begin Patch\n*** Add File: ${lb}\n+## short\n*** End Patch`,
    ]) {
      const r = runScript('adapters/codex/pre-tool-use.js', {
        hook_event_name: 'PreToolUse', session_id: 's-b7-session', cwd: p,
        tool_name: 'apply_patch', tool_input: { command: patch },
      }, p);
      assert.ok(r.stdout.includes('deny') && r.stdout.includes('logbook.md'), `expected block for patch:\n${patch}\ngot: ${r.stdout}`);
    }
  });

  // AC5 (B10/F12): UUIDv7 ids one second apart have distinct keys; legacy 8-char folder still reads.
  test('AC5/B10: two UUIDv7 sessions do not collide and existing 8-char folder is still read', () => {
    const { sessionKey, readSessionState } = require('./core/session-state');
    const { noteExecutionAuthorization, decideStop } = require('./core/completion-control');
    const { notePrompt } = require('./core/turn-state');
    const s1 = '01939a40-1111-7000-8000-aaaaaaaaaaaa';
    const s2 = '01939a40-ffff-7000-8000-bbbbbbbbbbbb';
    assert.notStrictEqual(sessionKey(s1), sessionKey(s2));

    const p = path.join(root, 'b10');
    fs.mkdirSync(path.join(p, '.crabshell', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(p, '.crabshell', 'memory', 'regressing-state.json'),
      JSON.stringify({ active: true, phase: 'execution', discussion: 'D001', ticketIds: [], lastUpdatedAt: new Date().toISOString() }));
    noteExecutionAuthorization(p, { session_id: s1, turn_id: 't1', prompt: 'Implement D001 now.' });
    notePrompt(p, { session_id: s1, turn_id: 't1' }, { intent: 'execution', userAuthored: true });
    notePrompt(p, { session_id: s2, turn_id: 't2' }, { intent: 'question', userAuthored: true });
    const stop = decideStop(p, { hook_event_name: 'Stop', session_id: s1, turn_id: 't1', stop_hook_active: false });
    assert.strictEqual(stop.action, 'block', JSON.stringify(stop));

    // Legacy 8-char folder read fallback.
    const legacyDir = path.join(p, '.crabshell', 'memory', 'session-state', '01939a40');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'counter.json'), JSON.stringify({ counter: 7 }));
    assert.deepStrictEqual(readSessionState(p, s1, 'counter'), { counter: 7 });
  });

  // AC6 (B9): web-guard follows config.searchTools order and exclusion.
  test('AC6/B9: web-guard applies config.searchTools exclusion and order to exa and tavily', () => {
    const wg = require('./web-guard');
    const p = path.join(root, 'b9');
    fs.mkdirSync(path.join(p, '.crabshell', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(p, '.crabshell', 'memory', 'config.json'),
      JSON.stringify({ searchTools: ['mycorp-search', 'tavily'] }));
    const cfg = path.join(p, 'claude.json');
    fs.writeFileSync(cfg, JSON.stringify({
      mcpServers: {
        'mycorp-search': { type: 'http', url: 'https://s.example/mcp' },
        exa: { type: 'http', url: 'https://mcp.exa.ai/mcp' },
        tavily: { type: 'http', url: 'https://mcp.tavily.com/mcp' },
      },
    }));
    const out = wg.evaluateWebGuard({ tool_name: 'WebSearch', tool_input: { query: 'q' } }, p, {
      mode: 'block', userConfigPath: cfg, projectMcpJsonPath: path.join(p, '.mcp.json'),
      claudeDir: path.join(p, 'empty'), isCommandAvailable: () => false,
    });
    assert.ok(out && out.block, 'should block');
    assert.ok(!out.block.includes('"exa"'), `exa must be excluded: ${out.block}`);
    assert.ok(out.block.indexOf('"mycorp-search"') !== -1 && out.block.indexOf('"mycorp-search"') < out.block.indexOf('"tavily"'), out.block);
  });
} finally {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
}

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
