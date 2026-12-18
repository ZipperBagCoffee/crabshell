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
// D233: one discussion is open at a time. These tests need several in one project, so before a
// command runs, every discussion but `keep` is marked closed in the INDEX.
function setOpen(projectDir, keep = null) {
  const file = path.join(projectDir, '.crabshell', 'discussion', 'INDEX.md');
  if (!fs.existsSync(file)) return;
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').map(line => {
    const id = (line.match(/\|(D\d{3})\]\]/) || [])[1];
    if (!id) return line;
    return id === keep ? line.replace('| concluded |', '| open |') : line.replace('| open |', '| concluded |');
  }).join('\n'));
}
const parentOf = args => (args.map(arg => String(arg).match(/^--parent=.*?(D\d{3})/)).find(Boolean) || [])[1] || null;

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
const templatePath = 'skills/ticketing/references/ticket-template.md';
fs.mkdirSync(path.dirname(path.join(installed, templatePath)), { recursive: true });
fs.copyFileSync(path.join(__dirname, '..', templatePath), path.join(installed, templatePath));

function checkHeadings(content, type) {
  const file = type === 'ticket' ? templatePath : 'skills/' + (type === 'discussion' ? 'discussing' : 'hotfix') + '/SKILL.md';
  const skill = fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
  const start = skill.indexOf('\ntype: ' + type + '\n');
  assert.ok(start > 0, file);
  const template = skill.slice(start, skill.indexOf('\n```', start));
  // The first log entry carries a timestamp. Compare its title, too.
  const headings = text => text.split(/\r?\n/).filter(line => /^#{2,4} /.test(line))
    .map(line => line.replace(/^### \[[^\]]+\] /, '### '));
  const expected = headings(template);
  assert.deepStrictEqual(headings(content), expected, type);
}

// Run the documented creation commands in order. A discussion alone must
// supply everything the next skill needs to create a ticket.
const skills = ['discussing', 'ticketing', 'investigating', 'hotfix', 'knowledge'];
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
      if (tokens[1] === 'discussion') setOpen(consumer);
      else if (/^tickets?$/.test(tokens[1])) setOpen(consumer, parentOf(tokens));
      const result = spawnSync(process.execPath, tokens, {
        cwd, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, CLAUDE_PROJECT_DIR: installed },
      });
      assert.strictEqual(result.status, 0, `${skill}: ${result.stderr}`);
      const [relative, ...hints] = result.stdout.trim().split(/\r?\n/);
      for (const line of hints) assert.match(line, /^Next: open skills before editing: .+/);
      if (tokens[1] === 'tickets' && cwd === installed) {
        assert.match(relative, /^0 tickets created/);
        assert.ok(!fs.existsSync(path.join(installed, '.crabshell')));
        continue;
      }
      const document = path.resolve(consumer, relative);
      assert.ok(document.startsWith(path.join(consumer, '.crabshell') + path.sep), relative);
      const content = fs.readFileSync(document, 'utf8');
      assert.ok(content.includes('type:'), `${skill}: generated document missing`);
      if (skill === 'discussing' && !discussionId) {
        discussionId = /^id: (D\d+)$/m.exec(content)[1];
        assert.match(content, /## Plan[\s\S]*## Discussion Log/);
        const block = text.match(/^\*\*Tickets:\*\*$[\s\S]*?(?=\n```)/m)[0];
        fs.writeFileSync(document, content.replace('## Plan\n', '## Plan\n' + block.replace('pending', 'approved for test') + '\n'));
      }
      if (skill === 'ticketing') {
        checkHeadings(content, 'ticket');
        assert.match(fs.readFileSync(path.join(path.dirname(document), 'INDEX.md'), 'utf8'), /^\| ID .*\| Parent \|$/m);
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
    if (args[0] === 'discussion') setOpen(project);
    else if (args[0] === 'ticket') setOpen(project, parentOf(args));
    const result = run(args);
    assert.strictEqual(result.status, 0, `${args.slice(0, 2).join(' ')}: ${result.stderr}`);
    const content = fs.readFileSync(path.resolve(project, result.stdout.trim()), 'utf8');
    return { content, id: /^id: (\S+)$/m.exec(content)[1] };
  };
  const plan = ['--how=a.js changes\n**User confirmation:** approved for test', '--reader=none: no reader', '--values=none: no values', '--structure=a.js only',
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
  checkHeadings(create(ticketArgs(withGoal.id)).content, 'ticket');
  checkHeadings(create(ticketArgs(noGoal.id)).content, 'ticket');
  assert.doesNotMatch(bare.content, /^### Next Direction/m);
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

  setOpen(project, withGoal.id);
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
// Run the shared skill commands against real projects, from outside the project.
{
  const { splitShellWords } = require('./_test-doc-commands');
  const { splitIndexRow } = require('./core/index-rows');
  const direct = path.join(installed, 'scripts', 'codex-docs.js');
  const project = path.join(temp, 'batch project');
  const storage = path.join(project, '.crabshell');
  fs.mkdirSync(project);
  const invoke = (tokens, env = {}) => spawnSync(process.execPath, tokens, {
    cwd: installed, encoding: 'utf8', windowsHide: true, env: { ...process.env, CLAUDE_PROJECT_DIR: '', ...env },
  });
  const run = (...args) => invoke([direct, ...args, '--project-dir=' + project]);
  function documented(skill, command) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'skills', skill, 'SKILL.md'), 'utf8');
    const line = text.split(/\r?\n/).find(s => s.includes('codex-docs.js" ' + command + ' '));
    const tokens = splitShellWords(line.replace('{SCRIPTS_PATH}', path.dirname(direct)).replace('{PROJECT_DIR}', project));
    assert.strictEqual(tokens.shift(), '{NODE_PATH}');
    const result = invoke(tokens);
    assert.strictEqual(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  const read = file => fs.readFileSync(path.join(project, file), 'utf8');
  const discussion = documented('discussing', 'discussion');
  const base = read(discussion);
  checkHeadings(base, 'discussion');
  const dIndex = '.crabshell/discussion/INDEX.md';
  const tIndex = '.crabshell/ticket/INDEX.md';
  const plan = [
    '**Approach:** export',
    '**Reader Structure:** none: internal',
    '**Values:** CSV format', '**Structure:** one writer', '**Start state:** unchanged',
    '**User burden:** none: built in', '**Skills:**', '- verifying: run export', '- structuring: review output',
    '**Design review:** reviewed',
    '**Tickets:**',
    '- T1: Save rows',
    '  - Scope: saved records',
    '  - Details: src/a.js → save rows',
    '    **Kind:** wrong separator', '', '    ### Example', '    tests/a.js → test separators',
    '  - [ ] AC1: rows saved', '  - [ ] AC2: empty input handled',
    '  - Verification: run export',
    '', '- T2: 파일 검사', '  - Details:', '    src/b.js → check files', '  - [ ] AC1: file checked',
    '**Order:** first save, then check', '- T3: This belongs to Order',
  ].join('\n');
  const setPlan = value => fs.writeFileSync(path.join(project, discussion), base.replace(/## Plan\n[\s\S]*?(?=\n## Closing Check)/, '## Plan\n' + value + '\n'));
  const initial = read(dIndex);
  const bad = [
    [plan.split('**Tickets:**')[0], /Tickets/],
    [plan.replace('AC1: file', 'file'), /AC1/],
    [plan.replace('src/b.js → check files', 'TBD.'), /details/i],
    [plan.replace('src/b.js → check files', '{file and function}'), /details/i],
    [plan.replace('src/b.js → check files', '(placeholder — later)'), /details/i],
    [plan.replace('one writer', ''), /Structure/],
    [plan.replace('  - Details: src', '- Details: src'), /T1/],
    [plan.replace('- T2:', '- T1:'), /duplicate/],
    [plan.replace('파일 검사', 'SAVE   ROWS'), /duplicate ticket title/i],
    [plan.replace('Save rows', '파일 검사'.normalize('NFD')), /duplicate ticket title/i],
    [plan.replace('  - [ ] AC1: file checked', ''), /numbered criteria/],
  ];
  for (const [value, reason] of bad) {
    setPlan(value);
    const result = run('tickets', '--parent=D001');
    assert.strictEqual(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, reason);
    assert.strictEqual(result.stdout, '');
    assert.deepStrictEqual(fs.readdirSync(storage), ['discussion']);
    assert.strictEqual(read(dIndex), initial);
    console.log('  refused:', result.stderr.trim().split('\n')[0].slice(0, 170));
  }
  setPlan(plan);
  for (const args of [['ticket', 'bad', '--parent=D001', '--details={change}', '--ac=- [ ] AC1: ok'],
    ['hotfix', 'bad', '--skills=TBD'], ['hotfix', 'bad', '--skills={skill}: {how}']]) {
    const result = run(...args);
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /details|skills/i);
  }
  for (const extra of [[], ['--project-dir=relative']]) {
    const result = invoke([direct, 'tickets', '--parent=D001', ...extra]);
    assert.strictEqual(result.status, 1);
    assert.match(result.stderr, /requires --project-dir/);
  }
  assert.deepStrictEqual(fs.readdirSync(storage), ['discussion']);
  assert.ok(!fs.existsSync(path.join(installed, '.crabshell')));
  passed++;
  console.log('PASS: invalid batch, placeholder, target and single-command refusals leave no partial files or rows');

  // The skill checks approval. The CLI and docs-guard accept the same design without a confirmation field.
  assert.ok(!read(discussion).includes('**User confirmation:**'));
  const hint = 'Next: open skills before editing: verifying, structuring';
  const paths = documented('ticketing', 'tickets').split(/\r?\n/);
  assert.strictEqual(paths.pop(), hint);
  assert.strictEqual(paths.length, 2);
  const korean = 'D001_T002-파일-검사.md';
  assert.strictEqual(path.basename(paths[1]), korean);
  const diskName = fs.readdirSync(path.join(storage, 'ticket')).find(name => name.startsWith('D001_T002-'));
  assert.strictEqual(diskName, diskName.normalize('NFC'));
  assert.match(fs.readFileSync(path.join(storage, 'ticket', korean), 'utf8'), /title: "파일 검사"/);
  passed++;
  console.log('PASS: batch without a confirmation field creates a Korean ticket readable by NFC name and prints one skills hint');
  assert.match(read(paths[0]), /## Scope\nsaved records\n/);
  assert.match(read(paths[0]), /src\/a\.js → save rows\n\*\*Kind:\*\* wrong separator\n### Example\ntests\/a.js/);
  assert.match(read(paths[0]), /AC2: empty input handled\n\n## Verification\nrun export/);
  assert.match(read(paths[1]), /## Implementation Details\nsrc\/b.js → check files/);
  assert.ok(!read(paths[1]).includes('belongs to Order'));
  assert.ok(paths.every(file => !read(file).includes('Created from Codex')));
  const link = (file, id) => '[[' + path.basename(file, '.md') + '\\|' + id + ']]';
  for (const [i, file] of paths.entries()) {
    const id = 'D001_T00' + (i + 1);
    assert.ok(read(tIndex).includes(link(file, id).replace('\\|', '|')));
    assert.ok(read(dIndex).includes(link(file, id)));
  }
  const snapshot = () => [discussion, dIndex, tIndex, ...paths].map(file => [read(file), fs.statSync(path.join(project, file)).mtimeMs]);
  setPlan(plan.replace('파일 검사', 'SAVE   ROWS'));
  const duplicate = snapshot();
  assert.strictEqual(run('tickets', '--parent=D001').status, 1);
  assert.deepStrictEqual(snapshot(), duplicate);
  setPlan(plan);
  const before = snapshot();
  assert.strictEqual(documented('ticketing', 'tickets'), '0 tickets created.');
  assert.deepStrictEqual(snapshot(), before);
  setPlan(plan.replace('Save rows', 'SAVE    ROWS').replace('파일 검사', '파일 검사'.normalize('NFD')));
  assert.match(documented('ticketing', 'tickets'), /^0 tickets created/);
  assert.strictEqual(fs.readdirSync(path.join(storage, 'ticket')).length, 3);
  passed++;
  console.log('PASS: batch, nested details, both indexes, unchanged rerun, normalized titles:', paths, read(tIndex), read(dIndex));

  const other = '| D002 | Different | open |  | unchanged |';
  const related = link(paths[0], 'D001_T001');
  const row = '| [[D001-주제|D001]] | Name \\| more | open | '.normalize('NFD') + related + ' |  keep  |';
  const index = ['| ID | Title | Status | Related | Created |', '|---|---|---|---|---|', row, other, ''].join('\r\n');
  fs.writeFileSync(path.join(project, dIndex), index);
  const [single, ...singleHints] = documented('ticketing', 'ticket').split(/\r?\n/);
  assert.deepStrictEqual(singleHints, [hint]);
  assert.match(read(single), /title: "Export rows"/);
  const expected = index.replace(related, related + ', ' + link(single, 'D001_T003'));
  assert.strictEqual(read(dIndex), expected);
  assert.strictEqual(splitIndexRow(read(dIndex).split('\n')[2]).length, 5);
  const prelinked = expected.replace(related, related + ', [[other\\|D001_T004]]');
  fs.writeFileSync(path.join(project, dIndex), prelinked);
  documented('ticketing', 'ticket');
  assert.strictEqual(read(dIndex), prelinked);
  fs.writeFileSync(path.join(project, dIndex), other);
  documented('ticketing', 'ticket');
  assert.strictEqual(read(dIndex), other);
  const [hotfix, ...hotfixHints] = documented('hotfix', 'hotfix').split(/\r?\n/);
  assert.deepStrictEqual(hotfixHints, ['Next: open skills before editing: verifying']);
  assert.match(read(hotfix), /status: in-progress/);
  checkHeadings(read(hotfix), 'hotfix');
  assert.match(read(hotfix), /## Fix\nsrc\/menu.js/);
  setPlan(plan.replace('- verifying: run export\n- structuring: review output', 'none: text only')
    .replace('Save rows', 'New text'));
  const noHint = documented('ticketing', 'tickets');
  assert.match(read(noHint), /title: "New text"/);
  passed++;
  console.log('PASS: single ticket and hotfix print the listed skills after the path, none prints just the path');
  fs.writeFileSync(path.join(project, dIndex), other.replace('| open |', '| concluded |')); // D233: nothing else open
  const envOnly = invoke([direct, 'discussion', 'from env'], { CLAUDE_PROJECT_DIR: project });
  assert.strictEqual(envOnly.status, 0, envOnly.stderr);
  assert.match(read(envOnly.stdout.trim()), /title: "from env"/);
  passed++;
  console.log('PASS: single, preserved columns and escapes, duplicate ID, missing row, hotfix, env target:', expected);
  for (const [kind, ...args] of [
    ['discussion'], ['hotfix', '--skills=none: text'], ['investigation'], ['knowledge'],
    ['ticket', '--parent=D001', '--details=src/a.js → save', '--ac=- [ ] AC1: rows saved'],
  ]) {
    const file = path.join(storage, kind, 'INDEX.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const eol of ['\n', '\r\n']) {
      const original = '# Existing' + eol + '| old row |';
      fs.writeFileSync(file, original);
      const result = run(kind, 'Check newline', ...args);
      assert.strictEqual(result.status, 0, result.stderr);
      const current = fs.readFileSync(file, 'utf8');
      assert.ok(current.startsWith(original + eol + '| [[') && current.endsWith(' |' + eol), current);
    }
  }
  passed++;
  console.log('PASS: all five document types append a separate INDEX row with the existing LF or CRLF');
}
console.log(`RESULT: ${passed} passed, 0 failed`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
