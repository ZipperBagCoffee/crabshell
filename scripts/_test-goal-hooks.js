'use strict';
// D226_T001: the confirmed project goal through the real hook entry points of the three hosts,
// each run as its own process with the payload shape that host sends:
//   Claude  load-memory.js (SessionStart startup/compact), inject-rules.js (UserPromptSubmit),
//           subagent-context.js (SubagentStart)
//   Codex   adapters/codex session-start (startup/compact), user-prompt-submit,
//           subagent-start; codex-memory.js load
//   agy     adapters/agy session-start, pre-invocation
//   and progress.js board / resume.
// Checked: a long project.md keeps the goal inside the budget; a loaded task keeps it; an
// unconfirmed goal is never shown; a project without a goal writes no goal record; a prompt
// right after a start or a compaction adds nothing; a changed goal is told once per session;
// a full worker context keeps the task scope, the goal and the rules; brownfield onboarding is
// one line and a refusal silences it. Every project lives in a temporary folder.
//
// Run: node scripts/_test-goal-hooks.js

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const h = require('./testlib/hook-harness');
const { GOAL_AUTHORITY, GOAL_AUTHORITY_COMPACT, GOAL_ONBOARDING, parseProjectGoal } = require('./core/project-memory');
const { SESSION_START_MAX_CHARS } = require('./core/memory-budgets');
const { stateFile } = require('./core/session-state');
const { readGoalSent } = require('./core/turn-state');
const { WORKER_PROMPT_CONTRACT, SUBAGENT_CHECKLIST } = require('./shared-context');
const { MARKER_START } = require('./core/claude-md-rules');

const root = h.makeWorkRoot('goal-hooks');
const report = h.createReporter('goal-hooks');
const CRAB = '.crab' + 'shell';
const LAST_RULE = SUBAGENT_CHECKLIST.trim().split('\n').pop();
const FIRST_CONTRACT = WORKER_PROMPT_CONTRACT.trim().split('\n')[0];
const sid = () => crypto.randomUUID();

function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

// The context a hook handed to its host: SessionStart / UserPromptSubmit / compaction /
// SubagentStart additionalContext, agy's systemMessage step, or the plain stdout.
function contextOf(result) {
  const text = result.stdout.trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed.hookSpecificOutput) return parsed.hookSpecificOutput.additionalContext || '';
    if (Array.isArray(parsed.injectSteps)) return parsed.injectSteps.map(step => step.systemMessage && step.systemMessage.systemMessage || '').join('\n');
    return '';
  } catch {
    return text;
  }
}
function run(dir, script, payload, args = []) {
  const result = h.runHook(root, script, args, payload, dir);
  return { ...result, context: contextOf(result) };
}

const claude = {
  start: (dir, session, source = 'startup') => run(dir, 'load-memory.js', { hook_event_name: 'SessionStart', source, session_id: session, cwd: dir }),
  prompt: (dir, session, prompt = 'What is the project?') => run(dir, 'inject-rules.js', { hook_event_name: 'UserPromptSubmit', prompt, session_id: session, cwd: dir, prompt_id: sid() }),
  worker: (dir, session) => run(dir, 'subagent-context.js', { hook_event_name: 'SubagentStart', session_id: session, agent_type: 'general-purpose', cwd: dir }),
};
// The rules notice comes after the context while the project's AGENTS.md lacks the rules.
const beforeRules = text => text.slice(0, text.includes(MARKER_START) ? text.indexOf(MARKER_START) : undefined).trimEnd();
const codex = {
  start: (dir, session, source = 'startup') => run(dir, 'adapters/codex/session-start.js', { hook_event_name: 'SessionStart', source, session_id: session, cwd: dir }),
  prompt: (dir, session, prompt = 'What is the project?') => run(dir, 'adapters/codex/user-prompt-submit.js', { hook_event_name: 'UserPromptSubmit', prompt, session_id: session, cwd: dir, turn_id: sid() }),
  compact: (dir, session) => run(dir, 'adapters/codex/session-start.js', { hook_event_name: 'SessionStart', source: 'compact', session_id: session, cwd: dir }),
  worker: (dir, session) => run(dir, 'adapters/codex/subagent-start.js', { hook_event_name: 'SubagentStart', session_id: session, agent_type: 'worker', cwd: dir }),
  load: dir => run(dir, 'codex-memory.js', {}, ['load', `--project-dir=${dir}`]),
};
const agy = {
  start: (dir, session) => run(dir, 'adapters/agy/session-start.js', { hookEventName: 'SessionStart', conversationId: session, workspacePaths: [dir] }),
  prompt: (dir, session, prompt = 'What is the project?') => run(dir, 'adapters/agy/pre-invocation.js', { hookEventName: 'PreInvocation', conversationId: session, workspacePaths: [dir], invocationNum: 0, lastUserInput: prompt }),
};
const progress = (dir, ...args) => run(dir, 'progress.js', {}, [...args, `--project-dir=${dir}`]);

const goalSentFile = (dir, session) => stateFile(dir, session, 'goal-sent');
const goalRecords = dir => {
  const base = path.join(dir, CRAB, 'memory', 'session-state');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).filter(key => fs.existsSync(path.join(base, key, 'goal-sent.json')));
};
const mtime = file => (fs.existsSync(file) ? fs.statSync(file).mtimeMs : null);

const OUTCOME = 'People keep the project goal and the part each task plays in it, across sessions and hosts.';
const goalSection = ({ now = 'G2', rev = 1, confirmed = true, outcome = OUTCOME, exit = '', notNow = 'statistics over closed discussions' } = {}) => [
  '## Goal',
  `Outcome: ${outcome}`,
  'Done when:',
  '- G1: a session start shows the goal [met 2026-12-01, D200]',
  '- G2: the progress board shows the goal first',
  '- G3: a worker gets the goal with its task',
  'Derived:',
  '- S1 <- G2: board wording reads plainly — done when a person reads it once',
  `Now: ${now} — exit: ${exit || `the ${now} condition is seen by a person`} (since 2026-12-10)`,
  `Not now: ${notNow}`,
  confirmed ? `Confirmed: user, 2026-12-12 (rev ${rev})` : '',
].filter(Boolean).join('\n');
// A long description (over 2,500 characters) with the goal under its identity line.
const longProject = goal => [
  '# Fixture project', 'A shared notebook for a small team.', '', goal, '',
  '## Description',
  ...Array.from({ length: 40 }, (_, i) => `- Detail ${i}: the notebook keeps pages, tags and history for the team, line ${i}.`),
  '', '## Constraints', '- keep it local',
].join('\n');

function seedDocs(dir) {
  write(dir, `${CRAB}/discussion/INDEX.md`, '| ID | Title | Status | Created | Related |\n|---|---|---|---|---|\n| [[D001-board|D001]] | Board header | open | 2026-12-10 | |\n');
  write(dir, `${CRAB}/discussion/D001-board.md`, '---\ntype: discussion\nid: D001\ntitle: "Board header"\nstatus: open\ngoal: G2 — puts the goal on the board\n---\n\n# D001 - Board header\n\n## Intent\nShow the goal first.\n\n## Discussion Log\n### [2026-12-10 10:00] Decision\nDecided: the header goes first.\n');
  const entries = Array.from({ length: 40 }, (_, i) => `## 2026-12-${String(1 + (i % 9)).padStart(2, '0')}_${String(1000 + i)} (local x)\n- worked on page ${i} ${'detail '.repeat(30)}\n`);
  write(dir, `${CRAB}/memory/logbook.md`, `# Logbook\n\n${entries.join('\n')}`);
}

// ---------- a project with a confirmed goal ----------
{
  const dir = h.makeProject(root, 'confirmed');
  const projectFile = write(dir, `${CRAB}/project.md`, longProject(goalSection()));
  seedDocs(dir);
  report.check('setup: the fixture project.md is longer than 2,500 characters', fs.readFileSync(projectFile, 'utf8').length > 2500);

  const starts = {
    claude: [claude, sid()], codex: [codex, sid()], agy: [agy, sid()],
  };
  for (const [host, [api, session]] of Object.entries(starts)) {
    const out = api.start(dir, session).context;
    const goalAt = out.indexOf('## Project Goal');
    const overviewAt = out.indexOf('## Project Overview');
    report.check(`H1 ${host} SessionStart: the goal comes first with its authority line, the overview without the goal section, within the budget`,
      goalAt >= 0 && overviewAt > goalAt && out.includes(GOAL_AUTHORITY) && out.includes(`Outcome: ${OUTCOME}`) && /\nNow: G2 — /.test(out)
      && !out.slice(overviewAt).includes('Done when:'), `goal@${goalAt} overview@${overviewAt}`);
    const memoryPart = out.split('=== End of Memory ===')[0];
    report.check(`H2 ${host} SessionStart: the memory part stays inside ${SESSION_START_MAX_CHARS} characters`, memoryPart.length <= SESSION_START_MAX_CHARS, `len=${memoryPart.length}`);
    report.check(`H3 ${host} SessionStart records the goal it carried for the session`, fs.existsSync(goalSentFile(dir, session)));
    const before = mtime(goalSentFile(dir, session));
    const next = api.prompt(dir, session).context;
    report.check(`H4 ${host} prompt right after the start: no goal text and no record written`,
      !next.includes('Project Goal') && !next.includes(OUTCOME) && mtime(goalSentFile(dir, session)) === before, next.slice(0, 200));
  }

  // The goal changes while the work stays the same: each session is told once.
  fs.writeFileSync(projectFile, longProject(goalSection({ now: 'G3', rev: 2 })));
  for (const [host, [api, session]] of Object.entries(starts)) {
    const first = api.prompt(dir, session, 'Carry on with the same work please.').context;
    const block = first.slice(first.indexOf('## Project Goal Updated'));
    report.check(`H5 ${host} prompt after the goal changed: "## Project Goal Updated" once, with the new Now and the changed lines only`,
      (first.match(/## Project Goal Updated/g) || []).length === 1 && block.includes(GOAL_AUTHORITY_COMPACT) && /\nNow: G3 — /.test(block)
      && !block.includes('Outcome:'), block.slice(0, 400));
    const second = api.prompt(dir, session, 'And the next step?').context;
    report.check(`H6 ${host} the prompt after that adds no goal text`, !second.includes('Project Goal'), second.slice(0, 200));
  }

  // Compaction: the Codex SessionStart after it pins the goal; the next prompt adds nothing.
  const cs = starts.codex[1];
  {
    const out = beforeRules(codex.compact(dir, cs).context);
    const goalAt = out.indexOf('## Project Goal');
    report.check('H7 Codex after a compaction: the goal is pinned before the document list, the overview has no goal section, within 9,000 characters',
      goalAt > 0 && goalAt < out.indexOf('### Active Documents') && /\nNow: G3 — /.test(out) && out.length <= 9000
      && (out.match(/## Project Goal\n/g) || []).length === 1, `goal@${goalAt} len=${out.length}`);
  }
  fs.writeFileSync(projectFile, longProject(goalSection({ now: 'G2', rev: 3 })));
  const recompact = codex.compact(dir, cs).context;
  const afterCompact = codex.prompt(dir, cs, 'Continue.').context;
  report.check('H8 Codex prompt right after a compaction that carried a changed goal: nothing repeated',
    /\nNow: G2 — /.test(recompact) && !afterCompact.includes('Project Goal'), afterCompact.slice(0, 200));

  const cl = starts.claude[1];
  const compactStart = claude.start(dir, cl, 'compact').context;
  const afterClaudeCompact = claude.prompt(dir, cl, 'Continue.').context;
  report.check('H9 Claude SessionStart after compaction carries the goal; the next prompt repeats nothing',
    compactStart.includes('## Project Goal') && /\nNow: G2 — /.test(compactStart) && !afterClaudeCompact.includes('Project Goal'));

  // A resume keeps the goal and carries no logbook.
  const { buildMemoryContext } = require('./core/memory-context');
  const loaded = buildMemoryContext(dir, { source: 'resume' });
  report.check('H10 a resume without a goal record carries the goal and drops the logbook',
    loaded.includes('## Project Goal') && !loaded.includes('## Recent Sessions'), loaded.slice(0, 300));

  // Workers on both hosts.
  for (const [host, api] of [['Claude', claude], ['Codex', codex]]) {
    const out = api.worker(dir, sid()).context;
    report.check(`H11 ${host} SubagentStart: the goal part, the worker contract and the whole rules`,
      out.includes('## Project Goal') && out.includes(`Outcome: ${OUTCOME}`) && out.includes(FIRST_CONTRACT) && out.includes(LAST_RULE)
      && out.indexOf(LAST_RULE) < out.indexOf('## Project Goal')
      && !out.includes('Done when:'), out.slice(0, 300));
  }

  // The manual Codex memory load.
  const loadOut = codex.load(dir).stdout;
  report.check('H12 codex-memory load: the goal first in full, the description without the goal section',
    loadOut.startsWith('## Project Goal\n') && loadOut.includes('Open: G3') && loadOut.includes('## Project Memory')
    && !loadOut.slice(loadOut.indexOf('## Project Memory')).includes('Done when:'), loadOut.slice(0, 300));

  // The progress board and the resume preview.
  const boardKo = progress(dir, 'board', '--lang=ko').stdout;
  const goalAt = boardKo.indexOf('## 프로젝트 목표');
  report.check('H13 progress board (ko): the goal header under the title and notices, before the groups, in the Reader Structure words',
    goalAt > boardKo.indexOf('**확인한 범위:**') && goalAt < boardKo.indexOf('## 현재 작업')
    && /## 프로젝트 목표\n\n목표: .+\n현재 초점: G2 — .+\n종료 조건: .+\n남은 조건: G2 .+ · G3 .+\n파생 목표: S1 .+/.test(boardKo), boardKo.slice(0, 700));
  const boardEn = progress(dir, 'board', '--lang=en').stdout;
  report.check('H14 progress board (en): Outcome / Now / Exit / Remaining / Derived before the groups',
    /## Project Goal\n\nOutcome: .+\nNow: .+\nExit: .+\nRemaining: .+\nDerived: .+/.test(boardEn) && boardEn.indexOf('## Project Goal') < boardEn.indexOf('## Current work'), boardEn.slice(0, 700));
  const resumeKo = progress(dir, 'resume', 'D001', '--lang=ko').stdout;
  const resumeEn = progress(dir, 'resume', 'D001', '--lang=en').stdout;
  report.check('H15 progress resume names the task\'s goal line (ko "목표 기여:", en "Goal:")',
    /\n목표 기여: G2 — puts the goal on the board\n/.test(resumeKo) && /\nGoal: G2 — puts the goal on the board\n/.test(resumeEn), resumeKo);
}

// ---------- a lone Not now change and a long Now line, per host ----------
{
  const dir = h.makeProject(root, 'prompt-changes');
  const projectFile = write(dir, `${CRAB}/project.md`, longProject(goalSection()));
  seedDocs(dir);
  const sessions = { claude: [claude, sid()], codex: [codex, sid()], agy: [agy, sid()] };
  for (const [, [api, session]] of Object.entries(sessions)) api.start(dir, session);

  fs.writeFileSync(projectFile, longProject(goalSection({ notNow: 'a second host for the board', rev: 2 })));
  for (const [host, [api, session]] of Object.entries(sessions)) {
    const out = api.prompt(dir, session, 'Keep going.').context;
    const block = out.slice(out.indexOf('## Project Goal Updated'));
    report.check(`H5b ${host} prompt after only Not now changed: the Not now line, no Done when, Derived, Outcome or Now`,
      out.includes('## Project Goal Updated') && block.includes('\nNot now: a second host for the board')
      && !block.includes('Done when') && !block.includes('Derived') && !block.includes('Outcome:') && !block.includes('\nNow:'), block.slice(0, 400));
  }

  const LONG_EXIT = Array.from({ length: 30 }, (_, i) => `step${i}`).join(' then ') + ' end-of-exit';
  fs.writeFileSync(projectFile, longProject(goalSection({ notNow: 'a second host for the board', rev: 3, exit: LONG_EXIT })));
  const longNow = `Now: G2 — the progress board shows the goal first — exit: ${LONG_EXIT} (since 2026-12-10)`;
  for (const [host, [api, session]] of Object.entries(sessions)) {
    const out = api.prompt(dir, session, 'Next part.').context;
    report.check(`H5c ${host} prompt after a long Now changed (${longNow.length} characters): the whole line, no cut marker`,
      longNow.length > 320 && out.includes(longNow) && !out.includes('chars cut]'), out.slice(out.indexOf('## Project Goal Updated'), out.indexOf('## Project Goal Updated') + 600));
  }
}

// ---------- a full worker context: selected task, goal and rules ----------
{
  const dir = h.makeProject(root, 'saturated');
  const concept = Array.from({ length: 400 }, (_, i) => `Concept line ${i} describing the project at length.`).join('\n');
  write(dir, `${CRAB}/project.md`, `${concept.split('\n').slice(0, 5).join('\n')}\n\n${goalSection()}\n\n${concept}`);
  const medium = (label, n) => Array.from({ length: n }, (_, i) => `${label} item ${i} with enough words to test saturation.`).join(' ');
  write(dir, `${CRAB}/discussion/D901-long.md`, `---\ngoal: G3 — workers get the goal\n---\n# D901\n\n## Intent\n${medium('intent', 6)}\n\n## Constraints\n${medium('constraint', 6)}\n`);
  for (const id of ['D901_T001', 'D901_T002']) {
    write(dir, `${CRAB}/ticket/${id}-long.md`, `# ${id}\n\n## Intent\n${medium('task', 4)}\n\n## Scope\nIncluded: ${medium('included', 4)}\nExcluded: ${medium('excluded', 3)}\n\n## Acceptance Criteria\n${medium('criterion', 5)}\n`);
  }
  // The parent session's selected task; its record (fake lookup, D222 interface) stays out of the family text.
  const progressContext = require('./core/progress-context');
  const session = sid();
  require('./core/session-state').writeSelection(dir, session, 'D901_T001');
  // D222_T008: a worker gets the held work only in a turn about it.
  require('./core/turn-state').noteTurnItems(dir, session, ['D901_T001']);
  const selected = { id: 'D901_T001', title: 'long task', sources: [{ source: `${CRAB}/ticket/D901_T001-long.md`, line: 1 }] };
  progressContext.setModules({
    hasData: () => true,
    getProgress: () => ({ items: [selected], selected, candidates: [], complete: true, warnings: [] }),
    renderResume: (p, { maxChars } = {}) => `RESUME ${'r'.repeat(5000)}`.slice(0, maxChars || 3500),
  });
  const { buildSubagentContext, MAX_CONTEXT_CHARS } = require('./core/subagent-context');
  const full = buildSubagentContext(dir, { payload: { session_id: session }, maxChars: Number.MAX_SAFE_INTEGER });
  // Force the concept to yield while keeping the selected task and goal intact.
  const cap = full.length - (full.indexOf('## Project Goal') - full.indexOf('## Project Concept'));
  const out = buildSubagentContext(dir, { payload: { session_id: session }, maxChars: cap });
  progressContext.setModules(null);
  report.check('H16 the selected task and concept exceed the reduced budget', cap > 0 && full.length > cap && full.includes('intent item 5'));
  report.check('H17 a crowded worker context keeps the selected task, goal and rules',
    out.includes('intent item 5') && !out.includes('RESUME r') && out.length <= cap
    && out.includes('## Project Goal') && out.includes(GOAL_AUTHORITY_COMPACT) && out.includes(`Outcome: ${OUTCOME}`)
    && /\nNow: G2 — /.test(out) && /This task: G3 — workers get the goal/.test(out)
    && out.includes(FIRST_CONTRACT) && out.includes(LAST_RULE)
    && out.indexOf(LAST_RULE) < out.indexOf('## Current Task'), `len=${out.length}`);
  const sub = codex.worker(dir, sid()).context;
  report.check('H18 Codex without a selected task keeps the goal and rules without borrowing the parent task',
    sub.length <= MAX_CONTEXT_CHARS && sub.includes(`Outcome: ${OUTCOME}`) && sub.includes(LAST_RULE)
    && !sub.includes('This task:') && !sub.includes('intent item 5'), `len=${sub.length}`);
  const fixed = sub.slice(0, sub.indexOf('## Project Concept')).trim();
  const tight = buildSubagentContext(dir, { maxChars: fixed.length });
  report.check('H17b the goal yields to the complete fixed prefix at a tight budget', tight === fixed);

}

// ---------- several active tickets: the worker names the one the session selected ----------
{
  const dir = h.makeProject(root, 'multi-ticket');
  write(dir, `${CRAB}/project.md`, `# Fixture project\nA shared notebook.\n\n${goalSection()}\n`);
  write(dir, `${CRAB}/discussion/D901-multi.md`, '---\ngoal: G3 — workers get the goal\n---\n# D901\n\n## Intent\nTwo tickets.\n');
  write(dir, `${CRAB}/ticket/D901_T001-first.md`, '# D901_T001\n\n## Intent\nGoal: G1 — the start shows it\n');
  write(dir, `${CRAB}/ticket/D901_T002-second.md`, '# D901_T002\n\n## Intent\nGoal: S1 — board wording\n');
  const session = sid();
  require('./core/session-state').writeSelection(dir, session, 'D901_T002');
  require('./core/turn-state').noteTurnItems(dir, session, ['D901_T002']);
  const selectedOut = claude.worker(dir, session).context;
  const defaultOut = claude.worker(dir, sid()).context;
  report.check('H19 only the selected ticket contributes a task goal',
    /^This task: S1 — board wording$/m.test(selectedOut) && !selectedOut.includes('This task: G1')
    && !defaultOut.includes('This task:'), selectedOut + '\n---\n' + defaultOut);
}

// ---------- an unconfirmed goal under an indented heading or after a BOM is never shown ----------
{
  const SECRET = `shifted-draft-${crypto.randomBytes(4).toString('hex')}`;
  const draft = goalSection({ confirmed: false, outcome: SECRET });
  const variants = {
    indented: longProject(draft.replace('## Goal', '  ## Goal')),
    bom: `\uFEFF${draft}\n\n# Fixture project\nA shared notebook for a small team.\n\n## Constraints\n- keep it local\n`,
    indentedConfirm: `# Fixture project\nA shared notebook for a small team.\n\n  ## Goal\nOutcome: ${SECRET}\n\n    Confirmed: user, 2026-12-13\n\n## Constraints\n- keep it local\n`,
  };
  for (const [name, text] of Object.entries(variants)) {
    const dir = h.makeProject(root, `shifted-${name}`);
    write(dir, `${CRAB}/project.md`, text);
    seedDocs(dir);
    const outputs = {
      'Claude start': claude.start(dir, sid()).context,
      'Codex start': codex.start(dir, sid()).context,
      'agy start': agy.start(dir, sid()).context,
      'codex-memory load': codex.load(dir).stdout,
      'Claude worker': claude.worker(dir, sid()).context,
      'progress board': progress(dir, 'board', '--lang=en').stdout,
    };
    const leaked = Object.entries(outputs).filter(([, out]) => out.includes(SECRET) || out.includes('## Project Goal\n')).map(([host]) => host);
    const label = name === 'bom' ? 'after a UTF-8 BOM' : name === 'indentedConfirm' ? 'with 4-space indented Confirmed' : 'under "  ## Goal"';
    report.check(`U4 an unconfirmed goal (${label}) reaches no start, memory load, worker or board`,
      leaked.length === 0 && outputs['Claude start'].includes('A shared notebook for a small team.'), leaked.join(', '));
  }
}

// ---------- an unconfirmed goal is never shown ----------
{
  const dir = h.makeProject(root, 'unconfirmed');
  const SECRET = `draft-outcome-${crypto.randomBytes(4).toString('hex')}`;
  write(dir, `${CRAB}/project.md`, longProject(goalSection({ confirmed: false, outcome: SECRET })));
  seedDocs(dir);
  const session = sid();
  const outputs = {
    'Claude start': claude.start(dir, session).context,
    'Claude prompt': claude.prompt(dir, session).context,
    'Codex start': codex.start(dir, sid()).context,
    'Codex after a compaction': codex.compact(dir, sid()).context,
    'agy start': agy.start(dir, sid()).context,
    'Claude worker': claude.worker(dir, sid()).context,
    'codex-memory load': codex.load(dir).stdout,
    'progress board': progress(dir, 'board', '--lang=en').stdout,
  };
  const leaked = Object.entries(outputs).filter(([, text]) => text.includes(SECRET) || text.includes('## Project Goal\n')).map(([name]) => name);
  report.check('U1 an unconfirmed goal reaches no host, no worker, no memory load and no board', leaked.length === 0, leaked.join(', '));
  report.check('U2 the description is still there without the goal section, and the brownfield note shows instead',
    outputs['Claude start'].includes('A shared notebook for a small team.') && outputs['Claude start'].includes(GOAL_ONBOARDING));
  report.check('U3 no goal record is written for an unconfirmed goal', goalRecords(dir).length === 0, goalRecords(dir).join(','));
}

// ---------- projects without a goal ----------
{
  const brownfield = h.makeProject(root, 'brownfield');
  write(brownfield, `${CRAB}/project.md`, '# Fixture project\nA shared notebook.\n');
  seedDocs(brownfield);
  const startup = claude.start(brownfield, sid()).context;
  const resume = claude.start(brownfield, sid(), 'resume').context;
  const codexStart = codex.start(brownfield, sid()).context;
  const agyStart = agy.start(brownfield, sid()).context;
  report.check('N1 discussions but no goal: one onboarding line at a startup (Claude, Codex, agy), none on resume',
    [startup, codexStart, agyStart].every(text => (text.split(GOAL_ONBOARDING).length - 1) === 1) && !resume.includes(GOAL_ONBOARDING));

  const declined = h.makeProject(root, 'declined');
  write(declined, `${CRAB}/project.md`, '# Fixture project\nA shared notebook.\n\nGoal: none — declined 2026-12-05\n');
  seedDocs(declined);
  report.check('N2 a refusal silences the onboarding line', !claude.start(declined, sid()).context.includes(GOAL_ONBOARDING));

  const fresh = h.makeProject(root, 'fresh');
  write(fresh, `${CRAB}/project.md`, '# Fixture project\nA shared notebook.\n');
  const session = sid();
  const freshStart = claude.start(fresh, session).context;
  claude.prompt(fresh, session);
  codex.compact(fresh, session);
  report.check('N3 no discussions: no onboarding line', !freshStart.includes(GOAL_ONBOARDING) && !freshStart.includes('## Project Goal'));
  const records = [brownfield, declined, fresh].flatMap(goalRecords);
  report.check('N4 projects without a confirmed goal get no goal record from any hook', records.length === 0, records.join(','));
}

// ---------- D227_T002 edge cases: 8,600-char fit, 15,000-char partial recovery, same-turn 2nd Done when ----------
{
  const dir = h.makeProject(root, 'd227-edges');
  const fitVal = 'x'.repeat(8600);
  write(dir, `${CRAB}/project.md`, `# P\n\n## Goal\nOutcome: Done\nNot now: ${fitVal}\nConfirmed: user, 2026-12-13\n`);
  const sFit = sid();
  const outFit = claude.start(dir, sFit).context;
  report.check('E1 SessionStart keeps an 8,600-char Not now whole when total fits inside 9,500 chars',
    outFit.length <= SESSION_START_MAX_CHARS && outFit.includes(`Not now: ${fitVal}`),
    `len=${outFit.length} hasNotNow=${outFit.includes('Not now: ')}`);

  const hugeVal = 'y'.repeat(15000);
  write(dir, `${CRAB}/project.md`, `# P\n\n## Goal\nOutcome: Done\nNot now: ${hugeVal}\nConfirmed: user, 2026-12-13\n`);
  const sHuge = sid();
  const outHugeStart = claude.start(dir, sHuge).context;
  const outHugePrompt1 = claude.prompt(dir, sHuge, 'Next step.').context;
  const outHugePrompt2 = claude.prompt(dir, sHuge, 'Another step.').context;
  report.check('E2 15,000-char Not now: SessionStart stays <=9500 with cut marker, does not mark fully delivered, next prompt delivers whole once then stops',
    outHugeStart.length <= SESSION_START_MAX_CHARS && outHugeStart.includes('chars cut]')
    && outHugePrompt1.includes(`Not now: ${hugeVal}`) && !outHugePrompt2.includes('Project Goal Updated'),
    `startLen=${outHugeStart.length} p1HasFull=${outHugePrompt1.includes(hugeVal)} p2HasGoal=${outHugePrompt2.includes('Project Goal Updated')}`);

  const sSameTurn = sid();
  const mkDw = txt => `# P\n\n## Goal\nOutcome: Done\nDone when:\n- G1: ${txt}\nConfirmed: user, 2026-12-13\n`;
  write(dir, `${CRAB}/project.md`, mkDw('Initial'));
  claude.start(dir, sSameTurn);
  const sharedPromptId = sid();
  write(dir, `${CRAB}/project.md`, mkDw('Alpha'));
  const st1 = run(dir, 'inject-rules.js', { hook_event_name: 'UserPromptSubmit', prompt: 'First in turn', session_id: sSameTurn, cwd: dir, prompt_id: sharedPromptId }).context;
  write(dir, `${CRAB}/project.md`, mkDw('Beta'));
  const st2 = run(dir, 'inject-rules.js', { hook_event_name: 'UserPromptSubmit', prompt: 'Second in same turn', session_id: sSameTurn, cwd: dir, prompt_id: sharedPromptId }).context;
  const st3 = run(dir, 'inject-rules.js', { hook_event_name: 'UserPromptSubmit', prompt: 'Third unchanged', session_id: sSameTurn, cwd: dir, prompt_id: sharedPromptId }).context;
  const storedE3 = readGoalSent(dir, sSameTurn);
  const expectedBetaHash = parseProjectGoal(mkDw('Beta')).hash;
  report.check('E3 same-turn consecutive Done when changes (Alpha -> Beta) both deliver, store Beta hash, and third unchanged turn emits empty',
    st1.includes('Project Goal Updated') && st1.includes('Alpha')
    && st2.includes('Project Goal Updated') && st2.includes('Beta')
    && storedE3 && storedE3.goalHash === expectedBetaHash
    && st3 === '',
    `st1=${st1.includes('Alpha')} st2=${st2.includes('Beta')} hashOk=${storedE3 && storedE3.goalHash === expectedBetaHash} st3=${JSON.stringify(st3)}`);

  // E4: oversized multi-stage compaction recovery (Codex start -> PostCompact -> prompt -> follow-up; Claude compact -> prompt -> follow-up).
  const dirE4 = h.makeProject(root, 'd227-e4');
  const hugeG1 = 'g'.repeat(8350);
  const hugeNotNowE4 = 'n'.repeat(15000);
  const e4Doc = [
    '# Oversized goal fixture',
    '',
    '## Goal',
    'Outcome: Keep full goals across compaction.',
    'Done when:',
    `- G1: ${hugeG1}`,
    '- G2: board shows the goal',
    'Derived:',
    '- S1 <- G2: board wording stays clear',
    'Now: G1 — exit: verified (since 2026-12-10)',
    `Not now: ${hugeNotNowE4}`,
    'Confirmed: user, 2026-12-13',
    '',
  ].join('\n');
  write(dirE4, `${CRAB}/project.md`, e4Doc);
  const e4Goal = parseProjectGoal(e4Doc);

  const sCodexE4 = sid();
  const codexStartE4 = codex.start(dirE4, sCodexE4).context;
  const codexSnap1 = readGoalSent(dirE4, sCodexE4);
  const codexCompactE4 = codex.compact(dirE4, sCodexE4).context;
  const codexSnap2 = readGoalSent(dirE4, sCodexE4);
  const codexRecoverE4 = codex.prompt(dirE4, sCodexE4, 'Continue after compaction.').context;
  const codexSnap3 = readGoalSent(dirE4, sCodexE4);
  const codexFollowUpE4 = codex.prompt(dirE4, sCodexE4, 'Next step.').context;

  const sClaudeE4 = sid();
  const claudeCompactE4 = claude.start(dirE4, sClaudeE4, 'compact').context;
  const claudeSnap1 = readGoalSent(dirE4, sClaudeE4);
  const claudeRecoverE4 = claude.prompt(dirE4, sClaudeE4, 'Continue after compaction.').context;
  const claudeSnap2 = readGoalSent(dirE4, sClaudeE4);
  const claudeFollowUpE4 = claude.prompt(dirE4, sClaudeE4, 'Next step.').context;

  report.check('E4 oversized multi-stage compaction recovery: Codex start(partial #1) -> PostCompact(tighter partial #2) -> prompt recovers Done when/Derived/Not now & stores full hash -> follow-up empty; Claude compact -> prompt -> follow-up empty',
    codexStartE4.split('=== End of Memory ===')[0].length <= SESSION_START_MAX_CHARS
    && codexSnap1 && codexSnap1.partial === true && codexSnap1.goalHash === `partial:notNow:${e4Goal.hash}`
    && beforeRules(codexCompactE4).length <= 9000
    && codexSnap2 && codexSnap2.partial === true && codexSnap2.goalHash !== codexSnap1.goalHash
    && Array.isArray(codexSnap2.omitted) && codexSnap2.omitted.includes('doneWhen') && codexSnap2.omitted.includes('derived') && codexSnap2.omitted.includes('notNow')
    && codexRecoverE4.includes('Done when:') && codexRecoverE4.includes('G2: board shows the goal')
    && codexRecoverE4.includes('Derived:') && codexRecoverE4.includes('S1 <- G2: board wording stays clear')
    && codexRecoverE4.includes(`Not now: ${hugeNotNowE4}`)
    && codexSnap3 && codexSnap3.goalHash === e4Goal.hash && !codexSnap3.partial
    && !codexFollowUpE4.includes('Project Goal')
    && claudeCompactE4.length <= SESSION_START_MAX_CHARS
    && claudeSnap1 && claudeSnap1.partial === true
    && Array.isArray(claudeSnap1.omitted) && claudeSnap1.omitted.includes('doneWhen') && claudeSnap1.omitted.includes('derived') && claudeSnap1.omitted.includes('notNow')
    && claudeRecoverE4.includes('Done when:') && claudeRecoverE4.includes('G2: board shows the goal')
    && claudeRecoverE4.includes('Derived:') && claudeRecoverE4.includes('S1 <- G2: board wording stays clear')
    && claudeRecoverE4.includes(`Not now: ${hugeNotNowE4}`)
    && claudeSnap2 && claudeSnap2.goalHash === e4Goal.hash && !claudeSnap2.partial
    && !claudeFollowUpE4.includes('Project Goal'),
    JSON.stringify({
      codexSnap1: codexSnap1 && { h: codexSnap1.goalHash, omitted: codexSnap1.omitted },
      codexCompactLen: codexCompactE4.length,
      codexSnap2: codexSnap2 && { h: codexSnap2.goalHash, omitted: codexSnap2.omitted },
      codexRecoverFlags: [codexRecoverE4.includes('Done when:'), codexRecoverE4.includes('Derived:'), codexRecoverE4.includes(hugeNotNowE4)],
      codexSnap3HashOk: codexSnap3 && codexSnap3.goalHash === e4Goal.hash,
      codexFollowUpHasGoal: codexFollowUpE4.includes('Project Goal'),
      claudeCompactLen: claudeCompactE4.length,
      claudeSnap1: claudeSnap1 && { h: claudeSnap1.goalHash, omitted: claudeSnap1.omitted },
      claudeRecoverFlags: [claudeRecoverE4.includes('Done when:'), claudeRecoverE4.includes('Derived:'), claudeRecoverE4.includes(hugeNotNowE4)],
      claudeSnap2HashOk: claudeSnap2 && claudeSnap2.goalHash === e4Goal.hash,
      claudeFollowUpHasGoal: claudeFollowUpE4.includes('Project Goal'),
    }));

  // D228_T002 E5 (M4): older 6-field goal-sent.json is upgraded on SessionStart (filling doneWhenLines/derivedLines),
  // identical follow-up does not rewrite the file, and a later Done when deletion reports exact removed detail.
  {
    const dirE5 = h.makeProject(root, 'd228-e5-m4');
    const e5File = write(dirE5, `${CRAB}/project.md`, longProject(goalSection()));
    const { goalSnapshot } = require('./core/project-memory');
    const { writeSessionState } = require('./core/session-state');
    const e5Snap = goalSnapshot(parseProjectGoal(fs.readFileSync(e5File, 'utf8')));
    const sE5 = sid();
    writeSessionState(dirE5, sE5, 'goal-sent', {
      goalHash: e5Snap.goalHash,
      outcome: e5Snap.outcome,
      now: e5Snap.now,
      doneWhenHash: e5Snap.doneWhenHash,
      derivedHash: e5Snap.derivedHash,
      notNow: e5Snap.notNow,
    });
    claude.start(dirE5, sE5);
    const upgradedE5 = readGoalSent(dirE5, sE5);
    const mtimeAfterUpgrade = mtime(goalSentFile(dirE5, sE5));
    // Repeat identical SessionStart — should NOT rewrite goal-sent.json (zero writes).
    claude.start(dirE5, sE5);
    const mtimeAfterRepeat = mtime(goalSentFile(dirE5, sE5));
    // Now delete G3 and run UserPromptSubmit — exact removal detail appears because doneWhenLines was upgraded.
    fs.writeFileSync(e5File, fs.readFileSync(e5File, 'utf8').replace(/^- G3:.*\n/m, ''));
    const removedOutE5 = claude.prompt(dirE5, sE5, 'Continue.').context;
    report.check('E5 M4: 6-field goal-sent.json upgrades on SessionStart with doneWhenLines/derivedLines, skips repeat writes, and later deletion emits Done when removed',
      Array.isArray(upgradedE5 && upgradedE5.doneWhenLines) && upgradedE5.doneWhenLines.length === 3
      && Array.isArray(upgradedE5 && upgradedE5.derivedLines) && upgradedE5.derivedLines.length === 1
      && mtimeAfterRepeat === mtimeAfterUpgrade
      && removedOutE5.includes('Done when removed: G3: a worker gets the goal with its task')
      && !removedOutE5.includes('Changed: Done when.'),
      JSON.stringify({ upgradedE5, mtimeSame: mtimeAfterRepeat === mtimeAfterUpgrade, removedSnippet: removedOutE5.slice(0, 400) }));
  }

  // D228_T002 E6 (L2): partial delivery keeps rendered doneWhenLines/derivedLines -> deleting previously-visible
  // G1/S1 before next prompt emits both "* removed:" and recovery of omitted G2/S2.
  {
    const dirE6 = h.makeProject(root, 'd228-e6-l2');
    const padG1 = 'g'.repeat(7700);
    const padG2 = 'h'.repeat(1600);
    const padS2 = 's'.repeat(1600);
    const e6Initial = [
      '# L2 partial removal fixture',
      '',
      '## Goal',
      'Outcome: Keep rendered subset on partial delivery.',
      'Done when:',
      `- G1: ${padG1}`,
      `- G2: omitted open condition ${padG2}`,
      'Derived:',
      '- S1 <- G1: visible derived check',
      `- S2 <- G2: omitted derived check ${padS2}`,
      'Now: G1 — exit: verified (since 2026-12-10)',
      'Confirmed: user, 2026-12-13',
      '',
    ].join('\n');
    const e6File = write(dirE6, `${CRAB}/project.md`, e6Initial);
    const sE6 = sid();
    const startE6 = claude.start(dirE6, sE6).context;
    const snapE6 = readGoalSent(dirE6, sE6);

    // Delete previously-visible G1 (and Now: G1) and visible S1, keeping previously-omitted G2 and S2.
    const e6AfterDelete = [
      '# L2 partial removal fixture',
      '',
      '## Goal',
      'Outcome: Keep rendered subset on partial delivery.',
      'Done when:',
      `- G2: omitted open condition ${padG2}`,
      'Derived:',
      `- S2 <- G2: omitted derived check ${padS2}`,
      'Confirmed: user, 2026-12-13',
      '',
    ].join('\n');
    fs.writeFileSync(e6File, e6AfterDelete);
    const promptE6 = claude.prompt(dirE6, sE6, 'Proceed.').context;
    const followUpE6 = claude.prompt(dirE6, sE6, 'Next.').context;
    report.check('E6 L2: partial SessionStart keeps rendered G1/S1 in snapshot; deleting G1/S1 emits Done when removed + Derived removed and recovers omitted G2/S2',
      startE6.length <= SESSION_START_MAX_CHARS
      && startE6.includes(`Now: G1 — ${padG1}`) && !startE6.includes('Open: G2 —')
      && startE6.includes('Derived: S1 <- G1 — visible derived check') && !startE6.includes('Derived: S2 <- G2 —')
      && snapE6 && snapE6.partial === true
      && JSON.stringify(snapE6.doneWhenLines) === JSON.stringify([`G1: ${padG1}`])
      && JSON.stringify(snapE6.derivedLines) === JSON.stringify(['S1 <- G1: visible derived check'])
      && promptE6.includes(`Done when removed: G1: ${padG1}`)
      && promptE6.includes(`Done when: G2: omitted open condition ${padG2}`)
      && promptE6.includes('Derived removed: S1 <- G1: visible derived check')
      && promptE6.includes(`Derived: S2 <- G2: omitted derived check ${padS2}`)
      && !followUpE6.includes('Project Goal'),
      JSON.stringify({
        startLen: startE6.length,
        snapOmitted: snapE6 && snapE6.omitted,
        snapDwCount: snapE6 && snapE6.doneWhenLines && snapE6.doneWhenLines.length,
        snapDer: snapE6 && snapE6.derivedLines,
        hasDwRemoved: promptE6.includes('Done when removed: G1:'),
        hasDwRecovered: promptE6.includes('Done when: G2: omitted open condition'),
        hasDerRemoved: promptE6.includes('Derived removed: S1 <- G1:'),
        hasDerRecovered: promptE6.includes('Derived: S2 <- G2: omitted derived check'),
        followUpHasGoal: followUpE6.includes('Project Goal'),
      }));
  }

  // D228_T002 E7 (N6): oversized 9,000-char fixed notices (single-line & multi-line) in buildMemoryContext
  // stay <= 9,500 with cut markers and clear a prior goal-sent record when the goal is crowded out.
  {
    const { buildMemoryContext } = require('./core/memory-context');
    const dirE7 = h.makeProject(root, 'd228-e7-n6');
    write(dirE7, `${CRAB}/project.md`, longProject(goalSection()));
    const sE7 = sid();
    // Establish a goal-sent record first via normal SessionStart, then simulate a compact/start with a 9,000-char notice.
    claude.start(dirE7, sE7);
    const hadRecordBefore = Boolean(readGoalSent(dirE7, sE7));
    const outE7Single = buildMemoryContext(dirE7, { source: 'startup', sessionId: sE7, notices: ['Q'.repeat(9000)] });
    const storedAfterN6 = readGoalSent(dirE7, sE7);
    const multiNotice = Array.from({ length: 300 }, (_, i) => `Notice ${String(i).padStart(3, '0')}: fixed session notice entry line.`).join('\n');
    const outE7Multi = buildMemoryContext(dirE7, { source: 'startup', notices: [multiNotice] });
    report.check('E7 N6: 9,000-char single-line and multi-line fixed notices stay <= 9,500 with cut markers and clear crowded-out goal-sent',
      hadRecordBefore
      && outE7Single.length <= SESSION_START_MAX_CHARS && outE7Single.includes('chars cut]') && outE7Single.includes('QQQQ')
      && storedAfterN6 === null
      && multiNotice.length > 9000 && outE7Multi.length <= SESSION_START_MAX_CHARS && outE7Multi.includes('chars cut]') && outE7Multi.includes('Notice 000:'),
      JSON.stringify({ hadRecordBefore, singleLen: outE7Single.length, storedAfterN6, multiLen: outE7Multi.length }));
  }

  // D228_T002 E8 (L2 Verify fix): when Now: G1 is omitted (oversized notice) or cut (real Claude
  // SessionStart / Codex PostCompact), removing Now: while keeping G1 recovers Done when: G1 on
  // the next prompt, stores the full hash, and leaves the follow-up prompt empty.
  {
    const { buildMemoryContext } = require('./core/memory-context');
    const { renderProjectGoal } = require('./core/project-memory');

    // (a) Omitted Now: via oversized notice under SESSION_START_MAX_CHARS -> real claude.prompt recovery.
    const dirOmit = h.makeProject(root, 'd228-e8-l2-omit');
    const omitOutcome = 'Ship clean snapshots cleanly across hosts.';
    const omitInitial = [
      '## Goal',
      `Outcome: ${omitOutcome}`,
      'Done when:',
      '- G1: unseen condition',
      'Now: G1 — exit: done',
      'Confirmed: user, 2026-12-13',
      '',
    ].join('\n');
    const omitAfter = [
      '## Goal',
      `Outcome: ${omitOutcome}`,
      'Done when:',
      '- G1: unseen condition',
      'Confirmed: user, 2026-12-13',
      '',
    ].join('\n');
    const omitFile = write(dirOmit, `${CRAB}/project.md`, omitInitial);
    const fullOmitGoal = renderProjectGoal(parseProjectGoal(omitInitial), { purpose: 'session' });
    const outcomeOnlyLen = ['## Project Goal', GOAL_AUTHORITY, `Outcome: ${omitOutcome}`].join('\n').length;
    const probeOmit = buildMemoryContext(dirOmit, { source: 'startup', notices: ['X'] });
    const noticeLen = SESSION_START_MAX_CHARS - (probeOmit.length - fullOmitGoal.length - 1) - (outcomeOnlyLen + 10);
    const sOmit = sid();
    const startOmit = buildMemoryContext(dirOmit, { source: 'startup', sessionId: sOmit, notices: ['N'.repeat(noticeLen)] });
    const snapOmit1 = readGoalSent(dirOmit, sOmit);
    fs.writeFileSync(omitFile, omitAfter);
    const expectedAfterHash = parseProjectGoal(omitAfter).hash;
    const promptOmit1 = claude.prompt(dirOmit, sOmit, 'Continue.').context;
    const snapOmit2 = readGoalSent(dirOmit, sOmit);
    const promptOmit2 = claude.prompt(dirOmit, sOmit, 'Next step.').context;

    // (b) Cut Now: in real Claude SessionStart and Codex PostCompact subprocesses -> prompt recovery.
    const dirCut = h.makeProject(root, 'd228-e8-l2-cut');
    const cutInitial = [
      '## Goal',
      `Outcome: ${omitOutcome}`,
      'Done when:',
      '- G1: unseen condition',
      `Now: G1 — exit: ${'e'.repeat(9000)}`,
      'Confirmed: user, 2026-12-13',
      '',
    ].join('\n');
    const cutFile = write(dirCut, `${CRAB}/project.md`, cutInitial);
    const sClaudeCut = sid();
    const sCodexCut = sid();
    const claudeStartCut = claude.start(dirCut, sClaudeCut).context;
    const claudeSnapCut1 = readGoalSent(dirCut, sClaudeCut);
    const codexCompactCut = codex.compact(dirCut, sCodexCut).context;
    const codexSnapCut1 = readGoalSent(dirCut, sCodexCut);
    fs.writeFileSync(cutFile, omitAfter);
    const claudePromptCut1 = claude.prompt(dirCut, sClaudeCut, 'Continue.').context;
    const claudeSnapCut2 = readGoalSent(dirCut, sClaudeCut);
    const claudePromptCut2 = claude.prompt(dirCut, sClaudeCut, 'Next step.').context;
    const codexPromptCut1 = codex.prompt(dirCut, sCodexCut, 'Continue.').context;
    const codexSnapCut2 = readGoalSent(dirCut, sCodexCut);
    const codexPromptCut2 = codex.prompt(dirCut, sCodexCut, 'Next step.').context;

    const isUnseenNowSnap = snap => Boolean(
      snap && snap.partial === true && snap.now === null
      && Array.isArray(snap.omitted) && snap.omitted.includes('now') && snap.omitted.includes('doneWhen')
      && snap.doneWhenHash === '' && JSON.stringify(snap.doneWhenLines) === '[]',
    );
    const recoveredFull = (promptText, snapAfter, followUp) => (
      promptText.includes('Done when: G1: unseen condition')
      && !promptText.includes('Changed: wording or confirmation only.')
      && snapAfter && snapAfter.goalHash === expectedAfterHash && !snapAfter.partial
      && !followUp.includes('Project Goal')
    );

    report.check('E8 L2: omitted or cut Now: G1 records doneWhen omitted (empty hash/lines); removing Now: while keeping G1 recovers G1, writes full hash, and emits nothing on follow-up',
      startOmit.length <= SESSION_START_MAX_CHARS && !startOmit.includes('Now:')
      && isUnseenNowSnap(snapOmit1) && recoveredFull(promptOmit1, snapOmit2, promptOmit2)
      && claudeStartCut.length <= SESSION_START_MAX_CHARS && claudeStartCut.includes('Now:') && claudeStartCut.includes('chars cut]')
      && isUnseenNowSnap(claudeSnapCut1) && recoveredFull(claudePromptCut1, claudeSnapCut2, claudePromptCut2)
      && beforeRules(codexCompactCut).length <= 9000 && codexCompactCut.includes('Now:') && codexCompactCut.includes('chars cut]')
      && isUnseenNowSnap(codexSnapCut1) && recoveredFull(codexPromptCut1, codexSnapCut2, codexPromptCut2),
      JSON.stringify({
        startOmitLen: startOmit.length, startOmitHasNow: startOmit.includes('Now:'),
        snapOmit1, snapOmit2HashOk: snapOmit2 && snapOmit2.goalHash === expectedAfterHash,
        promptOmit1: promptOmit1.slice(0, 300), promptOmit2HasGoal: promptOmit2.includes('Project Goal'),
        claudeSnapCut1, claudeSnapCut2HashOk: claudeSnapCut2 && claudeSnapCut2.goalHash === expectedAfterHash,
        claudePromptCut1: claudePromptCut1.slice(0, 300),
        codexSnapCut1, codexSnapCut2HashOk: codexSnapCut2 && codexSnapCut2.goalHash === expectedAfterHash,
        codexPromptCut1: codexPromptCut1.slice(0, 300),
      }));
  }
}

report.finish();
