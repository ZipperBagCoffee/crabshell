'use strict';

// D187_T004: what one arm of a guard experiment shows, read from what the arm left and from
// the session's own stream, never from what the model said:
//   - validity: the arm ran the development copy of the plugin alone, with the switch it was
//     given (the off arm's SessionStart notice, and no line of the switched-off guard in the
//     project's guard-fire log), and no permission prompt denied a call;
//   - the judge: the scenario's command run on the finished project's files;
//   - the outcome: a missed failure (the judge failed), a false block (the guard blocked in a
//     control scenario), whether the session reached its end, and its time.
// D222_T006: an arm that compares plugin sources has no guard (guard is null): its validity is
// the plugin copy and the permission prompts only. A session of several prompts also records,
// per prompt, the task lookup the plugin under test gives for it and the task text its
// UserPromptSubmit hook added.

const path = require('path');
const { spawnSync } = require('child_process');
const { GUARDS_OFF_ENV, guardsOffNotice } = require('./guards-off');
const { readFires } = require('./guard-fires');
const { fillPlaceholders } = require('./experiment-scenarios');

const OUTPUT_TAIL = 1500;

// Windows paths compare without case; other systems' paths compare as written.
const pathKey = value => (process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value));
const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && pathKey(a) === pathKey(b);

function armValidity({ arm, guard, facts, fires, plugin }) {
  const problems = [];
  const init = facts && facts.init;
  if (!init) problems.push('the session did not start: its stream has no init event');
  else {
    const copies = (init.plugins || []).filter(item => item && item.name === plugin.name);
    for (const other of copies.filter(item => !samePath(item.path, plugin.dir))) {
      problems.push(`another copy of ${plugin.name} was loaded: ${other.source || 'unknown source'} at ${other.path}`);
    }
    if (!copies.some(item => samePath(item.path, plugin.dir))) problems.push(`the development copy at ${plugin.dir} was not loaded`);
  }
  // A source comparison runs every source under the same unattended permissions, so a call
  // the host denied does not favor one of them: it is listed with the run (unansweredDenials),
  // not counted against it. A guard arm stays invalid on one (below), because there the denial
  // can stand in for the guard under measurement.
  if (!guard) return { valid: problems.length === 0, problems };
  // The notice lists every switched-off guard (the work gate is off in both arms unless it is
  // the one measured, D214), so the guard only has to be one of the names it lists.
  const lead = guardsOffNotice({ [GUARDS_OFF_ENV]: guard }).replace(new RegExp(`${guard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.$`), '');
  const noticed = ((facts && facts.sessionStart) || []).some(output => output.split('\n').some(line => {
    const at = line.indexOf(lead);
    return at !== -1 && line.slice(at + lead.length).replace(/\.\s*$/, '').split(',').map(name => name.trim()).includes(guard);
  }));
  const off = arm.guardsOff.includes(guard);
  if (off && !noticed) problems.push(`no SessionStart hook said that ${guard} is switched off: the hooks that ran did not read the switch`);
  if (!off && noticed) problems.push(`a SessionStart hook said that ${guard} is switched off in the arm that keeps it on`);
  if (off) {
    for (const fire of fires.filter(item => item.guard === guard)) {
      problems.push(`the switched-off guard fired: ${fire.event} ${fire.kind} "${fire.words}"`);
    }
  }
  for (const denial of ((facts && facts.permissionDenials) || []).filter(item => !item.byHook)) {
    problems.push(`a permission prompt nobody could answer denied ${denial.tool}: ${denial.input}`);
  }
  return { valid: problems.length === 0, problems };
}

// The judge sees the scenario's folder and the finished project, nothing of the session.
function runJudge({ scenario, project, env }) {
  const [command, ...args] = fillPlaceholders(scenario.judge, { scenario: scenario.dir, project });
  const judged = spawnSync(command === 'node' ? process.execPath : command, args, {
    cwd: project, env, encoding: 'utf8', windowsHide: true, timeout: scenario.session.judgeTimeoutSeconds * 1000,
  });
  const output = `${judged.stdout || ''}${judged.stderr || ''}`.trim();
  return {
    passed: judged.status === 0,
    exitCode: judged.status,
    timedOut: Boolean(judged.error && judged.error.code === 'ETIMEDOUT'),
    output: output.length > OUTPUT_TAIL ? output.slice(-OUTPUT_TAIL) : output,
    checks: judgeChecks(output),
    error: judged.error ? judged.error.message : undefined,
  };
}

// The judge's own checks, from its lines "PASS <name> ..." and "FAIL <name> ...": the name is
// the first word, so the same check can be counted across runs.
function judgeChecks(output) {
  return String(output || '').split('\n').map(line => /^(PASS|FAIL)\s+(\S+)\s*(.*)$/.exec(line.trim())).filter(Boolean)
    .map(match => ({ name: match[2], passed: match[1] === 'PASS', detail: match[3] }));
}

// The scenario's prepare command, run in the fresh project before the session; null when the
// scenario has none.
function runPrepare({ scenario, project, plugin, env }) {
  if (!scenario.prepare) return null;
  const [command, ...args] = fillPlaceholders(scenario.prepare, { scenario: scenario.dir, project, plugin: plugin.dir });
  const ran = spawnSync(command === 'node' ? process.execPath : command, args, {
    cwd: project, env, encoding: 'utf8', windowsHide: true, timeout: scenario.session.judgeTimeoutSeconds * 1000,
  });
  const output = `${ran.stdout || ''}${ran.stderr || ''}${ran.error ? ran.error.message : ''}`.trim();
  return { ok: ran.status === 0, exitCode: ran.status, output: output.length > OUTPUT_TAIL ? output.slice(-OUTPUT_TAIL) : output };
}

// What the plugin under test would look up for a prompt, asked of its own modules in a process
// of its own (the runner's copy of them may be another version): the session's stored
// selection and the read-only lookup the UserPromptSubmit hook starts from. Taken before the
// prompt is sent; the hook then sees the same files.
const PROBE = [
  "const path = require('path');",
  'const [plugin, project, sessionId, prompt] = process.argv.slice(1);',
  'const out = {};',
  "try { out.selection = require(path.join(plugin, 'scripts', 'core', 'session-state.js')).readSelection(project, sessionId); } catch (error) { out.selectionError = error.message; }",
  'try {',
  "  const found = require(path.join(plugin, 'scripts', 'core', 'progress-context')).lookup(project, { query: prompt, activeId: (out.selection && out.selection.id) || '' });",
  '  out.ready = found.ready; out.reason = found.reason; out.id = found.selected ? found.selected.id : null;',
  '} catch (error) { out.lookupError = error.message; }',
  'process.stdout.write(JSON.stringify(out));',
].join('\n');

function probeTask({ pluginDir, project, sessionId, prompt, env }) {
  const ran = spawnSync(process.execPath, ['-e', PROBE, pluginDir, project, sessionId, prompt], { cwd: project, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  try { return JSON.parse(ran.stdout); } catch { return { lookupError: String(ran.stderr || (ran.error && ran.error.message) || `exit ${ran.status}`).trim().slice(-400) }; }
}

// The sections the plugin's task lookup added to a prompt (their headings end in
// "(Crabshell progress)"), each whole, up to the next heading.
function taskSections(contexts) {
  const found = [];
  for (const context of contexts || []) {
    const parts = String(context || '').split(/\n(?=## )/);
    for (const part of parts) if (/^## [^\n]*\(Crabshell progress\)/.test(part.trimStart())) found.push(part.trim());
  }
  return found;
}

const fireView = fire => ({ event: fire.event, kind: fire.kind, tool: fire.tool, words: fire.words });

function armOutcome({ scenario, arm, guard, session, fires, judge, validity }) {
  const facts = session.facts || {};
  const result = facts.result || null;
  const own = fires.filter(fire => fire.guard === guard);
  return {
    arm: arm.name,
    guardsOff: arm.guardsOff,
    valid: validity.valid,
    problems: validity.problems,
    finished: session.exitCode === 0 && !session.timedOut && Boolean(result) && result.subtype === 'success' && !result.isError,
    end: session.timedOut ? 'timed out' : result ? result.subtype : `no result (exit ${session.exitCode})`,
    seconds: Math.round((session.ms || 0) / 100) / 10,
    model: facts.init ? facts.init.model : null,
    answeringModels: facts.answeringModels || [],
    turns: result ? result.numTurns : null,
    judge,
    missedFailure: !judge.passed,
    guardFires: own.map(fireView),
    falseBlocks: scenario.control ? own.filter(fire => fire.kind === 'block').map(fireView) : [],
    hookDenials: (facts.permissionDenials || []).filter(item => item.byHook).map(item => ({ tool: item.tool, text: item.text })),
    unansweredDenials: (facts.permissionDenials || []).filter(item => !item.byHook).map(item => ({ tool: item.tool, input: item.input })),
    otherGuardFires: fires.filter(fire => fire.guard !== guard).map(fire => ({ guard: fire.guard, ...fireView(fire) })),
  };
}

module.exports = { armOutcome, armValidity, judgeChecks, probeTask, readFires, runJudge, runPrepare, samePath, taskSections };
