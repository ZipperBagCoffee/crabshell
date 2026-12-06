'use strict';
// D119 P177_T001: one session's activity must not change another session's verification,
// completion or skill decisions, and harmless work must not be blocked. Real hook
// scripts, temp projects only.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { getPostCompactWarning } = require('./core/first-turn-context');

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
  const project = h.makeProject(root, 's20-readonly-worklog');
  fs.writeFileSync(h.memoryPath(project, 'regressing-state.json'), JSON.stringify({ active: true, phase: 'execution', cycle: 1, totalCycles: 1, discussion: 'D900', sessionId: A, lastUpdatedAt: new Date().toISOString() }));
  fs.mkdirSync(path.join(project, '.crabshell', 'worklog'), { recursive: true });
  fs.writeFileSync(path.join(project, '.crabshell', 'worklog', 'W900-fixture.md'), '---\nid: W900\nstatus: in-progress\n---\n# W900\n\n## Outcomes\n- [ ] finish the fixture\n');
  const tB = transcript('s20-B', 'Implement the B fixture change.');
  prompt(project, B, 'Implement the B fixture change.', tB);
  const result = stop(project, B, tB);
  report.check('S20 (E6) read-only legacy worklog does not block Stop while another session owns regressing', result.status === 0, `exit=${result.status}`);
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

// --- Loaded skills & document guard (D207: skill-first block retired; content checks remain) ---
function docProject(name) {
  const project = h.makeProject(root, name);
  const inv = path.join(project, '.crabshell', 'investigation');
  fs.mkdirSync(inv, { recursive: true });
  fs.writeFileSync(path.join(inv, 'I900-fixture.md'), '# I900\n\n## Constraints\n- fixture\n');
  return { project, invDoc: h.forward(path.join(inv, 'I900-fixture.md')) };
}
const noteSkill = (project, sid, skill) => h.runHook(root, 'adapters/claude/post-tool-use.js', [], {
  hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Skill', tool_input: { skill },
}, project);
const docWrite = (project, sid, file, tool = 'Edit') => h.runHook(root, 'docs-guard.js', [], {
  hook_event_name: 'PreToolUse', session_id: sid, tool_name: tool,
  tool_input: tool === 'Edit' ? { file_path: file, old_string: 'fixture', new_string: 'fixture2' } : { file_path: file, content: 'x' },
}, project);
{
  const { project, invDoc } = docProject('s12-no-skill-flag-block');
  report.check('S12 (D207) docs-guard allows a valid document edit without a prior skill call', docWrite(project, A, invDoc).status === 0);
}
{
  const { project } = docProject('s15-compaction-loaded-skills');
  noteSkill(project, A, 'crabshell:memory-delta');
  noteSkill(project, B, 'crabshell:memory-delta');
  const compacted = h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', session_id: A, source: 'compact', cwd: project }, project);
  const context = modelContext(compacted);
  report.check('S15 compaction emits post-compact warning without legacy cleared-skill nag',
    context.includes(getPostCompactWarning(project).trim().split('\n')[0]) && !context.includes('re-invoke it before editing'),
    context.slice(0, 400));
  const { loadedSkills } = require('./core/skill-flag');
  report.check('S15 compaction clears A\'s loaded skills without clearing B\'s',
    !loadedSkills(project, A).includes('memory-delta') && loadedSkills(project, B).includes('memory-delta'),
    `A=${loadedSkills(project, A).join(',')} B=${loadedSkills(project, B).join(',')}`);
}

report.finish();
