'use strict';
// D145_T002: the skill texts match what the plugin does now: the plan's design lines
// (plan-entry DESIGN_FIELDS) are in both discussing texts, and both ticketing skills
// require them. D168: checks that retired wording stays out were removed (they watched
// old text, not what the plugin does).

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DESIGN_FIELDS } = require('./core/plan-entry');

const REPO = path.join(__dirname, '..');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name}: ${String(error.message).split('\n')[0]}`); }
}
function markdownFiles(dir) {
  const out = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...markdownFiles(full));
    else if (item.name.endsWith('.md')) out.push(full);
  }
  return out;
}
const skillFiles = ['skills', 'codex-skills'].flatMap(dir => markdownFiles(path.join(REPO, dir)));
const read = rel => fs.readFileSync(path.join(REPO, rel), 'utf8');
const rel = file => path.relative(REPO, file).replace(/\\/g, '/');

test('both discussing texts carry every design line of the plan', () => {
  const claude = read('skills/discussing/SKILL.md');
  const codex = read('codex-skills/discussing/SKILL.md');
  const missing = [];
  for (const field of DESIGN_FIELDS) {
    if (!claude.includes(`**${field}:**`)) missing.push(`skills/discussing/SKILL.md template: ${field}`);
    if (!codex.includes(field)) missing.push(`codex-skills/discussing/SKILL.md: ${field}`);
  }
  assert.deepStrictEqual(missing, []);
});

test('both hosts describe a parseable Plan block and single-command creation', () => {
  const { planTickets } = require('./core/plan-entry');
  for (const base of ['skills', 'codex-skills']) {
    const discussion = read(base + '/discussing/SKILL.md');
    const example = discussion.match(/^\*\*Tickets:\*\*$[\s\S]*?(?=\n```)/m);
    const [item] = planTickets('## Plan\n' + example[0]);
    assert.ok(item.details.includes('\n') && item.ac.includes('AC1:') && item.scope && item.verification);
    const ticket = read(base + '/ticketing/SKILL.md');
    assert.ok(ticket.includes('**Tickets:**') && ticket.includes('codex-docs.js" tickets --parent='));
    assert.ok(discussion.includes('tickets --parent='));
  }
  for (const skill of ['discussing', 'ticketing', 'hotfix']) {
    const create = read('skills/' + skill + '/SKILL.md').split(/## (?:Mode B: )?Update Mode/)[0];
    assert.ok(/"\{NODE_PATH\}" "\{SCRIPTS_PATH\}\/codex-docs\.js" .*--project-dir="\{PROJECT_DIR\}"/.test(create), skill);
    assert.ok(!/highest (?:number|\+ 1)|Append (?:this )?row to|Ensure .*folder exists/.test(create), skill);
  }
});

test('manual forms, shell arguments and ticket creation are explicit', () => {
  for (const [name, prefix] of [['discussing', 'D'], ['hotfix', 'H']]) {
    const skill = read('skills/' + name + '/SKILL.md');
    assert.ok(skill.includes('If shell permission is denied, use Write') && skill.includes('**Document-first rule:**'));
    assert.ok(skill.includes('| [[' + prefix + '{NNN}-{slug}|' + prefix + '{NNN}]] | {title} |'));
  }
  for (const file of ['skills/hotfix/SKILL.md', 'skills/discussing/references/pipeline.md',
    ...['skills', 'codex-skills'].flatMap(base => ['discussing', 'ticketing'].map(name => base + '/' + name + '/SKILL.md'))]) {
    const text = read(file);
    assert.match(text, /backticks.*\$.*quoted arguments.*Edit/);
    if (!file.includes('hotfix')) assert.match(text, /tickets --parent=D001/);
    if (file.includes('discussing')) assert.match(text, /\[Project\].*;.*Edit after creation/);
  }
});

test('ticketing texts say a new ticket needs the design lines', () => {
  const missing = ['skills/ticketing/SKILL.md', 'codex-skills/ticketing/SKILL.md']
    .filter(file => !/design lines/i.test(read(file)));
  assert.deepStrictEqual(missing, []);
});

test('both discussing texts keep independent same-or-higher-tier Design review and user-requested interview override (D229)', () => {
  for (const file of ['skills/discussing/SKILL.md', 'codex-skills/discussing/SKILL.md']) {
    const text = read(file);
    assert.ok(/same or (?:a )?higher model tier/i.test(text), `${file}: missing model-tier requirement`);
    assert.ok(/did not write the plan/i.test(text), `${file}: missing reviewer independence`);
    assert.ok(/none: reversible internal structure/i.test(text), `${file}: missing reversible exception`);
    assert.ok(/unless the user explicitly asks/i.test(text), `${file}: missing explicit interview override`);
  }
});

test('all skills and codex-skills SKILL.md frontmatter descriptions avoid unquoted YAML hazards', () => {
  const problems = [];
  for (const dir of ['skills', 'codex-skills']) {
    for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(REPO, dir, entry.name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!fm) { problems.push(`${rel(file)}: missing frontmatter`); continue; }
      const dm = fm[1].match(/^description:\s*(.+)$/m);
      if (!dm) { problems.push(`${rel(file)}: missing description`); continue; }
      const raw = dm[1].trim();
      if (!raw.startsWith('"') && !raw.startsWith("'") && !raw.startsWith('>') && !raw.startsWith('|')) {
        if (/:\s/.test(raw)) problems.push(`${rel(file)}: unquoted ": " in description`);
        if (/\s#/.test(raw)) problems.push(`${rel(file)}: unquoted " #" comment in description`);
      }
    }
  }
  assert.deepStrictEqual(problems, []);
});

test('every shipped skill opens with its must-do steps, and both making-skills texts are one text (D252)', () => {
  const problems = [];
  for (const dir of ['skills', 'codex-skills']) {
    for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const file = path.join(REPO, dir, entry.name, 'SKILL.md');
      if (!entry.isDirectory() || !fs.existsSync(file)) continue;
      const section = fs.readFileSync(file, 'utf8').match(/^## Must Do\r?\n([\s\S]*?)(?=^## )/m);
      const steps = section ? section[1].split(/\r?\n/).filter(line => line.startsWith('- ')) : [];
      if (!steps.length || steps.length > 5) problems.push(`${rel(file)}: ${steps.length} must-do steps`);
      steps.forEach((line, i) => {
        if (!line.startsWith(`- M${i + 1}: `) || !/ Leaves: \S/.test(line)) problems.push(`${rel(file)}: ${line.slice(0, 60)}`);
      });
    }
  }
  assert.deepStrictEqual(problems, []);
  assert.strictEqual(read('codex-skills/making-skills/SKILL.md'), read('skills/making-skills/SKILL.md'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
