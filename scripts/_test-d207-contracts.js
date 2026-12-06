'use strict';

// Tests for D207_T001 contracts:
// - AC2: Codex and agy SessionStart inject RULES once when missing/stale, omit when current
// - E2: regressing-guard includes discussion/plan ID in skill args
// - E3: workflow-context reads authoritative ticket status from ticket/INDEX.md
// - E5: completion-control keeps blocking Stop even if message ends with a question (user rejected exception)
// - E6: read-only worklog/ (W) documents do not activate workflow / block Stop

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { RULES, syncClaudeMdRules } = require('./core/rules-text');
const { convert } = require('./claude-to-agents');
const { buildWorkflowContext } = require('./core/workflow-context');
const { decideStop, noteExecutionAuthorization } = require('./core/completion-control');
const { evaluateRegressingGuard } = require('./regressing-guard');

const codexSession = path.join(__dirname, 'adapters', 'codex', 'session-start.js');
const agySession = path.join(__dirname, 'adapters', 'agy', 'session-start.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`PASS: ${name}`); }
  catch (error) { failed += 1; console.log(`FAIL: ${name}: ${error.message}`); }
}

function runCodexSession(projectDir) {
  const res = spawnSync(process.execPath, [codexSession], {
    cwd: projectDir,
    encoding: 'utf8',
    windowsHide: true,
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'ac2-codex', cwd: projectDir }),
  });
  assert.strictEqual(res.status, 0, res.stderr);
  return JSON.parse(res.stdout.trim()).hookSpecificOutput.additionalContext;
}

function runAgySession(projectDir) {
  const res = spawnSync(process.execPath, [agySession], {
    cwd: projectDir,
    encoding: 'utf8',
    windowsHide: true,
    input: JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'ac2-agy', workspacePaths: [projectDir] }),
  });
  assert.strictEqual(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout.trim());
  return parsed.injectSteps[0].systemMessage.systemMessage;
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-d207-contracts-'));
try {
  test('AC2: Codex & agy SessionStart inject RULES when missing or stale, omit when current CLAUDE.md or AGENTS.md block exists', () => {
    const emptyProj = path.join(tempRoot, 'no-block');
    fs.mkdirSync(path.join(emptyProj, '.git'), { recursive: true });
    const codexNo = runCodexSession(emptyProj);
    const agyNo = runAgySession(emptyProj);
    assert.ok(codexNo.includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex injects rules when missing');
    assert.ok(agyNo.includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy injects rules when missing');

    // Stale CLAUDE.md block -> still injects
    const staleProj = path.join(tempRoot, 'stale-block');
    fs.mkdirSync(path.join(staleProj, '.git'), { recursive: true });
    fs.writeFileSync(path.join(staleProj, 'CLAUDE.md'), '## CRITICAL RULES (Core Principles Alignment)\nOLD STALE RULES\n---Add your project-specific rules below this line---\n');
    assert.ok(runCodexSession(staleProj).includes('Asking & Human Oversight'), 'codex injects rules when stale');
    assert.ok(runAgySession(staleProj).includes('Asking & Human Oversight'), 'agy injects rules when stale');

    // Current CLAUDE.md block -> omitted
    const syncedProj = path.join(tempRoot, 'synced-claude');
    fs.mkdirSync(path.join(syncedProj, '.git'), { recursive: true });
    syncClaudeMdRules(syncedProj);
    assert.ok(!runCodexSession(syncedProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex omits rules when CLAUDE.md is current');
    assert.ok(!runAgySession(syncedProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy omits rules when CLAUDE.md is current');

    // Current AGENTS.md block only -> omitted
    const agentsProj = path.join(tempRoot, 'synced-agents');
    fs.mkdirSync(path.join(agentsProj, '.git'), { recursive: true });
    fs.writeFileSync(path.join(agentsProj, 'AGENTS.md'), convert(RULES.trim() + '\n\n---Add your project-specific rules below this line---\n'));
    assert.ok(!runCodexSession(agentsProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex omits rules when AGENTS.md is current');
    assert.ok(!runAgySession(agentsProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy omits rules when AGENTS.md is current');
  });

  test('E2: regressing-guard includes discussion ID in ticketing and planning messages', () => {
    const proj = path.join(tempRoot, 'e2-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'memory', 'regressing-state.json'), JSON.stringify({ active: true, phase: 'ticketing', discussion: 'D207' }));
    const res = evaluateRegressingGuard({ tool_name: 'Write', tool_input: { file_path: path.join(proj, '.crabshell', 'ticket', 'D207_T001-x.md'), content: '# t' } }, proj);
    assert.ok(res && res.reason.includes('args="D207 ...'), res && res.reason);
  });

  test('E3: workflow-context reads ticket status from ticket/INDEX.md over stale frontmatter', () => {
    const proj = path.join(tempRoot, 'e3-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(proj, '.crabshell', 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'ticket', 'D200_T001-done.md'), '---\nstatus: todo\n---\n## Acceptance Criteria\n- old\n');
    fs.writeFileSync(path.join(proj, '.crabshell', 'ticket', 'INDEX.md'), '| ID | Title | Status | Created | Parent |\n|---|---|---|---|---|\n| [[D200_T001-done|D200_T001]] | done | verified | 2026-12-05 | D200 |\n');
    fs.writeFileSync(path.join(proj, '.crabshell', 'memory', 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'execution', discussion: 'D200', ticketIds: ['D200_T001'], lastUpdatedAt: new Date().toISOString(),
    }));
    const ctx = buildWorkflowContext(proj, { purpose: 'execution' });
    assert.ok(ctx.includes('Active tickets: <none>'), ctx);
  });

  test('E5 (rejected by user): completion-control keeps blocking Stop even when assistant ends with a question', () => {
    const proj = path.join(tempRoot, 'e5-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'memory', 'regressing-state.json'), JSON.stringify({
      active: true, phase: 'execution', discussion: 'D207', ticketIds: [], lastUpdatedAt: new Date().toISOString(),
    }));
    const promptPayload = { session_id: 'e5-sess', prompt_id: 'p1', prompt: 'Implement the plan now.' };
    noteExecutionAuthorization(proj, promptPayload);
    const blocked = decideStop(proj, { ...promptPayload, hook_event_name: 'Stop', last_assistant_message: 'Still working on step 1.' });
    assert.strictEqual(blocked.action, 'block');
    const questionStillBlocked = decideStop(proj, { ...promptPayload, hook_event_name: 'Stop', last_assistant_message: 'Should I delete the old file?' });
    assert.strictEqual(questionStillBlocked.action, 'block');
  });

  test('E6: read-only worklog/ (W) documents do not activate workflow or block Stop', () => {
    const proj = path.join(tempRoot, 'e6-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'worklog'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'worklog', 'W001-old.md'), '---\nid: W001\nstatus: in-progress\n---\n# W001\n');
    assert.strictEqual(buildWorkflowContext(proj, { purpose: 'session' }), '');
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
