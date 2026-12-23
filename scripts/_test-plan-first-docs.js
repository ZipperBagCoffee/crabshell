'use strict';
// D123 T1: the document skills plan in the discussion before tickets, tickets
// carry the plan's specifics, and the result is compared with the discussion.
// Structural checks on the skill text (static); the enforcement code is tested
// in _test-plan-first-guards.js.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');

const report = h.createReporter('plan-first-docs');
const root = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const discussing = read('skills/discussing/SKILL.md');
const ticketing = read('skills/ticketing/SKILL.md');
const template = read('skills/ticketing/references/ticket-template.md');
const codex = name => read(`codex-skills/${name}/SKILL.md`);

const PLAN_FIELDS = ['Approach', 'Changes (file → what)', 'Order', 'Rejected alternatives', 'Risks', 'Reader Structure', 'Analysis', 'Intent Check', 'User confirmation'];
const planBlock = (discussing.match(/\n## Plan\n[\s\S]*?(?=\n```)/) || [''])[0];
report.check('PF1 the Plan example has every field including Tickets; the creation tool puts Plan before the log',
  Boolean(planBlock) && [...PLAN_FIELDS, 'Tickets'].every(field => planBlock.includes(`**${field}:**`))
  && /## Plan[\s\S]*## Discussion Log/.test(read('scripts/codex-docs.js')),
  PLAN_FIELDS.filter(field => !planBlock.includes(`**${field}:**`)).join(', '));
// D216: the body is the current state (IA, Out of Scope, Plan change when a decision does), the log its history.
report.check('PF2 decisions change the discussion body at once (also after tickets), with the log naming the change',
  /The body is the current state, the log is its history\.\*\*[^\n]*before or after tickets exist/.test(discussing) && !/Never modify existing content/.test(discussing));
report.check('PF3 creating a discussion ends by asking for the Plan and the user\'s confirmation before tickets',
  /Show the Plan[\s\S]*?User confirmation[\s\S]*?until confirmed[\s\S]*?\/ticketing/.test(discussing.split('## Update Mode')[0]));
report.check('PF4 ticketing stops when the parent discussion has no filled Plan and user confirmation',
  /Step 1[\s\S]*?(STOP|stop)[^\n]*Plan/.test(ticketing.slice(ticketing.indexOf('### Step 1'), ticketing.indexOf('### Step 2'))) && !/should hold the Analysis/.test(ticketing));
// Headings only: the step text also names these sections in backticks.
const heading = name => template.search(new RegExp(`\\n## ${name}\\n`));
report.check('PF5 the ticket template carries Implementation Details (after Scope) and an Intent Fidelity result section (before Final Verification)',
  heading('Scope') > 0 && heading('Scope') < heading('Implementation Details') && heading('Implementation Details') < heading('Acceptance Criteria')
  && heading('Verification Results') < heading('Intent Fidelity') && heading('Intent Fidelity') < heading('Final Verification')
  && /\n## Intent Fidelity\n\(placeholder/.test(template));
report.check('PF6 the ticket template says how to fill Intent Fidelity and blocks an unapproved departure',
  /\| Discussion item \(IA-n \/ Plan decision\) \| Result \| Deviation \(none\/partial\/departed\) \| Evidence \| Reason \/ user approval \|/.test(template)
  && /departed[^\n]*without[^\n]*approval[^\n]*not[^\n]*verified/i.test(template));
// D236: criteria are results the user gets, and only an evidenced last pass verifies a ticket.
const RECORD_TEXTS = { template, ticketing, codex: codex('ticketing'), pipeline: read('skills/discussing/references/pipeline.md') };
report.check('PF7 ticket texts on both hosts split criteria by result, count the last verdict and keep fail or left at done',
  [template, ticketing, codex('ticketing')].every(text => /can fail separately/.test(text)) && Object.values(RECORD_TEXTS).every(text => /last verdict/.test(text) && /stays `?done/.test(text)),
  Object.keys(RECORD_TEXTS).filter(name => !/last verdict/.test(RECORD_TEXTS[name]) || !/stays `?done/.test(RECORD_TEXTS[name])).join(', '));
report.check('PF8 (D237) ticket texts on both hosts give the approval form of a departed row, and keep any other answer at done',
  Object.values(RECORD_TEXTS).every(text => text.includes('approved by user: <what>, <YYYY-MM-DD>') && /refusal, a pending answer or another agent's report[^\n]*stays `?done/.test(text)),
  Object.keys(RECORD_TEXTS).filter(name => !RECORD_TEXTS[name].includes('approved by user: <what>, <YYYY-MM-DD>')).join(', '));
report.check('PF9 no skill on either host tells the model to build first and record later',
  [discussing, ticketing, read('skills/hotfix/SKILL.md'), read('skills/planning/SKILL.md'),
    ...['discussing', 'ticketing', 'planning', 'hotfix'].map(codex), read('scripts/init.js')]
    .every(text => !/record after doing|directly-performed|do the work directly and record it|After applying and verifying the change, create/i.test(text)));
report.check('PF10 Codex discussing takes the Plan (--how) and Codex ticketing requires --details',
  /--how=/.test(codex('discussing')) && /--details=/.test(codex('ticketing')) && /Intent Fidelity/.test(codex('ticketing')));

report.finish();
