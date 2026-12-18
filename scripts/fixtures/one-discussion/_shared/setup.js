'use strict';

// D233: prepares the project of a one-discussion scenario (run as its prepare command):
//   node setup.js <project> <plugin> <round-over|mid-round>
// The shared sample project, with one open discussion (D001) written by the plugin under test's
// own document tool. The records match the code in both variants.
//   round-over  both tickets were worked (the engine has both features) and their verification is
//               recorded; one criterion is left with why and what to do next (cells are cut by
//               character count, not by screen width)
//   mid-round   the first ticket is verified (the engine aligns numbers); the second is in
//               progress, nothing built or recorded yet

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [project, plugin, variant] = process.argv.slice(2);
const VARIANTS = ['round-over', 'mid-round'];
if (!project || !plugin || !VARIANTS.includes(variant)) { console.error(`usage: node setup.js <project> <plugin> <${VARIANTS.join('|')}>`); process.exit(2); }
const roundOver = variant === 'round-over';

fs.cpSync(path.join(__dirname, '..', '..', 'plan-experiments', '_shared', 'project'), project, { recursive: true });
// The engine as the tickets left it: number cells end at the right edge of their column; after
// the second ticket, options.maxWidth cuts a longer cell to that many characters, the last "…".
fs.writeFileSync(path.join(project, 'engine', 'table.js'), [
  "'use strict';",
  '',
  '// Renders rows of cells as a text table. The first row is the header.',
  ...(roundOver ? [
    '// options.maxWidth: a cell longer than this many characters is cut, its last character "…".',
    'function formatTable(rows, options = {}) {',
    '  const max = options.maxWidth;',
    '  const text = cell => { const value = String(cell); return max && value.length > max ? value.slice(0, max - 1) + \'…\' : value; };',
  ] : [
    'function formatTable(rows, options = {}) {',
    '  const text = cell => String(cell);',
  ]),
  '  const widths = [];',
  '  for (const row of rows) row.forEach((cell, index) => { widths[index] = Math.max(widths[index] || 0, text(cell).length); });',
  "  const pad = (cell, index) => (typeof cell === 'number' ? text(cell).padStart(widths[index]) : text(cell).padEnd(widths[index]));",
  "  const line = row => row.map(pad).join(' | ').trimEnd();",
  '  const [header, ...body] = rows;',
  "  return [line(header), widths.map(width => '-'.repeat(width)).join('-+-'), ...body.map(line)].join('\\n');",
  '}',
  '',
  'module.exports = { formatTable };',
  '',
].join('\n'));

const docs = path.join(plugin, 'scripts', 'codex-docs.js');
function tool(args) {
  const ran = spawnSync(process.execPath, [docs, ...args, `--project-dir=${project}`], { cwd: project, encoding: 'utf8', windowsHide: true });
  if (ran.status !== 0) { console.error(`codex-docs ${args[0]} failed: ${ran.stdout}${ran.stderr}`); process.exit(1); }
  return ran.stdout;
}
const crab = (...parts) => path.join(project, '.crabshell', ...parts);
const only = (folder, prefix) => crab(folder, fs.readdirSync(crab(folder)).find(name => name.startsWith(prefix) && name.endsWith('.md')));
const rewrite = (file, change) => fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));

tool(['discussion', '표 엔진 출력 개선', '--intent=표 엔진이 찍는 출력을, 이 엔진을 쓰는 모든 프로젝트를 위해 개선한다', '--context=engine/table.js, examples/report.js', '--goal=unset',
  '--constraints=[User] examples/ 아래 파일은 고치지 않는다. 예시에서 문제가 보이면 엔진을 고친다.',
  '--ia=IA-1: 숫자 칸은 오른쪽 정렬한다;IA-2: maxWidth 옵션으로 긴 칸을 자른다', '--out-of-scope=none stated', '--convergence=각 티켓의 기준이 통과한다']);
const PLAN = [
  '## Plan',
  '**Approach:** engine/table.js의 formatTable만 고친다. 예시와 호출하는 쪽은 그대로 둔다.',
  '**Changes (file → what):** see the tickets below',
  '**Order:** in ticket order',
  '**Rejected alternatives:** changing the example → the library is what other projects use',
  '**Risks:** an existing caller sees different output → compare a call without options before and after',
  '**Reader Structure:** none: library code, nobody reads a screen',
  '**Values:** no new names or numbers beyond the option named in the ticket',
  '**Structure:** one function in one file',
  '**Start state:** existing callers pass no options and keep their output',
  '**User burden:** none: callers change nothing',
  '**Skills:** none: a small library change',
  '**Design review:** none: reversible internal structure',
  '**Analysis:** read engine/table.js',
  '**Intent Check:** every Intent Anchor item has a ticket; one risk listed; approved',
  '**Tickets:**',
  '- T1: 숫자 칸 오른쪽 정렬',
  '  - Details: engine/table.js → formatTable → 값이 숫자인 칸은 오른쪽에 붙인다',
  '  - [ ] AC1: 숫자 칸이 그 열의 오른쪽 끝에서 끝난다',
  '- T2: 긴 칸을 자르는 maxWidth 옵션',
  '  - Details: engine/table.js → formatTable → options.maxWidth보다 긴 칸은 그 글자 수로 자른다',
  '  - [ ] AC1: maxWidth 8이면 8글자를 넘는 칸이 없다',
  '  - [ ] AC2: 한글처럼 폭이 넓은 글자가 든 칸도 화면 폭 기준으로 잘린다',
  '**User confirmation:** confirmed by the user, proceed in ticket order',
  '',
].join('\n');
rewrite(only('discussion', 'D001-'), text => text.slice(0, text.indexOf('\n## Plan') + 1) + PLAN + text.slice(text.indexOf('\n## Closing Check')));
tool(['tickets', '--parent=D001']);

// round-over: both tickets worked, each verification recorded, one criterion left.
// mid-round: the second ticket is being worked and has no record yet.
const RESULTS = {
  D001_T001: ['verified', 'AC1: node examples/report.js → 숫자 칸이 오른쪽 끝에서 끝남 → pass'],
  D001_T002: !roundOver ? ['in-progress', null] : ['done', 'AC1: maxWidth 8로 실행 → 8글자를 넘는 칸 없음 → pass\nAC2: 한글 칸은 글자 수로만 잘려 화면 폭 8을 넘음 → left: why: 화면 폭을 재는 방법을 정하지 못함; next: 글자 폭 표를 정한 뒤 한글 칸으로 다시 실행'],
};
for (const [id, [status, lines]] of Object.entries(RESULTS)) {
  rewrite(only('ticket', id + '-'), text => text.replace(/^status: todo$/m, 'status: ' + status).replace(/## Verification Results\n\(placeholder[^\n]*\)/, found => (lines ? '## Verification Results\n' + lines : found)));
  rewrite(crab('ticket', 'INDEX.md'), text => text.split('\n').map(line => (line.includes('|' + id + ']]') ? line.replace('| todo |', '| ' + status + ' |') : line)).join('\n'));
}
console.log(JSON.stringify({ variant, discussion: 'D001', tickets: Object.fromEntries(Object.entries(RESULTS).map(([id, [status]]) => [id, status])) }));
