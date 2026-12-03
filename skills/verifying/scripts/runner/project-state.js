'use strict';
// The project as the runner sees it, for hooks (D143_T013): the same snapshot and the same
// exclusion rule, so "did the project change" and "is this a project file" have one
// definition. It only reads; the runner alone writes its records.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { runnerLayout } = require('./layout');
const { coverable, exclusion, inputPatterns, matchesInput, patternList, planRun, reasonGroup } = require('./select');
const { routineChoice } = require('./routine');
const { wideSelection, DEFAULT_SHARE, DEFAULT_MIN_CHECKS } = require('./wide-selection');
const { expandEntries } = require('./manifest');
const { takeSnapshot } = require('./snapshot');
const { ignoredFolders } = require('./ignored');
const { mapPath, readMap, currentRecords } = require('./store');
const { insideRoot } = require('./trace');

// The git-ignored files that stay in the walk (D196): those a check declares it reads — its
// `inputs` and `reportScope` patterns and the manifest's `changed.global` — and the ignored folders that hold the start of such
// a pattern ("data/" for "data/*.csv"), walked for those files only. A pattern that starts
// with a wildcard keeps no folder (it would walk every ignored folder). A file a check reads
// without declaring it is still its input through its trace (the snapshot reads a file it
// does not list from disk), and so is a plain path it declares.
function declaredReads(manifest) {
  const entries = manifest && Array.isArray(manifest.entries) ? manifest.entries : [];
  const global = patternList(manifest && manifest.changed && manifest.changed.global);
  const patterns = [...new Set([...global, ...entries.flatMap(entry => [...inputPatterns(entry), ...patternList(entry && entry.reportScope)])])];
  const starts = [...new Set(patterns.map(pattern => {
    if (pattern.endsWith('/')) return pattern;
    const wildcard = pattern.search(/[*?]/);
    return wildcard < 0 ? '' : pattern.slice(0, pattern.lastIndexOf('/', wildcard) + 1);
  }).filter(Boolean))];
  return {
    keepFile: rel => patterns.some(pattern => matchesInput(pattern, rel)),
    keepFolder: rel => starts.some(start => start.startsWith(rel)),
  };
}
const ignoredFor = (projectRoot, layout, manifest) => ignoredFolders({ projectRoot, layout, ...declaredReads(manifest) });

// The runner's view for a run or a question about one check, built the same way for the
// runner (main.js) and the hooks: the last records (only this schema's count), the
// project's snapshot (hashes reused from the last run) and the selection context.
// runCommands: the runner may run the manifest's itemIdentity command; a hook may not (it
// then knows an item's identity only while its file is unchanged since a record).
function selectionView({ projectRoot, layout, manifestPath, manifest, runCommands = false }) {
  const previousMap = readMap(manifestPath);
  const trusted = currentRecords(previousMap);
  const snapshot = takeSnapshot({
    projectRoot,
    previous: trusted ? previousMap.snapshot : null,
    isExcluded: exclusion({ projectRoot, layout, manifestPath, manifest }),
    ignored: ignoredFor(projectRoot, layout, manifest),
  });
  const ctx = { projectRoot, snapshot, decision: layout.decisionHash(), globals: patternList(manifest.changed && manifest.changed.global),
    runCommands, itemIdentity: manifest.itemIdentity || null };
  return { previousMap, trusted, records: trusted || {}, olderRecords: Boolean(previousMap) && !trusted, snapshot, ctx };
}

// The runner's record of a manifest entry when the runner would not run it now: it passed
// with the same inputs (D143 Bazel rule) — or null when it failed last time, has no record
// of this schema, says reuse:false, or its inputs changed. A hook answers a rerun with it.
// A caller that already holds this project's selection view passes it (one walk per hook).
function entryUpToDate(projectRoot, launcherDir, entryId, view = null) {
  const state = projectState(projectRoot, launcherDir);
  let entries;
  try { entries = expandEntries(state.manifest, state.root); } catch (_) { return null; }
  const entry = entries.find(item => item.id === entryId);
  if (!entry || entry.type === 'manual' || entry.reuse === false) return null;
  if (!view) view = selectionView({ projectRoot: state.root, layout: state.layout, manifestPath: state.layout.manifestPath, manifest: state.manifest });
  const record = view.records[entryId];
  if (!view.trusted || !record || !Array.isArray(record.passHistory) || record.passHistory.length === 0) return null;
  // A check narrowed by its report is up to date only while every gate passed on the current files.
  const plan = planRun({ entries: [entry], records: view.records, olderRecords: false, ctx: view.ctx, reuse: true, gates: entries });
  return plan.selected.length === 0 && !plan.awaitingGate.includes(entryId) ? { entry, record, recordPath: mapPath(state.layout.manifestPath) } : null;
}

// D151_T002, D155 P3: the checks that have not passed on the current files, among those a
// routine --changed run takes (heavy checks left out, as that run leaves them), or null when
// the manifest cannot be read. A hook asks before a commit whether the files to commit were
// checked. A check the runner runs every time (reuse:false, always) counts as checked when
// it passed on the current files; a check whose covering check (coveredBy) passed on them
// counts as checked, as a run that covers it (main.js) — a covered check covers no other.
function pendingChecks(projectRoot, launcherDir, view = null) {
  const summary = pendingSummary(projectRoot, launcherDir, view);
  return summary ? summary.pending : null;
}

// D189_T002: the same pending checks (pendingChecks) with what a commit reminder needs to
// word its advice: { pending, total, wide }. total: the checks a run can choose from (all but
// manual ones), as the runner counts them; wide: the runner's wide-selection judgment of the
// pending checks (wide-selection.js with the manifest's wideSelectionShare and
// wideSelectionMinChecks, the defaults when unset), or null when they are not a wide
// selection. null when the manifest cannot be read.
function pendingSummary(projectRoot, launcherDir, view = null) {
  const state = projectState(projectRoot, launcherDir);
  let entries;
  try { entries = expandEntries(state.manifest, state.root).filter(entry => entry.type !== 'manual'); } catch (_) { return null; }
  if (!entries.length) return { pending: [], total: 0, wide: null };
  if (!view) view = selectionView({ projectRoot: state.root, layout: state.layout, manifestPath: state.layout.manifestPath, manifest: state.manifest });
  const plan = planRun({ entries, records: view.records, olderRecords: view.olderRecords, ctx: view.ctx, reuse: true, everyTime: false });
  const passed = new Set(plan.reused);
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const covered = id => coverable(byId.get(id), view.records[id]) && passed.has(byId.get(id).coveredBy);
  // The same routine choice as --changed (routine.js): heavy checks wait unless a risk path
  // changed, quarantined flaky checks stay out.
  const inputsChanged = id => Boolean(plan.reasons[id]) && reasonGroup(plan.reasons[id]) === 'with changed inputs';
  const pending = routineChoice({ entries, selected: plan.selected.filter(id => !covered(id)), records: view.records, manifest: state.manifest,
    snapshot: view.snapshot, stateOf: () => null, inputsChanged }).selected;
  // The runner's own rule (main.js): only checks the changes or last failures pulled in count.
  const wide = wideSelection({ selected: pending, reasons: plan.reasons, changedInputs: plan.changedInputs, total: entries.length,
    share: state.manifest.wideSelectionShare, minChecks: state.manifest.wideSelectionMinChecks });
  // Whatever pulled them in (a first run, a runner or check change counts too): pending checks
  // past the same share and floor mean --changed would run most checks (D189).
  const share = Number.isFinite(state.manifest.wideSelectionShare) ? state.manifest.wideSelectionShare : DEFAULT_SHARE;
  const minChecks = Number.isFinite(state.manifest.wideSelectionMinChecks) ? state.manifest.wideSelectionMinChecks : DEFAULT_MIN_CHECKS;
  const most = pending.length >= minChecks && pending.length / entries.length > share;
  return { pending, total: entries.length, wide, most };
}

// A missing or unreadable manifest leaves only the runner's own exclusions.
function readManifest(manifestPath) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^﻿/, ''));
    return manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : {};
  } catch (_) { return {}; }
}

// launcherDir: the folder of the project's runner launcher and manifest.
function projectState(projectRoot, launcherDir) {
  const root = path.resolve(projectRoot);
  const layout = runnerLayout(launcherDir);
  const manifest = readManifest(layout.manifestPath);
  const isExcluded = exclusion({ projectRoot: root, layout, manifestPath: layout.manifestPath, manifest });
  let snapshot = null;
  let records;
  return {
    root,
    layout,
    manifest,
    isExcluded,
    // One walk of the project's files (sizes and times), taken when first asked for.
    snapshot: () => snapshot || (snapshot = takeSnapshot({ projectRoot: root, isExcluded, ignored: ignoredFor(root, layout, manifest) })),
    // The runner's records of this schema, or null (none yet, or an older runner's).
    records: () => (records === undefined ? (records = currentRecords(readMap(layout.manifestPath))) : records),
  };
}

// The identity of the project's files (paths, sizes, modification times), with the
// runner's exclusions: what a check with unknown inputs depends on.
function projectIdentity(projectRoot, launcherDir) {
  return projectState(projectRoot, launcherDir).snapshot().projectIdentity();
}

// The identity of the project's files by content, for evidence that must survive a file
// rewritten with the same bytes. Like git's index, a file whose size and times match the
// cache (and that was last written before the cache was taken) keeps its cached hash;
// only the rest is read. The cache is the caller's file (hooks keep theirs in Crabshell's
// memory folder, outside every snapshot); losing it costs one full read, never a result.
function contentIdentity(projectRoot, launcherDir, cacheFile) {
  const state = projectState(projectRoot, launcherDir);
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (_) {}
  const snapshot = takeSnapshot({ projectRoot: state.root, previous, isExcluded: state.isExcluded, ignored: ignoredFor(state.root, state.layout, state.manifest) });
  const digest = crypto.createHash('sha256');
  for (const rel of snapshot.list().sort()) digest.update(`${rel}\0${snapshot.hash(rel)}\n`);
  const identity = digest.digest('hex');
  try {
    const temp = `${cacheFile}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(snapshot.serialize()));
    fs.renameSync(temp, cacheFile);
  } catch (_) {}
  return identity;
}

// A file the runner treats as part of the project: inside it, not in .git, not excluded.
function isProjectInput(projectRoot, launcherDir, file, state = null) {
  const current = state || projectState(projectRoot, launcherDir);
  const rel = insideRoot(current.root, path.resolve(current.root, String(file)));
  return Boolean(rel) && !current.isExcluded(rel);
}

module.exports = { contentIdentity, entryUpToDate, isProjectInput, pendingChecks, pendingSummary, projectIdentity, projectState, selectionView };
