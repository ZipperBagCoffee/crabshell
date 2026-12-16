'use strict';
// D119 P180: the rules the plugin writes into CLAUDE.md carry one advisor line and
// the unified wording for the three rules that contradicted the user's global rules;
// the per-prompt injection no longer repeats the project description, which
// SessionStart (and SubagentStart for workers) already load.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { syncRulesToClaudeMd } = require('./inject-rules');
const { convert } = require('./claude-to-agents');
const { SUBAGENT_CHECKLIST } = require('./shared-context');
const { buildFirstTurnContext } = require('./core/first-turn-context');

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const root = h.makeWorkRoot('rules-and-injection');
const report = h.createReporter('rules-and-injection');
const MARKER = 'Fixture concept: widget pipeline for rules-and-injection';

// D221 / D229: advisor decides Verify fix lists; consulted before hard-to-reverse choices (user authorizes); never called by workers.
const ADVISOR = /Advisor: decides Verify fix lists; consult before hard-to-reverse choices \(user still authorizes\); never called by workers\./;
const WORDING = {
  'concise without intros/recaps and without dropping items': /no intros, recaps, repeats, or closings/i,
  'table for items with 2+ attributes, at most 4 bullets': /each carry 2\+ attributes[^\n]*go in a table[^\n]*use bullets \(max 4 per group\)/i,
  'explicit approval before voluntarily reducing scope': /explicit user approval before voluntarily reducing scope/i,
  'never present own standard as user/project requirement': /Never record your own standard as the user's or project's\./i, // D232: pre-D229 Scope sentence (2695f5e^)
  'explicit approval before adding a proposed corrective rule/hook': /ask for explicit approval before adding it/i,
};
const count = (text, re) => (text.match(new RegExp(re.source, 'g')) || []).length;
function wordingGaps(text) {
  const gaps = Object.entries(WORDING).filter(([, re]) => !re.test(text)).map(([name]) => name);
  if (/Accuracy outranks brevity/.test(text)) gaps.push('old "Accuracy outranks brevity" still present');
  return gaps;
}

// 1. Rules written into CLAUDE.md, and the Codex AGENTS.md conversion of that file.
const rulesProject = h.makeProject(root, 'rules');
syncRulesToClaudeMd(rulesProject);
const claudeMd = fs.readFileSync(path.join(rulesProject, 'CLAUDE.md'), 'utf8');
const agentsMd = convert(claudeMd);
report.check('R1 synced CLAUDE.md rules carry exactly one advisor line (each Verify list and before a hard-to-reverse choice, never in workers)',
  count(claudeMd, ADVISOR) === 1, `matches=${count(claudeMd, ADVISOR)}`);
report.check('R2 the subagent checklist and per-turn anchor do not mention the advisor',
  !/advisor/i.test(SUBAGENT_CHECKLIST) && !/advisor/i.test(buildFirstTurnContext(rulesProject)));
report.check('R3 synced CLAUDE.md rules use the unified wording for the three contradicting rules',
  wordingGaps(claudeMd).length === 0, wordingGaps(claudeMd).join(' | '));
report.check('R4 the AGENTS.md conversion keeps the advisor line and the unified wording',
  count(agentsMd, ADVISOR) === 1 && wordingGaps(agentsMd).length === 0, wordingGaps(agentsMd).join(' | '));

// 2. Where the project description is injected.
const project = h.makeProject(root, 'injection');
fs.writeFileSync(path.join(project, '.crabshell', 'project.md'), `# Widget\n${MARKER}\n\n## Constraints\n- keep fixtures small\n`);
const prompt = { hook_event_name: 'UserPromptSubmit', session_id: A, cwd: project, prompt: 'Fix the failing test in src/app.js and commit' };
for (const [idx, script] of ['inject-rules.js', 'adapters/codex/user-prompt-submit.js'].entries()) {
  const hostPrompt = { ...prompt, session_id: `${A}-r${idx}` };
  const out = h.runHook(root, script, [], hostPrompt, project, { CRABSHELL_BACKGROUND: '0' });
  report.check(`R5 ${script} per-prompt context omits the project description and behavioral rule copies`,
    out.status === 0 && !/## Project Concept/.test(out.stdout) && !out.stdout.includes(MARKER) && !/## Crabshell Turn Contract/.test(out.stdout) && !/## Rules Quick-Check/.test(out.stdout),
    `status=${out.status} concept=${/## Project Concept/.test(out.stdout)} marker=${out.stdout.includes(MARKER)}`);
  report.check(`R6 control: ${script} still anchors the project root`,
    /Project Root Anchor/.test(out.stdout));
  report.check(`R7 ${script} per-prompt context does not nag about the advisor`, !/advisor/i.test(out.stdout));
}
{
  const out = h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', session_id: A, cwd: project, source: 'startup' }, project);
  report.check('R8 control: SessionStart loads the same project description as the project overview',
    /## Project Overview/.test(out.stdout) && out.stdout.includes(MARKER), `status=${out.status}`);
}
{
  const out = h.runHook(root, 'subagent-context.js', [], { hook_event_name: 'SubagentStart', session_id: A, cwd: project, agent_id: 'w1', agent_type: 'general-purpose' }, project);
  report.check('R9 control: SubagentStart still gives workers the project concept',
    /## Project Concept/.test(out.stdout) && out.stdout.includes(MARKER), `status=${out.status}`);
}
// 3. D148: this repository's CLAUDE.md carries the source RULES. A RULES change
// must sync CLAUDE.md in the same change (21.153.0 shipped the old block). The
// real sync function judges a temp copy, so the block format is not restated here.
{
  const repoClaudeMd = path.join(__dirname, '..', 'CLAUDE.md');
  const content = fs.readFileSync(repoClaudeMd, 'utf8');
  const copyDir = path.join(root, 'repo-claude-md');
  fs.mkdirSync(copyDir, { recursive: true });
  const copy = path.join(copyDir, 'CLAUDE.md');
  fs.writeFileSync(copy, content);
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(copy, past, past);
  const mtime = fs.statSync(copy).mtimeMs;
  const { RULES } = require('./inject-rules');
  const result = require('./core/claude-md-rules').syncRulesToClaudeMd(copyDir, { rules: RULES });
  const after = fs.readFileSync(copy, 'utf8');
  const firstDiff = after.split('\n').findIndex((line, i) => line !== content.split('\n')[i]);
  report.check('R10 repository CLAUDE.md has no CR line endings (the hook would rewrite the rules block)', !content.includes('\r'));
  report.check('R11 repository CLAUDE.md rules block equals RULES (run syncRulesToClaudeMd from the source checkout)',
    !result.error && result.written === false && after === content && fs.statSync(copy).mtimeMs === mtime,
    `written=${result.written} error=${result.error} firstDifferentLine=${firstDiff + 1}`);
}

report.finish();
