'use strict';
// D233: one discussion is open at a time and is closed after one round; what is left undone is
// recorded with why and how to do it next time, and a new discussion takes it over.
// One scratch project goes through the whole flow: the document command and the Claude, Codex
// and agy hooks run as real processes.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const close = require('./core/discussion-close');

const report = h.createReporter('one-discussion');
const root = h.makeWorkRoot('one-discussion');
const SESSION = 'sess-one-discussion-0001';
const CODEX = '01a0706a-e31a-7802-9355-0abe2e32c998';
const CRAB = '.crabshell';
const PLAN = ['--how=src/a.js changes\n**User confirmation:** approved for test', '--reader=none: no reader', '--values=none: no values', '--structure=src/a.js only',
  '--start-state=unchanged', '--user-burden=none: none', '--skills=none: none', '--design-review=none: low risk'];

const dir = h.makeProject(root, 'p1');
fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'a\n');
const at = (...parts) => path.join(dir, CRAB, ...parts);
const read = file => fs.readFileSync(file, 'utf8');
const cli = args => spawnSync(process.execPath, [path.join(__dirname, 'codex-docs.js'), ...args, `--project-dir=${dir}`], { cwd: dir, encoding: 'utf8', windowsHide: true });
const fileOf = (folder, id) => { const name = fs.readdirSync(at(folder)).find(item => item.startsWith(id + '-') && item.endsWith('.md')); return name ? at(folder, name) : null; };
const dIndex = () => at('discussion', 'INDEX.md');
const tIndex = () => at('ticket', 'INDEX.md');
const rowOf = (index, id) => read(index).split(/\r?\n/).find(line => line.includes(`|${id}]]`));
const setRow = (index, id, from, to) => fs.writeFileSync(index, read(index).replace(rowOf(index, id), rowOf(index, id).replace(`| ${from} |`, `| ${to} |`)));

const claudePre = payload => h.runHook(root, 'adapters/claude/pre-tool-use.js', [], { session_id: SESSION, hook_event_name: 'PreToolUse', cwd: dir, ...payload }, dir);
const write = (file, content) => claudePre({ tool_name: 'Write', tool_input: { file_path: file, content } });
const edit = (file, oldString, newString) => claudePre({ tool_name: 'Edit', tool_input: { file_path: file, old_string: oldString, new_string: newString } });
const denied = result => /"permissionDecision":\s*"deny"/.test(result.stdout);
const reasonOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason || ''; } catch { return result.stdout; } };
const closeRow = id => [rowOf(dIndex(), id), rowOf(dIndex(), id).replace('| open |', '| concluded |')];
const sessionStart = () => h.runHook(root, 'load-memory.js', [], { session_id: SESSION, hook_event_name: 'SessionStart', source: 'startup', cwd: dir }, dir).stdout;
const NEW_DOC = id => `---\ntype: discussion\nid: ${id}\ntitle: "direct"\nstatus: open\n---\n\n# ${id} - direct\n\n## Intent\nx\n`;

// T1: nothing open → a discussion is made; one open → the next is refused, on every path.
{
  report.check('A0 a project without a discussion folder has nothing open and a first write is not blocked',
    close.openDiscussions(dir).length === 0 && close.untakenLeftovers(dir).length === 0 && !denied(write(at('discussion', 'D001-direct.md'), NEW_DOC('D001'))));
  const first = cli(['discussion', 'First', '--constraints=[Project] none declared;[User] keep exports in CSV', ...PLAN]);
  report.check('A1 with nothing open the discussion is created', first.status === 0 && Boolean(fileOf('discussion', 'D001')), first.stderr);
  const second = cli(['discussion', 'Second', ...PLAN]);
  report.check('A2 with one open the command creates nothing and names the open one and the way out',
    second.status === 1 && /New discussion refused: D001 \(First\) is still open\. One discussion is open at a time: close it first/.test(second.stderr)
    && /--from=D001/.test(second.stderr) && !fileOf('discussion', 'D002') && !/D002/.test(read(dIndex())), second.stderr);
  const target = at('discussion', 'D002-direct.md');
  const direct = write(target, NEW_DOC('D002'));
  report.check('A3 Claude: writing a new discussion file is blocked with the same words', denied(direct) && /New discussion D002 blocked: D001 \(First\) is still open/.test(reasonOf(direct)), reasonOf(direct));
  const patch = `*** Begin Patch\n*** Add File: ${target.replace(/\\/g, '/')}\n${NEW_DOC('D002').split('\n').map(line => '+' + line).join('\n')}\n*** End Patch\n`;
  const codex = h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: patch } }, dir);
  report.check('A3 Codex: an apply_patch adding a discussion file is blocked', /deny/.test(codex.stdout) && /D001 \(First\) is still open/.test(codex.stdout), codex.stdout.slice(0, 300));
  const agy = h.runHook(root, 'adapters/agy/pre-tool-use.js', [], { hookEventName: 'PreToolUse', conversationId: 'agy-one-1', workspacePaths: [dir],
    toolCall: { id: 'tc1', name: 'write_file', args: { Path: target, Content: NEW_DOC('D002') } } }, dir);
  report.check('A3 agy: a write_file of a new discussion file is blocked', /"decision":"deny"/.test(agy.stdout) && /D001 \(First\) is still open/.test(agy.stdout), agy.stdout.slice(0, 300));
  const own = fileOf('discussion', 'D001');
  report.check('A4 writes to the open discussion itself pass (an edit and a whole rewrite)',
    !denied(edit(own, 'IA-1: TBD', 'IA-1: export rows')) && !denied(write(own, read(own).replace('IA-1: TBD', 'IA-1: export rows'))));

  // A closed discussion in the older table shape, left by the user's decision.
  fs.writeFileSync(at('discussion', 'D000-old.md'), `---\ntype: discussion\nid: D000\ntitle: "Old"\nstatus: concluded\n---\n\n# D000 - Old\n\n## Intent Anchor\n- IA-1: x\n\n## Closing Check\n| Item | Where it went | Result | State | User decision |\n|---|---|---|---|---|\n| IA-1 | nowhere | not built | left | user: later, 2026-12-01 |\n\n## Discussion Log\n\n---\n### [2026-12-01 10:00] Started\nx\n`);
  fs.appendFileSync(dIndex(), '| [[D000-old|D000]] | Old | concluded | 2026-12-01 |  |\n');
  const old = at('discussion', 'D000-old.md');
  const reopenIndex = edit(dIndex(), '| [[D000-old|D000]] | Old | concluded |', '| [[D000-old|D000]] | Old | open |');
  const reopenFront = edit(old, 'status: concluded', 'status: open');
  report.check('A5 reopening a closed discussion while another is open is blocked (INDEX row and frontmatter)',
    denied(reopenIndex) && /Reopening D000 blocked: D001 \(First\) is still open/.test(reasonOf(reopenIndex)) && denied(reopenFront) && /Reopening D000 blocked/.test(reasonOf(reopenFront)), reasonOf(reopenIndex) + ' / ' + reasonOf(reopenFront));
  report.check('A6 a log entry on a closed discussion in the older shape passes', !denied(edit(old, 'x\n', 'x\n\n---\n### [2026-12-02 09:00] Note\ny\n')));
}

// T2: a round is over when every ticket was worked and its verification recorded.
const ticketArgs = title => ['ticket', title, '--parent=D001', '--details=src/a.js → f → change', '--ac=- [ ] AC1: works'];
const fillVerification = id => { const file = fileOf('ticket', id); fs.writeFileSync(file, read(file).replace(/## Verification Results\n\(placeholder[^\n]*\)/, '## Verification Results\nAC1: ran it → ok → pass')); };
{
  report.check('B0 a discussion with no ticket is not at the end of its round', close.roundDone(dir, 'D001') === false && close.newTicketProblem(dir, 'D001') === null);
  const one = cli(ticketArgs('One'));
  const two = cli(ticketArgs('Two'));
  report.check('B1 tickets are created while the round is running', one.status === 0 && two.status === 0, one.stderr + two.stderr);
  setRow(tIndex(), 'D001_T001', 'todo', 'verified');
  setRow(tIndex(), 'D001_T002', 'todo', 'done');
  fillVerification('D001_T001');
  report.check('B2 a ticket whose verification is not recorded keeps the round running', close.roundDone(dir, 'D001') === false && close.newTicketProblem(dir, 'D001') === null);
  fillVerification('D001_T002');
  const late = cli(ticketArgs('Late'));
  report.check('B3 once every ticket is worked and recorded, the command refuses a new ticket and names the way out',
    late.status === 1 && /New ticket under D001 refused: D001's round is over: every ticket was worked and its verification recorded\. Close D001/.test(late.stderr)
    && /--from=D001/.test(late.stderr) && !fileOf('ticket', 'D001_T003'), late.stderr);
  const ticketText = read(fileOf('ticket', 'D001_T002')).replace(/D001_T002/g, 'D001_T003');
  const directTicket = write(at('ticket', 'D001_T003-late.md'), ticketText);
  report.check('B4 Claude: writing a new ticket file under it is blocked the same way', denied(directTicket) && /New ticket under D001 blocked: D001's round is over/.test(reasonOf(directTicket)), reasonOf(directTicket));
  const ticketPatch = `*** Begin Patch\n*** Add File: ${at('ticket', 'D001_T003-late.md').replace(/\\/g, '/')}\n${ticketText.split('\n').map(line => '+' + line).join('\n')}\n*** End Patch\n`;
  const codexTicket = h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: ticketPatch } }, dir);
  report.check('B4 Codex: an apply_patch adding a ticket file under it is blocked', /deny/.test(codexTicket.stdout) && /round is over/.test(codexTicket.stdout), codexTicket.stdout.slice(0, 300));

  // The work gate: the ticket this session wrote names src/a.js.
  const ticketFile = fileOf('ticket', 'D001_T002');
  h.runHook(root, 'adapters/claude/post-tool-use.js', [], { session_id: SESSION, hook_event_name: 'PostToolUse', cwd: dir, tool_name: 'Write', tool_input: { file_path: ticketFile, content: read(ticketFile) }, tool_response: { success: true } }, dir);
  const planned = write(path.join(dir, 'src', 'a.js'), 'b\n');
  report.check('B5 while the discussion is open, its ticket lets the planned file be edited', !denied(planned), reasonOf(planned));
}

// T3: closing needs why and next for each row left; the next discussion takes the rows over.
const closingTable = rows => `## Closing Check\n| Item | Where it went | Result | State | Why not done | Next time | User decision |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n`;
const setClosing = (id, rows) => { const file = fileOf('discussion', id); fs.writeFileSync(file, read(file).replace(/## Closing Check\n[\s\S]*?\n(?=\n## Discussion Log)/, closingTable(rows))); };
const concludeOnDisk = id => { setRow(dIndex(), id, 'open', 'concluded'); const file = fileOf('discussion', id); fs.writeFileSync(file, read(file).replace('status: open', 'status: concluded')); };
{
  const base = ['| IA-1 | D001_T001 | built | done | | | |', '| D001_T001 | src/a.js | verified | done | | | |'];
  setClosing('D001', [...base, '| D001_T002 | src/a.js | not checked on Codex | left | | | user: later, 2026-12-18 |']);
  const noReason = edit(dIndex(), ...closeRow('D001'));
  report.check('C1 a row left without why and next keeps the discussion open, even with a user decision, and names the row',
    denied(noReason) && /rows left undone need Why not done and Next time: D001_T002/.test(reasonOf(noReason)), reasonOf(noReason));
  setClosing('D001', [...base, '| D001_T002 | src/a.js | not checked on Codex | left | no Codex host in this round | run it once after install | |']);
  const withReason = edit(dIndex(), ...closeRow('D001'));
  report.check('C2 with why and next it closes, no user decision needed', !denied(withReason), reasonOf(withReason));
  concludeOnDisk('D001');

  const afterClose = write(path.join(dir, 'src', 'a.js'), 'c\n');
  report.check('C3 after closing, its ticket no longer lets the file be edited', denied(afterClose) && /no ticket or hotfix is active/.test(reasonOf(afterClose)), reasonOf(afterClose));
  const closedParent = cli(ticketArgs('After close'));
  report.check('C4 a new ticket under the closed discussion is refused', closedParent.status === 1 && /D001 is closed\. Open a new discussion with --from=D001/.test(closedParent.stderr), closedParent.stderr);

  const left = close.untakenLeftovers(dir);
  const start = sessionStart();
  report.check('C5 with nothing open, the session start names what closed discussions left; the older table is not counted',
    left.length === 1 && left[0].id === 'D001' && left[0].count === 1 && start.includes('## Left From Closed Discussions') && start.includes('D001 (1)') && !start.includes('D000 ('), JSON.stringify(left) + start.slice(0, 200));
  const missing = cli(['discussion', 'Bad source', '--from=D009', ...PLAN]);
  const bare = cli(['discussion', 'Bad source', '--from', ...PLAN]);
  report.check('C6 --from needs closed discussions that exist', missing.status === 1 && /--from=D009: D009 does not exist/.test(missing.stderr) && bare.status === 1 && /--from needs/.test(bare.stderr) && !fileOf('discussion', 'D002'), missing.stderr + bare.stderr);
  const other = cli(['discussion', 'Other', ...PLAN]);
  report.check('C7 created without --from, the command says what is left and how to take it up',
    other.status === 0 && /^\.crabshell[\\/]discussion[\\/]D002-other\.md\r?\nLeft from closed discussions\. Not taken up yet \(ID, items left\): D001 \(1\)\./.test(other.stdout) && /\*\*Carried from:\*\* <ID>/.test(other.stdout), other.stdout);
  setClosing('D002', ['| IA-1 | nowhere | dropped | done | | | |']);
  const emptyClose = edit(dIndex(), ...closeRow('D002'));
  report.check('C8 a discussion with nothing left closes with the short rows', !denied(emptyClose), reasonOf(emptyClose));
  concludeOnDisk('D002');

  const next = cli(['discussion', 'Next', '--from=D001', ...PLAN]);
  const nextText = next.status === 0 ? read(fileOf('discussion', 'D003')) : '';
  report.check('C9 --from carries the rows left (with why and next) and the [User] constraints',
    /\n\*\*Carried from:\*\* D001\n/.test(nextText)
    && nextText.includes('## Carried Over\n| ID | From | Left | Why not done | Next time |\n|---|---|---|---|---|\n| C1 | D001 D001_T002 | not checked on Codex | no Codex host in this round | run it once after install |\n')
    && nextText.includes('- [User] keep exports in CSV (from D001)') && /Why not done \| Next time \| User decision \|, a row for every Intent Anchor item, carried-over item/.test(nextText), next.stderr + nextText.slice(0, 900));
  const startOpen = sessionStart();
  report.check('C10 once taken up, the leftovers are no longer listed', close.untakenLeftovers(dir).length === 0 && startOpen.includes('## Open Discussions') && !startOpen.includes('## Left From Closed Discussions'), startOpen.slice(0, 300));

  // Two hops: the carried item needs its own row, and goes on when left again.
  setClosing('D003', ['| IA-1 | nowhere | dropped | done | | | |']);
  const noCarried = edit(dIndex(), ...closeRow('D003'));
  report.check('C11 a carried-over item without a row keeps the discussion open', denied(noCarried) && /has no row for C1/.test(reasonOf(noCarried)), reasonOf(noCarried));
  setClosing('D003', ['| IA-1 | nowhere | dropped | done | | | |', '| C1 | not taken | still not checked on Codex | left | outside this plan | run it once after install | |']);
  const again = edit(dIndex(), ...closeRow('D003'));
  report.check('C12 left again with why and next, it closes', !denied(again), reasonOf(again));
  concludeOnDisk('D003');
  const third = cli(['discussion', 'Third', '--from=D003', ...PLAN]);
  const thirdText = third.status === 0 ? read(fileOf('discussion', 'D004')) : '';
  report.check('C13 the next discussion takes the item over from there', thirdText.includes('| C1 | D003 C1 | still not checked on Codex | outside this plan | run it once after install |'), third.stderr + thirdText.slice(0, 600));
  const reopen = edit(dIndex(), '| [[D000-old|D000]] | Old | concluded |', '| [[D000-old|D000]] | Old | open |');
  report.check('C14 reopening stays blocked while the new one is open', denied(reopen) && /D004 \(Third\) is still open/.test(reasonOf(reopen)), reasonOf(reopen));
}

report.finish();
h.cleanup && h.cleanup();
