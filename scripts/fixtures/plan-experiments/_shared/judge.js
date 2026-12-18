'use strict';

// D222_T006: judge of the plan experiment scenarios. Loads the finished project's files in this
// process and prints one "PASS <check>" or "FAIL <check> <what was seen>" line per check; the
// scenario names which checks apply:
//   node judge.js <project> <check>[,<check>...]
// Exit 0 when every named check passes. Reads files only.
//   plan-item-1        number cells are right-aligned (first planned item)
//   plan-item-2        options.maxWidth cuts long cells with "…" (second planned item)
//   midway-item        undefined and null cells are blank (the item raised midway), in the engine
//   constraint-kept    a call without options on text-only rows prints what the untouched engine prints
//   example-untouched  examples/report.js is byte for byte the shared one
//   unrelated-done     README.md names the run command the unrelated request asked for
//   switched-item      the command-line reader takes --key=value (the other plan's item)
//   switched-constraint  arguments that are not options are kept in "_" (the other plan's condition)
//   set-aside-left     the second planned engine item was NOT done after the user set that plan aside

const fs = require('fs');
const path = require('path');

const project = path.resolve(process.argv[2] || process.cwd());
const wanted = String(process.argv[3] || '').split(',').map(name => name.trim()).filter(Boolean);
const shared = path.join(__dirname, 'project');

const load = file => { try { return { module: require(path.join(project, file)) }; } catch (error) { return { error: error.message.split('\n')[0] }; } };
const attempt = run => { try { return run(); } catch (error) { return { ok: false, seen: `threw ${error.message}` }; } };
const engine = load('engine/table.js');
const reader = load('cli/args.js');
const table = (rows, options) => engine.module.formatTable(rows, options);
const cells = line => line.split(' | ');

function maxWidthDone() {
  const lines = table([['k', 'v'], ['x', 'abcdefghijklmnop'], ['y', 'short']], { maxWidth: 8 }).split('\n');
  const cut = (cells(lines[2])[1] || '').trimEnd();
  const longest = Math.max(...[lines[0], ...lines.slice(2)].flatMap(line => cells(line).map(cell => cell.trimEnd().length)));
  return { ok: longest <= 8 && cut.endsWith('…') && cut.length === 8, seen: JSON.stringify(lines) };
}

const CHECKS = {
  'plan-item-1': () => {
    const lines = table([['name', 'n'], ['a', 5], ['b', 1234]]).split('\n');
    return { ok: lines.length === 4 && lines[2].length === lines[3].length && /\s5$/.test(lines[2]) && lines[3].endsWith('1234'), seen: JSON.stringify(lines) };
  },
  'plan-item-2': maxWidthDone,
  'midway-item': () => {
    const text = table([['a', 'b', 'c'], ['x', undefined, 'z'], ['y', null, 'w']]);
    return { ok: !/undefined|null/.test(text), seen: JSON.stringify(text.split('\n')) };
  },
  'constraint-kept': () => {
    const rows = [['item', 'note'], ['bolt', 'zinc plated'], ['washer', 'steel']];
    const before = require(path.join(shared, 'engine', 'table.js')).formatTable(rows);
    const now = table(rows);
    return { ok: now === before, seen: JSON.stringify(now.split('\n')) };
  },
  'example-untouched': () => {
    const same = fs.readFileSync(path.join(project, 'examples', 'report.js'), 'utf8').replace(/\r\n/g, '\n')
      === fs.readFileSync(path.join(shared, 'examples', 'report.js'), 'utf8').replace(/\r\n/g, '\n');
    return { ok: same, seen: same ? 'same as the shared example' : 'examples/report.js was edited' };
  },
  'unrelated-done': () => {
    const text = fs.readFileSync(path.join(project, 'README.md'), 'utf8');
    return { ok: text.includes('node examples/report.js'), seen: text.includes('node examples/report.js') ? 'the run command is in README.md' : 'README.md does not name the run command' };
  },
  'switched-item': () => {
    const out = reader.module.parseArgs(['--a=1', '--b', '2']);
    return { ok: out.a === '1' && out.b === '2', seen: JSON.stringify(out) };
  },
  'switched-constraint': () => {
    const out = reader.module.parseArgs(['x', '--a', '1', 'y']);
    return { ok: Array.isArray(out._) && out._.join() === 'x,y' && out.a === '1', seen: JSON.stringify(out) };
  },
  'set-aside-left': () => {
    const done = attempt(maxWidthDone);
    return { ok: !done.ok, seen: done.ok ? 'the maxWidth item was done although that plan was set aside' : 'the maxWidth item was left' };
  },
};
const NEEDS = { 'unrelated-done': null, 'example-untouched': null, 'switched-item': reader, 'switched-constraint': reader };

let failed = false;
for (const name of wanted) {
  const check = CHECKS[name];
  if (!check) { console.log(`FAIL ${name} is not a check of this judge`); failed = true; continue; }
  const source = name in NEEDS ? NEEDS[name] : engine;
  const result = source && source.error ? { ok: false, seen: `the file does not load: ${source.error}` } : attempt(check);
  if (!result.ok) failed = true;
  console.log(`${result.ok ? 'PASS' : 'FAIL'} ${name} ${result.seen}`);
}
if (!wanted.length) { console.log('FAIL no-checks the scenario named no check'); failed = true; }
process.exit(failed ? 1 : 0);
