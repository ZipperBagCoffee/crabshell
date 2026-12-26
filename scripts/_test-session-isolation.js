'use strict';
// D119 P177_T001: one session's activity must not change what another session is asked or
// which skills it has loaded, and harmless work must not be blocked. Real hook scripts, temp
// projects only.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { getPostCompactWarning } = require('./core/first-turn-context');
const { readSessionState } = require('./core/session-state');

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

// --- The answer question at Stop, and the turn it belongs to ---
const promptId = sid => `${sid}-turn-1`;
const prompt = (project, sid, text) => h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: sid, prompt_id: promptId(sid), prompt: text, cwd: project }, project);
// An interactive session, without this machine's own ~/.crabshell settings.
const stop = (project, sid) => modelContext(h.runHook(root, 'completion-controller.js', [], {
  hook_event_name: 'Stop', session_id: sid, prompt_id: promptId(sid), stop_hook_active: false, last_assistant_message: 'Done.',
}, project, { CLAUDE_CODE_ENTRYPOINT: 'cli', HOME: root, USERPROFILE: root }));
{
  const project = h.makeProject(root, 's10-other-session');
  prompt(project, A, 'Implement the A fixture change.');
  prompt(project, B, 'Implement the unrelated B fixture change.');
  const asked = [stop(project, A), stop(project, B), stop(project, A), stop(project, B)].map(text => text.includes('Best answer'));
  report.check('S10 each session is asked about its own answer once', JSON.stringify(asked) === '[true,true,false,false]', JSON.stringify(asked));
}
{
  const project = h.makeProject(root, 's23-no-session-payload');
  prompt(project, A, 'Implement the A fixture change.');
  const before = readSessionState(project, A, 'turn');
  h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', prompt: 'Implement something without a session.', cwd: project }, project);
  report.check('S23 a payload without a session id leaves the other session\'s turn as it was',
    Boolean(before) && JSON.stringify(readSessionState(project, A, 'turn')) === JSON.stringify(before), JSON.stringify(before));
}
{
  const project = h.makeProject(root, 's11-notification');
  prompt(project, C, '<task-notification>\n<task-id>abc</task-id>\n<status>completed</status>\n<summary>Agent "Implement fixture" finished</summary>\n<result>Implemented the parser fix and ran tests.</result>\n</task-notification>');
  report.check('S11 (R8) a turn a background-task notification started is not the user\'s: its answer is not asked about',
    readSessionState(project, C, 'turn').userTyped === false && stop(project, C) === '');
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
