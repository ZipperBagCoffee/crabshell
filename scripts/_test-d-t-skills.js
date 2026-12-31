'use strict';
// D119 P183: the document workflow is D (a discussion that carries the plan) -> T.
// Skill documents are instructions, not code, so these checks are structural: they
// check D-parent tickets, legacy plan logs and small hotfixes on each host.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { syncClaudeMdRules } = require('./core/rules-text');

const ROOT = path.resolve(__dirname, '..');
const report = h.createReporter('d-t-skills');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

{
  const claude = read('skills/ticketing/SKILL.md');
  const codex = read('codex-skills/ticketing/SKILL.md');
  report.check('TK1 Claude ticketing: a discussion may be the parent, and a discussion parent is not concluded by the cascade',
    /\/ticketing D\d{3}/.test(claude) && /discussion parent[^.\n]*(never|not) conclude/i.test(claude));
  report.check('TK2 Codex ticketing: --parent with a discussion ID', /--parent=/.test(codex) && /D\d{3}_T\d{3}/.test(codex));
  const { DOC_TYPES } = require('./core/doc-types');
  const toolHeader = DOC_TYPES.find(type => type.dir === 'ticket').indexColumns;
  report.check('TK4 Claude delegates the ticket INDEX to the shared tool whose last column is Parent',
    /codex-docs\.js" tickets --parent=/.test(claude) && /ticket INDEX rows/.test(claude)
    && toolHeader.at(-1) === 'Parent' && !/Append row to/.test(claude), toolHeader.join(','));
}
{
  const claude = read('skills/planning/SKILL.md');
  const codex = read('codex-skills/planning/SKILL.md');
  report.check('PL1 Claude planning: new plans go into the discussion; updating an existing P### stays', /new plans?[^.\n]*discussion/i.test(claude) && /\/planning P\d{3}/.test(claude));
  const description = text => text.match(/^description: (.+)$/m)?.[1] || '';
  report.check('PL2 Codex reserves planning for an existing P log and delegates new work to discussing and ticketing',
    /only.*log.*existing.*P\d{3}/i.test(description(codex)) && /discussing[\s\S]*ticketing/.test(codex)
    && !/^node /m.test(codex));
  report.check('PL3 the Codex skill list directs new plans to discussing and confirmed discussions to ticketing',
    /plan.*ticketing/i.test(description(read('codex-skills/discussing/SKILL.md')))
    && /confirm.*discussion/i.test(description(read('codex-skills/ticketing/SKILL.md'))));
}
{
  const claude = read('skills/hotfix/SKILL.md');
  const codex = read('codex-skills/hotfix/SKILL.md');
  report.check('HF1 Claude hotfix: a small change gets a new H document (in-progress, Skills line); larger work is a discussion with one ticket; updating an existing H### stays', /status: in-progress/.test(claude) && /\*\*Skills:\*\*/.test(claude) && /one ticket/i.test(claude) && /\/hotfix H\d{3}/.test(claude));
  report.check('HF2 Codex hotfix: a small change runs codex-docs.js hotfix with --skills; larger work is a discussion with one ticket', /one ticket/i.test(codex) && /codex-docs\.js" hotfix /.test(codex) && /--skills=/.test(codex));
}
{
  const claude = read('skills/discussing/SKILL.md');
  report.check('DS1 Claude discussing: confirmed plans and discussion-parent tickets are part of the discussion', /User confirmation/i.test(claude) && /D\{?NNN\}?_T/.test(claude));
  // D250: a ban an agent wrote under Out of Scope was later handed on as the user's.
  const proposal = /an exclusion of your own is a proposal to ask about, not an entry/;
  report.check('DS2 discussing on both hosts: Out of Scope holds only what the user excluded',
    /\*\*Out of Scope:\*\* What did the user exclude\?/.test(claude) && proposal.test(claude) && /\{only what the user excluded; "none stated"/.test(claude)
    && /`## Out of Scope`: only what the user excluded/.test(read('codex-skills/discussing/SKILL.md')) && proposal.test(read('codex-skills/discussing/SKILL.md')));
  // D251: a comparison written as a criterion was met by a sheet while the mismatch stayed.
  const matching = /For work that must match a reference, criteria name what in the result must match it and what must be kept; a comparison is a criterion only when the user asks for one\./;
  report.check('DS3 discussing on both hosts: criteria for matching a reference name the match and what is kept, not a comparison',
    matching.test(claude) && matching.test(read('codex-skills/discussing/SKILL.md')));
}
{
  const dir = h.makeProject(h.makeWorkRoot('d-t-skills'), 'rules');
  syncClaudeMdRules(dir);
  const rules = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  const hotfix = read('skills/hotfix/SKILL.md');
  report.check('RU1 rules and hotfix skill: larger one-pass work goes through discussing with one ticket',
    /file-changing work → discussion with confirmed Plan → tickets/.test(rules)
    && /larger one-pass work[^\n]*\/discussing[^\n]*with one ticket/i.test(hotfix)
    && !/hotfix for direct one-pass work/.test(rules));
  report.check('RU2 rules: a discussion with a confirmed Plan, then tickets; a hotfix for a small change; existing P stays readable',
    /discussion with confirmed Plan → tickets/.test(rules) && /small change[^\n]*hotfix written right before editing/i.test(rules)
    && /existing P stay readable/i.test(rules) && /codex-docs\.js" hotfix /.test(hotfix));
}

report.finish();
