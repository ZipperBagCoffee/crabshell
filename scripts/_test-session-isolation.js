'use strict';
// D119 P177_T001: one session's activity must not change another session's verification,
// completion or skill decisions, and harmless work must not be blocked. Real hook
// scripts, temp projects only.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { clearedSkillLine, getPostCompactWarning } = require('./core/first-turn-context');
const { DOC_SKILLS } = require('./core/doc-types');

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';
const C = 'cccccccc-3333-4333-8333-333333333333';
const root = h.makeWorkRoot('session-isolation');
const report = h.createReporter('session-isolation');

// The model context a Claude hook returned (its last stdout line), or ''.
function modelContext(result) {
  try { return JSON.parse(result.stdout.trim().split('\n').filter(Boolean).pop() || '{}').hookSpecificOutput?.additionalContext || ''; } catch { return ''; }
}

{
  const project = h.makeProject(root, 's22-codex-notice');
  const result = h.runHook(root, 'adapters/codex/pre-tool-use.js', [], {
    session_id: A, turn_id: 't1', cwd: project, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'codex-1', tool_input: { command: 'git commit -m "change"' },
  }, project);
  let context = '';
  try { context = JSON.parse(result.stdout.trim().split('\n').pop()).hookSpecificOutput.additionalContext; } catch {}
  report.check('S22 Codex allows the commit and adds no declare-a-check prompt (D143)', result.status === 0 && !/\/verifying/.test(context), `exit=${result.status} stdout=${result.stdout.slice(0, 160)}`);
}

// --- Completion decision ---
function transcript(name, prompt) {
  const file = path.join(root, `${name}.jsonl`);
  h.writeTranscript(file, [h.userLine(prompt, new Date().toISOString())]);
  return file;
}
const prompt = (project, sid, text, file) => h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: sid, prompt: text, transcript_path: file, cwd: project }, project);
const stop = (project, sid, file) => h.runHook(root, 'completion-controller.js', [], { hook_event_name: 'Stop', session_id: sid, transcript_path: file, stop_hook_active: false }, project);
{
  const project = h.makeProject(root, 's10-owned-regressing');
  fs.writeFileSync(h.memoryPath(project, 'regressing-state.json'), JSON.stringify({ active: true, phase: 'execution', cycle: 1, totalCycles: 1, discussion: 'D900', sessionId: A, lastUpdatedAt: new Date().toISOString() }));
  const tB = transcript('s10-B', 'Implement the unrelated B fixture change.');
  prompt(project, B, 'Implement the unrelated B fixture change.', tB);
  const result = stop(project, B, tB);
  report.check('S10 a regressing workflow owned by A does not force B to continue', result.status === 0, `exit=${result.status} ${result.stdout.slice(0, 160)}`);
}
{
  const project = h.makeProject(root, 's17-unowned-regressing');
  fs.writeFileSync(h.memoryPath(project, 'regressing-state.json'), JSON.stringify({ active: true, phase: 'execution', cycle: 1, totalCycles: 1, discussion: 'D900', lastUpdatedAt: new Date().toISOString() }));
  const tB = transcript('s17-B', 'Implement the B fixture change.');
  prompt(project, B, 'Implement the B fixture change.', tB);
  const result = stop(project, B, tB);
  report.check('S17 control: a workflow without an owner still asks the executing session to continue (legacy)', result.status === 2, `exit=${result.status}`);
}
{
  const project = h.makeProject(root, 's20-own-worklog');
  fs.writeFileSync(h.memoryPath(project, 'regressing-state.json'), JSON.stringify({ active: true, phase: 'execution', cycle: 1, totalCycles: 1, discussion: 'D900', sessionId: A, lastUpdatedAt: new Date().toISOString() }));
  fs.mkdirSync(path.join(project, '.crabshell', 'worklog'), { recursive: true });
  fs.writeFileSync(path.join(project, '.crabshell', 'worklog', 'W900-fixture.md'), '---\nid: W900\nstatus: in-progress\n---\n# W900\n\n## Outcomes\n- [ ] finish the fixture\n');
  const tB = transcript('s20-B', 'Implement the B fixture change.');
  prompt(project, B, 'Implement the B fixture change.', tB);
  const result = stop(project, B, tB);
  report.check('S20 another session\'s regressing run does not switch off this session\'s active worklog', result.status === 2, `exit=${result.status}`);
}
{
  const project = h.makeProject(root, 's21-ownership-moves');
  fs.writeFileSync(h.memoryPath(project, 'regressing-state.json'), JSON.stringify({ active: true, phase: 'planning', cycle: 1, totalCycles: 1, discussion: 'D900', sessionId: A, lastUpdatedAt: new Date().toISOString() }));
  // The planning phase ends with the cycle plan written into the discussion
  // (/discussing naming it); calls that do not name the workflow do not count.
  h.runHook(root, 'counter.js', ['check'], { hook_event_name: 'PostToolUse', session_id: C, tool_name: 'Skill', tool_input: { skill: 'crabshell:discussing', args: 'D900' } }, project);
  const owner = (h.readJson(h.memoryPath(project, 'regressing-state.json')) || {}).sessionId;
  report.check('S21 the session that runs the workflow\'s next skill becomes its owner (after /clear or relaunch)', owner === C, `owner=${owner}`);
}
{
  const project = h.makeProject(root, 's23-no-session-payload');
  fs.writeFileSync(h.memoryPath(project, 'regressing-state.json'), JSON.stringify({ active: true, phase: 'execution', cycle: 1, totalCycles: 1, discussion: 'D900', lastUpdatedAt: new Date().toISOString() }));
  const tA = transcript('s23-A', 'Implement the A fixture change.');
  prompt(project, A, 'Implement the A fixture change.', tA);
  h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', prompt: 'Implement something without a session.', cwd: project }, project);
  report.check('S23 a payload without a session id does not overwrite a real session\'s record', stop(project, A, tA).status === 2);
}
{
  const project = h.makeProject(root, 's11-notification');
  const note = '<task-notification>\n<task-id>abc</task-id>\n<status>completed</status>\n<summary>Agent "Implement fixture" finished</summary>\n<result>Implemented the parser fix and ran tests.</result>\n</task-notification>';
  prompt(project, C, note, transcript('s11-C', note));
  const start = h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', session_id: C, source: 'resume', cwd: project }, project);
  report.check('S11 (R8) a background-task notification is not recorded as the user\'s request', !start.stdout.includes('task-notification'), start.stdout.slice(0, 200));
}

// --- Skill flag for document writes ---
function docProject(name) {
  const project = h.makeProject(root, name);
  const inv = path.join(project, '.crabshell', 'investigation');
  fs.mkdirSync(inv, { recursive: true });
  fs.writeFileSync(path.join(inv, 'I900-fixture.md'), '# I900\n\n## Constraints\n- fixture\n');
  return { project, invDoc: h.forward(path.join(inv, 'I900-fixture.md')), planDoc: h.forward(path.join(project, '.crabshell', 'plan', 'P900-fixture.md')) };
}
const activate = (project, sid, skill) => h.runHook(root, 'skill-tracker.js', [], { hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Skill', tool_input: { skill } }, project);
const docWrite = (project, sid, file, tool = 'Edit') => h.runHook(root, 'docs-guard.js', [], {
  hook_event_name: 'PreToolUse', session_id: sid, tool_name: tool,
  tool_input: tool === 'Edit' ? { file_path: file, old_string: 'fixture', new_string: 'fixture2' } : { file_path: file, content: 'x' },
}, project);
function ageSkillFlags(project, minutes) {
  const stack = [h.memoryPath(project)];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(file);
      else if (/skill-active.*\.json$/.test(entry.name)) {
        const data = h.readJson(file);
        if (data && data.activatedAt) { data.activatedAt = new Date(Date.now() - minutes * 60000).toISOString(); fs.writeFileSync(file, JSON.stringify(data)); }
      }
    }
  }
}
{
  const { project, invDoc } = docProject('s12-control');
  report.check('S12 control: a document write without any skill is blocked', docWrite(project, A, invDoc).status === 2);
  activate(project, A, 'crabshell:investigating');
  report.check('S12 control: the session that invoked the skill may write', docWrite(project, A, invDoc).status === 0);
}
{
  const { project, invDoc, planDoc } = docProject('s13-shared-flag');
  activate(project, A, 'crabshell:investigating');
  const bWrite = docWrite(project, B, planDoc, 'Write');
  report.check('S13 (E1) A\'s skill does not let B write documents without a skill', bWrite.status === 2, `exit=${bWrite.status}`);
  prompt(project, B, 'Implement the B fixture change.', transcript('s13-B', 'Implement the B fixture change.'));
  const aWrite = docWrite(project, A, invDoc);
  report.check('S13 (E1) B\'s first prompt does not remove A\'s skill flag', aWrite.status === 0, `exit=${aWrite.status}`);
}
{
  const { project, invDoc } = docProject('s14-long-skill');
  activate(project, A, 'crabshell:investigating');
  ageSkillFlags(project, 16);
  const result = docWrite(project, A, invDoc);
  report.check('S14 (R5) a skill used for more than 15 minutes still lets its session write its document', result.status === 0, `exit=${result.status}`);
}
{
  const { project, invDoc } = docProject('s15-compaction');
  activate(project, A, 'crabshell:investigating');
  const compacted = h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', session_id: A, source: 'compact', cwd: project }, project);
  const result = docWrite(project, A, invDoc);
  report.check('S15 after compaction the session must invoke the skill again before writing documents', result.status === 2, `exit=${result.status}`);
  // D189_T003: the flag is still cleared, and the warning says which skill to open again.
  const context = modelContext(compacted);
  report.check('S15 the post-compaction warning names the document skill compaction cleared',
    context.includes(clearedSkillLine('investigating')), context.slice(0, 600));
}
{
  // Control: only another session has a document skill; this session's warning names none.
  const { project } = docProject('s15-compaction-other-session');
  activate(project, B, 'crabshell:investigating');
  const context = modelContext(h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', session_id: A, source: 'compact', cwd: project }, project));
  const named = DOC_SKILLS.filter(skill => context.includes(clearedSkillLine(skill)));
  report.check('S15 control: another session\'s document skill is not named in this session\'s warning',
    context.includes(getPostCompactWarning(project).trim().split('\n')[0]) && named.length === 0, named.join(', ') || context.slice(0, 300));
}

report.finish();
