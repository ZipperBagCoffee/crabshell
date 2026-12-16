'use strict';
// D119 P183: a ticket may have a discussion as its parent (D###_T###) as well as a
// plan (P###_T###, kept for existing documents). Every guard must treat both the
// same way — a pattern that only knows P would skip D tickets without an error.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');

const root = h.makeWorkRoot('d-parent-tickets');
const report = h.createReporter('d-parent-tickets');
const CRAB = '.crab' + 'shell';

function project(name) {
  const dir = h.makeProject(root, name);
  fs.mkdirSync(path.join(dir, CRAB, 'ticket'), { recursive: true });
  return dir;
}
function doc(dir, folder, name, body) {
  fs.mkdirSync(path.join(dir, CRAB, folder), { recursive: true });
  fs.writeFileSync(path.join(dir, CRAB, folder, name), body);
}

for (const parent of ['P001', 'D001']) {
  const kind = parent.startsWith('P') ? 'plan parent (pinned)' : 'discussion parent';
  const id = `${parent}_T001`;
  {
    const { validatePendingSections } = require('./log-guard');
    const pending = validatePendingSections('## Execution Results\n(placeholder — parent writes implementation evidence here)\n', id);
    report.check(`L2 ${kind}: log-guard flags a ticket whose result sections are still pending`, pending.valid === false, JSON.stringify(pending).slice(0, 160));
  }
}

// The Codex document tool creates discussion-parent tickets; the plan form stays.
{
  const dir = project('codex-docs');
  // Contract change (v21.135.0): a discussion-parent ticket needs the discussion's
  // plan and --details (its part of it); _test-plan-first-guards.js covers refusals.
  doc(dir, 'discussion', 'D001-topic.md', '# D001 - topic\n\n## Plan\n**Approach:** probe\n**Reader Structure:** none: no visible result\n**Values:** none: no new names or numbers\n**Structure:** one function\n**Start state:** old discussions keep their tickets\n**User burden:** none: nothing to do\n**Skills:** none: no skill applies\n**Design review:** none: low risk\n**User confirmation:** approved in fixture\n');
  doc(dir, 'plan', 'P001-plan.md', '# P001 - plan\n');
  const run = args => spawnSync(process.execPath, [path.join(__dirname, 'codex-docs.js'), ...args, `--project-dir=${dir}`], { cwd: dir, encoding: 'utf8', windowsHide: true });
  const d = run(['ticket', 'Discussion child', '--parent=D001', '--details=scripts/a.js → probe', '--ac=- [ ] AC1: probe']);
  const dFile = fs.readdirSync(path.join(dir, CRAB, 'ticket')).find(f => f.startsWith('D001_T001-'));
  report.check('C1 codex-docs creates D001_T001 for --parent=D001', d.status === 0 && Boolean(dFile), `status=${d.status} ${d.stderr.slice(0, 160)}`);
  const p = run(['ticket', 'Plan child', '--plan=P001']);
  const pFile = fs.readdirSync(path.join(dir, CRAB, 'ticket')).find(f => f.startsWith('P001_T001-'));
  report.check('C2 control: codex-docs still creates P001_T001 for --plan=P001', p.status === 0 && Boolean(pFile), `status=${p.status} ${p.stderr.slice(0, 160)}`);
  const index = fs.existsSync(path.join(dir, CRAB, 'ticket', 'INDEX.md')) ? fs.readFileSync(path.join(dir, CRAB, 'ticket', 'INDEX.md'), 'utf8') : '';
  report.check('C3 the ticket INDEX lists the discussion-parent ticket with its parent', /D001_T001/.test(index) && /\| D001 \|/.test(index), index.slice(-200));
  const before = fs.readdirSync(path.join(dir, CRAB, 'ticket')).length;
  const missing = run(['ticket', 'Orphan', '--parent=D999']);
  report.check('C4 a parent that does not exist is refused without writing a ticket', missing.status === 1 && /does not exist/.test(missing.stderr) && fs.readdirSync(path.join(dir, CRAB, 'ticket')).length === before, `status=${missing.status} ${missing.stderr.slice(0, 160)}`);
}

// One definition of the ticket ID shape: guards and the document tool derive it.
{
  const literal = /P\\d\{3\}_T\\d\{3\}|\\bP\\d\{3\}\\b/;
  const users = ['log-guard.js', 'codex-docs.js']
    .filter(file => literal.test(fs.readFileSync(path.join(__dirname, file), 'utf8')));
  report.check('S1 no guard or document tool retypes the plan-only ticket ID pattern', users.length === 0, users.join(' '));
}

report.finish();
