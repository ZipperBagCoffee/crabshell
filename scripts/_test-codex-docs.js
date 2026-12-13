'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell document skills '));
try {
const installed = path.join(temp, 'plugin location with spaces');
const consumer = path.join(temp, 'ordinary project with spaces');
fs.mkdirSync(path.join(installed, 'scripts'), { recursive: true });
fs.mkdirSync(consumer);
// codex-docs.js and every project module it loads, followed through its relative
// require calls, so the copy matches what the installed tool needs.
function requireClosure(entry) {
  const found = new Set();
  const visit = file => {
    const relative = path.relative(__dirname, file);
    if (found.has(relative)) return;
    found.add(relative);
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      visit(require.resolve(path.resolve(path.dirname(file), match[1])));
    }
  };
  visit(path.join(__dirname, entry));
  return [...found];
}
for (const file of requireClosure('codex-docs.js')) {
  fs.mkdirSync(path.dirname(path.join(installed, 'scripts', file)), { recursive: true });
  fs.copyFileSync(path.join(__dirname, file), path.join(installed, 'scripts', file));
}
// Run the documented creation commands in order. A discussion alone must
// supply everything the next skill needs to create a ticket.
const skills = ['discussing', 'ticketing', 'investigating', 'hotfix', 'knowledge', 'regressing'];
let passed = 0;
let discussionId;
for (const skill of skills) {
  const source = path.join(__dirname, '..', 'codex-skills', skill);
  const target = path.join(installed, 'codex-skills', skill);
  fs.mkdirSync(path.join(target, 'scripts'), { recursive: true });
  for (const file of ['SKILL.md', 'scripts/codex-docs.js']) {
    fs.copyFileSync(path.join(source, file), path.join(target, file));
  }
  const text = fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8');
  const commands = text.split(/\r?\n/).filter(line => line.startsWith('node '));
  assert.ok(commands.length, `${skill}: no documented invocation`);
  for (const command of commands) {
    const expanded = command.replaceAll('{SKILL_DIR}', target).replaceAll('{PROJECT_ROOT}', consumer);
    const tokens = expanded.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)
      .map(token => token.replace(/["']/g, ''));
    assert.strictEqual(tokens.shift(), 'node');
    // Run from both the consumer and plugin directories. The target must never
    // depend on cwd, CLAUDE_PROJECT_DIR, or a source scripts directory there.
    for (const cwd of [consumer, installed]) {
      const result = spawnSync(process.execPath, tokens, {
        cwd, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, CLAUDE_PROJECT_DIR: installed },
      });
      assert.strictEqual(result.status, 0, `${skill}: ${result.stderr}`);
      const relative = result.stdout.trim();
      const document = path.resolve(consumer, relative);
      assert.ok(document.startsWith(path.join(consumer, '.crabshell') + path.sep), relative);
      const content = fs.readFileSync(document, 'utf8');
      assert.ok(content.includes('type:'), `${skill}: generated document missing`);
      if (skill === 'discussing' && !discussionId) {
        discussionId = /^id: (D\d+)$/m.exec(content)[1];
      }
      if (skill === 'ticketing') {
        assert.ok(path.basename(document).startsWith(`${discussionId}_T`), relative);
        assert.ok(content.includes(`- Parent: ${discussionId}\n`), relative);
        assert.ok(!fs.existsSync(path.join(consumer, '.crabshell', 'plan')), 'a discussion ticket needs no P document');
      }
      assert.ok(fs.readFileSync(path.join(path.dirname(document), 'INDEX.md'), 'utf8').includes(path.basename(document, '.md')));
      assert.ok(!fs.existsSync(path.join(installed, '.crabshell')), 'plugin location must not receive documents');
      assert.ok(!fs.existsSync(path.join(consumer, 'scripts')), 'consumer must not need plugin source scripts');
    }
  }
  const missing = spawnSync(process.execPath, [path.join(target, 'scripts', 'codex-docs.js'), 'discussion', 'missing target'], {
    cwd: installed, encoding: 'utf8', windowsHide: true,
  });
  assert.strictEqual(missing.status, 1);
  assert.match(missing.stderr, /requires --project-dir/);
  assert.ok(!fs.existsSync(path.join(installed, '.crabshell')));
  passed++;
  console.log(`PASS: ${skill} documented commands create consumer documents from both directories; missing target rejected`);
}

// D226: the optional --goal line on D/T/H/I, and a ticket taking its discussion's Goal line.
// A separate consumer, so these documents do not shift the IDs the documented commands use.
{
  const { parseDocGoal } = require('./core/project-memory');
  const project = path.join(temp, 'goal project with spaces');
  fs.mkdirSync(project);
  const tool = path.join(installed, 'codex-skills', 'discussing', 'scripts', 'codex-docs.js');
  const run = args => spawnSync(process.execPath, [tool, ...args, `--project-dir=${project}`], {
    cwd: installed, encoding: 'utf8', windowsHide: true, env: { ...process.env, CLAUDE_PROJECT_DIR: installed },
  });
  const create = args => {
    const result = run(args);
    assert.strictEqual(result.status, 0, `${args.slice(0, 2).join(' ')}: ${result.stderr}`);
    const content = fs.readFileSync(path.resolve(project, result.stdout.trim()), 'utf8');
    return { content, id: /^id: (\S+)$/m.exec(content)[1] };
  };
  const plan = ['--how=a.js changes', '--reader=none: no reader', '--values=none: no values', '--structure=a.js only',
    '--start-state=unchanged', '--user-burden=none: none', '--skills=none: none', '--design-review=none: low risk'];
  const ticketArgs = parent => ['ticket', 'goal ticket', `--parent=${parent}`, '--details=a.js → f → change', '--ac=- [ ] AC1: works'];
  // The section a Goal line sits under: the text between the heading and the next heading.
  const section = (content, heading) => (content.split(`\n## ${heading}\n`)[1] || '').split('\n## ')[0];

  const withGoal = create(['discussion', 'goal discussion', '--intent=serve G1', '--goal=G1 — adds the export', ...plan]);
  assert.match(section(withGoal.content, 'Intent'), /\n\n\*\*Goal:\*\* G1 — adds the export\n/);
  assert.deepStrictEqual([parseDocGoal(withGoal.content).kind, parseDocGoal(withGoal.content).target], ['goal', 'G1']);

  const inherited = create(ticketArgs(withGoal.id));
  assert.match(section(inherited.content, 'Intent'), /\*\*Goal:\*\* G1 — adds the export\n/, 'a ticket without --goal takes its discussion\'s Goal line');
  assert.strictEqual(parseDocGoal(inherited.content).raw, 'G1 — adds the export');

  const own = create([...ticketArgs(withGoal.id), '--goal=S2 — a side goal of G1']);
  assert.match(section(own.content, 'Intent'), /\*\*Goal:\*\* S2 — a side goal of G1\n/, 'an explicit --goal wins');
  assert.ok(!own.content.includes('adds the export'), 'the explicit value replaces the inherited one');
  assert.strictEqual(parseDocGoal(own.content).kind, 'derived');

  const bare = create([...ticketArgs(withGoal.id), '--goal']);
  assert.strictEqual(parseDocGoal(bare.content).raw, 'G1 — adds the export', 'a bare --goal flag still inherits');

  const noGoal = create(['discussion', 'no goal', ...plan]);
  assert.ok(!/Goal:/.test(noGoal.content), 'a discussion without --goal has no Goal line');
  assert.ok(!/Goal:/.test(create(ticketArgs(noGoal.id)).content), 'a discussion without a Goal line gives its ticket none');

  for (const value of ['unset', 'G# | independent']) {
    const placeholder = create(['discussion', `placeholder ${value}`, `--goal=${value}`, ...plan]);
    assert.strictEqual(parseDocGoal(placeholder.content).kind, 'unset');
    assert.ok(!/Goal:/.test(create(ticketArgs(placeholder.id)).content), `a parent Goal of "${value}" is not inherited`);
  }

  const planDir = path.join(project, '.crabshell', 'plan');
  fs.mkdirSync(planDir, { recursive: true });
  fs.writeFileSync(path.join(planDir, 'P001-old-plan.md'), '---\ntype: plan\nid: P001\n---\n\n# P001\n\n**Goal:** G1 — old plan\n', 'utf8');
  const fromPlan = create(['ticket', 'plan ticket', '--parent=P001']);
  assert.ok(!/Goal:/.test(fromPlan.content), 'a plan parent passes no Goal line');
  assert.ok(fromPlan.content.includes('- Parent: P001\n'));

  const refused = run(['ticket', 'no details', `--parent=${withGoal.id}`, '--ac=- [ ] AC1: x', '--goal=G1 — x']);
  assert.strictEqual(refused.status, 1, 'an existing refusal still holds with --goal');
  assert.match(refused.stderr, /needs --details/);

  const hotfix = create(['hotfix', 'goal hotfix', '--problem=wrong label', '--skills=none: text only', '--goal=independent — tooling cleanup']);
  assert.match(section(hotfix.content, 'Problem'), /^wrong label\n\n\*\*Goal:\*\* independent — tooling cleanup\n/);
  assert.strictEqual(parseDocGoal(hotfix.content).kind, 'independent');
  assert.ok(!/Goal:/.test(create(['hotfix', 'plain hotfix', '--skills=none: text only']).content));

  const investigation = create(['investigation', 'goal investigation', '--topic=which format', '--goal=informs G1 — which export format users need']);
  assert.match(section(investigation.content, 'Topic'), /^which format\n\n\*\*Goal:\*\* informs G1 — which export format users need\n/);
  assert.deepStrictEqual([parseDocGoal(investigation.content).kind, parseDocGoal(investigation.content).target], ['informs', 'G1']);
  assert.ok(!/Goal:/.test(create(['investigation', 'plain investigation']).content));

  assert.ok(!fs.existsSync(path.join(installed, '.crabshell')), 'plugin location must not receive documents');
  passed++;
  console.log('PASS: --goal writes the Goal line on D/H/I; a ticket takes its own --goal or its discussion\'s Goal line, never a plan\'s or a placeholder; refusals still hold');
}
console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
