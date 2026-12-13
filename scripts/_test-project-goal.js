'use strict';
// D226_T001: the project goal in .crabshell/project.md (core/project-memory.js) — section
// boundaries (code fences, CRLF, repeated sections), the Confirmed gate (real dates, rev,
// refusal conflicts), stripping, rendering by whole lines, document "Goal:" lines with ticket
// inheritance, the onboarding condition, the shared fingerprint and the compaction bound.
// Every case runs in a temporary project.
//
// Run: node scripts/_test-project-goal.js

const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const pm = require('./core/project-memory');

const root = h.makeWorkRoot('project-goal');
const report = h.createReporter('project-goal');
const CRAB = '.crab' + 'shell';

function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

const GOAL = [
  '## Goal',
  'Outcome: People keep the project goal and each task\'s part in it across sessions and hosts.',
  'Done when:',
  '- G1: a session start shows the goal [met 2026-12-01, D200]',
  '- G2: the progress board shows the goal first',
  '- G3: a worker gets the goal with its task',
  'Derived:',
  '- S1 <- G2: board wording reads plainly — done when a person reads it once',
  'Now: G2 — exit: the board header is read by a person (since 2026-12-10)',
  'Not now: statistics over closed discussions',
  'Confirmed: user, 2026-12-12 (rev 2)',
].join('\n');
const DOC = (goal, rest = '') => `# Project\nIntro line.\n\n${goal}\n\n## Constraints\n- keep it small\n${rest}`;

// ---- section boundaries ----
{
  const parsed = pm.parseProjectGoal(DOC(GOAL));
  report.check('P1 a confirmed section parses outcome, conditions (met marked), derived, Now and rev',
    parsed && parsed.confirmed && parsed.outcome.startsWith('People keep') && parsed.doneWhen.length === 3 && parsed.doneWhen[0].met
    && !parsed.doneWhen[1].met && parsed.derived[0].id === 'S1' && parsed.derived[0].parent === 'G2' && parsed.now.targetId === 'G2'
    && parsed.now.exit.startsWith('the board header') && parsed.now.since === '2026-12-10' && parsed.rev === 2
    && parsed.confirmedAt === '2026-12-12' && /^[0-9a-f]{40}$/.test(parsed.hash), JSON.stringify(parsed));

  const fenced = [
    '# Project', '```markdown', '## Goal', 'Outcome: an example only', 'Confirmed: user, 2026-12-12', '```', '',
    '## Constraints', '- none',
  ].join('\n');
  report.check('P2 a "## Goal" inside a code block is not a section, and stripping leaves the text as it was',
    pm.parseProjectGoal(fenced) === null && pm.stripGoalSection(fenced) === fenced);

  const inner = [
    '## Goal', 'Outcome: real outcome', '~~~', '## Constraints', 'Confirmed: user, 2026-12-01', '~~~', 'Confirmed: user, 2026-12-12', '',
    '## Constraints', '- after',
  ].join('\n');
  const innerParsed = pm.parseProjectGoal(inner);
  report.check('P3 a heading or a Confirmed line inside a fence within the section neither ends it nor counts',
    innerParsed.confirmed && innerParsed.confirmedAt === '2026-12-12' && pm.stripGoalSection(inner) === '## Constraints\n- after',
    JSON.stringify({ innerParsed, stripped: pm.stripGoalSection(inner) }));

  const crlf = DOC(GOAL).replace(/\n/g, '\r\n');
  const stripped = pm.stripGoalSection(crlf);
  report.check('P4 CRLF: the section parses the same and stripping keeps the other lines\' CRLF bytes',
    pm.parseProjectGoal(crlf).hash === pm.parseProjectGoal(DOC(GOAL)).hash
    && stripped === '# Project\r\nIntro line.\r\n\r\n## Constraints\r\n- keep it small\r\n', JSON.stringify(stripped));

  const plain = '# Project\r\nNo goal here.\r\n\r\n## Goal-like heading\r\ntext';
  report.check('P5 a file without a "## Goal" section comes back as the very same string',
    pm.stripGoalSection(plain) === plain && pm.parseProjectGoal(plain) === null);

  const atEnd = `# Project\nIntro.\n\n${GOAL}`;
  report.check('P6 a section that runs to the end of the file is found and stripped',
    pm.parseProjectGoal(atEnd).confirmed && pm.stripGoalSection(atEnd) === '# Project\nIntro.\n\n', JSON.stringify(pm.stripGoalSection(atEnd)));

  const twice = DOC(GOAL, `\n${GOAL.replace('People keep', 'Someone else keeps')}\n`);
  const twiceParsed = pm.parseProjectGoal(twice);
  report.check('P7 two "## Goal" sections: not confirmed (which one holds is unknown), both stripped',
    !twiceParsed.confirmed && twiceParsed.reason === 'duplicate-section' && !/## Goal/.test(pm.stripGoalSection(twice)), twiceParsed.reason);

  const bold = GOAL.replace('Outcome:', '**Outcome:**').replace('Confirmed:', '**Confirmed:**');
  report.check('P8 bold labels are read', pm.parseProjectGoal(DOC(bold)).confirmed);

  // D226_T003: a heading indented by up to three spaces, or after a UTF-8 BOM, is a heading.
  const SECRET = `hidden-${Date.now()}`;
  const draft = `## Goal\nOutcome: ${SECRET}\nNow: G1 — exit: never`;
  const variants = {
    indented: DOC(draft.replace('## Goal', '  ## Goal')),
    indented3: DOC(draft.replace('## Goal', '   ## Goal')),
    bom: `\uFEFF${draft}\n\n## Constraints\n- keep it small\n`,
    bomCrlf: `\uFEFF${draft}\n\n## Constraints\n- keep it small\n`.replace(/\n/g, '\r\n'),
  };
  const leaks = Object.entries(variants).filter(([, text]) => {
    const parsed = pm.parseProjectGoal(text);
    const stripped = pm.stripGoalSection(text);
    return !parsed || !parsed.present || parsed.confirmed || parsed.reason !== 'unconfirmed'
      || stripped.includes(SECRET) || stripped.includes('Goal') || !stripped.includes('## Constraints');
  }).map(([name]) => `${name}: ${JSON.stringify(pm.stripGoalSection(variants[name]))}`);
  report.check('P9 an unconfirmed goal under "  ## Goal" or after a BOM is found as a section and stripped whole',
    leaks.length === 0, leaks.join(' | '));
  const bomStripped = pm.stripGoalSection(variants.bom);
  report.check('P10 stripping a goal section on the first line after a BOM removes the BOM with it, and nothing else',
    bomStripped === '## Constraints\n- keep it small\n', JSON.stringify(bomStripped));
  const bomConfirmed = pm.parseProjectGoal(`\uFEFF${GOAL}\n`);
  const codeBlock = DOC(draft.replace('## Goal', '    ## Goal'));
  report.check('P11 a confirmed goal after a BOM parses; a heading indented four spaces (a code block) is not a section',
    bomConfirmed && bomConfirmed.confirmed && bomConfirmed.hash === pm.parseProjectGoal(GOAL).hash
    && pm.parseProjectGoal(codeBlock) === null && pm.stripGoalSection(codeBlock) === codeBlock);
}

// ---- the Confirmed gate ----
{
  const withConfirmed = value => DOC(GOAL.replace('Confirmed: user, 2026-12-12 (rev 2)', value));
  const cases = [
    ['Confirmed: user, 2026-02-30', false, 'confirmed-bad-date'],
    ['Confirmed: user, 2026-02-29', false, 'confirmed-bad-date'],
    ['Confirmed: user, 2028-02-29', true, 'confirmed'],
    ['Confirmed: user, 2026-13-01', false, 'confirmed-bad-date'],
    ['Confirmed: assistant, 2026-12-12', false, 'confirmed-malformed'],
    ['Confirmed: user, 2026-12-12 (rev x)', false, 'confirmed-malformed'],
    ['Confirmed: user, 2026-12-12 (rev 3)', true, 'confirmed'],
    ['Confirmed: user, 2026-12-12\nConfirmed: user, 2026-12-13', false, 'confirmed-repeated'],
    ['', false, 'unconfirmed'],
  ];
  const wrong = cases.filter(([value, confirmed, reason]) => {
    const parsed = pm.parseProjectGoal(withConfirmed(value));
    return parsed.confirmed !== confirmed || parsed.reason !== reason;
  }).map(([value]) => value);
  report.check('C1 only "Confirmed: user, <real date>" with an optional (rev N) confirms the goal', wrong.length === 0, wrong.join(' | '));

  const conflict = pm.parseProjectGoal(DOC(GOAL, '\nGoal: none — declined 2026-12-01\n'));
  report.check('C2 a refusal line beside a Confirmed line: not confirmed', !conflict.confirmed && conflict.reason === 'declined-conflict' && conflict.declined.date === '2026-12-01');

  const declinedOnly = pm.parseProjectGoal('# Project\nIntro.\n\nGoal: none — declined 2026-12-05\n');
  report.check('C3 a refusal without a section: declined, not present, not confirmed',
    declinedOnly && declinedOnly.declined && declinedOnly.declined.validDate && !declinedOnly.present && !declinedOnly.confirmed);

  const noOutcome = pm.parseProjectGoal(DOC(GOAL.replace(/^Outcome:.*$/m, '')));
  report.check('C4 a confirmed section without an Outcome is not used', !noOutcome.confirmed && noOutcome.reason === 'no-outcome');
}

// ---- stripping and the concept reader ----
{
  const SECRET = `unconfirmed-${Date.now()}`;
  const unconfirmed = DOC(`## Goal\nOutcome: ${SECRET}\nNow: G1 — exit: never`);
  const dir = h.makeProject(root, 'strip');
  write(dir, `${CRAB}/project.md`, unconfirmed);
  const concept = pm.readProjectConcept(dir);
  report.check('S1 an unconfirmed goal is stripped from the concept reader and never rendered',
    !concept.includes(SECRET) && concept.includes('Intro line.') && concept.includes('## Constraints')
    && pm.renderProjectGoal(pm.parseProjectGoal(unconfirmed)) === '', concept);

  const confirmedDir = h.makeProject(root, 'strip-confirmed');
  write(confirmedDir, `${CRAB}/project.md`, DOC(GOAL));
  report.check('S2 a confirmed goal is stripped from the concept too (it is sent as its own part)',
    !pm.readProjectConcept(confirmedDir).includes('People keep'));

  const shiftedLeaks = [
    ['indented', DOC(`  ## Goal\nOutcome: ${SECRET}\nNow: G1 — exit: never`)],
    ['bom', `\uFEFF## Goal\nOutcome: ${SECRET}\n\n# Project\nIntro line.\n`],
  ].filter(([name, text]) => {
    const shiftedDir = h.makeProject(root, `strip-${name}`);
    write(shiftedDir, `${CRAB}/project.md`, text);
    const read = pm.readProjectConcept(shiftedDir);
    return read.includes(SECRET) || !read.includes('Intro line.');
  }).map(([name]) => name);
  report.check('S4 the concept reader leaves out an unconfirmed goal under "  ## Goal" or after a BOM',
    shiftedLeaks.length === 0, shiftedLeaks.join(', '));

  const plainDir = h.makeProject(root, 'strip-plain');
  const plain = Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\r\n');
  write(plainDir, `${CRAB}/project.md`, plain);
  // The reader as it was before D226, on the same file.
  const { keepFirst, keepHead } = require('./core/cut');
  const before = keepHead(keepFirst(plain.trim().split(/\r?\n/), 19, { label: 'more lines' }).join('\n'), 1000, { lineBoundary: true });
  report.check('S3 the concept reader gives the same result as before for a file without a goal',
    pm.readProjectConcept(plainDir) === before, pm.readProjectConcept(plainDir).slice(-80));
}

// ---- rendering ----
{
  const goal = pm.parseProjectGoal(DOC(GOAL));
  const session = pm.renderProjectGoal(goal, { purpose: 'session' });
  report.check('R1 the session block: heading, authority, outcome, Now, open conditions, derived, met and Not now, whole',
    session.startsWith('## Project Goal\n' + pm.GOAL_AUTHORITY + '\nOutcome: People keep') && /\nNow: G2 — /.test(session)
    && /Open: G3/.test(session) && /Derived: S1 <- G2/.test(session) && /Met: G1/.test(session)
    && session.includes('Not now: statistics over closed discussions') && !session.includes('chars cut]'), session);

  // Explicit caps stand for a full host context (the renderer has no cap of its own).
  const SESSION_CAP = 700;
  const WORKER_CAP = 220;
  const PROMPT_CAP = 200;
  const manyDerived = GOAL.replace('Now:', Array.from({ length: 30 }, (_, i) => `- S${i + 2} <- G3: derived goal number ${i + 2} with a sentence of its own`).join('\n') + '\nNow:');
  const big = pm.parseProjectGoal(DOC(manyDerived));
  const fullText = pm.renderProjectGoal(big);
  const full = fullText.split('\n');
  const capped = pm.renderProjectGoal(big, { purpose: 'session', maxChars: SESSION_CAP });
  const lines = capped.split('\n');
  const more = lines.find(line => /^\(\d+ more goal lines? in \.crabshell\/project\.md\)$/.test(line));
  const partial = lines.filter(line => line !== more && !full.includes(line));
  report.check('R2 too many derived goals: whole by default; with an explicit cap, whole lines only within it, then how many are left and where',
    full.filter(line => line.startsWith('Derived: ')).length === 31 && !fullText.includes('more goal line')
    && capped.length <= SESSION_CAP && more && partial.length === 0 && lines.includes('Outcome: ' + big.outcome) && /\nNow: /.test(capped),
    `full=${fullText.length} len=${capped.length} more=${more} partial=${partial.join(' | ')}`);

  const taskGoal = { kind: 'goal', target: 'G3', note: 'hands the goal over', inherited: true, from: 'D002' };
  const worker = pm.renderProjectGoal(goal, { purpose: 'worker', taskGoal });
  const snapshot = pm.goalSnapshot(goal);
  report.check('R3 the worker block: compact authority, outcome, Now and this task\'s contribution only',
    worker === ['## Project Goal', pm.GOAL_AUTHORITY_COMPACT, `Outcome: ${goal.outcome}`, snapshot.now,
      'This task: G3 — hands the goal over (inherited from D002)'].join('\n'), worker);

  const prompt = pm.renderProjectGoal(goal, { purpose: 'prompt', previous: { ...snapshot, now: 'Now: G1' } });
  report.check('R4 the prompt block names only what changed (Now here)',
    prompt === ['## Project Goal Updated', pm.GOAL_AUTHORITY_COMPACT, snapshot.now, 'Confirmed 2026-12-12 (rev 2); full goal: .crabshell/project.md'].join('\n'), prompt);

  // Long lines are sent whole by default.
  const LONG = 'long '.repeat(80).trim();
  const longGoal = pm.parseProjectGoal(DOC(GOAL.replace(/^Outcome: .*$/m, `Outcome: ${LONG} outcome`).replace(/^Now: .*$/m, `Now: G2 — exit: ${LONG} exit`)));
  const longNow = `Now: G2 — the progress board shows the goal first — exit: ${LONG} exit`;
  const longOutputs = {
    session: pm.renderProjectGoal(longGoal, { purpose: 'session' }),
    worker: pm.renderProjectGoal(longGoal, { purpose: 'worker', taskGoal }),
    prompt: pm.renderProjectGoal(longGoal, { purpose: 'prompt', previous: { ...pm.goalSnapshot(longGoal), outcome: 'old', now: 'Now: G1' } }),
  };
  const notWhole = Object.entries(longOutputs).filter(([, text]) => !text.includes(`Outcome: ${LONG} outcome`) || !text.includes(longNow) || text.includes('chars cut]'))
    .map(([name, text]) => `${name}(${text.length})`);
  report.check('R8 by default the session, worker and prompt blocks keep a 400-character Outcome and Now whole, with no cut marker',
    LONG.length >= 399 && notWhole.length === 0, notWhole.join(' | '));

  const explicit = [
    ['session', pm.renderProjectGoal(longGoal, { purpose: 'session', maxChars: SESSION_CAP }), SESSION_CAP],
    ['worker', pm.renderProjectGoal(longGoal, { purpose: 'worker', maxChars: WORKER_CAP, taskGoal }), WORKER_CAP],
    ['prompt', pm.renderProjectGoal(longGoal, { purpose: 'prompt', maxChars: PROMPT_CAP, previous: { ...pm.goalSnapshot(longGoal), outcome: 'old', now: 'Now: G1' } }), PROMPT_CAP],
  ];
  const over = explicit.filter(([, text, cap]) => !text || text.length > cap).map(([name, text, cap]) => `${name} ${text.length}/${cap}`);
  const tiny = pm.renderProjectGoal(longGoal, { purpose: 'prompt', maxChars: 30, previous: { ...pm.goalSnapshot(longGoal), now: 'Now: G1' } });
  report.check('R9 an explicit maxChars holds the whole block (frame included) within it; a prompt cap too small for any changed line gives \'\'',
    over.length === 0 && tiny === '', `${over.join(' | ')} tiny=${JSON.stringify(tiny)}`);

  const promptFor = changed => pm.renderProjectGoal(goal, { purpose: 'prompt', previous: { ...snapshot, ...changed } });
  const notNowOnly = promptFor({ notNow: 'something else' });
  const doneWhenOnly = promptFor({ doneWhenHash: 'old' });
  const derivedOnly = promptFor({ derivedHash: 'old' });
  report.check('R10 a prompt names a lone Not now, Done when or Derived change and nothing else',
    notNowOnly.includes('\nNot now: statistics over closed discussions') && !notNowOnly.includes('Done when') && !notNowOnly.includes('Derived')
    && !notNowOnly.includes('Outcome:') && !notNowOnly.includes('\nNow:')
    && doneWhenOnly.includes('\nChanged: Done when.\n') && !doneWhenOnly.includes('Derived') && !doneWhenOnly.includes('Not now')
    && derivedOnly.includes('\nChanged: Derived.\n') && !derivedOnly.includes('Done when') && !derivedOnly.includes('Not now'),
    [notNowOnly, doneWhenOnly, derivedOnly].join('\n---\n'));

  const board = pm.renderProjectGoal(goal, { purpose: 'board', lang: 'ko' });
  report.check('R5 the board header has the visible Korean words in order and no authority line',
    /^## 프로젝트 목표\n\n목표: .+\n현재 초점: G2 — .+\n종료 조건: .+\n남은 조건: G2 .+ · G3 .+\n파생 목표: S1 .+$/.test(board) && !board.includes(pm.GOAL_AUTHORITY), board);
  const boardEn = pm.renderProjectGoal(goal, { purpose: 'board', lang: 'en' });
  report.check('R6 the English board header uses Outcome / Now / Exit / Remaining / Derived',
    /^## Project Goal\n\nOutcome: .+\nNow: .+\nExit: .+\nRemaining: .+\nDerived: .+$/.test(boardEn), boardEn);

  report.check('R7 nothing renders for an unconfirmed or missing goal',
    pm.renderProjectGoal(null) === '' && pm.renderProjectGoal(pm.parseProjectGoal(DOC(GOAL.replace(/^Confirmed:.*$/m, '')))) === '');
}

// ---- document Goal: lines ----
{
  const dir = h.makeProject(root, 'docs');
  write(dir, `${CRAB}/discussion/D010-explicit.md`, '---\ntype: discussion\nid: D010\ngoal: G2 — puts the goal on the board\n---\n\n# D010\n');
  write(dir, `${CRAB}/discussion/D011-body.md`, '# D011\n\n## Intent\n**Goal:** S1 — board wording\n');
  write(dir, `${CRAB}/discussion/D012-none.md`, '# D012\n\n```\nGoal: G9 — inside a code block\n```\n');
  write(dir, `${CRAB}/discussion/D013-template.md`, '# D013\n\nGoal: G# | independent\n');
  write(dir, `${CRAB}/ticket/D010_T001-own.md`, '# D010_T001\n\n## Intent\nGoal: independent — tooling cleanup\n');
  write(dir, `${CRAB}/ticket/D010_T002-inherit.md`, '# D010_T002\n\n## Intent\nNo goal line here.\n');
  write(dir, `${CRAB}/ticket/D010_T003-empty.md`, '---\ngoal:\n---\n# D010_T003\n');
  write(dir, `${CRAB}/ticket/D099_T001-orphan.md`, '# D099_T001\n');
  write(dir, `${CRAB}/ticket/D012_T001-parent-none.md`, '# D012_T001\n');
  write(dir, `${CRAB}/ticket/P005_T001-plan.md`, '# P005_T001\n');
  write(dir, `${CRAB}/plan/P005-plan.md`, '# P005\n\nGoal: G1\n');
  write(dir, `${CRAB}/hotfix/H004-fix.md`, '# H004\n\n## Problem\n**Goal:** G2\n');
  write(dir, `${CRAB}/investigation/I007-look.md`, '# I007\n\n## Topic\n**Goal:** informs G3 — whether workers read it\n');
  const read = id => pm.readDocGoal(dir, id);
  const pick = r => `${r.kind}:${r.target}:${r.inherited ? 'inh' : 'own'}:${r.from}`;
  const expect = {
    D010: 'goal:G2:own:D010', D011: 'derived:S1:own:D011', D012: 'unset::own:D012', D013: 'unset::own:D013',
    D010_T001: 'independent::own:D010_T001', D010_T002: 'goal:G2:inh:D010', D010_T003: 'goal:G2:inh:D010',
    D099_T001: 'unset::own:D099_T001', D012_T001: 'unset::own:D012_T001', P005_T001: 'unset::own:P005_T001',
    H004: 'goal:G2:own:H004', I007: 'informs:G3:own:I007', D404: 'unset::own:', D010_T999: 'unset::own:', 'note:abc': 'unset::own:', 'src/app.js': 'unset::own:',
  };
  const wrong = Object.entries(expect).filter(([id, want]) => pick(read(id)) !== want).map(([id, want]) => `${id}=${pick(read(id))} (want ${want})`);
  report.check('G1 document Goal: lines — own value first, a D ticket inherits only when empty, P parents and missing parents stay unset, nothing is guessed as independent',
    wrong.length === 0, wrong.join(' | '));
  report.check('G2 notes and wording: independent keeps its reason; a path reads the same as an id',
    read('D010_T001').note === 'tooling cleanup' && read('I007').note === 'whether workers read it'
    && pick(pm.readDocGoal(dir, path.join(dir, CRAB, 'hotfix', 'H004-fix.md'))) === 'goal:G2:own:H004'
    && pm.formatDocGoal(read('D010_T002')) === 'G2 — puts the goal on the board (inherited from D010)'
    && pm.formatDocGoal(read('D010_T002'), 'ko') === 'G2 — puts the goal on the board (D010에서 이어받음)');
}

// ---- onboarding ----
{
  const make = (name, project, withIndex) => {
    const dir = h.makeProject(root, name);
    if (project !== null) write(dir, `${CRAB}/project.md`, project);
    if (withIndex) write(dir, `${CRAB}/discussion/INDEX.md`, '| ID | Title | Status | Created | Related |\n|---|---|---|---|---|\n| [[D001-a|D001]] | a | open | 2026-12-01 | |\n');
    return dir;
  };
  const results = {
    noIndex: pm.needsGoalOnboarding(make('ob-none', '# P\n', false)),
    discussions: pm.needsGoalOnboarding(make('ob-docs', '# P\n', true)),
    noProjectFile: pm.needsGoalOnboarding(make('ob-nofile', null, true)),
    unconfirmed: pm.needsGoalOnboarding(make('ob-unconfirmed', '## Goal\nOutcome: x\n', true)),
    confirmed: pm.needsGoalOnboarding(make('ob-confirmed', DOC(GOAL), true)),
    declined: pm.needsGoalOnboarding(make('ob-declined', '# P\nGoal: none — declined 2026-12-02\n', true)),
  };
  report.check('O1 onboarding only for a project with discussions and neither a confirmed goal nor a refusal',
    !results.noIndex && results.discussions && results.noProjectFile && results.unconfirmed && !results.confirmed && !results.declined, JSON.stringify(results));
}

// ---- shared fingerprint and the compaction bound ----
{
  const progressContext = require('./core/progress-context');
  const found = { selected: { id: 'D010', title: 't' }, progress: { complete: true }, candidates: [] };
  const base = progressContext.fingerprint(found);
  report.check('F1 the fingerprint is unchanged without a contribution or with unset, and changes with one',
    base === progressContext.fingerprint(found, {}) && base === progressContext.fingerprint(found, { taskGoal: { kind: 'unset' } })
    && base !== progressContext.fingerprint(found, { taskGoal: { kind: 'goal', target: 'G2' } })
    && progressContext.fingerprint(found, { taskGoal: { kind: 'goal', target: 'G2' } }) !== progressContext.fingerprint(found, { taskGoal: { kind: 'goal', target: 'G3' } }));

  const { boundContext } = require('./core/compaction-context');
  const marker = '\n\n[... compaction context bounded ...]\n\n';
  const text = 'x'.repeat(20000);
  const sizes = [marker.length + 1, marker.length + 2, marker.length + 3, 100, 9000].map(max => [max, boundContext(text, max).length]);
  report.check('B1 the compaction bound never returns more than asked, including when no half fits (slice(-0))',
    sizes.every(([max, len]) => len <= max), JSON.stringify(sizes));
}

report.finish();
