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

  // D227_T002: 4-space or tab indented lines inside ## Goal are indented code blocks and never confirm or decline.
  const indentedConfirm = `  ## Goal\nOutcome: ${SECRET}\n\n    Confirmed: user, 2026-12-13\n\n## Constraints\n- keep\n`;
  const tabConfirm = `## Goal\nOutcome: ${SECRET}\n\tConfirmed: user, 2026-12-13\n`;
  const indentedDecline = `# Project\n\n    Goal: none — declined 2026-12-13\n`;
  const pIndented = pm.parseProjectGoal(indentedConfirm);
  const pTab = pm.parseProjectGoal(tabConfirm);
  report.check('P12 4-space or tab indented Confirmed/declined lines are code examples, never confirming a draft or declining',
    pIndented && !pIndented.confirmed && pIndented.reason === 'unconfirmed'
    && pTab && !pTab.confirmed && pTab.reason === 'unconfirmed'
    && pm.parseProjectGoal(indentedDecline) === null,
    JSON.stringify({ pIndented, pTab, declined: pm.parseProjectGoal(indentedDecline) }));

  // D227_T002 H6: CommonMark 0–3 spaces + tab indented code blocks (4-space tab stop).
  const mixedTabConfirms = [' \t', '  \t', '   \t'].map(prefix => {
    const parsed = pm.parseProjectGoal(`## Goal\nOutcome: ${SECRET}\n${prefix}Confirmed: user, 2026-12-13\n`);
    return { prefix, ok: Boolean(parsed && parsed.present && !parsed.confirmed && parsed.reason === 'unconfirmed') };
  });
  const mixedTabDecline = pm.parseProjectGoal('# Project\n\n  \tGoal: none — declined 2026-12-13\n');
  const mixedTabHeading = `# Project\n\n \t## Goal\nOutcome: ${SECRET}\nConfirmed: user, 2026-12-13\n`;
  report.check('P13 CommonMark 1-3 spaces + tab indented Confirmed/declined/heading lines are code blocks',
    mixedTabConfirms.every(c => c.ok)
    && mixedTabDecline === null
    && pm.parseProjectGoal(mixedTabHeading) === null
    && pm.stripGoalSection(mixedTabHeading) === mixedTabHeading,
    JSON.stringify({ mixedTabConfirms, mixedTabDecline, headingParsed: pm.parseProjectGoal(mixedTabHeading) }));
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

  // D227_T002: legacy 3-field goal-sent snapshot never falsely claims Done when / Derived changed,
  // and handles both Not now changes and Not now removal accurately.
  const legacyPrev = { goalHash: 'oldhash', outcome: goal.outcome, now: snapshot.now };
  const legacyNotNowChanged = pm.renderProjectGoal(goal, { purpose: 'prompt', previous: legacyPrev });
  const goalWithoutNotNow = pm.parseProjectGoal(DOC(GOAL.replace(/^Not now:.*$/m, '')));
  const legacyNotNowRemoved = pm.renderProjectGoal(goalWithoutNotNow, { purpose: 'prompt', previous: legacyPrev });
  report.check('R11 legacy 3-field snapshot reports Not now without false Done when/Derived and reports fallback on removal',
    legacyNotNowChanged.includes('\nNot now: statistics over closed discussions')
    && !legacyNotNowChanged.includes('Done when') && !legacyNotNowChanged.includes('Derived')
    && legacyNotNowRemoved.includes('Changed: project goal updated')
    && !legacyNotNowRemoved.includes('Done when') && !legacyNotNowRemoved.includes('Derived'),
    [legacyNotNowChanged, legacyNotNowRemoved].join('\n---\n'));

  // D227_T002: partial goalSnapshot marks omitted/truncated fields so they are never recorded as delivered.
  const hugeNotNow = pm.parseProjectGoal(DOC(GOAL.replace(/^Not now:.*$/m, `Not now: ${'z'.repeat(15000)}`)));
  const cappedHuge = pm.renderProjectGoal(hugeNotNow, { purpose: 'session', maxChars: 1200 });
  const partialSnap = pm.goalSnapshot(hugeNotNow, cappedHuge);
  report.check('R12 goalSnapshot marks a truncated/omitted 15,000-char Not now as partial with omitted field list in goalHash',
    cappedHuge.length <= 1200 && cappedHuge.includes('Not now: z') && cappedHuge.includes('chars cut]')
    && partialSnap && partialSnap.partial === true && partialSnap.notNow === null
    && partialSnap.goalHash === `partial:notNow:${hugeNotNow.hash}`,
    JSON.stringify({ len: cappedHuge.length, snap: partialSnap }));

  // D227_T002 M3: fitGoalLines never drops "(N more goal line...)" when non-group cut lines fill cap,
  // and re-cutting from rawLine never emits a duplicate "[… N chars cut]" marker.
  const hugeOutcomeGoal = pm.parseProjectGoal(`## Goal\nOutcome: ${'o'.repeat(8650)}\nNot now: ${'n'.repeat(15000)}\nConfirmed: user, 2026-12-13\n`);
  const fit8800 = pm.renderProjectGoal(hugeOutcomeGoal, { purpose: 'session', maxChars: 8800 });
  const hugeOutcomeWithNow = pm.parseProjectGoal(`## Goal\nOutcome: ${'o'.repeat(8650)}\nDone when:\n- G1: ship\nNow: G1 — exit: ${'e'.repeat(150)}\nNot now: ${'n'.repeat(15000)}\nConfirmed: user, 2026-12-13\n`);
  const fit9000 = pm.renderProjectGoal(hugeOutcomeWithNow, { purpose: 'session', maxChars: 9000 });
  const hugeOutcome9000Only = pm.parseProjectGoal(`## Goal\nOutcome: ${'o'.repeat(8820)}\nNot now: ${'n'.repeat(15000)}\nConfirmed: user, 2026-12-13\n`);
  const fit9000Outcome = pm.renderProjectGoal(hugeOutcome9000Only, { purpose: 'session', maxChars: 9000 });
  const cutCount = s => (s.match(/chars cut\]/g) || []).length;
  const outcomeLineOf = s => s.split('\n').find(l => l.startsWith('Outcome: ')) || '';
  report.check('R13 fitGoalLines shrinks non-group cut lines cleanly (single cut marker) to preserve "(1 more goal line...)" at cap 8800 and 9000',
    fit8800.length <= 8800 && cutCount(outcomeLineOf(fit8800)) === 1 && cutCount(fit8800) === 1
    && fit8800.includes('(1 more goal line in .crabshell/project.md)')
    && fit9000.length <= 9000 && cutCount(fit9000) === 1
    && fit9000.includes('(1 more goal line in .crabshell/project.md)')
    && fit9000Outcome.length <= 9000 && cutCount(outcomeLineOf(fit9000Outcome)) === 1 && cutCount(fit9000Outcome) === 1
    && fit9000Outcome.includes('(1 more goal line in .crabshell/project.md)'),
    JSON.stringify({
      l8800: fit8800.length, c8800: cutCount(fit8800), m8800: fit8800.includes('1 more goal line'),
      l9000: fit9000.length, c9000: cutCount(fit9000), m9000: fit9000.includes('1 more goal line'),
      l9000o: fit9000Outcome.length, c9000o: cutCount(fit9000Outcome), m9000o: fit9000Outcome.includes('1 more goal line'),
    }));

  // D227_T002 M4: distinct partial hashes, noteGoalSent persists tighter partial snapshots, prompt recovers all omitted fields.
  const turnState = require('./core/turn-state');
  const m4Dir = h.makeProject(root, 'partial-snap');
  const m4Goal = pm.parseProjectGoal([
    '## Goal',
    'Outcome: Keep full goals across compaction.',
    'Done when:',
    '- G1: first condition',
    '- G2: second condition',
    'Derived:',
    '- S1 <- G2: derived check',
    'Now: G1 — exit: verified (since 2026-12-10)',
    `Not now: ${'z'.repeat(15000)}`,
    'Confirmed: user, 2026-12-13',
  ].join('\n'));
  const m4RenderNotNowOnly = pm.renderProjectGoal(m4Goal, { purpose: 'session', maxChars: 600 });
  const m4Snap1 = pm.goalSnapshot(m4Goal, m4RenderNotNowOnly);
  const m4RenderTighter = pm.renderProjectGoal(m4Goal, { purpose: 'session', maxChars: 340 });
  const m4Snap2 = pm.goalSnapshot(m4Goal, m4RenderTighter);
  const m4NoDerived = pm.parseProjectGoal([
    '## Goal',
    'Outcome: Keep full goals across compaction.',
    'Done when:',
    '- G1: first condition',
    '- G2: second condition',
    'Now: G1 — exit: verified (since 2026-12-10)',
    `Not now: ${'z'.repeat(15000)}`,
    'Confirmed: user, 2026-12-13',
  ].join('\n'));
  const m4SnapNoDerived = pm.goalSnapshot(m4NoDerived, pm.renderProjectGoal(m4NoDerived, { purpose: 'session', maxChars: 340 }));
  const m4Session = 'partial-snap-session';
  const w1 = turnState.noteGoalSent(m4Dir, m4Session, m4Snap1);
  const w1Dup = turnState.noteGoalSent(m4Dir, m4Session, m4Snap1);
  const w2 = turnState.noteGoalSent(m4Dir, m4Session, m4Snap2);
  const storedM4 = turnState.readGoalSent(m4Dir, m4Session);
  const sameHashDiffOmitted = turnState.noteGoalSent(m4Dir, m4Session, { ...m4Snap2, outcome: null, omitted: ['outcome', ...m4Snap2.omitted] });
  const m4Recovered = pm.renderProjectGoal(m4Goal, { purpose: 'prompt', previous: m4Snap2 });
  report.check('R14 distinct partial goalHash values update via noteGoalSent and promptCandidates recovers all omitted fields',
    m4Snap1.goalHash === `partial:notNow:${m4Goal.hash}`
    && m4SnapNoDerived.goalHash === `partial:notNow,doneWhen:${m4NoDerived.hash}`
    && m4Snap2.goalHash === `partial:notNow,doneWhen,derived:${m4Goal.hash}`
    && w1 === true && w1Dup === false && w2 === true && sameHashDiffOmitted === true
    && storedM4 && storedM4.goalHash === m4Snap2.goalHash
    && m4Recovered.includes('Done when:') && m4Recovered.includes('G2: second condition')
    && m4Recovered.includes('Derived:') && m4Recovered.includes('S1 <- G2: derived check')
    && m4Recovered.includes(`Not now: ${'z'.repeat(15000)}`),
    JSON.stringify({ h1: m4Snap1.goalHash, hNoDer: m4SnapNoDerived.goalHash, h2: m4Snap2.goalHash, w1, w1Dup, w2, sameHashDiffOmitted, storedHash: storedM4 && storedM4.goalHash }));

  // D227_T002 L2: removed Done when / Derived items are named explicitly; in-place edits are not flagged as removed.
  const withoutG3 = pm.parseProjectGoal(DOC(GOAL.replace(/^- G3:.*\n/m, '')));
  const withoutS1 = pm.parseProjectGoal(DOC(GOAL.replace(/^- S1 .*\n/m, '')));
  const editedG1 = pm.parseProjectGoal(DOC(GOAL.replace(/^- G1:.*$/m, '- G1: updated wording [met 2026-12-01, D200]')));
  const editedS1 = pm.parseProjectGoal(DOC(GOAL.replace(/^- S1 .*$/m, '- S1 <- G2: updated derived wording')));
  const pRemovedG3 = pm.renderProjectGoal(withoutG3, { purpose: 'prompt', previous: snapshot });
  const pRemovedS1 = pm.renderProjectGoal(withoutS1, { purpose: 'prompt', previous: snapshot });
  const pEditedG1 = pm.renderProjectGoal(editedG1, { purpose: 'prompt', previous: snapshot });
  const pEditedS1 = pm.renderProjectGoal(editedS1, { purpose: 'prompt', previous: snapshot });
  report.check('R15 promptCandidates names removed Done when/Derived items and never flags in-place edits as removed',
    pRemovedG3.includes('Done when removed: G3: a worker gets the goal with its task')
    && !pRemovedG3.includes('\nDone when:') && !pRemovedG3.includes('Changed: Done when.')
    && pRemovedS1.includes('Derived removed: S1 <- G2: board wording reads plainly')
    && !pRemovedS1.includes('\nDerived:') && !pRemovedS1.includes('Changed: Derived.')
    && pEditedG1.includes('Done when: G1: updated wording') && !pEditedG1.includes('Done when removed:')
    && pEditedS1.includes('Derived: S1 <- G2: updated derived wording') && !pEditedS1.includes('Derived removed:'),
    [pRemovedG3, pRemovedS1, pEditedG1, pEditedS1].join('\n---\n'));

  // D228_T002 M4: sameGoalSnapshot upgrades older 6-field snapshots lacking doneWhenLines/derivedLines
  // and updates partial snapshots when the rendered subset changes, while keeping zero writes on repeats.
  {
    const { writeSessionState } = require('./core/session-state');
    const dirM4Upgrade = h.makeProject(root, 'm4-upgrade');
    const sessionUpgrade = 'legacy-6field-session';
    const old6Field = {
      goalHash: snapshot.goalHash,
      outcome: snapshot.outcome,
      now: snapshot.now,
      doneWhenHash: snapshot.doneWhenHash,
      derivedHash: snapshot.derivedHash,
      notNow: snapshot.notNow,
    };
    writeSessionState(dirM4Upgrade, sessionUpgrade, turnState.GOAL_STATE, old6Field);
    const upgraded = turnState.noteGoalSent(dirM4Upgrade, sessionUpgrade, snapshot);
    const afterUpgrade = turnState.readGoalSent(dirM4Upgrade, sessionUpgrade);
    const repeatFull = turnState.noteGoalSent(dirM4Upgrade, sessionUpgrade, snapshot);
    const partialA = { ...snapshot, partial: true, omitted: ['doneWhen'], goalHash: `partial:doneWhen:${goal.hash}`, doneWhenHash: '', doneWhenLines: ['G1: a'] };
    const partialB = { ...partialA, doneWhenLines: ['G1: a', 'G2: b'] };
    const wrotePartialA = turnState.noteGoalSent(dirM4Upgrade, sessionUpgrade, partialA);
    const repeatPartialA = turnState.noteGoalSent(dirM4Upgrade, sessionUpgrade, partialA);
    const wrotePartialB = turnState.noteGoalSent(dirM4Upgrade, sessionUpgrade, partialB);
    const afterPartialB = turnState.readGoalSent(dirM4Upgrade, sessionUpgrade);
    report.check('R16 sameGoalSnapshot upgrades 6-field snapshots missing doneWhenLines/derivedLines, updates changed partial line subsets, and skips identical repeats',
      upgraded === true && repeatFull === false
      && Array.isArray(afterUpgrade && afterUpgrade.doneWhenLines) && afterUpgrade.doneWhenLines.length === snapshot.doneWhenLines.length
      && Array.isArray(afterUpgrade && afterUpgrade.derivedLines) && afterUpgrade.derivedLines.length === snapshot.derivedLines.length
      && wrotePartialA === true && repeatPartialA === false && wrotePartialB === true
      && JSON.stringify(afterPartialB && afterPartialB.doneWhenLines) === JSON.stringify(partialB.doneWhenLines),
      JSON.stringify({ upgraded, repeatFull, afterUpgrade, wrotePartialA, repeatPartialA, wrotePartialB, afterPartialB }));
  }

  // D228_T002 L2: goalSnapshot preserves actually-rendered doneWhenLines / derivedLines on partial delivery
  // so removing a previously-visible item emits "* removed:" while still recovering omitted items.
  {
    const l2GoalText = [
      '## Goal',
      'Outcome: Ship cross-host goal tracking.',
      'Done when:',
      '- G1: first visible via Now',
      '- G2: second visible open item',
      `- G3: third omitted open item ${'x'.repeat(200)}`,
      'Derived:',
      '- S1 <- G1: first visible derived item',
      `- S2 <- G3: second omitted derived item ${'y'.repeat(200)}`,
      'Now: G1 — exit: verified (since 2026-12-10)',
      'Confirmed: user, 2026-12-13',
    ].join('\n');
    const l2Goal = pm.parseProjectGoal(DOC(l2GoalText));
    // Pick a cap where Outcome + Now(G1) + Open(G2) + Derived(S1) fit whole, while G3 and S2 are omitted.
    const l2Full = pm.renderProjectGoal(l2Goal, { purpose: 'session' });
    const l2KeptLines = l2Full.split('\n').filter(l => !l.includes('G3') && !l.includes('S2'));
    const l2Cap = l2KeptLines.join('\n').length + 60;
    const l2Rendered = pm.renderProjectGoal(l2Goal, { purpose: 'session', maxChars: l2Cap });
    const l2Snap = pm.goalSnapshot(l2Goal, l2Rendered);

    // Delete previously-visible G1 (with Now cleared) and S1; G2 stays visible, G3 & S2 were omitted.
    const l2EditedText = [
      '## Goal',
      'Outcome: Ship cross-host goal tracking.',
      'Done when:',
      '- G2: second visible open item',
      `- G3: third omitted open item ${'x'.repeat(200)}`,
      'Derived:',
      `- S2 <- G3: second omitted derived item ${'y'.repeat(200)}`,
      'Confirmed: user, 2026-12-13',
    ].join('\n');
    const l2Edited = pm.parseProjectGoal(DOC(l2EditedText));
    const l2Prompt = pm.renderProjectGoal(l2Edited, { purpose: 'prompt', previous: l2Snap });

    // Also verify Met: rendered vs omitted in partial doneWhenLines.
    const l2MetGoal = pm.parseProjectGoal(DOC([
      '## Goal',
      'Outcome: Met tracking check.',
      'Done when:',
      '- G1: already met condition [met 2026-12-01, D200]',
      '- G2: visible open item',
      `- G3: omitted open item ${'z'.repeat(240)}`,
      'Confirmed: user, 2026-12-13',
    ].join('\n')));
    const l2MetWithMetLine = [
      '## Project Goal', pm.GOAL_AUTHORITY, 'Outcome: Met tracking check.',
      'Open: G2 — visible open item', 'Met: G1',
    ].join('\n');
    const l2MetWithoutMetLine = [
      '## Project Goal', pm.GOAL_AUTHORITY, 'Outcome: Met tracking check.',
      'Open: G2 — visible open item',
    ].join('\n');
    const snapMetPresent = pm.goalSnapshot(l2MetGoal, l2MetWithMetLine);
    const snapMetMissing = pm.goalSnapshot(l2MetGoal, l2MetWithoutMetLine);

    report.check('R17 goalSnapshot preserves actually-rendered doneWhenLines/derivedLines on partial delivery, enabling removed detail + omitted recovery',
      l2Rendered.includes('Now: G1 — first visible via Now') && l2Rendered.includes('Open: G2 — second visible open item')
      && !l2Rendered.includes('Open: G3 —') && l2Rendered.includes('Derived: S1 <- G1 — first visible derived item')
      && !l2Rendered.includes('Derived: S2 <- G3 —')
      && l2Snap && l2Snap.partial === true && l2Snap.doneWhenHash === '' && l2Snap.derivedHash === ''
      && JSON.stringify(l2Snap.doneWhenLines) === JSON.stringify(['G1: first visible via Now', 'G2: second visible open item'])
      && JSON.stringify(l2Snap.derivedLines) === JSON.stringify(['S1 <- G1: first visible derived item'])
      && l2Prompt.includes('Done when removed: G1: first visible via Now')
      && l2Prompt.includes(`Done when: G3: third omitted open item ${'x'.repeat(200)}`)
      && !l2Prompt.includes('G2: second visible open item')
      && l2Prompt.includes('Derived removed: S1 <- G1: first visible derived item')
      && l2Prompt.includes(`Derived: S2 <- G3: second omitted derived item ${'y'.repeat(200)}`)
      && JSON.stringify(snapMetPresent.doneWhenLines) === JSON.stringify(['G1: already met condition [met 2026-12-01, D200]', 'G2: visible open item'])
      && JSON.stringify(snapMetMissing.doneWhenLines) === JSON.stringify(['G2: visible open item']),
      JSON.stringify({ l2Snap, l2Prompt, snapMetPresent: snapMetPresent && snapMetPresent.doneWhenLines, snapMetMissing: snapMetMissing && snapMetMissing.doneWhenLines }));
  }

  // D228_T002 L2 (Verify fix): when Now: is omitted or cut under a tight cap and no other open
  // condition is missing, goalSnapshot marks doneWhen omitted with empty hash/lines, so removing
  // Now: while keeping G1 recovers G1 and deleting both never emits "Done when removed: G1".
  {
    const g1OnlyGoal = pm.parseProjectGoal(DOC([
      '## Goal',
      'Outcome: Ship clean snapshots cleanly across hosts.',
      'Done when:',
      '- G1: unseen condition',
      'Now: G1 — exit: done',
      'Confirmed: user, 2026-12-13',
    ].join('\n')));
    const outcomeOnly = ['## Project Goal', pm.GOAL_AUTHORITY, `Outcome: ${g1OnlyGoal.outcome}`].join('\n');
    const omittedRender = pm.renderProjectGoal(g1OnlyGoal, { purpose: 'session', maxChars: outcomeOnly.length + 10 });
    const omittedSnap = pm.goalSnapshot(g1OnlyGoal, omittedRender);

    const g1LongNowGoal = pm.parseProjectGoal(DOC([
      '## Goal',
      'Outcome: Ship clean snapshots cleanly across hosts.',
      'Done when:',
      '- G1: unseen condition',
      `Now: G1 — exit: ${'e'.repeat(120)}`,
      'Confirmed: user, 2026-12-13',
    ].join('\n')));
    const cutRender = pm.renderProjectGoal(g1LongNowGoal, { purpose: 'session', maxChars: outcomeOnly.length + 60 });
    const cutSnap = pm.goalSnapshot(g1LongNowGoal, cutRender);

    const noNowKeepG1 = pm.parseProjectGoal(DOC([
      '## Goal',
      'Outcome: Ship clean snapshots cleanly across hosts.',
      'Done when:',
      '- G1: unseen condition',
      'Confirmed: user, 2026-12-13',
    ].join('\n')));
    const deletedBoth = pm.parseProjectGoal(DOC([
      '## Goal',
      'Outcome: Ship clean snapshots cleanly across hosts.',
      'Confirmed: user, 2026-12-13',
    ].join('\n')));

    const promptKeepG1FromOmitted = pm.renderProjectGoal(noNowKeepG1, { purpose: 'prompt', previous: omittedSnap });
    const promptDelBothFromOmitted = pm.renderProjectGoal(deletedBoth, { purpose: 'prompt', previous: omittedSnap });
    const promptKeepG1FromCut = pm.renderProjectGoal(noNowKeepG1, { purpose: 'prompt', previous: cutSnap });
    const promptDelBothFromCut = pm.renderProjectGoal(deletedBoth, { purpose: 'prompt', previous: cutSnap });

    report.check('R18 goalSnapshot marks doneWhen omitted (empty hash & lines) when Now: is omitted or cut, recovering G1 on Now removal and never emitting false Done when removed',
      !omittedRender.includes('Now:')
      && omittedSnap && omittedSnap.now === null && omittedSnap.partial === true
      && Array.isArray(omittedSnap.omitted) && omittedSnap.omitted.includes('now') && omittedSnap.omitted.includes('doneWhen')
      && omittedSnap.doneWhenHash === '' && JSON.stringify(omittedSnap.doneWhenLines) === '[]'
      && cutRender.includes('Now:') && cutRender.includes('chars cut]')
      && cutSnap && cutSnap.now === null && cutSnap.partial === true
      && Array.isArray(cutSnap.omitted) && cutSnap.omitted.includes('now') && cutSnap.omitted.includes('doneWhen')
      && cutSnap.doneWhenHash === '' && JSON.stringify(cutSnap.doneWhenLines) === '[]'
      && promptKeepG1FromOmitted.includes('Done when: G1: unseen condition')
      && !promptKeepG1FromOmitted.includes('Changed: wording or confirmation only.')
      && !promptDelBothFromOmitted.includes('Done when removed: G1')
      && promptKeepG1FromCut.includes('Done when: G1: unseen condition')
      && !promptKeepG1FromCut.includes('Changed: wording or confirmation only.')
      && !promptDelBothFromCut.includes('Done when removed: G1'),
      JSON.stringify({
        omittedRender, omittedSnap, cutRender, cutSnap,
        promptKeepG1FromOmitted, promptDelBothFromOmitted, promptKeepG1FromCut, promptDelBothFromCut,
      }));
  }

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

  // D227_T002 H6: parseDocGoal ignores CommonMark indented code blocks (4+ spaces or 0–3 spaces + tab).
  const indentedDocCases = ['    Goal: G9 — 4 spaces', '\tGoal: G9 — tab', ' \tGoal: G9 — 1sp+tab', '  \tGoal: G9 — 2sp+tab', '   \tGoal: G9 — 3sp+tab'];
  const docCodeLeaks = indentedDocCases.filter(line => pm.parseDocGoal(`# D014\n\n${line}\n`).explicit);
  const twoSpaceDoc = pm.parseDocGoal('# D015\n\n  Goal: G2 — indented two spaces\n');
  report.check('G3 parseDocGoal skips indented code block Goal: lines (4 spaces or 0-3 spaces + tab) while allowing <=3 spaces',
    docCodeLeaks.length === 0 && twoSpaceDoc.explicit && twoSpaceDoc.kind === 'goal' && twoSpaceDoc.target === 'G2',
    JSON.stringify({ docCodeLeaks, twoSpaceDoc }));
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

  // D227_T002 M2: exact 9,500-char buildMemoryContext preserves full Not now with zero truncation on startup and compact.
  const { buildMemoryContext } = require('./core/memory-context');
  const { SESSION_START_MAX_CHARS } = require('./core/memory-budgets');
  const exactResults = [];
  for (const source of ['startup', 'compact']) {
    const exactDir = h.makeProject(root, `exact-9500-${source}`);
    const mkGoalOnly = val => `## Goal\nOutcome: Exact budget fit.\nNot now: ${val}\nConfirmed: user, 2026-12-13\n`;
    write(exactDir, `${CRAB}/project.md`, mkGoalOnly('x'));
    const baseOut = buildMemoryContext(exactDir, { source });
    const exactVal = 'x'.repeat(1 + (SESSION_START_MAX_CHARS - baseOut.length));
    write(exactDir, `${CRAB}/project.md`, mkGoalOnly(exactVal));
    const exactOut = buildMemoryContext(exactDir, { source });
    // Also verify when an overview line exists and gets left out: leftOutLine yields before trimming goal.
    write(exactDir, `${CRAB}/project.md`, `# Project\nShort intro.\n\n${mkGoalOnly(exactVal)}`);
    const exactWithLeftOut = buildMemoryContext(exactDir, { source });
    exactResults.push({
      source,
      ok: exactOut.length === SESSION_START_MAX_CHARS && exactOut.includes(`Not now: ${exactVal}`) && !exactOut.includes('chars cut]')
        && exactWithLeftOut.length === SESSION_START_MAX_CHARS && exactWithLeftOut.includes(`Not now: ${exactVal}`) && !exactWithLeftOut.includes('chars cut]'),
      len: exactOut.length,
      lenWithLeftOut: exactWithLeftOut.length,
    });
  }
  report.check('B2 exact 9,500-char buildMemoryContext (startup and compact) keeps full Not now with zero truncation and length === 9500',
    exactResults.every(r => r.ok), JSON.stringify(exactResults));

  // D228_T002 N6: buildMemoryContext enforces output.length <= budget even for oversized fixed notices
  // (single-line, multi-line, and multi-notice drop+trim), while leaving normal short notices untouched.
  {
    const n6Dir = h.makeProject(root, 'n6-notices');
    write(n6Dir, `${CRAB}/project.md`, DOC(GOAL));
    const singleLineNotice = 'N'.repeat(9000);
    const outSingle = buildMemoryContext(n6Dir, { source: 'startup', notices: [singleLineNotice] });
    const multiLineNotice = Array.from({ length: 300 }, (_, i) => `Notice line ${String(i).padStart(3, '0')}: fixed session notice detail text.`).join('\n');
    const outMulti = buildMemoryContext(n6Dir, { source: 'startup', notices: [multiLineNotice] });
    // Two notices: long first + short tail that cannot fit under a tight budget -> tail dropped, first trimmed.
    const outDropAndTrim = buildMemoryContext(n6Dir, {
      source: 'startup',
      maxChars: 2000,
      notices: ['A'.repeat(1600), 'TAIL-SHORT-NOTICE-25CHARS'],
    });
    // Normal short 57-char notice on exact 9,500-char M2 boundary remains completely untouched.
    const exactNoticeDir = h.makeProject(root, 'n6-exact-short-notice');
    const short57 = 'Notice: runner copy is active for this session (57 chars)';
    const mkGoalOnly = val => `## Goal\nOutcome: Exact budget fit.\nNot now: ${val}\nConfirmed: user, 2026-12-13\n`;
    write(exactNoticeDir, `${CRAB}/project.md`, mkGoalOnly('x'));
    const baseWithShort = buildMemoryContext(exactNoticeDir, { source: 'startup', notices: [short57] });
    const exactValShort = 'x'.repeat(1 + (SESSION_START_MAX_CHARS - baseWithShort.length));
    write(exactNoticeDir, `${CRAB}/project.md`, mkGoalOnly(exactValShort));
    const exactOutShort = buildMemoryContext(exactNoticeDir, { source: 'startup', notices: [short57] });

    report.check('B3 buildMemoryContext enforces output <= budget for 9,000-char single-line/multi-line/multi notices while leaving a 57-char exact-9500 notice untouched',
      short57.length === 57
      && outSingle.length <= SESSION_START_MAX_CHARS && outSingle.includes('chars cut]') && outSingle.includes('NNNN')
      && multiLineNotice.length > 9000 && outMulti.length <= SESSION_START_MAX_CHARS && outMulti.includes('chars cut]') && outMulti.includes('Notice line 000:')
      && outDropAndTrim.length <= 2000 && outDropAndTrim.includes('chars cut]') && !outDropAndTrim.includes('TAIL-SHORT-NOTICE-25CHARS')
      && exactOutShort.length === SESSION_START_MAX_CHARS && exactOutShort.includes(short57)
      && exactOutShort.includes(`Not now: ${exactValShort}`) && !exactOutShort.includes('chars cut]'),
      JSON.stringify({
        singleLen: outSingle.length,
        multiLen: outMulti.length,
        dropTrimLen: outDropAndTrim.length,
        exactShortLen: exactOutShort.length,
        short57Len: short57.length,
      }));
  }
}

report.finish();
