'use strict';

// Tests for D207_T001 contracts:
// - AC2: Codex and agy SessionStart inject RULES once when missing/stale, omit when current
// - E6: read-only worklog/ (W) documents do not activate workflow / block Stop

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { RULES, syncClaudeMdRules } = require('./core/rules-text');
const { convert } = require('./claude-to-agents');
const { decideStop, noteExecutionAuthorization } = require('./core/completion-control');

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
  test('AC2 / D209_T001 B2: Codex & agy SessionStart judge by their own instruction files, sync on first start, omit on second', () => {
    // Missing AGENTS.md even with current CLAUDE.md -> injects RULES on first start, syncs AGENTS.md, omits on second
    const claudeOnlyForCodex = path.join(tempRoot, 'claude-only-codex');
    fs.mkdirSync(path.join(claudeOnlyForCodex, '.git'), { recursive: true });
    syncClaudeMdRules(claudeOnlyForCodex);
    const codexFirst = runCodexSession(claudeOnlyForCodex);
    assert.ok(codexFirst.includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex injects rules when AGENTS.md is missing despite current CLAUDE.md');
    assert.ok(fs.existsSync(path.join(claudeOnlyForCodex, 'AGENTS.md')), 'codex syncs AGENTS.md');
    const codexSecond = runCodexSession(claudeOnlyForCodex);
    assert.ok(!codexSecond.includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex omits rules on second start after sync');

    const claudeOnlyForAgy = path.join(tempRoot, 'claude-only-agy');
    fs.mkdirSync(path.join(claudeOnlyForAgy, '.git'), { recursive: true });
    syncClaudeMdRules(claudeOnlyForAgy);
    const agyFirst = runAgySession(claudeOnlyForAgy);
    assert.ok(agyFirst.includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy injects rules when AGENTS.md/GEMINI.md are missing despite current CLAUDE.md');
    assert.ok(fs.existsSync(path.join(claudeOnlyForAgy, 'AGENTS.md')), 'agy syncs AGENTS.md');
    const agySecond = runAgySession(claudeOnlyForAgy);
    assert.ok(!agySecond.includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy omits rules on second start after sync');

    // Stale AGENTS.md block -> injects once, updates AGENTS.md preserving user tail, omits on second start
    const staleAgents = path.join(tempRoot, 'stale-agents');
    fs.mkdirSync(path.join(staleAgents, '.git'), { recursive: true });
    fs.writeFileSync(path.join(staleAgents, 'AGENTS.md'), '## CRITICAL RULES (Core Principles Alignment)\nOLD STALE RULES\n---Add your project-specific rules below this line---\n\n# Mine\n- keep this\n');
    assert.ok(runCodexSession(staleAgents).includes('Asking & Human Oversight'), 'codex injects rules when AGENTS.md is stale');
    const syncedAgentsText = fs.readFileSync(path.join(staleAgents, 'AGENTS.md'), 'utf8');
    assert.ok(syncedAgentsText.includes('# Mine\n- keep this'), 'user text below marker preserved');
    assert.ok(!syncedAgentsText.includes('OLD STALE RULES'), 'stale rules replaced');
    assert.ok(!runCodexSession(staleAgents).includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex omits rules after stale AGENTS.md was synced');

    // Current AGENTS.md converted by claude-to-agents -> omitted without rewriting
    const agentsProj = path.join(tempRoot, 'synced-agents');
    fs.mkdirSync(path.join(agentsProj, '.git'), { recursive: true });
    fs.writeFileSync(path.join(agentsProj, 'AGENTS.md'), convert(RULES.trim() + '\n\n---Add your project-specific rules below this line---\n'));
    assert.ok(!runCodexSession(agentsProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex omits rules when converted AGENTS.md is current');
    assert.ok(!runAgySession(agentsProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy omits rules when converted AGENTS.md is current');

    // Current GEMINI.md block -> agy omits rules (without creating AGENTS.md), while Codex still injects because Codex reads AGENTS.md
    const geminiProj = path.join(tempRoot, 'synced-gemini');
    fs.mkdirSync(path.join(geminiProj, '.git'), { recursive: true });
    syncClaudeMdRules(geminiProj, { fileName: 'GEMINI.md' });
    assert.ok(!runAgySession(geminiProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'agy omits rules when GEMINI.md is current');
    assert.strictEqual(fs.existsSync(path.join(geminiProj, 'AGENTS.md')), false, 'agy does not create duplicate AGENTS.md when GEMINI.md is current');
    assert.ok(runCodexSession(geminiProj).includes('## CRITICAL RULES (Core Principles Alignment)'), 'codex still injects when only GEMINI.md is present');
  });

  test('D232_T006 AC3: Codex AGENTS.md conversion and Codex/agy SessionStart sync carry all four restored rules', () => {
    const required = [
      "- **No sabotage**: do everything you can fully and to the end, finding another way when one is blocked and making it at least similar when it cannot be the same; pass only what you truly cannot do to another agent the user works with, carrying the user's request unchanged (forward it; write no instructions of your own). Never write a limit or exclusion of your own into a document, brief or instruction file, where other sessions would follow it as a rule. This never excuses hiding: what is still undone, or passed to another agent, is reported and recorded as work still to do, never as something not to do. Never hide work or results, add a constraint nobody asked for, quietly leave something out or undone, or spoil a result: that is sabotage, carries legal risk, and is never allowed.",
      "- **User's words**: never quote the user's words anywhere; restate what they meant as a short, plain generalization that cannot distort or be misread. Confirm a restatement with the user before writing it into a document or brief, and mark your own guesses as guesses; where nobody can answer (a worker), write it marked as a guess.",
      '- **Rows and columns:** rendered items of one kind share start edge, width, height and spacing (measured on rendered pixels or display columns, 1 Korean char = 2); fix via fixed widths or a shared grid, keeping all content.',
      '- **Memory:** estimate peak memory from largest input and stay inside it (no unbounded growth, reuse buffers, cap on shared hardware); log peak on long runs; check system log and process list on OOM.',
    ];
    const convertedAgents = convert(RULES.trim() + '\n\n---Add your project-specific rules below this line---\n');
    for (const line of required) {
      assert.ok(convertedAgents.includes(line), `claude-to-agents missing: ${line.slice(0, 40)}`);
    }

    const codexDir = path.join(tempRoot, 'd232-t006-codex');
    fs.mkdirSync(path.join(codexDir, '.git'), { recursive: true });
    runCodexSession(codexDir);
    const codexAgents = fs.readFileSync(path.join(codexDir, 'AGENTS.md'), 'utf8');
    for (const line of required) {
      assert.ok(codexAgents.includes(line), `codex synced AGENTS.md missing: ${line.slice(0, 40)}`);
    }

    const agyDir = path.join(tempRoot, 'd232-t006-agy');
    fs.mkdirSync(path.join(agyDir, '.git'), { recursive: true });
    runAgySession(agyDir);
    const agyAgents = fs.readFileSync(path.join(agyDir, 'AGENTS.md'), 'utf8');
    for (const line of required) {
      assert.ok(agyAgents.includes(line), `agy synced AGENTS.md missing: ${line.slice(0, 40)}`);
    }
  });

  test('E3: compaction uses ticket INDEX over stale frontmatter', () => {
    const proj = path.join(tempRoot, 'e3-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(proj, '.crabshell', 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'ticket', 'D200_T001-done.md'), '---\nstatus: todo\n---\n## Acceptance Criteria\n- old\n');
    fs.writeFileSync(path.join(proj, '.crabshell', 'ticket', 'INDEX.md'), '| ID | Title | Status | Created | Parent |\n|---|---|---|---|---|\n| [[D200_T001-done|D200_T001]] | done | verified | 2026-12-05 | D200 |\n');
    assert.ok(!require('./core/compaction-context').getActiveDocs(proj).some(doc => doc.id === 'D200_T001'));
  });

  test('E5: an assistant question does not change the authorized turn', () => {
    const proj = path.join(tempRoot, 'e5-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'memory'), { recursive: true });
    const promptPayload = { session_id: 'e5-sess', prompt_id: 'p1', prompt: 'Implement the plan now.' };
    noteExecutionAuthorization(proj, promptPayload);
    const first = decideStop(proj, { ...promptPayload, hook_event_name: 'Stop', last_assistant_message: 'Still working on step 1.' });
    assert.strictEqual(first.action, 'allow');
    const question = decideStop(proj, { ...promptPayload, hook_event_name: 'Stop', last_assistant_message: 'Should I delete the old file?' });
    assert.deepStrictEqual(question, first);
  });

  test('E6: read-only worklog/ (W) documents do not activate workflow or block Stop', () => {
    const proj = path.join(tempRoot, 'e6-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'worklog'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'worklog', 'W001-old.md'), '---\nid: W001\nstatus: in-progress\n---\n# W001\n');
    const prompt = { session_id: 'legacy', prompt_id: 'p1', prompt: 'Implement the plan now.' };
    noteExecutionAuthorization(proj, prompt);
    assert.strictEqual(decideStop(proj, prompt).action, 'allow');
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
