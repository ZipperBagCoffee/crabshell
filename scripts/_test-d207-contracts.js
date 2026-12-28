'use strict';

// Tests for D207_T001 contracts:
// - AC2: Codex and agy SessionStart inject RULES when missing/stale, omit when current; the first
//   file the session writes puts missing rules in AGENTS.md (D242)

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { RULES, syncClaudeMdRules } = require('./core/rules-text');
const { CONVERTED_HEADING, LEGACY_MARKER_START, MARKER_END, MARKER_START, OLDER_COPY_NOTE, convertRules } = require('./core/claude-md-rules');
const { convert } = require('./claude-to-agents');

const codexSession = path.join(__dirname, 'adapters', 'codex', 'session-start.js');
const agySession = path.join(__dirname, 'adapters', 'agy', 'session-start.js');
const codexPrompt = path.join(__dirname, 'adapters', 'codex', 'user-prompt-submit.js');
const agyPrompt = path.join(__dirname, 'adapters', 'agy', 'pre-invocation.js');
const codexPostTool = path.join(__dirname, 'adapters', 'codex', 'post-tool-use.js');
const agyPostTool = path.join(__dirname, 'adapters', 'agy', 'post-tool-use.js');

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

function sendEvent(script, payload, projectDir) {
  const res = spawnSync(process.execPath, [script], { cwd: projectDir, encoding: 'utf8', windowsHide: true, input: JSON.stringify(payload), env: { ...process.env, PLUGIN_DATA: path.join(tempRoot, 'plugin data') } });
  assert.strictEqual(res.status, 0, res.stderr);
}

// The session writes one file of the project, the way each host reports it.
function writeWithCodex(dir) {
  fs.writeFileSync(path.join(dir, 'app.js'), 'x\n');
  sendEvent(codexPostTool, { hook_event_name: 'PostToolUse', session_id: 'ac2-codex', turn_id: 'write', cwd: dir, tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Add File: app.js\n+x\n*** End Patch\n' }, tool_response: { exitCode: 0 } }, dir);
}
function writeWithAgy(dir) {
  const file = path.join(dir, 'app.js');
  fs.writeFileSync(file, 'x\n');
  sendEvent(agyPostTool, { hookEventName: 'PostToolUse', conversationId: 'ac2-agy', workspacePaths: [dir], toolCall: { id: 'write', name: 'write_file', args: { Path: file, Content: 'x\n' } } }, dir);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-d207-contracts-'));
// A project Crabshell has worked in: it has the storage folder.
function usedProject(name) {
  const dir = path.join(tempRoot, name);
  for (const folder of ['.git', '.crabshell']) fs.mkdirSync(path.join(dir, folder), { recursive: true });
  return dir;
}
try {
  test('AC2 / D209_T001 B2: Codex & agy SessionStart judge by their own instruction files: rules at every start until a written file puts them in AGENTS.md, then none', () => {
    // Missing AGENTS.md even with current CLAUDE.md -> each start injects RULES and makes no file
    const claudeOnlyForCodex = usedProject('claude-only-codex');
    syncClaudeMdRules(claudeOnlyForCodex);
    const codexFirst = runCodexSession(claudeOnlyForCodex);
    assert.ok(codexFirst.includes(MARKER_START), 'codex injects rules when AGENTS.md is missing despite current CLAUDE.md');
    assert.ok(runCodexSession(claudeOnlyForCodex).includes(RULES.trim()), 'codex injects rules again while no file holds them');
    assert.ok(!fs.existsSync(path.join(claudeOnlyForCodex, 'AGENTS.md')), 'a codex start made AGENTS.md');
    writeWithCodex(claudeOnlyForCodex);
    assert.ok(fs.existsSync(path.join(claudeOnlyForCodex, 'AGENTS.md')), 'the first file codex writes brings AGENTS.md');
    assert.ok(!runCodexSession(claudeOnlyForCodex).includes(MARKER_START), 'codex omits rules once AGENTS.md holds them');

    const claudeOnlyForAgy = usedProject('claude-only-agy');
    syncClaudeMdRules(claudeOnlyForAgy);
    const agyFirst = runAgySession(claudeOnlyForAgy);
    assert.ok(agyFirst.includes(MARKER_START), 'agy injects rules when AGENTS.md/GEMINI.md are missing despite current CLAUDE.md');
    assert.ok(runAgySession(claudeOnlyForAgy).includes(RULES.trim()), 'agy injects rules again while no file holds them');
    assert.ok(!fs.existsSync(path.join(claudeOnlyForAgy, 'AGENTS.md')), 'an agy start made AGENTS.md');
    writeWithAgy(claudeOnlyForAgy);
    assert.ok(fs.existsSync(path.join(claudeOnlyForAgy, 'AGENTS.md')), 'the first file agy writes brings AGENTS.md');
    assert.ok(!runAgySession(claudeOnlyForAgy).includes(MARKER_START), 'agy omits rules once AGENTS.md holds them');

    // Stale AGENTS.md block -> injects once, updates AGENTS.md preserving user tail, omits on second start
    const staleAgents = path.join(tempRoot, 'stale-agents');
    fs.mkdirSync(path.join(staleAgents, '.git'), { recursive: true });
    fs.writeFileSync(path.join(staleAgents, 'AGENTS.md'), '## CRITICAL RULES (Core Principles Alignment)\nOLD STALE RULES\n---Add your project-specific rules below this line---\n\n# Mine\n- keep this\n');
    assert.ok(runCodexSession(staleAgents).includes('Asking & Human Oversight'), 'codex injects rules when AGENTS.md is stale');
    const syncedAgentsText = fs.readFileSync(path.join(staleAgents, 'AGENTS.md'), 'utf8');
    assert.ok(syncedAgentsText.includes('# Mine\n- keep this'), 'user text below marker preserved');
    assert.ok(!syncedAgentsText.includes('OLD STALE RULES'), 'stale rules replaced');
    assert.ok(syncedAgentsText.startsWith(MARKER_START) && !syncedAgentsText.includes(LEGACY_MARKER_START), 'the legacy heading became the new one in place (D244)');
    assert.ok(!runCodexSession(staleAgents).includes(MARKER_START), 'codex omits rules after stale AGENTS.md was synced');

    // Current AGENTS.md converted by claude-to-agents -> omitted without rewriting
    const agentsProj = path.join(tempRoot, 'synced-agents');
    fs.mkdirSync(path.join(agentsProj, '.git'), { recursive: true });
    fs.writeFileSync(path.join(agentsProj, 'AGENTS.md'), convert(RULES.trim() + '\n\n---Add your project-specific rules below this line---\n'));
    assert.ok(!runCodexSession(agentsProj).includes(MARKER_START), 'codex omits rules when converted AGENTS.md is current');
    assert.ok(!runAgySession(agentsProj).includes(MARKER_START), 'agy omits rules when converted AGENTS.md is current');

    // Current GEMINI.md block -> agy omits rules (without creating AGENTS.md), while Codex still injects because Codex reads AGENTS.md
    const geminiProj = path.join(tempRoot, 'synced-gemini');
    fs.mkdirSync(path.join(geminiProj, '.git'), { recursive: true });
    syncClaudeMdRules(geminiProj, { fileName: 'GEMINI.md' });
    assert.ok(!runAgySession(geminiProj).includes(MARKER_START), 'agy omits rules when GEMINI.md is current');
    assert.strictEqual(fs.existsSync(path.join(geminiProj, 'AGENTS.md')), false, 'agy does not create duplicate AGENTS.md when GEMINI.md is current');
    assert.ok(runCodexSession(geminiProj).includes(MARKER_START), 'codex still injects when only GEMINI.md is present');
  });

  test('D240 Codex and agy: a session start makes the storage folder; a prompt, a question or an order, writes no AGENTS.md, the first written file does', () => {
    const hosts = {
      codex: [runCodexSession, writeWithCodex, (dir, text) => sendEvent(codexPrompt, { hook_event_name: 'UserPromptSubmit', session_id: 'd238', turn_id: text, cwd: dir, prompt: text }, dir)],
      agy: [runAgySession, writeWithAgy, (dir, text) => sendEvent(agyPrompt, { hookEventName: 'PreInvocation', conversationId: 'd238', workspacePaths: [dir], invocationNum: 0, lastUserInput: text }, dir)],
    };
    for (const [host, [start, writeFile, send]] of Object.entries(hosts)) {
      const dir = path.join(tempRoot, `d238-new-${host}`);
      fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
      assert.ok(start(dir).includes(RULES.trim()), `${host}: the session has no rules`);
      assert.ok(fs.existsSync(path.join(dir, '.crabshell', 'memory')), `${host}: the session start made no storage folder`);
      send(dir, 'What does this project do?');
      send(dir, 'Implement the requested change.');
      assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['.crabshell', '.git'], `${host}: a prompt left other files`);
      writeFile(dir);
      assert.strictEqual(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), `${RULES.trim()}\n\n${MARKER_END}\n`);
      assert.ok(!start(dir).includes(RULES.trim()), `${host}: rules given twice`);
    }
  });

  test('D238 agy: rules held only by GEMINI.md, edited or not, are made current there, and both files when both hold them', () => {
    const edited = `${CONVERTED_HEADING}\n\n- my own rule\n- old rule\n`;
    const current = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}\n\n${edited}`;
    for (const [name, agents] of [['none', null], ['plain', '# Mine\n'], ['stale', `${MARKER_START}\nOLD STALE RULES\n${MARKER_END}\n`]]) {
      const proj = path.join(tempRoot, `d238-gemini-${name}`);
      const at = file => path.join(proj, file);
      fs.mkdirSync(at('.git'), { recursive: true });
      fs.writeFileSync(at('GEMINI.md'), edited);
      if (agents) fs.writeFileSync(at('AGENTS.md'), agents);
      assert.ok(runAgySession(proj).includes(MARKER_START), 'the session that found old rules gets the current ones');
      assert.strictEqual(fs.readFileSync(at('GEMINI.md'), 'utf8'), current);
      if (name === 'none') assert.ok(!fs.existsSync(at('AGENTS.md')), 'no second file is created');
      if (name === 'plain') assert.strictEqual(fs.readFileSync(at('AGENTS.md'), 'utf8'), agents);
      if (name === 'stale') assert.strictEqual(fs.readFileSync(at('AGENTS.md'), 'utf8'), `${RULES.trim()}\n\n${MARKER_END}\n`);
      assert.ok(!runAgySession(proj).includes(MARKER_START), 'the next session finds them current');
    }
  });

  test('D232_T006 AC3: Codex AGENTS.md conversion and the AGENTS.md a Codex or agy session makes carry all four restored rules', () => {
    const required = [
      "- **No sabotage**: do everything you can fully and to the end, finding another way when one is blocked and making it at least similar when it cannot be the same; pass only what you truly cannot do to another agent the user works with, carrying the user's request unchanged (forward it; write no instructions of your own). Never write a limit or exclusion of your own into a document, brief or instruction file, where other sessions would follow it as a rule. This never excuses hiding: what is still undone, or passed to another agent, is reported and recorded as work still to do, never as something not to do. Never hide work or results, add a constraint nobody asked for, quietly leave something out or undone, or spoil a result: that is sabotage and is not allowed.",
      "- **User's words**: when you hand work to anyone (a subagent prompt, a brief, a message to a running worker), put the user's own messages about it first, word for word, and below them, marked as yours, your reading and the part you give; pass on a review, skill or rule the same way, as its text or its exact file and lines. Everywhere else (documents, commits, replies) never quote the user's words: restate what they meant as a short, plain generalization that cannot distort or be misread, confirm it with the user before writing it into a document, and mark your own guesses as guesses; where nobody can answer (a worker), write it marked as a guess.",
      '- **Rows and columns:** rendered items of one kind share start edge, width, height and spacing (measured on rendered pixels or display columns, 1 Korean char = 2); fix via fixed widths or a shared grid, keeping all content.',
      '- **Memory:** estimate peak memory from largest input and stay inside it (no unbounded growth, reuse buffers, cap on shared hardware); log peak on long runs; check system log and process list on OOM.',
    ];
    const convertedAgents = convert(RULES.trim() + '\n\n---Add your project-specific rules below this line---\n');
    for (const line of required) {
      assert.ok(convertedAgents.includes(line), `claude-to-agents missing: ${line.slice(0, 40)}`);
    }

    const codexDir = usedProject('d232-t006-codex');
    writeWithCodex(codexDir);
    const codexAgents = fs.readFileSync(path.join(codexDir, 'AGENTS.md'), 'utf8');
    for (const line of required) {
      assert.ok(codexAgents.includes(line), `codex synced AGENTS.md missing: ${line.slice(0, 40)}`);
    }

    const agyDir = usedProject('d232-t006-agy');
    writeWithAgy(agyDir);
    const agyAgents = fs.readFileSync(path.join(agyDir, 'AGENTS.md'), 'utf8');
    for (const line of required) {
      assert.ok(agyAgents.includes(line), `agy synced AGENTS.md missing: ${line.slice(0, 40)}`);
    }
  });

  // D237_T003: conversions up to v21.237.0 have no end marker (fixture: v21.226.0's own output).
  const oldConversion = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8');
  const blockAt = oldConversion.indexOf(CONVERTED_HEADING);
  const oldHead = oldConversion.slice(0, blockAt);
  const oldBlock = oldConversion.slice(blockAt).trim();
  const currentBlock = `${convertRules(RULES.trim())}\n\n${MARKER_END}`;
  const crlf = text => text.replace(/\n/g, '\r\n');
  const projectPart = '\n\n---\n\n## Project-Specific Rules\n\n- use pnpm\n';
  // Two real Codex starts; returns what each session got and the file after each.
  function twoStarts(name, content) {
    const dir = path.join(tempRoot, name);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    const agents = path.join(dir, 'AGENTS.md');
    fs.writeFileSync(agents, content);
    const starts = [1, 2].map(() => ({ rules: runCodexSession(dir).includes(RULES.trim()), file: fs.readFileSync(agents, 'utf8') }));
    return { starts, dir };
  }
  for (const [name, before, after] of [
    ['no project section', oldHead, '\n'],
    ['a project section', oldHead, projectPart],
    ['user text before the block', `${oldHead}- my note on top\n\n`, projectPart],
    ['user text right after the block', oldHead, '\n- my note below\n\n## Mine\n- keep\n'],
  ]) {
    for (const [ending, form] of [['LF', text => text], ['CRLF', crlf]]) {
      test(`D237_T003 old conversion with ${name} (${ending}): two Codex starts leave one current block and every other character`, () => {
        const { starts } = twoStarts(`t003-${name.replace(/ /g, '-')}-${ending}`, form(before) + form(oldBlock) + form(after));
        assert.strictEqual(starts[0].file, form(before + currentBlock + after));
        assert.strictEqual(starts[1].file, starts[0].file, 'the second start changed the file');
        assert.deepStrictEqual(starts.map(start => start.rules), [true, false], 'rules are sent once');
      });
    }
  }
  const lines = oldBlock.split('\n');
  const editedCopies = [
    [...lines.slice(0, 5), '- my own rule', ...lines.slice(5)].join('\n'),
    oldBlock.replace('\n### WORKING RULES', ' (and my addition)\n### WORKING RULES'),
  ].map(block => oldHead + block + projectPart);
  const topBlock = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}`;
  test('D237_T003 a conversion with user text inside its rules stays byte for byte under one current block that says it applies', () => {
    for (const [index, content] of [...editedCopies, crlf(editedCopies[0])].entries()) {
      assert.ok(!content.includes(oldBlock));
      const { starts } = twoStarts(`t003-inside-${index}`, content);
      const top = `${topBlock}\n\n`;
      assert.strictEqual(starts[0].file, (content.includes('\r\n') ? crlf(top) : top) + content);
      assert.strictEqual(starts[1].file, starts[0].file, 'the second start changed the file');
      assert.deepStrictEqual(starts.map(start => start.rules), [true, false], 'rules are sent once');
    }
  });
  test('D237_T003 with an edited older copy below, only a stale top block is updated; without the older copy the note goes', () => {
    const [content] = editedCopies;
    for (const [index, top] of [`${LEGACY_MARKER_START}\nOLD STALE RULES\n\n${MARKER_END}`, currentBlock.replace(CONVERTED_HEADING, () => MARKER_START), `${RULES.trim()}\n\n${MARKER_END}`].entries()) {
      const { starts } = twoStarts(`t003-top-${index}`, `${top}\n\n${content}`);
      assert.deepStrictEqual(starts.map(start => start.file), Array(2).fill(`${topBlock}\n\n${content}`));
      assert.strictEqual(starts[1].rules, false);
    }
    const { starts } = twoStarts('t003-old-removed', `${topBlock}\n\n- my note\n`);
    assert.deepStrictEqual(starts, [true, false].map(rules => ({ rules, file: `${RULES.trim()}\n\n${MARKER_END}\n\n- my note\n` })));
  });
  test('D237_T003 a file where an earlier sync put a second copy on top ends with one block', () => {
    const content = `${MARKER_START}\nOLD STALE RULES\n\n${MARKER_END}\n\n- between\n\n${oldHead}${oldBlock}${projectPart}`;
    const { starts } = twoStarts('t003-two-copies', content);
    assert.strictEqual(starts[1].file, `${RULES.trim()}\n\n${MARKER_END}\n\n- between\n\n${oldHead}${projectPart}`);
    assert.strictEqual(starts[1].file, starts[0].file);
    assert.strictEqual(starts[1].rules, false);
  });
  test('D237_T003 a new conversion marks its end: stale rules are replaced, text around them stays', () => {
    const stale = convert(`${LEGACY_MARKER_START}\n\nOLD STALE RULES\n\n${MARKER_END}\n\n- use pnpm\n`);
    assert.ok(stale.includes(MARKER_END) && stale.includes('- use pnpm'), stale);
    const { starts } = twoStarts('t003-new-conversion', stale);
    assert.strictEqual(starts[1].file, stale.replace(`${CONVERTED_HEADING}\n\nOLD STALE RULES\n\n${MARKER_END}`, () => currentBlock));
    assert.deepStrictEqual(starts.map(start => start.rules), [true, false]);
  });

  test('E3: compaction uses ticket INDEX over stale frontmatter', () => {
    const proj = path.join(tempRoot, 'e3-proj');
    fs.mkdirSync(path.join(proj, '.crabshell', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(proj, '.crabshell', 'ticket'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.crabshell', 'ticket', 'D200_T001-done.md'), '---\nstatus: todo\n---\n## Acceptance Criteria\n- old\n');
    fs.writeFileSync(path.join(proj, '.crabshell', 'ticket', 'INDEX.md'), '| ID | Title | Status | Created | Parent |\n|---|---|---|---|---|\n| [[D200_T001-done|D200_T001]] | done | verified | 2026-12-05 | D200 |\n');
    assert.ok(!require('./core/compaction-context').getActiveDocs(proj).some(doc => doc.id === 'D200_T001'));
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
