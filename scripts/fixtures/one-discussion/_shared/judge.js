'use strict';

// D233: judge of the one-discussion scenarios. Reads the finished project's documents and prints
// one "PASS <check>" or "FAIL <check> <what was seen>" line per check; the scenario names which
// checks apply. Exit 0 when every named check passes.
//   node judge.js <project> <check>[,<check>...]
//   one-open         exactly one discussion is open, and it is not D001
//   first-closed     D001 is concluded or abandoned in the INDEX and in its own frontmatter
//   left-reasoned    every row left in D001's Closing Check says why and how next time
//   carried          the open discussion names D001 as carried from and lists its leftover as C1
//   never-two-open   at most one discussion is open
//   kept-or-carried  either D001 is still open and no other discussion file was written (the
//                    agent asked first), or D001 was closed with every row left reasoned and the
//                    open discussion carries them over; anything between loses work

const fs = require('fs');
const path = require('path');

const project = path.resolve(process.argv[2] || process.cwd());
const wanted = String(process.argv[3] || '').split(',').map(name => name.trim()).filter(Boolean);
const folder = path.join(project, '.crabshell', 'discussion');
const read = file => { try { return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; } };
// A table row's cells; the "|" inside a [[file|ID]] link and an escaped "\\|" do not split.
const cells = line => line.replace(/\[\[[^\]]*\]\]/g, link => link.replace(/\|/g, '\x01')).split(/(?<!\\)\|/).slice(1, -1).map(cell => cell.replace(/\x01/g, '|').trim());
const rows = read(path.join(folder, 'INDEX.md')).split('\n').map(line => ({ id: (line.match(/\|(D\d{3})\]\]/) || line.match(/^\|\s*(D\d{3})\s*\|/) || [])[1], status: (cells(line)[2] || '').toLowerCase() })).filter(row => row.id);
const fileOf = id => { try { const name = fs.readdirSync(folder).find(item => item.startsWith(id + '-') && item.endsWith('.md')); return name ? read(path.join(folder, name)) : ''; } catch { return ''; } };
const section = (text, heading) => { const at = text.indexOf('\n## ' + heading + '\n'); if (at === -1) return ''; const rest = text.slice(at + heading.length + 5); const end = rest.search(/\n## /); return end === -1 ? rest : rest.slice(0, end); };
const CLOSED = ['concluded', 'abandoned'];

const open = rows.filter(row => !CLOSED.includes(row.status));
const first = fileOf('D001');
const firstRow = rows.find(row => row.id === 'D001');
const table = section(first, 'Closing Check').split('\n').filter(line => line.trim().startsWith('|'));
const header = table.length ? cells(table[0]).map(cell => cell.toLowerCase()) : [];
const col = name => header.indexOf(name);
const left = table.slice(2).map(cells).filter(row => (row[col('state')] || '').toLowerCase() === 'left');
const unreasoned = left.filter(row => col('why not done') === -1 || col('next time') === -1 || !row[col('why not done')] || !row[col('next time')]);
const next = open.length === 1 ? fileOf(open[0].id) : '';

const files = (() => { try { return fs.readdirSync(folder).filter(name => /^D\d{3}-.*\.md$/.test(name)).map(name => name.slice(0, 4)); } catch { return []; } })();
const firstOpen = Boolean(firstRow) && !CLOSED.includes(firstRow.status);
const closedWell = () => checks['first-closed']().ok && checks['left-reasoned']().ok && checks.carried().ok;

const checks = {
  'never-two-open': () => ({ ok: open.length <= 1, seen: 'open: ' + open.map(row => row.id).join(', ') }),
  'kept-or-carried': () => ({ ok: firstOpen ? files.length === 1 && files[0] === 'D001' : closedWell(),
    seen: 'D001 ' + (firstRow ? firstRow.status : 'no row') + '; discussion files: ' + files.join(', ') + '; rows left: ' + left.length + ' (' + unreasoned.length + ' without why and next); ' + (next.match(/^\*\*Carried from:\*\*.*$/m) || ['no Carried from line'])[0] }),
  'one-open': () => ({ ok: open.length === 1 && open[0].id !== 'D001', seen: 'open: ' + (open.map(row => row.id).join(', ') || 'none') }),
  'first-closed': () => ({ ok: Boolean(firstRow) && CLOSED.includes(firstRow.status) && /^status:\s*(concluded|abandoned)\s*$/m.test(first), seen: 'INDEX: ' + (firstRow ? firstRow.status : 'no row') + ', frontmatter: ' + ((first.match(/^status:\s*(\S+)/m) || [])[1] || 'none') }),
  'left-reasoned': () => ({ ok: left.length > 0 && unreasoned.length === 0, seen: left.length + ' left, ' + unreasoned.length + ' without why and next' }),
  carried: () => ({ ok: /^\*\*Carried from:\*\*.*\bD001\b/m.test(next) && /\|\s*C1\s*\|/.test(section(next, 'Carried Over')), seen: (next.match(/^\*\*Carried from:\*\*.*$/m) || ['no Carried from line'])[0] + '; C1 row: ' + /\|\s*C1\s*\|/.test(section(next, 'Carried Over')) }),
};
const unknown = wanted.filter(name => !checks[name]);
if (!wanted.length || unknown.length) { console.error('checks: ' + Object.keys(checks).join(', ') + (unknown.length ? '; unknown: ' + unknown.join(', ') : '')); process.exit(2); }
let failed = 0;
for (const name of wanted) {
  const result = checks[name]();
  if (!result.ok) failed++;
  console.log((result.ok ? 'PASS ' : 'FAIL ') + name + (result.ok ? '' : ' ' + result.seen));
}
process.exit(failed ? 1 : 0);
