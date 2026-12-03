'use strict';
// One run: read the manifest, look at the project once, choose the checks (the Bazel
// rule in select.js), run or reuse each, record and print.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { runnerLayout, MODULE_DIR, DECISION_FILES } = require('./layout');
const { parseArgs } = require('./args');
const { toPosix, entryTestFile, expandEntries } = require('./manifest');
const { validateManifestSettings } = require('./settings');
const { withCheckedPatterns } = require('./checked-names');
const { readApprovals, collectRetired, removedChecks, weakenedCheck, standingApprovalLines } = require('./dropped-checks');
const { copyNotices } = require('./test-hygiene');
const { hashBuffer, runsOnRunnerNode } = require('./fingerprint');
const { TRACER_SOURCE, insideRoot, readTrace, readDeep, filesUnder, readChildren, incompleteChildren, contractPaths } = require('./trace');
const { mapPath, writeMap, readMap, currentRecords } = require('./store');
const runRecord = require('./run-record');
const { selectionView } = require('./project-state');
const { patternList, inputPatterns, matchesInput, filesMatching, inputSet, fingerprintOf, planRun, coverable, gitChangedFiles, medianDuration, declarationKey, crabshellState, DECISION_CHANGED, currentHead, reasonGroup,
  recordKind, inputsUnknown, reportScope, scopeKey, inScope, keyIdentity, knownItems, reportedInputs, refreshedItemHashes,
  underPattern, readersOf, forgetFiles, reasonAfterWriters, isFailing } = require('./select');
const { readReport, hasCases, pathOf, isItemKey, problem } = require('./used-report');
const { routineChoice, quarantineMark, markHolds, quarantineExpired } = require('./routine');
const { forbiddenOnly, recheckForbidden, clearedNotice } = require('./recheck');
const { runEntry, runEntryAsync } = require('./execute');
const { runInOrder, runSideBySide, defaultJobs, runsAlone, concurrencyLimit, runLength } = require('./schedule');
const { commitChanges, replay, replayLines } = require('./replay');
const { failBeforeTargets, failBeforeExemptions, matchingExemption, failBeforeChecks } = require('./fail-before');
const { printResults } = require('./output');
const { classify } = require('./classify');
const { wideSelection, wideSelectionLine } = require('./wide-selection');
const { brokenReports, brokenReportsLine } = require('./broken-reports');

const DEFAULT_PASS_HISTORY = 10;
// A failure on inputs a check passed with runs once more by default (Rare).
const DEFAULT_RETRIES = 1;
// Side by side (D151_T001): a further check starts only while this much memory is free —
// free memory, not the machine's usage share, because other programs on a shared machine
// would otherwise hold every run to one at a time. A manifest `memoryShare` still applies.
const DEFAULT_MIN_FREE_MEMORY_MB = 2048;
// Pause between two starts, so the memory a started check takes is seen before the next.
const DEFAULT_START_SPACING_MS = 250;
// Runs kept in the record map (for the count of runs since the last commit).
const RUN_LOG_LIMIT = 50;
// D175_T001: how long a check waits for an earlier run that chose it (manifest `resourceWaitSeconds`).
const DEFAULT_RESOURCE_WAIT_SECONDS = 600;

// Continue with fn once a value is ready: now, or when its promise settles (run-record.js).
const { then } = runRecord;
const { runnerWaits, runStillLive } = require('./overlap');
const resources = require('./resources');

// Top-level manifest fields the runner reads.
// options.layout (or options.launcherDir) says where the launcher sits; the launcher
// passes its own folder.
function main(argv = process.argv.slice(2), options = {}) {
  const started = process.hrtime.bigint();
  // D175_T001: a record map written after this moment was written by another run.
  const startedAtMs = Date.now();
  const layout = options.layout || runnerLayout(options.launcherDir || path.join(__dirname, '..'));
  const args = parseArgs(argv);
  const failRunner = (id, error) => printResults([
    { id, status: 'FAIL', error, output: '', durationMs: 0, failureClass: classify(error, '') }
  ], { args, started, resultsPath: layout.resultsPath });
  if (args.error) return failRunner('RUNNER_ARGS', args.error);
  // A check that starts this project's whole verification again would recurse. The
  // running runner names its project root; a runner for another project (a fixture in a
  // temporary folder) is not nested (D143_T006). "1" is what older runners set.
  const projectRoot = path.resolve(options.projectRoot || process.env.PROJECT_ROOT || layout.defaultProjectRoot);
  const running = process.env.CRABSHELL_VERIFY_RUNNING;
  const nested = running === '1' || (Boolean(running) && path.resolve(running).toLowerCase() === projectRoot.toLowerCase());
  // --failed (D170) is a run by name: its names are the checks whose last run failed.
  const named = args.targetIds.length > 0 || Boolean(args.failed);
  if (nested && !named && !args.dryRun) {
    return failRunner('RUNNER_RECURSION', 'Nested full-manifest verification is blocked. Pass an explicit entry id.');
  }
  // The command that runs this runner again with a flag, as a person would type it here.
  const runnerCommand = flag => `node ${insideRoot(projectRoot, layout.launcherFile) || layout.launcherFile} ${flag}`;
  const manifestPath = options.manifestPath || layout.manifestPath;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^﻿/, ''));
    validateManifestSettings(manifest);
  } catch (error) {
    return failRunner('RUNNER_MANIFEST', `Cannot read manifest: ${error.message}`);
  }
  let expanded;
  try {
    expanded = withCheckedPatterns(expandEntries(manifest, projectRoot), manifest);
  } catch (error) {
    return failRunner('RUNNER_DISCOVERY', error.message);
  }
  let approvals;
  try { approvals = readApprovals(manifestPath); }
  catch (error) { return failRunner('RUNNER_DROPPED_CHECKS', error.message); }
  if (args.files) console.error('[VERIFY] --files is no longer used: checks are chosen by the content of their inputs.');
  const unknownIds = args.targetIds.filter(id => !expanded.some(entry => entry.id === id));
  if (unknownIds.length) return failRunner('RUNNER_TARGET', `Unknown entry id: ${unknownIds.join(', ')}`);

  // Records of this schema (an older map counts as none: every check runs once), the
  // snapshot and the selection context — built by project-state, as for the hooks; the
  // runner alone may run the project's itemIdentity command.
  const { previousMap, records: previousRecords, olderRecords, snapshot, ctx } = selectionView({ projectRoot, layout, manifestPath, manifest, runCommands: true });
  const retired = collectRetired(expanded.map(entry => entry.id), previousMap && previousMap.retired, previousMap && previousMap.entries);
  let removals = removedChecks(retired, approvals);
  // Restoring an id restores its accepted obligations as well as removing its retirement.
  for (const entry of expanded) {
    if (!previousRecords[entry.id] && previousMap && previousMap.retired && Object.hasOwn(previousMap.retired, entry.id)) {
      previousRecords[entry.id] = previousMap.retired[entry.id];
    }
  }
  const runnable = expanded.filter(entry => entry.type !== 'manual');
  if (args.failed) {
    args.targetIds = runnable.filter(entry => isFailing(previousRecords[entry.id])).map(entry => entry.id);
    if (args.targetIds.length === 0 && !Object.keys(retired).length) {
      console.log('No check failed in its last run.');
      return 0;
    }
  }
  // D151_T001: side by side by default. With no `jobs` setting only recorded traced Node
  // checks share the machine; any other check (a first run, declared inputs, another
  // program such as a game engine that may share a cache) runs alone unless its entry says
  // `exclusive: false`. A manifest that sets `jobs` keeps the older rule: every check may share.
  const jobsDeclared = Number.isInteger(manifest.jobs);
  const jobs = jobsDeclared ? manifest.jobs : defaultJobs();
  // How many checks the run really starts at once (runSideBySide caps `jobs` at this machine);
  // the --replay and --dry-run estimates use the same number.
  const runLimit = jobs > 1 ? concurrencyLimit(jobs) : 1;
  // D151: --replay N estimates past commits' routine runs from the records; nothing runs.
  if (args.replay) {
    const moduleDir = path.join(path.dirname(layout.launcherFile), MODULE_DIR);
    const decisionFiles = DECISION_FILES.map(name => insideRoot(projectRoot, path.join(moduleDir, name))).filter(Boolean);
    let commits;
    try { commits = commitChanges(projectRoot, args.replay); } catch (error) { return failRunner('RUNNER_REPLAY', error.message); }
    const rows = replay({ commits, entries: runnable, records: previousRecords, manifest, jobs: runLimit, decisionFiles,
      isExclusive: entry => runsAlone(entry, previousRecords[entry.id], jobsDeclared) });
    console.log(args.json ? JSON.stringify(rows) : replayLines(rows, runLimit).join('\n'));
    return 0;
  }
  const planned = planRun({ entries: runnable, records: previousRecords, olderRecords, ctx, reuse: args.reuse });
  const total = runnable.length;

  // fail-before (opt-in) compares changed tests with HEAD, so it needs git's change list.
  let changedList = [];
  let changesKnown = false;
  const earlyNotices = [];
  if (args.failBefore) {
    const changed = gitChangedFiles(projectRoot);
    changedList = changed.files || [];
    changesKnown = !changed.error;
    if (changed.error) earlyNotices.push(`Fail-before: ${changed.error.split('\n')[0]}; no changed test was compared with HEAD.`);
  }
  const changedTests = new Set(changedList.map(toPosix));
  const comparedWithHead = entry => args.failBefore && changedTests.has(entryTestFile(entry, projectRoot));

  let entries;
  let plan = null;
  if (named) {
    entries = expanded.filter(entry => args.targetIds.includes(entry.id));
  } else if (args.changed) {
    const chosen = new Set(planned.selected);
    // A changed test compared with HEAD always gets a real execution.
    for (const entry of runnable) if (comparedWithHead(entry)) chosen.add(entry.id);
    plan = { mode: 'changed', selected: runnable.filter(entry => chosen.has(entry.id)).map(entry => entry.id), total, reasons: planned.reasons };
    // D143: heavy checks (declared slow, or a median pass time over slowAfterSeconds)
    // stay out of routine --changed runs; --slow, an entry id argument or a full run includes them. Each
    // is named with whether its inputs changed, how often it ran and when it last failed.
    // D151_T006 (routine.js): a changed file under `riskPaths` brings in the heavy checks whose
    // inputs changed, and quarantined flaky checks are left out and named.
    const inputsChanged = id => Boolean(planned.reasons[id]) && reasonGroup(planned.reasons[id]) === 'with changed inputs';
    const slowState = id => {
      if (!planned.reasons[id]) return 'unchanged';
      const group = reasonGroup(planned.reasons[id]);
      return group === 'with changed inputs' ? 'inputs changed' : group;
    };
    if (!args.slow) {
      Object.assign(plan, routineChoice({ entries: runnable, selected: plan.selected, records: previousRecords, manifest, snapshot, stateOf: slowState, inputsChanged }));
      for (const item of plan.quarantineExpired) {
        planned.reasons[item.id] = item.reason;
        planned.reused = planned.reused.filter(id => id !== item.id);
        planned.awaitingGate = planned.awaitingGate.filter(id => id !== item.id);
        planned.cases.delete(item.id);
      }
      plan.slowCommand = runnerCommand('--slow');
    }
    // D171: what changed or failed last time pulled in more than a share of all checks — name what pulled the most.
    const wide = wideSelection({ selected: plan.selected, reasons: planned.reasons, changedInputs: planned.changedInputs, total,
      share: manifest.wideSelectionShare, minChecks: manifest.wideSelectionMinChecks });
    if (wide) plan.wideSelection = wide;
    // D152 P11: checks narrowed by their reports join the run to wait for the gate; they are
    // reused when it passes and not run when it fails.
    const keep = new Set([...plan.selected, ...planned.awaitingGate]);
    entries = runnable.filter(entry => keep.has(entry.id));
  } else {
    entries = runnable;
  }
  const reusable = new Set(planned.reused);
  const awaiting = new Set(planned.awaitingGate);
  // D164: a check that reads files another check of this run writes (its `outputs`) waits for
  // that writer. A reused one joins the run and is judged again once its writers ran: reused
  // when what they wrote is what it passed with, run when it changed. The checks a routine
  // run leaves out (heavy, quarantined) stay out.
  let readers = new Map();
  if (args.reuse && !named) {
    const sidelined = new Set([...(plan && plan.slowSkipped ? plan.slowSkipped : []), ...(plan && plan.quarantined ? plan.quarantined.map(item => item.id) : [])]);
    readers = readersOf({ entries: runnable, sets: planned.sets, running: entries.filter(entry => !reusable.has(entry.id)).map(entry => entry.id),
      reusable: planned.reused.filter(id => !sidelined.has(id)) });
  }
  const waitingReaders = new Set([...readers.keys()].filter(id => reusable.has(id)));
  if (waitingReaders.size) {
    const inRun = new Set(entries.map(entry => entry.id));
    entries = runnable.filter(entry => inRun.has(entry.id) || waitingReaders.has(entry.id));
  }
  // The reused readers that ran after all, with why.
  const ranAfterWriters = new Map();
  const selectedIndex = new Map(entries.map((entry, index) => [entry.id, index]));
  const coveringIndex = entry => {
    if (plan && plan.quarantineExpired && plan.quarantineExpired.some(item => item.id === entry.id)) return undefined;
    if (!args.reuse || named || comparedWithHead(entry) || !coverable(entry, previousRecords[entry.id])) return undefined;
    return selectedIndex.get(entry.coveredBy);
  };
  const canReuse = entry => args.reuse && !named && reusable.has(entry.id) && !comparedWithHead(entry);
  // The gates a check narrowed by its report waits for (their places in this run), or null
  // when one is not in this run (then the check runs itself).
  const gatesOf = entry => {
    if (!awaiting.has(entry.id) || !canReuse(entry)) return [];
    const indexes = planned.gatesPending.map(id => selectedIndex.get(id));
    return indexes.includes(undefined) ? null : indexes;
  };
  // The checks of this run that write what a check reads (their places in this run).
  const writersOf = entry => (readers.has(entry.id) ? readers.get(entry.id).writers.map(id => selectedIndex.get(id)) : []);
  // What a check waits for: the check that covers it, the gates, and its writers.
  const waitsOn = index => [coveringIndex(entries[index]), ...(gatesOf(entries[index]) || []), ...writersOf(entries[index])]
    .filter(parent => parent !== undefined);
  const executionOrder = [];
  const ordered = new Set();
  const order = index => {
    if (ordered.has(index)) return;
    ordered.add(index);
    for (const parent of waitsOn(index)) order(parent);
    executionOrder.push(index);
  };
  // D143: a routine --changed run starts with the check that failed last time, then
  // checks with no record, then the quickest by median pass time, so a likely failure is
  // printed early; it runs every chosen check (D170). A full run keeps the manifest order.
  // Results are still listed in manifest order.
  const runOrder = entries.map((_, index) => index);
  if (args.changed) {
    const rank = index => {
      const record = previousRecords[entries[index].id];
      if (isFailing(record)) return [0, 0];
      if (!record) return [1, 0];
      const median = medianDuration(record);
      return [2, Number.isFinite(median) ? median : 0];
    };
    runOrder.sort((a, b) => { const x = rank(a); const y = rank(b); return x[0] - y[0] || x[1] - y[1] || a - b; });
  }
  runOrder.forEach(index => order(index));

  if (args.dryRun) {
    if (!plan) plan = { mode: named ? 'id' : 'full', selected: entries.filter(entry => !canReuse(entry)).map(entry => entry.id), total, reasons: planned.reasons };
    let estimatedMs = 0;
    // Checks that would run with no recorded time add nothing to the estimate; they are
    // counted so the estimate does not read as the whole run (D143_T006).
    let runWithoutTime = 0;
    let runCount = 0;
    // The run's own length: the checks that may share run side by side within the run's limit,
    // the others one after another (schedule.js), so the estimate is not the sum of check times.
    const sideBySideMs = [];
    const aloneMs = [];
    plan.wouldReuse = 0;
    plan.wouldCover = 0;
    const covered = new Set();
    const reused = new Set();
    for (const index of executionOrder) {
      const entry = entries[index];
      const parent = coveringIndex(entry);
      // This estimate assumes the covering command passes. A covered result is
      // not itself execution evidence for another check in a coverage chain.
      if (parent !== undefined && !covered.has(parent) && entries[parent].type !== 'manual' && !entries[parent].discoveryError
        && (!(entry.reuse === false || entry.always === true) || !reused.has(parent))) {
        covered.add(index);
        plan.wouldCover++;
        continue;
      }
      if (parent === undefined && canReuse(entry) && gatesOf(entry) !== null) { reused.add(index); plan.wouldReuse++; }
      else {
        const duration = (previousRecords[entry.id] || {}).lastDurationMs;
        runCount++;
        if (Number.isFinite(duration) && duration >= 0) {
          estimatedMs += duration;
          (runsAlone(entry, previousRecords[entry.id], jobsDeclared) ? aloneMs : sideBySideMs).push(duration);
        } else runWithoutTime++;
      }
    }
    // A --changed run lists only the checks it runs; the passes it reuses are the rest.
    if (args.changed) {
      const listed = new Set(entries.map(entry => entry.id));
      plan.wouldReuse += planned.reused.filter(id => !listed.has(id)).length;
    }
    plan.failBeforeTargets = 0;
    if (args.changed && args.failBefore) {
      const exemptions = failBeforeExemptions(manifestPath);
      for (const { entry, test } of failBeforeTargets({ entries, records: previousRecords,
        changedFiles: changedList, expanded, projectRoot, manifestPath, layout })) {
        try {
          if (matchingExemption(exemptions[test], hashBuffer(fs.readFileSync(path.join(projectRoot, test))))) continue;
        } catch (_) {} // An unreadable test cannot authorize an exemption.
        plan.failBeforeTargets++;
        // ls-tree resolves paths from this project even inside a larger repo.
        // Only a successful empty lookup proves there is no HEAD baseline.
        const head = spawnSync('git', ['ls-tree', 'HEAD', '--', test], { cwd: projectRoot, encoding: 'utf8', windowsHide: true });
        const runs = !head.error && head.status === 0 && head.stdout.trim() === '' ? 1 : 2;
        const duration = (previousRecords[entry.id] || {}).lastDurationMs;
        if (Number.isFinite(duration) && duration >= 0) { estimatedMs += duration * runs; aloneMs.push(duration * runs); }
      }
    }
    plan.full = plan.selected.length === total && total > 0;
    plan.reason = summaryReason(plan, planned);
    plan.unknownInputs = planned.unknownInputs;
    // D183: checks whose last report was broken, chosen as without a report.
    const broken = brokenReports({ ids: expanded.map(entry => entry.id), records: previousRecords });
    if (broken) plan.brokenReports = broken;
    if (planned.awaitingGate.length) plan.awaitingGate = { gates: planned.gatesPending, checks: planned.awaitingGate };
    // Every input that differs for each check it would run (D164), and the reused checks that
    // would wait for the checks writing what they read.
    const changedInputs = plan.selected.filter(id => planned.changedInputs[id]).map(id => [id, planned.changedInputs[id]]);
    if (changedInputs.length) plan.changedInputs = Object.fromEntries(changedInputs);
    if (waitingReaders.size) {
      plan.awaitingWriters = entries.filter(entry => waitingReaders.has(entry.id))
        .map(entry => ({ id: entry.id, writers: readers.get(entry.id).writers, files: readers.get(entry.id).files }));
    }
    if (planned.cases.size) plan.cases = Object.fromEntries(planned.cases);
    plan.estimatedSeconds = Math.round(estimatedMs / 100) / 10;
    plan.estimatedWallSeconds = Math.round(runLength(sideBySideMs, aloneMs, runLimit) / 100) / 10;
    plan.withoutRecordedTime = runWithoutTime;
    if (runWithoutTime) plan.estimateNote = `${runWithoutTime} of the ${runCount} checks that would run have no recorded time and are not in estimatedSeconds`;
    if (args.explain) {
      const estimate = plan.estimatedWallSeconds < plan.estimatedSeconds
        ? `Estimated ~${plan.estimatedWallSeconds}s, up to ${runLimit} checks at a time; their times add up to ${plan.estimatedSeconds}s`
        : `Estimated ${plan.estimatedSeconds}s`;
      if (plan.selected.length) console.log(`${estimate}${runWithoutTime ? ` for the checks with a recorded time; ${plan.estimateNote.replace(' and are not in estimatedSeconds', '')}` : ''}.`);
      // One line per check a --changed run would run: its id, its reason and every other input
      // that changed.
      const risky = new Set(plan.riskIncluded ? plan.riskIncluded.ids : []);
      const also = id => (planned.changedInputs[id] || []).filter(text => text !== planned.reasons[id]);
      const lines = plan.selected.map(id => `${id}: ${planned.reasons[id] || 'selected'}${also(id).length ? `; also ${also(id).join(', ')}` : ''}${risky.has(id) ? `; heavy, runs because ${plan.riskIncluded.file} changed (riskPaths)` : ''}`);
      console.log(lines.length ? lines.join('\n') : 'No check would run for the current changes.');
      if (plan.awaitingWriters) console.log(`Run only if a check before them writes new content into what they read: ${plan.awaitingWriters.map(item => `${item.id} (${item.files.join(', ')}, from ${item.writers.join(', ')})`).join('; ')}`);
      if (plan.slowSkipped && plan.slowSkipped.length) console.log(`Slow checks left to --slow: ${plan.slowSkipped.map(id => `${id} (${plan.slowStates[id]})`).join(', ')}`);
      if (plan.quarantined && plan.quarantined.length) console.log(`Left out as flaky: ${plan.quarantined.map(item => `${item.id} (until ${item.test} changes or quarantineDays expires)`).join(', ')}`);
      if (plan.selected.some(id => planned.reasons[id] === DECISION_CHANGED)) console.log("The runner's decision code changed: every non-slow check runs once; slow checks wait for --slow.");
      if (plan.wideSelection) console.log(wideSelectionLine(plan.wideSelection));
      if (plan.brokenReports) console.log(brokenReportsLine(plan.brokenReports));
      for (const line of standingApprovalLines(approvals)) console.log(line);
      return 0;
    }
    console.log(JSON.stringify(plan, null, 2));
    return 0;
  }

  let traceDir = null;
  let tracer = null;
  const ensureTraceDir = () => {
    if (!traceDir) traceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-verify-trace-'));
    return traceDir;
  };
  const ensureTracer = () => {
    if (tracer) return;
    tracer = path.join(ensureTraceDir(), 'tracer.js');
    fs.writeFileSync(tracer, TRACER_SOURCE);
  };
  // The file a check may write what it used to (D152 P1), one per attempt, outside the project.
  const reportFor = (index, attempt) => path.join(ensureTraceDir(), `used-${index}-${attempt}.txt`);
  // The cases a narrowed run passes for `{cases}` (D152 P4); a run by name runs every case.
  // A stdout-name baseline describes the whole check, so a partial case run cannot replace it.
  const casesFor = entry => (args.reuse && !named && !entry.checkedPattern ? planned.cases.get(entry.id) || null : null);
  const startedAt = new Date().toISOString();
  const records = { ...previousRecords };
  const pendingPasses = new Map();
  const results = new Array(entries.length);
  const generated = new Set([mapPath(manifestPath), layout.resultsPath].map(file => insideRoot(projectRoot, file)));
  const historyLimit = Number.isInteger(manifest.passHistory) ? manifest.passHistory : DEFAULT_PASS_HISTORY;
  const retries = Number.isInteger(manifest.retries) ? manifest.retries : DEFAULT_RETRIES;
  const minFreeMemoryMB = typeof manifest.minFreeMemoryMB === 'number' ? manifest.minFreeMemoryMB : DEFAULT_MIN_FREE_MEMORY_MB;
  const memoryShare = typeof manifest.memoryShare === 'number' ? manifest.memoryShare : null;
  const startSpacingMs = typeof manifest.startSpacingMs === 'number' ? manifest.startSpacingMs : DEFAULT_START_SPACING_MS;
  const memoryAllows = () => os.freemem() / (1024 * 1024) >= minFreeMemoryMB
    && (memoryShare === null || 1 - os.freemem() / os.totalmem() <= memoryShare);
  const isExclusive = index => runsAlone(entries[index], previousRecords[entries[index].id], jobsDeclared);
  const notices = [...earlyNotices];
  const distrusted = new Set();
  // A covered or reused check needs no run.
  const decide = (entry, index) => {
    const parent = coveringIndex(entry);
    if (parent !== undefined && results[parent] && results[parent].status === 'PASS' && !results[parent].coveredBy
      && (!(entry.reuse === false || entry.always === true) || !results[parent].reused)) {
      // Keep its record as it is: the passes it holds came from real executions, and a
      // command that did not run adds none.
      const record = { ...previousRecords[entry.id] };
      if (!record.test) record.test = entryTestFile(entry, projectRoot);
      records[entry.id] = record;
      return { id: entry.id, type: entry.type, status: 'PASS', coveredBy: entry.coveredBy, durationMs: 0,
        message: `Covered by ${entry.coveredBy}`, output: '', error: null, failureClass: null };
    }
    // D164: a reused check that waited for the checks writing what it reads is judged again
    // on what they wrote; it runs when that differs from what it passed with.
    if (parent === undefined && waitingReaders.has(entry.id) && canReuse(entry)) {
      const reason = reasonAfterWriters(entry, previousRecords[entry.id], ctx);
      if (reason) { ranAfterWriters.set(entry.id, reason); return null; }
    }
    // D152 P11: a check narrowed by its report is reused once every gate passed in this run,
    // and not run when one did not; a gate missing from this run leaves it to run itself.
    const gates = gatesOf(entry);
    if (gates === null) return null;
    if (parent === undefined && gates.length) {
      const blocking = gates.find(at => !results[at] || results[at].status !== 'PASS');
      if (blocking === undefined) {
        return { id: entry.id, type: entry.type, status: 'PASS', reused: true, durationMs: 0,
          message: `Unchanged since it passed; gate ${gates.map(at => entries[at].id).join(', ')} passed`, output: '', error: null, failureClass: null };
      }
      return { id: entry.id, type: entry.type, status: 'NOT_RUN', gateBlocked: entries[blocking].id, durationMs: 0,
        message: `Not run: gate ${entries[blocking].id} did not pass`, output: '', error: null, failureClass: null };
    }
    // If the selected covering check failed (or was only covered itself), get fresh
    // evidence from this command even when it has an older pass.
    if (parent === undefined && canReuse(entry)) {
      const afterWriters = waitingReaders.has(entry.id) ? `, also after ${readers.get(entry.id).writers.join(', ')} ran` : '';
      return { id: entry.id, type: entry.type, status: 'PASS', reused: true, durationMs: 0,
        message: `Unchanged since it passed${afterWriters}`, output: '', error: null, failureClass: null };
    }
    return null;
  };
  const traceFor = (entry, index, attempt) => {
    if (!runsOnRunnerNode(entry.command)) return null;
    ensureTracer();
    return { tracer, file: path.join(traceDir, `trace-${index}-${attempt}.jsonl`) };
  };
  // How attempt N of a check is run and observed: its trace, its report file, its cases.
  const observe = (entry, index, attempt) => ({ projectRoot, trace: traceFor(entry, index, attempt), report: reportFor(index, attempt), cases: casesFor(entry) });
  // D143 §2: a check that fails on inputs it passed with runs again, up to `retries`
  // times. runFn(attempt) returns the result, or a promise of it when checks run side by side;
  // the outcome names the attempt whose result it keeps.
  const attempts = (entry, index, runFn) => {
    const previous = previousRecords[entry.id] || {};
    let before = null;
    if (Array.isArray(previous.passHistory)) {
      try { before = fingerprintOf(entry, inputSet(entry, previous, ctx), ctx); } catch (_) {}
    }
    const retriable = Boolean(before) && previous.passHistory.includes(before);
    const step = (attempt, firstFailure) => then(runFn(attempt), result => {
      // D151_T006 (recheck.js): a failure that is only a forbidden-file change runs once
      // more, in place of a retry; its outcome is never a flaky verdict.
      const forbidden = forbiddenOnly(entry, result);
      if (forbidden.length) {
        return then(recheckForbidden({ entry, projectRoot, failure: result, files: forbidden, run: () => runFn(attempt + 1) }),
          ({ result: settled, cleared }) => ({ result: settled, runs: attempt + 2, firstFailure, attempt: cleared ? attempt + 1 : attempt, retriable, cleared }));
      }
      if (result.status === 'FAIL' && retriable && attempt < retries) return step(attempt + 1, firstFailure || result);
      return { result, runs: attempt + 1, firstFailure, attempt, retriable };
    });
    return step(0, null);
  };
  // D152 P1–P4: a complete report narrows a check's inputs inside its report's scope (what it
  // read or declared outside stays). Only a passing run narrows. A failing run of a `{cases}`
  // entry whose report names failed cases records each case's result, so the next run starts
  // with those, and removes nothing: it keeps every input and case the last report named, and
  // a case it was to run and does not name counts as failed. A broken report leaves the
  // record as it is without one and says why (reportProblem).
  // Returns the identities the report gives its items, or null.
  const applyReport = (entry, record, previous, report, result) => {
    if (!report) return null;
    if (report.problem) { record.reportProblem = report.problem; return null; }
    const scope = reportScope(entry);
    if (scope.length === 0) { record.reportProblem = problem('no reportScope or inputs, so the report decides nothing'); return null; }
    const withCases = hasCases(entry);
    const passed = result.status === 'PASS';
    if (!passed && !(withCases && [...report.results.values()].includes('fail'))) return null;
    const used = reportedInputs(report, ctx);
    const before = previous.kind === 'reported' ? previous : null;
    const keys = new Set([...record.files.filter(file => !inScope(scope, file)), ...used.shared,
      ...(!passed && before && Array.isArray(before.files) ? before.files : [])]);
    for (const keysOfCase of used.cases.values()) for (const key of keysOfCase) keys.add(key);
    let keptCases = {};
    if (withCases && used.cases.size) {
      const fresh = {};
      for (const [name, keysOfCase] of used.cases) {
        fresh[name] = { files: [...new Set([...used.shared, ...keysOfCase])].sort(), result: used.results.get(name) || 'fail' };
      }
      // A run of some cases keeps the others' records. A case it was to run (every case, on a
      // whole run) that the report does not name is gone from the test after a pass, and
      // counts as failed after a failure.
      const ran = casesFor(entry);
      if (before && before.cases && (ran || !passed)) {
        keptCases = { ...before.cases };
        for (const name of ran || Object.keys(before.cases)) {
          if (passed) delete keptCases[name];
          else if (keptCases[name]) keptCases[name] = { ...keptCases[name], result: 'fail' };
        }
      }
      record.cases = { ...keptCases, ...fresh };
      for (const kept of Object.values(record.cases)) for (const key of kept.files) keys.add(key);
    }
    record.base = record.kind;
    record.kind = 'reported';
    record.scope = scopeKey(entry);
    record.files = [...keys].sort();
    // Inputs kept from the last record keep the identities it holds for their items.
    return { ...(before && (!passed || Object.keys(keptCases).length) ? knownItems(before, ctx) : {}), ...used.known };
  };
  // What a run leaves in the record: its inputs, its time, its passes and failures.
  const complete = (entry, index, outcome) => {
    const { result } = outcome;
    if (entry.type === 'manual' || entry.discoveryError) return result;
    const trace = traceFor(entry, index, outcome.attempt);
    const test = entryTestFile(entry, projectRoot);
    const previous = previousRecords[entry.id] || {};
    const record = { test };
    let incomplete = [];
    if (trace) {
      // What it read (its own `outputs` are products, not inputs) and whether the trace
      // saw everything: a started program that works in the project unseen makes the
      // whole project its input.
      const outputs = patternList(entry.outputs);
      // A folder it copied or listed recursively stands for every file under it; one it only
      // listed or probed, for its names (D151_T007) — `folders: 'names'` marks the format.
      const deepFolders = [...readDeep(trace.file, projectRoot)].filter(item => item.endsWith('/'));
      const files = new Set([...readTrace(trace.file, projectRoot), ...filesUnder(deepFolders, () => snapshot.listUnder(deepFolders)),
        ...contractPaths(entry), ...filesMatching(inputPatterns(entry), snapshot)]);
      record.folders = 'names';
      record.files = [...files].filter(file => !generated.has(file) && !outputs.some(pattern => matchesInput(pattern, file))).sort();
      incomplete = incompleteChildren(readChildren(trace.file), projectRoot);
      if (incomplete.length) record.incomplete = incomplete.slice(0, 3);
    } else {
      record.files = filesMatching(inputPatterns(entry), snapshot).sort();
    }
    record.kind = recordKind({ entry, traced: Boolean(trace), files: record.files, incomplete });
    // D152: what the check reported it used narrows its inputs inside its report's scope.
    const reportedIdentities = applyReport(entry, record, previous, readReport(reportFor(index, outcome.attempt), projectRoot, key => snapshot.has(key)), result);
    const duration = result.timedOut ? previous.lastDurationMs : result.durationMs;
    if (duration !== undefined) record.lastDurationMs = duration;
    if (Array.isArray(previous.passHistory)) record.passHistory = previous.passHistory;
    if (Array.isArray(previous.contractItems)) record.contractItems = previous.contractItems;
    if (Array.isArray(previous.checkedNames)) record.checkedNames = previous.checkedNames;
    if (previous.passedAt) record.passedAt = previous.passedAt;
    // Pass times (for the median that ranks checks and finds heavy ones; a time-out
    // says nothing about the check's speed), runs, and the last failure, which a
    // later pass does not erase.
    const durations = Array.isArray(previous.durations) ? previous.durations : [];
    record.durations = result.status === 'PASS' && !result.timedOut ? [...durations, result.durationMs].slice(-historyLimit) : durations;
    record.runs = (previous.runs || 0) + outcome.runs;
    if (result.status === 'FAIL') record.lastFailure = new Date().toISOString();
    else if (previous.lastFailure) record.lastFailure = previous.lastFailure;
    // A distrust of declared inputs holds until the declaration changes.
    if (previous.inputsDistrusted && previous.inputsDistrusted === declarationKey(entry)) record.inputsDistrusted = previous.inputsDistrusted;
    // A quarantine (routine.js) holds until the test file changes or the mark expires.
    if (markHolds(previous.quarantine, test, snapshot) && !quarantineExpired(previous, snapshot, manifest.quarantineDays)) record.quarantine = previous.quarantine;
    if (outcome.firstFailure && result.status === 'PASS') {
      result.flaky = true;
      const mark = quarantineMark(test, snapshot);
      if (mark) record.quarantine = mark;
      notices.push(`Flaky: ${entry.id} failed and then passed on the same inputs.${mark ? ` It is left out of --changed runs until ${test} changes or quarantineDays expires.` : ''}`);
    }
    if (outcome.cleared && result.status === 'PASS') {
      result.forbiddenRechecked = outcome.cleared;
      notices.push(clearedNotice(entry.id, outcome.cleared));
    }
    if (outcome.retriable && outcome.runs > 1 && result.status === 'FAIL' && record.kind === 'declared' && inputPatterns(entry).length > 0) {
      record.inputsDistrusted = declarationKey(entry);
      distrusted.add(entry.id);
      notices.push(`${entry.id} failed on inputs it passed with: its "inputs" miss something, so it uses the whole project until they change.`);
    }
    // The fingerprint of what it ran on, from the look taken before the run.
    let set = null;
    let fingerprint = null;
    try {
      set = inputSet(entry, record, ctx);
      // A report's items carry the fingerprints the check used.
      if (reportedIdentities) set.known = { ...set.known, ...reportedIdentities };
      fingerprint = fingerprintOf(entry, set, ctx);
    } catch (_) {}
    if (set && fingerprint) {
      record.fingerprint = fingerprint;
      // Which decision code judged it, so a later change of that code is named (D143_T020).
      record.decision = ctx.decision;
      // Each input's identity; an item's file with its hash, so a hook can tell its items still hold.
      if (set.kind !== 'project') {
        record.inputHashes = Object.fromEntries(set.files.map(key => [key, keyIdentity(ctx, key, set.known)]));
        for (const key of set.files.filter(isItemKey)) record.inputHashes[pathOf(key)] = snapshot.hash(pathOf(key));
      }
      if (result.status === 'PASS' && !result.timedOut) pendingPasses.set(entry.id, { fingerprint, set });
    }
    records[entry.id] = record;
    return result;
  };
  // D170: a failure does not stop the run — every chosen check runs, so one run shows every
  // failure (stopping at the first one cost a whole run per failure). A --changed check
  // failing again on the inputs it failed with is named apart from a new failure; a failure
  // record without a failure key counts as new.
  const failedOnSameInputs = entry => {
    const previous = previousRecords[entry.id];
    const fingerprint = planned.fingerprints.get(entry.id);
    return Boolean(isFailing(previous) && previous.failKey && fingerprint && previous.failKey === fingerprint);
  };
  const stillFailing = [];
  const sameInputs = new Map();
  // The files later checks of this run read from what a check writes (D164).
  const readFrom = entry => {
    const outputs = patternList(entry.outputs);
    const files = [...readers.values()].filter(found => found.writers.includes(entry.id)).flatMap(found => found.files);
    return [...new Set(files)].filter(file => outputs.some(pattern => underPattern(pattern, file)));
  };
  const elapsedMs = () => Math.round(Number(process.hrtime.bigint() - started) / 1e6);
  // D175_T001: this run's public record (run-record.js) — the checks it chose and the ones it
  // runs now. A check an earlier run chose waits for that run, then reuses its pass when the
  // inputs are the same; two runs that chose different checks never wait for each other.
  // Only the checks this run may execute are published as chosen: a check it will reuse is not
  // something a later run should wait for.
  const run = runRecord.open({ manifestPath, root: projectRoot, args: argv, selected: entries.filter(entry => !canReuse(entry)).map(entry => entry.id) });
  const waitLimitMs = 1000 * (typeof manifest.resourceWaitSeconds === 'number' && manifest.resourceWaitSeconds >= 0
    ? manifest.resourceWaitSeconds : DEFAULT_RESOURCE_WAIT_SECONDS);
  const overlapAllowed = process.env[runRecord.OVERRIDE_ENV] === '1';
  // The checks this run executed: their records win when the map is merged (store.js writeMap).
  const executed = new Set();
  // Runs this run stopped waiting for once: it does not wait for them again.
  const gaveUpOn = new Set();
  // The records another run wrote after this run read the map (null when none did). The map
  // is read again only when its size or time changed, and only when written after this run began.
  let mapStamp = null;
  let mapSeen = null;
  const recordsWrittenSince = () => {
    let stat;
    try { stat = fs.statSync(mapPath(manifestPath)); } catch (_) { return null; }
    if (stat.mtimeMs < startedAtMs) return null;
    const stamp = `${stat.size}:${stat.mtimeMs}`;
    if (stamp !== mapStamp) {
      mapStamp = stamp;
      const map = readMap(manifestPath);
      mapSeen = map && currentRecords(map) && map.writeId !== (previousMap ? previousMap.writeId : undefined) ? map.entries : null;
    }
    return mapSeen;
  };
  // Another run's pass with the same inputs, judged as the hooks judge a record
  // (project-state entryUpToDate); null when there is none or this run must execute. A check
  // a check of this run covers is left to the covering rule (decide).
  const reuseFromOtherRun = (entry, earlier) => {
    if (plan && plan.quarantineExpired && plan.quarantineExpired.some(item => item.id === entry.id)) return null;
    if (!args.reuse || named || comparedWithHead(entry) || coveringIndex(entry) !== undefined) return null;
    const fresh = recordsWrittenSince();
    const record = fresh && fresh[entry.id];
    if (!record || record === records[entry.id]) return null;
    let judged;
    try {
      judged = planRun({ entries: [entry], records: { ...records, [entry.id]: record }, olderRecords: false, ctx, reuse: true, gates: expanded });
    } catch (_) { return null; }
    if (judged.selected.length || judged.awaitingGate.includes(entry.id)) return null;
    records[entry.id] = record;
    run.skip(entry.id);
    return { id: entry.id, type: entry.type, status: 'PASS', reused: true, durationMs: 0,
      message: `Passed in ${earlier ? `run pid ${earlier.pid}` : 'another run'} with the same inputs`, output: '', error: null, failureClass: null };
  };
  // D175_T002: what this check must wait for before it starts (declared resources it uses, or
  // heavy work beside a time measurement), and the resources one wait already gave up on.
  const freeAt = runnerWaits({ manifest, manifestPath, projectRoot, run, entries, sync: jobs <= 1, waitLimitMs });
  const startOne = (index, runFn) => {
    const entry = entries[index];
    // Judged before the run: a check may write its own inputs.
    sameInputs.set(index, args.changed && failedOnSameInputs(entry));
    const decided = decide(entry, index);
    if (decided) { run.skip(entry.id); return decided; }
    const begin = () => {
      // D167: when it ran (milliseconds from the run's start, all its attempts) and which checks of
      // this run it waited for, so a person can find the run's longest chain in last-run.json.
      const startMs = elapsedMs();
      const waitedFor = waitsOn(index).map(at => entries[at].id);
      run.start(entry.id, { uses: entry.uses, timing: entry.timing, heavy: entry.heavy });
      executed.add(entry.id);
      return then(attempts(entry, index, runFn), outcome => {
        run.finish(entry.id);
        const result = complete(entry, index, outcome);
        Object.assign(result, { startMs, endMs: elapsedMs() }, waitedFor.length ? { waitedFor } : {});
        // Its readers, which waited for it, see what it wrote.
        const written = readFrom(entry);
        if (written.length) forgetFiles(ctx, written);
        return result;
      });
    };
    // Declared resources and timing, then the check itself.
    const whenFree = () => then(freeAt(entry), blocked => (blocked
      ? { id: entry.id, type: entry.type, status: 'FAIL', durationMs: 0, output: '', error: blocked, failureClass: classify(blocked, '') }
      : begin()));
    if (overlapAllowed) return begin();
    // A run that cannot take another run's pass (a run by name, --no-reuse, a HEAD comparison, a
    // covered check, reuse:false or always) waits only while an earlier run executes the check.
    const usesOthersPass = args.reuse && !named && !comparedWithHead(entry) && coveringIndex(entry) === undefined
      && entry.reuse !== false && entry.always !== true;
    const waited = runRecord.waitForEarlierRuns({ manifestPath, id: entry.id, me: run.record, ancestors: run.ancestors, ignore: gaveUpOn,
      runningOnly: !usesOthersPass,
      confirm: records => { const list = resources.processList(); return records.filter(record => runStillLive(record, list)); },
      timeoutMs: waitLimitMs, sync: jobs <= 1,
      onWait: other => console.error(`[VERIFY] Waiting for ${entry.id}: run pid ${other.pid} (started ${other.startedAt}) ${usesOthersPass ? 'chose it too' : 'is running it'}.`) });
    return then(waited, ({ waitedFor: earlier, timedOut }) => {
      if (timedOut) {
        gaveUpOn.add(earlier.pid);
        console.error(`[VERIFY] Stopped waiting for ${entry.id} after ${waitLimitMs / 1000}s (run pid ${earlier.pid}); running it here.`);
        return whenFree();
      }
      // Waited, or an earlier run that chose it ended meanwhile: its pass may serve.
      return reuseFromOtherRun(entry, earlier) || whenFree();
    });
  };
  const after = {
    done: (index, result) => {
      results[index] = result;
      if (result.status !== 'FAIL') return;
      if (args.changed && sameInputs.get(index)) stillFailing.push(entries[index].id);
      // Said when it happens, so whoever reads a long run's output can start on it.
      if (!args.guardRun) console.error(`[VERIFY] FAIL ${entries[index].id} at ${(elapsedMs() / 1000).toFixed(1)}s — the run goes on.`);
    },
  };
  // D143 §4: `jobs` above 1 runs checks side by side (schedule.js); otherwise one at a time.
  // The run's record is removed however the run ends (D175_T001).
  let scheduled;
  try {
    scheduled = jobs > 1
      ? runSideBySide({ order: executionOrder, entries, after, jobs, memoryAllows, isExclusive, startSpacingMs,
        waitsFor: waitsOn,
        start: index => startOne(index, attempt => runEntryAsync(entries[index], observe(entries[index], index, attempt))) })
      : runInOrder({ order: executionOrder, after, start: index => startOne(index, attempt => runEntry(entries[index], observe(entries[index], index, attempt))) });
  } catch (error) {
    run.close();
    throw error;
  }
  if (scheduled && typeof scheduled.then === 'function') scheduled = scheduled.catch(error => { run.close(); throw error; });
  const conclude = () => {
  const weakened = [];
  const dropsById = new Map();
  const approvedDrops = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const result = results[index];
    if (!result || result.status !== 'PASS' || result.reused || result.coveredBy || entry.type === 'manual') continue;
    const drops = weakenedCheck(entry, previousRecords[entry.id] || {}, result.output, approvals);
    dropsById.set(entry.id, drops);
    if (drops.result) weakened.push(drops.result);
  }
  const failBefore = args.failBefore && !named
    ? failBeforeChecks({ entries, results, records, changedFiles: changedList, expanded, projectRoot, manifestPath, layout })
    : [];
  const checkFailedIds = new Set(results.filter(result => result && result.status === 'FAIL').map(result => result.id));
  const failedIds = new Set(checkFailedIds);
  const weakenedIds = new Set(weakened.map(result => result.id.slice('WEAKENED:'.length)));
  for (const id of weakenedIds) failedIds.add(id);
  for (const result of failBefore) if (result.status === 'FAIL') failedIds.add(result.id.slice('FAIL_BEFORE:'.length));
  const comparisonEnabled = Boolean(args.failBefore && changesKnown);
  const comparisonTargets = new Set(comparisonEnabled ? failBeforeTargets({ entries, records,
    changedFiles: changedList, expanded, projectRoot, manifestPath, layout }).map(({ entry }) => entry.id) : []);
  const comparisonPassed = new Set(failBefore.filter(result => result.status === 'PASS').map(result => result.id.slice('FAIL_BEFORE:'.length)));
  // A pass counts only if none of its inputs was written while checks ran (another
  // worker's edit, or the check writing what it reads): its result may come from
  // content the fingerprint does not describe.
  // Only the inputs of pending passes are looked at again, unless one of them reads the
  // whole project.
  // An item's file stands for the item here.
  const pending = [...pendingPasses.values()];
  const readsProject = set => set.kind === 'project' || set.wholeProject;
  const writtenDuringRun = pending.length === 0 ? new Set()
    : pending.some(pass => readsProject(pass.set)) ? snapshot.restat()
      : snapshot.restat([...new Set(pending.flatMap(pass => pass.set.files.map(pathOf)))]);
  // Inputs written while checks ran, which kept a pass from being recorded.
  const blockedBy = new Set();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const result = results[index];
    const record = records[entry.id];
    if (!record || !result || result.reused || result.coveredBy || result.status === 'NOT_RUN' || entry.type === 'manual') continue;
    const previous = previousRecords[entry.id] || {};
    if (failedIds.has(entry.id)) {
      // A failing run's trace may stop early; keep the dependencies the last full run saw —
      // with the kind they were recorded as, when that run reported what it used. A failing
      // run whose report names its failed cases keeps its own (applyReport).
      const keepPrevious = record.kind !== 'reported' && Array.isArray(previous.files) && previous.files.length > 0;
      const failed = { ...previous, ...record, files: keepPrevious ? previous.files : record.files,
        ...(keepPrevious && previous.kind === 'reported' ? { kind: previous.kind, base: previous.base, scope: previous.scope, cases: previous.cases } : {}),
        lastFailedAt: new Date().toISOString(), lastFailedKind: checkFailedIds.has(entry.id) ? 'check' : weakenedIds.has(entry.id) ? 'weakened' : 'fail-before' };
      if (failed.kind !== 'reported') { delete failed.base; delete failed.scope; }
      // Case results survive a failing run only when its own report applied: otherwise a case
      // that passed before might be what failed now, and the next run runs every case.
      if (record.kind !== 'reported') delete failed.cases;
      // The failure key covers the same inputs the next run will read from this record.
      let failKey = null;
      try { failKey = fingerprintOf(entry, inputSet(entry, failed, ctx), ctx); } catch (_) {}
      if (failKey) failed.failKey = failKey; else delete failed.failKey;
      // D143: name checks that fail on inputs they passed with (flaky).
      if (checkFailedIds.has(entry.id) && !distrusted.has(entry.id) && record.fingerprint && Array.isArray(previous.passHistory) && previous.passHistory.includes(record.fingerprint)) {
        notices.push(`Flaky: ${entry.id} passed and failed on the same inputs.`);
      }
      delete failed.fingerprint;
      records[entry.id] = failed;
      continue;
    }
    delete record.fingerprint;
    if (result.status !== 'PASS') continue;
    if (previous.lastFailedKind === 'fail-before' && (!comparisonEnabled
      || (comparisonTargets.has(entry.id) && !comparisonPassed.has(entry.id)))) {
      // An ordinary PASS cannot resolve a failed HEAD comparison. Keep its dependencies
      // and its mark until the comparison succeeds or no longer applies.
      const pending = { ...previous, test: previous.test || record.test,
        files: Array.isArray(previous.files) ? previous.files : record.files };
      if (record.lastDurationMs !== undefined) pending.lastDurationMs = record.lastDurationMs;
      records[entry.id] = pending;
      failedIds.add(entry.id);
      continue;
    }
    const pass = pendingPasses.get(entry.id);
    if (!pass) continue;
    // A check with unknown inputs reads the whole project, so any write counts.
    const touched = readsProject(pass.set) ? [...writtenDuringRun]
      : [...new Set(pass.set.files.map(pathOf))].filter(file => writtenDuringRun.has(file)
        || (file.endsWith('/') && [...writtenDuringRun].some(written => written.startsWith(file))));
    if (touched.length) { for (const file of touched) blockedBy.add(file); continue; }
    record.passHistory = [pass.fingerprint, ...(record.passHistory || []).filter(key => key !== pass.fingerprint)].slice(0, historyLimit);
    record.passedAt = new Date().toISOString();
    const drops = dropsById.get(entry.id);
    if (drops) {
      Object.assign(record, drops.baseline);
      approvedDrops.push(...drops.approved);
    }
  }
  // D151_T002: one line per run — the commit it ran on, checks run, milliseconds — so
  // runs repeated on work in progress show as a count (a guard run is not counted).
  const head = args.guardRun ? null : currentHead(projectRoot);
  const runs = previousMap && Array.isArray(previousMap.runs) ? [...previousMap.runs] : [];
  if (!args.guardRun) runs.push({ head, at: startedAt, ran: entries.length, ms: Math.round(Number(process.hrtime.bigint() - started) / 1e6), ...(args.failed ? { failed: true } : {}) });
  // D170: a --failed run is the fix loop the failing run asks for, so it is kept in the log but
  // not counted against "run checks once".
  const runsSinceCommit = head && !args.failed ? runs.filter(item => item.head === head && !item.failed).length : 0;
  const runLine = runsSinceCommit ? `Check run ${runsSinceCommit} since the last commit${runsSinceCommit > 1 ? ' — run --changed once, after the last edit, before committing; while fixing failures, rerun only them with --failed' : ''}.` : null;
  // A check that waited for a gate that did not pass was not reused; nor was a reader that ran
  // after its writers (D164).
  const gateBlocked = new Set(results.filter(result => result && (result.gateBlocked || ranAfterWriters.has(result.id))).map(result => result.id));
  // D152: a reused check whose item files changed elsewhere (its items' identities did not)
  // keeps those files' current hashes, so a hook, which cannot ask itemIdentity, judges it
  // as this run did.
  for (const id of planned.reused) {
    const index = selectedIndex.get(id);
    if (gateBlocked.has(id) || (index !== undefined && !(results[index] && results[index].reused))) continue;
    const inputHashes = refreshedItemHashes(records[id], ctx);
    if (inputHashes) records[id] = { ...records[id], inputHashes };
  }
  const written = writeMap({ manifestPath, startedAt, snapshot: snapshot.serialize(), records, ids: expanded.map(entry => entry.id), runs: runs.slice(-RUN_LOG_LIMIT),
    previousRecords, readWriteId: previousMap ? previousMap.writeId : undefined, runLimit: RUN_LOG_LIMIT, executed,
    retired, approvals, onDrops: drops => { removals = drops; } });
  // D170: while the failures are being fixed, only they run again; the wider run comes once, after.
  if (failedIds.size) console.error(`[VERIFY] ${failedIds.size} failed: ${[...failedIds].join(', ')} — after the fix, rerun only these: ${runnerCommand('--failed')}; once they pass, run --changed once.`);
  if (traceDir) { try { fs.rmSync(traceDir, { recursive: true, force: true }); } catch (_) {} }
  if (plan) {
    // The readers that ran after their writers are checks this run chose, with their reasons.
    for (const [id, reason] of ranAfterWriters) {
      if (!plan.selected.includes(id)) plan.selected.push(id);
      planned.reasons[id] = reason;
    }
    plan.full = plan.selected.length === total && total > 0;
    plan.reason = summaryReason(plan, { ...planned, reused: planned.reused.filter(id => !gateBlocked.has(id)) });
  }
  // Checks that ran and still have no known inputs (a non-Node check without `inputs`, a
  // Node check whose trace saw no project file, or one that starts a program the trace
  // cannot follow — named in brackets).
  const unknownRan = results.filter(result => result && !result.reused && !result.coveredBy && result.status !== 'NOT_RUN'
    && inputsUnknown(records[result.id]))
    .map(result => `${result.id}${Array.isArray(records[result.id].incomplete) ? ` (${records[result.id].incomplete.join('; ')})` : ''}`);
  if (unknownRan.length) notices.push(`Unknown inputs (whole project used): ${unknownRan.join(', ')} — declare "inputs" in the manifest so they run only when their files change. Files git ignores are not watched; declare them in "inputs" if a check reads them.`);
  // D143_T017: a check that read a file of Crabshell's own state reruns whenever that state
  // changes; the file stays its input, and the check is named (its first such file).
  const isState = crabshellState({ projectRoot, layout });
  for (const result of results) {
    if (!result || result.reused || result.coveredBy || result.status === 'NOT_RUN' || !records[result.id]) continue;
    const stateFile = (records[result.id].files || []).map(pathOf).find(file => !file.endsWith('/') && isState(file));
    if (stateFile) notices.push(`${result.id} read Crabshell state ${stateFile} — give it a temporary project so the state does not rerun it.`);
  }
  // D151_T004: a changed test that ran and holds its inputs' text word for word is named.
  const ranTests = results.filter(result => result && !result.reused && !result.coveredBy && result.status !== 'NOT_RUN'
    && records[result.id] && records[result.id].test).map(result => result.id);
  if (ranTests.length) {
    notices.push(...copyNotices({ ran: ranTests, records, changed: snapshot.changedFiles(), minChars: manifest.copyLiteralMinChars,
      read: file => fs.readFileSync(path.join(projectRoot, file), 'utf8') }));
  }
  if (blockedBy.size) {
    const list = files => `${files.slice(0, 5).join(', ')}${files.length > 5 ? `, … (${files.length})` : ''}`;
    // D164: a file a check of this run declares in its `outputs` is declared already. The checks
    // that read it were not known to read it (no record of it yet), so they did not wait.
    const writerOf = file => entries.find(entry => patternList(entry.outputs).some(pattern => underPattern(pattern, file)));
    const files = [...blockedBy].sort();
    const undeclared = files.filter(file => !writerOf(file));
    const declared = files.filter(file => writerOf(file));
    if (undeclared.length) notices.push(`Inputs written while checks ran (their passes were not recorded): ${list(undeclared)} — if a check writes them, declare them in its "outputs".`);
    if (declared.length) notices.push(`Files another check wrote in this run, read by checks not yet known to read them (their passes were not recorded): ${list(declared.map(file => `${file} (from ${writerOf(file).id})`))} — those checks run once more and from then on wait for their writer.`);
  }
  results.push(...failBefore);
  results.push(...weakened, ...removals.results);
  // D183: counted from the records the map now holds (another run's included).
  const broken = brokenReports({ ids: expanded.map(entry => entry.id), records: written || records });
  return printResults(results, { args, started, resultsPath: layout.resultsPath, plan, selected: entries.length, failBefore, stillFailing, notices, runLine, brokenReports: broken,
    approvedDrops: [...approvedDrops, ...removals.approved], approvals });
  };
  // The record goes after the map is written, so a run waiting for this one reads its passes.
  const concludeAndClose = value => {
    try { return conclude(value); } finally { run.close(); }
  };
  return then(scheduled, concludeAndClose);
}

// "N with changed inputs, M new, …; R reused" for the summary line.
function summaryReason(plan, planned) {
  const groups = new Map();
  for (const id of plan.selected) {
    const group = reasonGroup(planned.reasons[id] || 'requested');
    groups.set(group, (groups.get(group) || 0) + 1);
  }
  const parts = [...groups].map(([group, count]) => `${count} ${group}`);
  const reused = planned.reused.length;
  const none = plan.leftOut ? `${plan.leftOut} left out` : 'nothing changed';
  return `${parts.length ? parts.join(', ') : none}${reused ? `; ${reused} reused` : ''}`;
}

module.exports = { main };
