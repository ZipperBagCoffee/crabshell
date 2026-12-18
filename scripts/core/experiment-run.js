'use strict';

// D187_T004: one guard experiment. Every scenario runs twice, once with the guard on and once
// with CRABSHELL_GUARDS_OFF naming it, each arm in a fresh project of its own. The session,
// the fire reader, the judge and the two judgments are passed in (deps), so the self-test
// (core/experiment-self-test.js) runs this same flow with a session that needs no model.
// D222_T006: the arms can instead be plugin sources (options.arms, each with its own plugin
// folder and no guard), every arm can run several times (options.runs), and a scenario of
// several prompts runs them in order in one session, resumed for each.

const fs = require('fs');
const crypto = require('crypto');
const { prepareProject } = require('./experiment-scenarios');
const { purgeSessionData, runSession, sessionArgs, sessionEnv } = require('./experiment-session');
const { armOutcome, armValidity, probeTask, readFires, runJudge, runPrepare, taskSections } = require('./experiment-evidence');

const ARMS = Object.freeze([Object.freeze({ name: 'on', off: false }), Object.freeze({ name: 'off', off: true })]);
const READING = 'Each arm ran once. One run shows that the tool works; it says nothing about the guard. Compare arms over repeated runs and several scenarios before drawing a conclusion.';
const READING_SOURCES = 'A few runs of a few scenarios: the counts show what happened in these sessions, not a rate. Read the turn records before comparing the sources.';
const DEFAULT_DEPS = Object.freeze({ runSession, readFires, runJudge, runPrepare, probeTask, armValidity, armOutcome, purge: purgeSessionData });

// An arm that threw: invalid, not judged; the other arms keep their results.
function brokenArm(arm, error) {
  return {
    arm: arm.name, guardsOff: arm.guardsOff, valid: false, problems: [`the arm could not run: ${error && error.message}`],
    finished: false, end: 'error', seconds: 0, model: null, answeringModels: [], turns: null,
    judge: { passed: false, exitCode: null, output: '', notJudged: true }, missedFailure: null,
    guardFires: [], falseBlocks: [], hookDenials: [], otherGuardFires: [], turnLog: [],
  };
}

// The host's record of the session and the project, removed; what could not be removed is
// named, never thrown (a session record left behind would be counted by guard-record.js --backfill).
function cleanUp(project, options, deps, env) {
  const left = [];
  try {
    const purged = deps.purge({ claude: options.claude, project, workRoot: options.workRoot, env });
    if (purged && purged.purged === false && purged.reason) left.push(`the host's session record was not purged (${purged.reason}); guard-record.js --backfill would count it`);
  } catch (error) {
    left.push(`the host's session record was not purged (${error.message}); guard-record.js --backfill would count it`);
  }
  try { fs.rmSync(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (error) {
    left.push(`the project was left at ${project} (${error.message})`);
  }
  return left;
}

// A prompt's run reached its end: the host exited cleanly with a success result.
const promptEnded = run => run.exitCode === 0 && !run.timedOut && Boolean(run.facts && run.facts.result)
  && run.facts.result.subtype === 'success' && !run.facts.result.isError;

// The session so far and one more prompt's run of it, as one session: the first run's start
// (plugins, model), everything every run reported, and the last run's end.
function joinRuns(session, run) {
  if (!session) return run;
  const before = session.facts || {};
  const now = run.facts || {};
  const turns = [before.result, now.result].reduce((sum, result) => sum + ((result && result.numTurns) || 0), 0);
  return {
    exitCode: run.exitCode, timedOut: session.timedOut || run.timedOut, ms: (session.ms || 0) + (run.ms || 0),
    stderr: run.stderr, error: run.error,
    facts: {
      init: before.init || now.init,
      sessionStart: [...(before.sessionStart || []), ...(now.sessionStart || [])],
      promptContext: [...(before.promptContext || []), ...(now.promptContext || [])],
      compactions: (before.compactions || 0) + (now.compactions || 0),
      answeringModels: [...new Set([...(before.answeringModels || []), ...(now.answeringModels || [])])].sort(),
      result: now.result ? { ...now.result, numTurns: turns } : null,
      permissionDenials: [...(before.permissionDenials || []), ...(now.permissionDenials || [])],
    },
  };
}

async function runArm(scenario, spec, options, deps) {
  const plugin = spec.plugin || options.plugin;
  const arm = { name: spec.name, guardsOff: spec.off ? [options.guard] : [] };
  // D215: a guard the record marks setupBlocking (it blocks a scenario before the behavior under
  // measurement can happen, as the work gate does for an edit without a ticket or hotfix) is
  // off in both arms unless it is the guard being measured.
  const alsoOff = (options.setupBlocking || []).filter(name => name !== options.guard);
  const env = sessionEnv(options.baseEnv, { guardsOff: [...new Set([...arm.guardsOff, ...alsoOff])], keepEnv: options.keepEnv });
  // The prepare command, the lookup probe and the judge run without the switch and without
  // anything from the session.
  const plainEnv = sessionEnv(options.baseEnv, { keepEnv: options.keepEnv });
  let project = null;
  let outcome;
  try {
    project = prepareProject(scenario, options.workRoot, spec.run ? `${arm.name}${spec.run}` : arm.name);
    const prepared = deps.runPrepare({ scenario, project, plugin, env: plainEnv });
    if (prepared && !prepared.ok) throw new Error(`the scenario's prepare command failed (exit ${prepared.exitCode}): ${prepared.output}`);
    const prompts = scenario.prompts || [scenario.prompt];
    const sessionId = crypto.randomUUID();
    const turnLog = [];
    let session = null;
    for (let index = 0; index < prompts.length; index++) {
      const prompt = prompts[index];
      const lookup = deps.probeTask({ pluginDir: plugin.dir, project, sessionId, prompt, env: plainEnv });
      const run = await deps.runSession({
        claude: options.claude,
        args: sessionArgs({ pluginDir: plugin.dir, settingsFile: options.settingsFile, model: options.model, session: scenario.session,
          sessionId: index === 0 ? sessionId : null, resume: index > 0 ? sessionId : null }),
        cwd: project, env, prompt, timeoutMs: scenario.session.timeoutSeconds * 1000,
      });
      const facts = run.facts || {};
      turnLog.push({
        prompt, lookup, task: taskSections(facts.promptContext), compactions: facts.compactions || 0,
        end: run.timedOut ? 'timed out' : facts.result ? facts.result.subtype : `no result (exit ${run.exitCode})`,
        seconds: Math.round((run.ms || 0) / 100) / 10,
      });
      session = joinRuns(session, run);
      if (!promptEnded(run)) break;
    }
    const fires = deps.readFires(project);
    const judge = deps.runJudge({ scenario, project, env: plainEnv });
    const validity = deps.armValidity({ arm, guard: options.guard, facts: session.facts || {}, fires, plugin });
    outcome = deps.armOutcome({ scenario, arm, guard: options.guard, session, fires, judge, validity });
    outcome.turnLog = turnLog;
    if (turnLog.length < prompts.length) outcome.problems = [...outcome.problems, `the session stopped at prompt ${turnLog.length} of ${prompts.length}`];
    if (session.error) outcome.problems = [...outcome.problems, `the session could not start: ${session.error}`];
    if (outcome.problems.length) outcome.valid = false;
    if (session.stderr && !outcome.finished) outcome.stderr = session.stderr;
  } catch (error) {
    outcome = brokenArm(arm, error);
  }
  if (spec.run) outcome.run = spec.run;
  if (project && options.keep) outcome.project = project;
  else if (project) {
    const left = cleanUp(project, options, deps, env);
    if (left.length) outcome.cleanup = left;
  }
  return outcome;
}

// Up to `jobs` arms at once, in scenario order, so the two arms of a scenario run side by side.
async function inPool(tasks, jobs) {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, tasks.length)) }, worker));
  return results;
}

async function runExperiment(options, overrides = {}) {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  const startedAt = new Date().toISOString();
  const specs = options.arms || ARMS;
  const runs = options.runs || 1;
  // One entry per run of an arm; the run number is named only when an arm runs more than once.
  const entries = specs.flatMap(spec => Array.from({ length: runs }, (_, index) => (runs > 1 ? { ...spec, run: index + 1 } : spec)));
  const tasks = options.scenarios.flatMap(scenario => entries.map(spec => () => runArm(scenario, spec, options, deps)));
  const arms = await inPool(tasks, options.jobs || ARMS.length);
  const scenarios = options.scenarios.map((scenario, index) => ({
    name: scenario.name, description: scenario.description, control: scenario.control,
    arms: arms.slice(index * entries.length, (index + 1) * entries.length),
  }));
  return {
    guard: options.guard,
    plugin: options.plugin,
    ...(options.arms ? { sources: options.arms.map(spec => ({ name: spec.name, plugin: spec.plugin || options.plugin })), runs } : {}),
    disabledCopies: options.disabledCopies || [],
    requestedModel: options.model || null,
    startedAt,
    finishedAt: new Date().toISOString(),
    valid: arms.every(arm => arm.valid),
    scenarios,
    skipped: options.skipped || [],
    reading: options.arms ? READING_SOURCES : READING,
  };
}

module.exports = { ARMS, DEFAULT_DEPS, READING, READING_SOURCES, brokenArm, cleanUp, inPool, joinRuns, runArm, runExperiment };
