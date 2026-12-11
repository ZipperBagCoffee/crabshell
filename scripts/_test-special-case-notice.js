'use strict';
// D215_T002: the special-case notice through real hook processes on all three hosts:
// PostToolUse queues, the hook before the next model call shows one line per prompt.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');

const report = h.createReporter('special-case-notice');
const root = h.makeWorkRoot('special-case-notice');
let count = 0;
const NOTICE = /Special-case edit: ([^\n"]*?)\. If it fixes one case/;

function project({ indexes = false } = {}) {
  const dir = h.makeProject(root, `p${++count}`);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  if (indexes) {
    for (const [folder, header] of [['ticket', '| ID | Title | Status | Created | Parent |'], ['hotfix', '| ID | Title | Status | Date |']]) {
      fs.mkdirSync(path.join(dir, '.crabshell', folder), { recursive: true });
      fs.writeFileSync(path.join(dir, '.crabshell', folder, 'INDEX.md'), `# Index\n\n${header}\n|---|---|---|---|\n`);
    }
  }
  return dir;
}
const shown = result => { const match = NOTICE.exec(result.stdout); return match ? match[1] : null; };
const lineCount = result => (result.stdout.match(/Special-case edit:/g) || []).length;

// Claude: hook-harness sets CLAUDE_PROJECT_DIR as Claude does.
const SESSION = 'sess-special-case-0001';
const claudeEdit = (dir, file, oldLine, newLine, line, extra = {}) => ({
  session_id: SESSION, prompt_id: extra.prompt || 'prompt-1', hook_event_name: 'PostToolUse', tool_name: 'Edit', cwd: dir,
  tool_input: { file_path: path.join(dir, file), old_string: oldLine, new_string: newLine },
  tool_response: { filePath: path.join(dir, file), structuredPatch: [{ oldStart: line, oldLines: 1, newStart: line, newLines: 1, lines: ['-' + oldLine, '+' + newLine] }] },
  ...(extra.agent ? { agent_id: extra.agent } : {}),
});
const post = (dir, payload, env) => h.runHook(root, 'adapters/claude/post-tool-use.js', [], payload, dir, env);
const batch = (dir, prompt, env) => h.runHook(root, 'adapters/claude/post-tool-batch.js', [], { session_id: SESSION, prompt_id: prompt, hook_event_name: 'PostToolBatch', cwd: dir, tool_calls: [] }, dir, env);
{
  const dir = project();
  post(dir, claudeEdit(dir, 'src/a.js', '  if (a) go();', "  if (a && b !== 'legacy') go();", 2));
  post(dir, claudeEdit(dir, 'src/b.js', '  const off = [];', "  const off = kind === 'beta' ? [] : ['beta'];", 7));
  const first = batch(dir, 'prompt-1');
  report.check('C1 Claude: two special-case edits, then PostToolBatch shows one line naming both', lineCount(first) === 1 && shown(first) === "src/a.js:2 ('legacy'), src/b.js:7 ('beta')", first.stdout + first.stderr);
  post(dir, claudeEdit(dir, 'src/c.js', '  if (a) go();', "  if (a && c !== 'other') go();", 3));
  report.check('C2 Claude: a later batch in the same prompt shows nothing', lineCount(batch(dir, 'prompt-1')) === 0);
  post(dir, claudeEdit(dir, 'src/c.js', '  if (a) go();', "  if (a && c !== 'other') go();", 3, { prompt: 'prompt-2' }));
  report.check('C3 Claude: the next prompt shows its own line', shown(batch(dir, 'prompt-2')) === "src/c.js:3 ('other')");
  post(dir, claudeEdit(dir, 'src/d.js', '  if (a) go();', "  if (a && d !== 'sub') go();", 4, { prompt: 'prompt-3', agent: 'agent-1' }));
  report.check('C4 Claude: a subagent edit is not queued', lineCount(batch(dir, 'prompt-3')) === 0);
  post(dir, claudeEdit(dir, 'src/e.js', '  if (a) go();', '  if (a) goFaster();', 5, { prompt: 'prompt-4' }));
  post(dir, claudeEdit(dir, 'src/g.js', '  if (a) go();', "  if (a && g !== 'main') go();", 8, { prompt: 'prompt-7' }));
  const workerBatch = h.runHook(root, 'adapters/claude/post-tool-batch.js', [], { session_id: SESSION, prompt_id: 'prompt-7', agent_id: 'agent-2', hook_event_name: 'PostToolBatch', cwd: dir, tool_calls: [] }, dir);
  report.check('C4b Claude: a subagent batch takes no line and leaves the queue; the main batch gets it', lineCount(workerBatch) === 0 && shown(batch(dir, 'prompt-7')) === "src/g.js:8 ('main')");
  report.check('C5 Claude: an ordinary edit shows nothing', lineCount(batch(dir, 'prompt-4')) === 0);
  post(dir, claudeEdit(dir, 'scripts/_test-x.js', '  if (a) go();', "  if (a && t !== 'case') go();", 6, { prompt: 'prompt-5' }));
  report.check('C6 Claude: a test file edit shows nothing', lineCount(batch(dir, 'prompt-5')) === 0);
  const off = { CRABSHELL_GUARDS_OFF: 'special-case-notice' };
  post(dir, claudeEdit(dir, 'src/f.js', '  if (a) go();', "  if (a && f !== 'off') go();", 6, { prompt: 'prompt-6' }), off);
  report.check('C7 Claude: CRABSHELL_GUARDS_OFF=special-case-notice turns it off', lineCount(batch(dir, 'prompt-6', off)) === 0);
}
{
  const dir = project({ indexes: true });
  const hotfix = kind => `---\ntype: hotfix\nid: H001\nstatus: in-progress\n---\n# H001\n## Problem\nx\n\n**Kind:** ${kind}\n\n## Fix\nsrc/a.js\n\n**Skills:** none: test\n\n## Check\nx\n`;
  fs.appendFileSync(path.join(dir, '.crabshell/hotfix/INDEX.md'), '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |\n');
  const doc = path.join(dir, '.crabshell/hotfix/H001-x.md');
  fs.writeFileSync(doc, hotfix('{the assumption that broke}; same kind elsewhere: {places}'));
  post(dir, { session_id: SESSION, prompt_id: 'k-1', hook_event_name: 'PostToolUse', tool_name: 'Write', cwd: dir, tool_input: { file_path: doc, content: 'x' }, tool_response: { type: 'create' } });
  post(dir, claudeEdit(dir, 'src/a.js', '  if (a) go();', "  if (a && b !== 'legacy') go();", 2, { prompt: 'k-1' }));
  report.check('K1 Claude: an active hotfix with an unfilled Kind line still gets the line', lineCount(batch(dir, 'k-1')) === 1);
  fs.writeFileSync(doc, hotfix('columns can change type in any update; same kind elsewhere: src/a.js, src/b.js'));
  post(dir, claudeEdit(dir, 'src/a.js', '  if (a) go();', "  if (a && b !== 'legacy') go();", 2, { prompt: 'k-2' }));
  report.check('K2 Claude: a filled Kind line in the active hotfix keeps it quiet', lineCount(batch(dir, 'k-2')) === 0);
}

// Codex and agy: the project is found from cwd, as the hosts run them.
function runHost(dir, script, payload) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR; delete env.PROJECT_DIR; delete env.CRABSHELL_BACKGROUND; delete env.CRABSHELL_GUARDS_OFF;
  const r = spawnSync(process.execPath, [path.join(__dirname, 'adapters', script)], { cwd: dir, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
{
  const dir = project({ indexes: true });
  const CODEX = '01a0706a-e31a-7802-9355-0abe2e3215aa';
  const patch = turn => ({ session_id: CODEX, turn_id: turn, cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'apply_patch',
    tool_input: { command: "*** Begin Patch\n*** Update File: src/a.js\n@@\n-  if (a) go();\n+  if (a && b !== 'legacy') go();\n*** End Patch\n" }, tool_response: 'Success.' });
  const bash = turn => ({ session_id: CODEX, turn_id: turn, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
  fs.writeFileSync(path.join(dir, 'src/a.js'), "function f(a, b) {\n  const x = 1;\n\n  if (a && b !== 'legacy') go();\n}\n");
  runHost(dir, 'codex/post-tool-use.js', patch('t1'));
  const denied = runHost(dir, 'codex/pre-tool-use.js', { ...patch('t1'), hook_event_name: 'PreToolUse' });
  report.check('X1 Codex: a denied call carries no line and leaves the queue', /"deny"/.test(denied.stdout) && lineCount(denied) === 0, denied.stdout);
  const first = runHost(dir, 'codex/pre-tool-use.js', bash('t1'));
  let context = '';
  try { context = JSON.parse(first.stdout).hookSpecificOutput.additionalContext; } catch {}
  report.check('X2 Codex: the next PreToolUse gives the line as additionalContext, with the line number read from the patched file', shown({ stdout: context }) === "src/a.js:4 ('legacy')", first.stdout + first.stderr);
  runHost(dir, 'codex/post-tool-use.js', patch('t1'));
  report.check('X3 Codex: not again in the same turn', lineCount(runHost(dir, 'codex/pre-tool-use.js', bash('t1'))) === 0);
  runHost(dir, 'codex/post-tool-use.js', patch('t2'));
  report.check('X4 Codex: the next turn gets its line', lineCount(runHost(dir, 'codex/pre-tool-use.js', bash('t2'))) === 1);
  const gone = patch('t3');
  gone.tool_input.command = gone.tool_input.command.replace('src/a.js', 'src/gone.js');
  runHost(dir, 'codex/post-tool-use.js', gone);
  const noFile = runHost(dir, 'codex/pre-tool-use.js', bash('t3'));
  report.check('X5 Codex: a file that cannot be read keeps the line without a number', shown({ stdout: (() => { try { return JSON.parse(noFile.stdout).hookSpecificOutput.additionalContext; } catch { return ''; } })() }) === "src/gone.js ('legacy')", noFile.stdout + noFile.stderr);
}
{
  const dir = project();
  const AGY = 'agy-special-case-8888';
  const pre = n => runHost(dir, 'agy/pre-invocation.js', { hookEventName: 'PreInvocation', conversationId: AGY, workspacePaths: [dir], invocationNum: n, lastUserInput: 'fix it' });
  const edit = () => runHost(dir, 'agy/post-tool-use.js', { hookEventName: 'PostToolUse', conversationId: AGY, workspacePaths: [dir],
    toolCall: { id: 't', name: 'replace_file_content', args: { Path: path.join(dir, 'src/a.js'), Target: '  if (a) go();', Replacement: "  if (a && b !== 'legacy') go();" } } });
  const injected = result => { try { return JSON.parse(result.stdout).injectSteps.map(step => step.systemMessage.systemMessage).join('\n'); } catch { return ''; } };
  fs.writeFileSync(path.join(dir, 'src/a.js'), "function f(a, b) {\n  if (a && b !== 'legacy') go();\n}\n");
  pre(0);
  edit();
  const later = pre(1);
  report.check('Y1 agy: an edit, then the next model call in the turn (invocationNum 1) gets the line, with the line number read from the edited file', shown({ stdout: injected(later) }) === "src/a.js:2 ('legacy')", later.stdout + later.stderr);
  edit();
  report.check('Y2 agy: not again in the same turn', lineCount({ stdout: injected(pre(2)) }) === 0);
  edit();
  const next = pre(0);
  report.check('Y3 agy: the next turn (invocationNum 0) gets the line after the injected rules', lineCount({ stdout: injected(next) }) === 1 && injected(next).trim().endsWith('If it is an intended branch, go on.'), injected(next).slice(-300));
}
report.finish();
if (typeof h.cleanup === 'function') h.cleanup();
