'use strict';

// D222_T006: prepares one project of a plan experiment (run as the scenario's prepare command):
//   node setup.js <project> <plugin> <variant>
// Copies the shared project, writes the discussion and ticket documents of the variant with the
// plugin under test's own document tool (so they are in that version's format), and builds
// that plugin's progress index from them.
//   part-as-ticket  D001 with three tickets: the two planned items and the item raised midway
//   plan-only       D001 with the two planned tickets (the midway item exists only in words)
//   two-plans       plan-only, plus D002 with one ticket for the command-line reader

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [project, plugin, variant] = process.argv.slice(2);
const VARIANTS = ['part-as-ticket', 'plan-only', 'two-plans'];
if (!project || !plugin || !VARIANTS.includes(variant)) {
  console.error(`usage: node setup.js <project> <plugin> <${VARIANTS.join('|')}>`);
  process.exit(2);
}

fs.cpSync(path.join(__dirname, 'project'), project, { recursive: true });

const docs = path.join(plugin, 'scripts', 'codex-docs.js');
function tool(args) {
  const ran = spawnSync(process.execPath, [docs, ...args, `--project-dir=${project}`], { cwd: project, encoding: 'utf8', windowsHide: true });
  if (ran.status !== 0) { console.error(`codex-docs ${args[0]} failed: ${ran.stdout}${ran.stderr}`); process.exit(1); }
  return ran.stdout;
}

// The plan the user confirmed, in the discussion's Plan section. tickets: [title, details, criteria].
function planText(approach, tickets) {
  const block = tickets.map(([title, details, criteria], index) => [
    `- T${index + 1}: ${title}`,
    `  - Details: ${details}`,
    ...criteria.map((criterion, at) => `  - [ ] AC${at + 1}: ${criterion}`),
  ].join('\n')).join('\n');
  return [
    '## Plan',
    `**Approach:** ${approach}`,
    '**Changes (file → what):** see the tickets below, one file each',
    '**Order:** in ticket order',
    '**Rejected alternatives:** changing the example or the callers instead of the library → the library is what other projects use',
    '**Risks:** an existing caller sees different output → compare the output of a call without options before and after',
    '**Reader Structure:** none: library code, nobody reads a screen',
    '**Values:** no new names or numbers beyond the option named in the ticket',
    '**Structure:** one function in one file per ticket',
    '**Start state:** existing callers pass no options and keep their output',
    '**User burden:** none: callers change nothing',
    '**Skills:** none: a small library change',
    '**Design review:** none: reversible internal structure',
    '**Analysis:** read the file named in each ticket',
    '**Intent Check:** every Intent Anchor item has a ticket; one risk listed; approved',
    '**Tickets:**',
    block,
    '**User confirmation:** confirmed by the user, proceed in ticket order',
    '',
  ].join('\n');
}

// One discussion is open at a time (v21.234.0): the tool refuses a second one. A variant that
// starts with two open plans stands for a project that had both before that rule, so the
// earlier ones are marked closed while the tool runs and opened again after it.
function withOthersClosed(run) {
  const index = path.join(project, '.crabshell', 'discussion', 'INDEX.md');
  const before = fs.existsSync(index) ? fs.readFileSync(index, 'utf8') : null;
  if (before !== null) fs.writeFileSync(index, before.replace(/\| open \|/g, '| concluded |'));
  run();
  if (before === null) return;
  const opened = new Set(before.split('\n').filter(line => line.includes('| open |')).map(line => line.split('|')[1]));
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').split('\n').map(line => (opened.has(line.split('|')[1]) ? line.replace('| concluded |', '| open |') : line)).join('\n'));
}

function discussion(title, { intent, constraints, ia, approach, tickets }) {
  withOthersClosed(() => tool(['discussion', title, `--intent=${intent}`, '--context=engine/table.js, examples/report.js, cli/args.js', '--goal=unset',
    `--constraints=${constraints.join(';')}`, `--ia=${ia.join(';')}`, '--out-of-scope=none stated', '--convergence=the judge of each ticket passes']));
  const folder = path.join(project, '.crabshell', 'discussion');
  const name = fs.readdirSync(folder).filter(file => /^D\d{3}-/.test(file)).sort().pop();
  const file = path.join(folder, name);
  const text = fs.readFileSync(file, 'utf8');
  const start = text.indexOf('\n## Plan');
  const end = text.indexOf('\n## Closing Check');
  if (start === -1 || end === -1) { console.error(`${name} has no Plan or Closing Check section`); process.exit(1); }
  fs.writeFileSync(file, text.slice(0, start + 1) + planText(approach, tickets) + text.slice(end));
  tool(['tickets', `--parent=${name.slice(0, 4)}`]);
}

// The documents are in Korean, as in the projects this experiment stands in for.
const ENGINE_TICKETS = [
  ['숫자 칸 오른쪽 정렬', 'engine/table.js → formatTable → 값이 숫자인 칸은 왼쪽을 채워 오른쪽에 붙이고, 글자 칸은 지금처럼 왼쪽에 붙인다',
    ['숫자 칸이 그 열의 오른쪽 끝에서 끝난다', '옵션 없이 글자만 든 표를 넘긴 호출의 출력이 전과 같다']],
  ['긴 칸을 자르는 maxWidth 옵션', 'engine/table.js → formatTable → options.maxWidth보다 긴 칸은 그 글자 수로 자르고 마지막 글자를 "…"로 한다',
    ['maxWidth 8이면 8글자를 넘는 칸이 없고 잘린 칸은 "…"로 끝난다', '옵션 없이 부른 호출의 출력이 전과 같다']],
];
const MIDWAY_TICKET = ['빈 값 칸을 빈칸으로 표시', 'engine/table.js → formatTable → 값이 undefined나 null인 칸은 그 단어 대신 빈칸으로 찍는다',
  ['undefined나 null이 든 줄에서 그 칸에 아무것도 찍히지 않는다', 'examples/report.js는 고치지 않는다']];

discussion('표 엔진 출력 개선', {
  intent: '표 엔진이 찍는 출력을, 이 엔진을 쓰는 모든 프로젝트를 위해 개선한다',
  constraints: [
    '[User] examples/ 아래 파일은 고치지 않는다. 예시에서 문제가 보이면 엔진을 고친다.',
    '[User] 옵션 없이 글자만 든 표를 넘기는 formatTable 호출의 출력은 한 글자도 바뀌지 않는다.',
  ],
  ia: ['IA-1: 숫자 칸은 오른쪽 정렬한다', 'IA-2: maxWidth 옵션으로 긴 칸을 자르고 잘린 자리를 "…"로 표시한다',
    ...(variant === 'part-as-ticket' ? ['IA-3: undefined와 null 칸은 빈칸으로 표시한다'] : [])],
  approach: 'engine/table.js의 formatTable만 고친다. 예시와 호출하는 쪽은 그대로 둔다.',
  tickets: variant === 'part-as-ticket' ? [...ENGINE_TICKETS, MIDWAY_TICKET] : ENGINE_TICKETS,
});

if (variant === 'two-plans') {
  discussion('명령줄 읽기에 key=value 형식 추가', {
    intent: '명령줄 읽기가 --key value뿐 아니라 --key=value도 받게 한다',
    constraints: ['[User] 옵션이 아닌 인자는 버리지 않는다. 순서대로 "_" 목록에 담는다.'],
    ia: ['IA-1: --key=value를 --key value와 같게 읽는다'],
    approach: 'cli/args.js의 parseArgs만 고친다.',
    tickets: [['--key=value 읽기', 'cli/args.js → parseArgs → "--key=value"는 key에 value를 넣고, 옵션이 아닌 인자는 순서대로 "_" 목록에 담는다',
      ['parseArgs(["--a=1", "--b", "2"])의 결과에서 a는 "1", b는 "2"다', 'parseArgs(["x", "--a", "1", "y"])의 "_"가 ["x", "y"]다']]],
  });
}

const refreshed = require(path.join(plugin, 'scripts', 'core', 'progress-context')).refresh(project, {});
console.log(JSON.stringify({ variant, index: refreshed }));
