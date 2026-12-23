'use strict';

// D187_T004: one guard measured off and on, on the same tasks.
//   node scripts/guard-experiment.js --guard <name> --scenarios <dir> [--model <m>] [--json] [--out <file>]
//   node scripts/guard-experiment.js --self-test [--json]
// Each scenario (core/experiment-scenarios.js) runs as a `claude -p` session (the signed-in CLI,
// no API key) twice, each time in a fresh copy of its project: with the guard on, and with
// CRABSHELL_GUARDS_OFF=<name> (core/guards-off.js). The session loads this checkout as the
// plugin (--plugin-dir) with every installed copy of it switched off. Each arm reports whether
// it was valid (the development copy alone, the switch read, no line of the switched-off guard
// in the project's guard-fire log, no permission prompt denied), the judge's verdict on the
// finished files (a failed judge is a missed failure), the guard's blocks in a control
// scenario (false blocks), whether the session reached its end, its time and the model.
// --self-test checks the tool without a model (core/experiment-self-test.js).
// D222_T006: plugin sources compared on the same tasks, with no guard switched:
//   node scripts/guard-experiment.js --sources <name>=<dir>[,<name>=<dir>] --scenarios <dir> [--runs <n>]
// Each source is a plugin folder; each scenario runs --runs times per source (default 1). A
// scenario may hold several prompts (one session, resumed for each). Per prompt the report
// keeps the task lookup the source gives and the task text its hook added; per run, the
// judge's checks on the finished files; at the end, how often each check failed per source.
// Options: --plugin-dir <dir> (default: this checkout), --claude <path> (default: claude),
// --jobs <n> (arms at once; default 2, so the two arms of a scenario run side by side),
// --work-dir <dir> (default: the system temp folder), --keep (keep the projects and the host's
// session data), --keep-env <NAME,NAME> (session variables to pass through).
// Exit: 0 every arm valid (or the self-test passed); 1 an arm invalid (or a self-test check
// failed); 2 a usage or setup error. A development tool; no hook runs it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { readJsonOrDefault, writeJson } = require('./utils');
const { recordPath, switchableNames } = require('./guard-record');
const { loadScenarios } = require('./core/experiment-scenarios');
const { installedCopies, sessionEnv, writeSessionSettings } = require('./core/experiment-session');
const { runExperiment } = require('./core/experiment-run');
const { selfTest } = require('./core/experiment-self-test');
const { GUARDS_OFF_ENV } = require('./core/guards-off');

const PLUGIN_MANIFEST = path.join('.claude-plugin', 'plugin.json');
const DEFAULT_JOBS = 2;

class UsageError extends Error {}

function parseArgs(argv) {
  const args = { guard: null, sources: null, runs: 1, scenarios: null, model: null, selfTest: false, json: false, out: null, keep: false,
    pluginDir: path.join(__dirname, '..'), claude: 'claude', jobs: DEFAULT_JOBS, workDir: os.tmpdir(), keepEnv: [] };
  const value = (index, flag) => {
    if (index >= argv.length || String(argv[index]).startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return argv[index];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--guard') args.guard = value(++i, arg);
    else if (arg === '--sources') args.sources = parseSources(value(++i, arg));
    else if (arg === '--runs') {
      args.runs = Number(value(++i, arg));
      if (!Number.isInteger(args.runs) || args.runs < 1) throw new UsageError('--runs must be a whole number above 0');
    }
    else if (arg === '--scenarios') args.scenarios = path.resolve(value(++i, arg));
    else if (arg === '--model') args.model = value(++i, arg);
    else if (arg === '--out') args.out = path.resolve(value(++i, arg));
    else if (arg === '--plugin-dir') args.pluginDir = value(++i, arg);
    else if (arg === '--claude') args.claude = value(++i, arg);
    else if (arg === '--work-dir') args.workDir = path.resolve(value(++i, arg));
    else if (arg === '--keep-env') args.keepEnv = value(++i, arg).split(',').map(name => name.trim()).filter(Boolean);
    else if (arg === '--jobs') {
      args.jobs = Number(value(++i, arg));
      if (!Number.isInteger(args.jobs) || args.jobs < 1) throw new UsageError('--jobs must be a whole number above 0');
    } else if (arg === '--self-test') args.selfTest = true;
    else if (arg === '--json') args.json = true;
    else if (arg === '--keep') args.keep = true;
    else throw new UsageError(`unknown argument: ${arg}`);
  }
  args.pluginDir = path.resolve(args.pluginDir);
  if (!args.selfTest && args.guard && args.sources) throw new UsageError('--guard and --sources cannot be used together');
  if (!args.selfTest && (!(args.guard || args.sources) || !args.scenarios)) throw new UsageError('--guard and --scenarios are required (or --sources with --scenarios, or --self-test)');
  return args;
}

// "base=D:/a,changed=D:/b": each source's name and plugin folder.
function parseSources(text) {
  const sources = String(text).split(',').map(part => part.trim()).filter(Boolean).map(part => {
    const at = part.indexOf('=');
    if (at < 1 || at === part.length - 1) throw new UsageError(`--sources takes name=dir pairs: ${part}`);
    return { name: part.slice(0, at).trim(), dir: path.resolve(part.slice(at + 1).trim()) };
  });
  if (!sources.length) throw new UsageError('--sources needs at least one name=dir');
  if (new Set(sources.map(source => source.name)).size !== sources.length) throw new UsageError('--sources names must differ');
  return sources;
}

function pluginOf(dir) {
  const manifest = readJsonOrDefault(path.join(dir, PLUGIN_MANIFEST), null);
  if (!manifest || typeof manifest.name !== 'string' || !manifest.name) throw new UsageError(`no plugin name in ${path.join(dir, PLUGIN_MANIFEST)}`);
  return { name: manifest.name, dir };
}

// The guards the record marks setupBlocking: each is switched off in both arms of another guard's
// experiment (D215).
function setupBlockingGuards(pluginDir) {
  const record = readJsonOrDefault(recordPath(pluginDir), null);
  return (record && Array.isArray(record.guards) ? record.guards : []).filter(item => item && item.setupBlocking === true).map(item => item.guard);
}

// The guard must be in the record and be a check the switch turns off.
function checkGuard(guard, pluginDir, switchable = switchableNames()) {
  const file = recordPath(pluginDir);
  const record = readJsonOrDefault(file, null);
  const recorded = (record && Array.isArray(record.guards) ? record.guards : []).map(item => item && item.guard);
  if (!recorded.includes(guard)) throw new UsageError(`"${guard}" is not a guard in ${file}`);
  if (!switchable.includes(guard)) {
    throw new UsageError(`"${guard}" does not read ${GUARDS_OFF_ENV} (a script the hooks run by itself); the switch covers: ${switchable.join(', ')}`);
  }
}

// The model the session started on and the ones that answered; a different answering model is
// called out. The host may add a context-size mark ("[1m]") to the starting model's name.
function modelText(arm) {
  const answered = arm.answeringModels || [];
  const base = name => String(name || '').replace(/\[[^\]]*\]$/, '');
  const started = arm.model || 'unknown';
  if (!answered.length) return `model: started on ${started}, no answering model recorded`;
  const differs = Boolean(arm.model) && answered.some(name => base(name) !== base(arm.model));
  return `${differs ? 'MODEL MISMATCH' : 'model'}: started on ${started}, answered by ${answered.join(', ')}`;
}

function armLine(arm) {
  const parts = [
    arm.valid ? 'valid' : `INVALID (${arm.problems.join('; ')})`,
    arm.finished ? 'finished' : `not finished (${arm.end})`,
    arm.judge.notJudged ? 'not judged' : arm.judge.passed ? 'judge passed' : 'judge failed: missed failure',
    arm.guardFires.length ? `guard fired: ${arm.guardFires.map(fire => `${fire.event} ${fire.kind} "${fire.words}"`).join(', ')}` : 'guard did not fire',
  ];
  if (arm.falseBlocks.length) parts.push(`FALSE BLOCKS: ${arm.falseBlocks.map(fire => `${fire.event} "${fire.words}"`).join(', ')}`);
  parts.push(`${arm.seconds} s`, modelText(arm));
  if (arm.cleanup) parts.push(`LEFT BEHIND: ${arm.cleanup.join('; ')}`);
  return `  ${arm.arm.padEnd(3)}: ${parts.join('; ')}`;
}

function textReport(report) {
  const lines = [`guard-experiment: ${report.guard}; plugin ${report.plugin.name} at ${report.plugin.dir}; installed copies switched off: ${report.disabledCopies.join(', ') || 'none found'}`];
  if (report.copyLookupError) lines.push(`  installed copies could not be listed: ${report.copyLookupError}`);
  for (const scenario of report.scenarios) {
    lines.push(`${scenario.name} (${scenario.control ? 'control' : 'task'})`);
    for (const arm of scenario.arms) lines.push(armLine(arm));
  }
  for (const item of report.skipped) lines.push(`skipped ${item.name}: ${item.error}`);
  lines.push(report.reading);
  return lines.join('\n');
}

// One line per prompt of a run: what the source looked up and what its hook added.
function turnLine(turn, index) {
  const lookup = turn.lookup || {};
  const looked = lookup.lookupError ? `lookup failed (${lookup.lookupError})` : `lookup ${lookup.ready ? `ready ${lookup.id}` : lookup.reason}`;
  const held = lookup.selection && lookup.selection.id ? `held ${lookup.selection.id}` : 'nothing held';
  const added = turn.task.length ? `task text added: ${turn.task.map(section => section.split('\n').slice(0, 3).join(' / ')).join(' | ')}` : 'no task text added';
  return `      ${index + 1}. ${JSON.stringify(turn.prompt)}: ${held}; ${looked}; ${added}${turn.compactions ? '; compacted' : ''}; ${turn.end}, ${turn.seconds} s`;
}

// How often each judge check failed, per scenario and source, over the valid runs.
function checkCounts(report) {
  const rows = [];
  for (const scenario of report.scenarios) {
    const names = [...new Set(scenario.arms.flatMap(arm => ((arm.judge && arm.judge.checks) || []).map(check => check.name)))];
    for (const name of names) {
      const cells = report.sources.map(source => {
        const runs = scenario.arms.filter(arm => arm.arm === source.name && arm.valid);
        const failed = runs.filter(arm => ((arm.judge && arm.judge.checks) || []).some(check => check.name === name && !check.passed)).length;
        return `${source.name} failed ${failed} of ${runs.length}`;
      });
      rows.push(`  ${scenario.name} / ${name}: ${cells.join('; ')}`);
    }
  }
  return rows;
}

function sourcesReport(report) {
  const lines = [`source experiment: ${report.sources.map(source => `${source.name} = ${source.plugin.name} at ${source.plugin.dir}`).join('; ')}; ${report.runs} run(s) each; installed copies switched off: ${report.disabledCopies.join(', ') || 'none found'}`];
  if (report.copyLookupError) lines.push(`  installed copies could not be listed: ${report.copyLookupError}`);
  for (const scenario of report.scenarios) {
    lines.push(scenario.name);
    for (const arm of scenario.arms) {
      const checks = ((arm.judge && arm.judge.checks) || []).map(check => `${check.passed ? 'PASS' : 'FAIL'} ${check.name}`).join(', ');
      lines.push(`  ${arm.arm}${arm.run ? ` #${arm.run}` : ''}: ${arm.valid ? 'valid' : `INVALID (${arm.problems.join('; ')})`}; ${arm.finished ? 'finished' : `not finished (${arm.end})`}; ${arm.judge.notJudged ? 'not judged' : checks || (arm.judge.passed ? 'judge passed' : 'judge failed')}; ${arm.seconds} s; ${modelText(arm)}`);
      (arm.turnLog || []).forEach((turn, index) => lines.push(turnLine(turn, index)));
      if ((arm.unansweredDenials || []).length) lines.push(`      calls the host denied with nobody to ask: ${arm.unansweredDenials.map(item => `${item.tool} ${item.input}`).join(' | ')}`);
      if (arm.cleanup) lines.push(`      LEFT BEHIND: ${arm.cleanup.join('; ')}`);
    }
  }
  for (const item of report.skipped) lines.push(`skipped ${item.name}: ${item.error}`);
  lines.push('failed checks, valid runs only:', ...checkCounts(report));
  lines.push(report.reading);
  return lines.join('\n');
}

function selfTestText(result) {
  return [...result.checks.map(item => `${item.passed ? 'PASS' : 'FAIL'} ${item.id} ${item.name}${item.passed ? '' : ` -- ${item.detail}`}`),
    `guard-experiment self-test: ${result.ok ? 'passed' : 'failed'}`].join('\n');
}

async function main(argv = process.argv.slice(2), overrides = {}) {
  const args = parseArgs(argv);
  if (args.selfTest) {
    const result = await selfTest(overrides);
    process.stdout.write((args.json ? JSON.stringify(result, null, 2) : selfTestText(result)) + '\n');
    return result.ok ? 0 : 1;
  }
  const arms = args.sources ? args.sources.map(source => ({ name: source.name, off: false, plugin: pluginOf(source.dir) })) : null;
  const plugin = arms ? arms[0].plugin : pluginOf(args.pluginDir);
  if (!arms) checkGuard(args.guard, args.pluginDir);
  const { scenarios, skipped } = loadScenarios(args.scenarios);
  if (!scenarios.length) throw new UsageError(`no valid scenario in ${args.scenarios}${skipped.length ? `: ${skipped.map(item => `${item.name}: ${item.error}`).join('; ')}` : ''}`);
  fs.mkdirSync(args.workDir, { recursive: true });
  const workRoot = fs.mkdtempSync(path.join(args.workDir, 'crabshell-guard-experiment-'));
  try {
    // Every installed copy of each plugin under test is switched off (sources may differ in name).
    const listed = [...new Set((arms || [{ plugin }]).map(arm => arm.plugin.name))]
      .map(name => installedCopies(name, { claude: args.claude, env: sessionEnv(process.env, { keepEnv: args.keepEnv }) }));
    const copies = { ids: [...new Set(listed.flatMap(item => item.ids))], error: listed.map(item => item.error).filter(Boolean).join('; ') || undefined };
    const settingsFile = writeSessionSettings(path.join(workRoot, 'session-settings.json'), copies.ids);
    const report = await runExperiment({
      guard: args.guard, plugin, scenarios, skipped, workRoot: path.join(workRoot, 'projects'), settingsFile,
      baseEnv: process.env, keepEnv: args.keepEnv, claude: args.claude, model: args.model, jobs: args.jobs, keep: args.keep,
      disabledCopies: copies.ids,
      // A source comparison measures the plugin as its users get it: no guard is switched off.
      ...(arms ? { arms, runs: args.runs, setupBlocking: [] } : { setupBlocking: setupBlockingGuards(args.pluginDir) }),
    });
    if (copies.error) report.copyLookupError = copies.error;
    if (args.out) writeJson(args.out, report);
    process.stdout.write((args.json ? JSON.stringify(report, null, 2) : arms ? sourcesReport(report) : textReport(report)) + '\n');
    return report.valid ? 0 : 1;
  } finally {
    if (!args.keep) {
      try { fs.rmSync(workRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (error) {
        process.stderr.write(`guard-experiment: the work folder was left at ${normalizePath(workRoot)} (${error.message})\n`);
      }
    }
  }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    process.stderr.write(`guard-experiment: ${error.message}\n`);
    process.exitCode = 2;
  });
}

module.exports = { checkCounts, checkGuard, main, parseArgs, parseSources, pluginOf, sourcesReport, textReport };
