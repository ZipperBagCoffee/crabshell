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

// D234: a shell command does not write a workflow document; a Codex Add File ticket gets the
// plan checks; [User] lines of a discussion made before the no-quote rule are pointed to, not copied.
{
  const relOf = file => path.relative(dir, file).split(path.sep).join('/');
  const open = relOf(fileOf('discussion', 'D004'));
  const docBlock = reason => /a Crabshell document/.test(reason);
  const bash = (command, tool = 'Bash') => claudePre({ tool_name: tool, tool_input: { command } });
  // The shape Codex sends for a shell call, from a captured payload (fixtures/hook-payloads/native): every
  // shell is tool_name "Bash", so a PowerShell command is told apart by its words. agy: run_command, as
  // _test-work-gate.js sends it (no captured agy shell payload).
  const captured = JSON.parse(read(path.join(__dirname, 'fixtures', 'hook-payloads', 'native', 'codex-PreToolUse-success.json')));
  const codexShell = command => h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { ...captured, session_id: CODEX, cwd: dir, transcript_path: undefined, tool_input: { ...captured.tool_input, command } }, dir);
  const agyShell = command => h.runHook(root, 'adapters/agy/pre-tool-use.js', [], { hookEventName: 'PreToolUse', conversationId: 'agy-one-2', workspacePaths: [dir],
    toolCall: { id: 'tc2', name: 'run_command', args: { CommandLine: command } } }, dir);
  const sed = "sed -i 's/^status: open/status: concluded/' " + open;
  const writes = {
    'sed -i on the discussion file': [sed],
    'sed -i on the discussion INDEX': ["sed -i 's/| open |/| concluded |/' .crabshell/discussion/INDEX.md"],
    'sed -i on the ticket INDEX': ["sed -i 's/| todo |/| verified |/' .crabshell/ticket/INDEX.md"],
    'a heredoc making a new discussion file': ["cat > .crabshell/discussion/D009-second.md <<'EOF'\n---\nstatus: open\n---\nEOF"],
    'tee': ['echo x | tee -a ' + open],
    'cp over a document': ['cp src/a.js ' + open],
    'bash -c': ['bash -c "sed -i \'s/a/b/\' ' + open + '"'],
    'an absolute path': ["sed -i 's/a/b/' \"" + fileOf('discussion', 'D004').replace(/\\/g, '/') + '"'],
    'PowerShell Set-Content': ["Set-Content -Path .crabshell/discussion/D009-second.md -Value 'x'", 'PowerShell'],
    'PowerShell Out-File on the ticket INDEX': ["'x' | Out-File -FilePath .crabshell\\ticket\\INDEX.md -Append", 'PowerShell'],
    'node -e naming the path': ["node -e \"require('fs').writeFileSync('" + open + "','x')\""],
    'python naming the path': ["python - <<'PY'\nopen('" + open + "','w').write('x')\nPY"],
    'a shell variable': ['F=' + open + "; sed -i 's/a/b/' \"$F\""],
    'cd to the project, then sed': ['cd "' + dir.replace(/\\/g, '/') + '" && ' + sed],
    'cd to the project, then node -e': ['cd "' + dir.replace(/\\/g, '/') + "\" && node -e \"require('fs').writeFileSync('" + open + "','x')\""],
    'cd elsewhere, then node -e with an absolute path': ["cd /tmp && node -e \"require('fs').writeFileSync('" + fileOf('discussion', 'D004').replace(/\\/g, '/') + "','x')\""],
  };
  const passed = Object.entries(writes).filter(([, [command, tool]]) => !docBlock(reasonOf(bash(command, tool)))).map(([name]) => name);
  report.check('D1 Claude: a shell command that writes a workflow document is blocked, in every form', passed.length === 0, 'not blocked: ' + passed.join(', '));
  const said = reasonOf(bash(sed));
  report.check('D2 the block names the file and what to use instead',
    said.includes('the command writes ' + open) && said.includes('file-writing tool (Write or Edit; apply_patch on Codex) or the document command (codex-docs.js)'), said);
  const codexPassed = Object.entries(writes).filter(([, [command]]) => { const result = codexShell(command); return !(/deny/.test(result.stdout) && docBlock(result.stdout)); }).map(([name]) => name);
  const agyPassed = Object.entries(writes).filter(([, [command]]) => { const result = agyShell(command); return !(/"decision":"deny"/.test(result.stdout) && docBlock(result.stdout)); }).map(([name]) => name);
  report.check('D3 Codex (captured payload shape) and agy block every form too', codexPassed.length === 0 && agyPassed.length === 0, 'Codex not blocked: ' + codexPassed.join(', ') + ' / agy not blocked: ' + agyPassed.join(', '));
  const outside = path.join(root, 'copy').replace(/\\/g, '/');
  const controls = {
    'cat': 'cat ' + open,
    'grep': 'grep -n "^status" .crabshell/discussion/*.md',
    'the document command': 'node "' + path.join(__dirname, 'codex-docs.js').replace(/\\/g, '/') + '" hotfix "x" --problem=p --kind=k --fix="src/a.js → f" --skills="none: test" --check=c --project-dir="' + dir.replace(/\\/g, '/') + '"',
    'cp out of the project': 'cp -r .crabshell "' + outside + '"',
    'a write after cd to another folder': 'cd "' + outside + '" && sed -i \'s/a/b/\' ' + open,
    'one rm': 'rm ' + open,
    'a write under .crabshell/memory': 'echo x > .crabshell/memory/note.md',
    'a write to a text file in a document folder': 'echo x > .crabshell/discussion/notes.txt',
    'sed -n': "sed -n '1,5p' " + open,
    'head and wc': 'head -3 ' + open + ' && wc -l ' + open,
    'a node -e read': "node -e \"console.log(require('fs').readFileSync('" + open + "','utf8').length)\"",
    'a python read': "python - <<'PY'\nprint(len(open('" + open + "').read()))\nPY",
    'a document path as a script argument': 'node scripts/check.js ' + open,
    'cd to the project, then cat': 'cd "' + dir.replace(/\\/g, '/') + '" && cat ' + open,
    'PowerShell Get-Content': 'Get-Content ' + open + ' | Select-Object -First 3',
    'mkdir of a document folder': 'mkdir -p .crabshell/discussion',
  };
  const blocked = Object.entries(controls).filter(([, command]) => docBlock(reasonOf(bash(command))) || docBlock(codexShell(command).stdout) || docBlock(agyShell(command).stdout)).map(([name]) => name);
  report.check('D4 reading, the document command, copies out, another folder, one rm and other files are not blocked by this check', blocked.length === 0, 'blocked: ' + blocked.join(', '));
  const odd = ['   ', 'x'.repeat(200000), "sed -i 's/a/b " + open, 'echo "$(' + open];
  const oddResults = odd.map(command => bash(command));
  report.check('D5 input that cannot be read passes without an error', oddResults.every(result => result.status === 0 && !/ERROR/.test(result.stderr) && !docBlock(reasonOf(result))),
    oddResults.map(result => result.status + ' ' + result.stderr.slice(0, 80)).join(' | '));

  // A Codex Add File ticket gets the plan, details and numbered-criteria checks of a whole Write.
  const addFile = (target, text) => h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Add File: ' + target + '\n' + text.split('\n').map(line => '+' + line).join('\n') + '\n*** End Patch\n' } }, dir);
  const ticket = (details, criterion) => '---\ntype: ticket\nid: D004_T001\ntitle: "late"\nstatus: todo\n---\n\n# D004_T001 - late\n\n## Intent\nx\n\n## Implementation Details\n' + details + '\n\n## Acceptance Criteria\n' + criterion + '\n';
  const relTicket = '.crabshell/ticket/D004_T001-late.md', absTicket = at('ticket', 'D004_T001-late.md').replace(/\\/g, '/');
  const noDetails = [relTicket, absTicket].map(target => addFile(target, ticket('', '- [ ] AC1: works')));
  report.check('D6 Codex Add File: a new ticket with empty Implementation Details is blocked (relative and absolute path)',
    noDetails.every(result => /deny/.test(result.stdout) && /Implementation Details is empty/.test(result.stdout)), noDetails.map(result => result.stdout.slice(0, 160)).join(' / '));
  const unnumbered = addFile(relTicket, ticket('src/a.js → f → change', '- [ ] works'));
  report.check('D7 Codex Add File: unnumbered criteria are blocked', /deny/.test(unnumbered.stdout) && /Not numbered/.test(unnumbered.stdout), unnumbered.stdout.slice(0, 300));
  const whole = addFile(relTicket, ticket('src/a.js → f → change', '- [ ] AC1: works'));
  report.check('D8 Codex Add File: a ticket with details and numbered criteria passes', !/deny/.test(whole.stdout), whole.stdout.slice(0, 300));
  const hotfix = addFile('.crabshell/hotfix/H009-h.md', '---\ntype: hotfix\nid: H009\ntitle: "h"\nstatus: in-progress\n---\n\n# H009 - h\n\n## Fix\nsrc/a.js → f\n');
  report.check('D9 Codex Add File: a hotfix without a Skills line stays blocked', /deny/.test(hotfix.stdout) && /no \*\*Skills:\*\* line/.test(hotfix.stdout), hotfix.stdout.slice(0, 300));

  // A second project: a planless parent, then the carry-over of [User] lines by the day the discussion was made.
  const dir2 = h.makeProject(root, 'p2');
  const at2 = (...parts) => path.join(dir2, CRAB, ...parts);
  const cli2 = args => spawnSync(process.execPath, [path.join(__dirname, 'codex-docs.js'), ...args, '--project-dir=' + dir2], { cwd: dir2, encoding: 'utf8', windowsHide: true });
  const file2 = id => at2('discussion', fs.readdirSync(at2('discussion')).find(item => item.startsWith(id + '-') && item.endsWith('.md')));
  const conclude2 = (id, change = text => text) => { const index = at2('discussion', 'INDEX.md'); const row = read(index).split(/\r?\n/).find(line => line.includes('|' + id + ']]'));
    fs.writeFileSync(index, read(index).replace(row, row.replace('| open |', '| concluded |'))); fs.writeFileSync(file2(id), change(read(file2(id)).replace('status: open', 'status: concluded'))); };
  cli2(['discussion', 'No plan', '--constraints=[Project] none declared;[User] keep the label "Save all";[User] the list stays sorted']);
  const planless = h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { session_id: CODEX, cwd: dir2, hook_event_name: 'PreToolUse', tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Add File: .crabshell/ticket/D001_T001-early.md\n' + ticket('src/a.js → f → change', '- [ ] AC1: works').replace(/D004/g, 'D001').split('\n').map(line => '+' + line).join('\n') + '\n*** End Patch\n' } }, dir2);
  report.check('D10 Codex Add File: a ticket under a discussion without a plan is blocked', /deny/.test(planless.stdout) && /New ticket under D001 blocked/.test(planless.stdout), planless.stdout.slice(0, 300));
  conclude2('D001', text => text.replace(/^created: .*$/m, 'created: 2026-12-05'));
  const taken = cli2(['discussion', 'Next', '--from=D001', '--constraints=[Project] none declared;[User] keep exports in CSV']);
  const takenText = taken.status === 0 ? read(file2('D002')) : '';
  report.check('D11 --from a discussion made before 2026-12-06: its [User] lines are pointed to, not copied',
    takenText.includes("- [User] 2 constraint line(s) in D001's ## Constraints were written before 2026-12-06") && takenText.includes('(from D001)') && !takenText.includes('Save all') && !takenText.includes('the list stays sorted'),
    taken.stderr + takenText.slice(0, 900));
  conclude2('D002');
  const later = cli2(['discussion', 'Third', '--from=D002']);
  const laterText = later.status === 0 ? read(file2('D003')) : '';
  report.check('D12 --from a discussion made since: its [User] lines are copied as before, the pointer line with them',
    laterText.includes('- [User] keep exports in CSV (from D002)') && laterText.includes("- [User] 2 constraint line(s) in D001's ## Constraints") && !/\(from D001\) \(from D002\)/.test(laterText), later.stderr + laterText.slice(0, 900));
  conclude2('D003', text => text.replace(/^created: .*\n/m, ''));
  const undated = cli2(['discussion', 'Fourth', '--from=D003']);
  const undatedText = undated.status === 0 ? read(file2('D004')) : '';
  report.check('D13 --from a discussion with no created date: its [User] lines are pointed to', undatedText.includes("constraint line(s) in D003's ## Constraints") && !undatedText.includes('keep exports in CSV'), undated.stderr + undatedText.slice(0, 900));
}

// D235: commands that only remove documents pass; a write is judged in the folder the command was
// in at that point; known folder variables, globs, document folders and forms not read before are
// refused; one long word does not slow the hook; apply_patch run through the shell gets the patch checks.
{
  const os = require('os');
  const relOf = file => path.relative(dir, file).split(path.sep).join('/');
  const open = relOf(fileOf('discussion', 'D004'));
  const P = dir.replace(/\\/g, '/');
  const other = h.makeProject(root, 'p3').replace(/\\/g, '/');
  fs.mkdirSync(path.join(other, CRAB, 'discussion'), { recursive: true });
  const outside = path.join(root, 'copy').replace(/\\/g, '/');
  const docBlock = text => /a Crabshell document/.test(text);
  const captured = JSON.parse(read(path.join(__dirname, 'fixtures', 'hook-payloads', 'native', 'codex-PreToolUse-success.json')));
  const claudeShell = (command, tool = 'Bash') => claudePre({ tool_name: tool, tool_input: { command } });
  const codexShell = command => h.runHook(root, 'adapters/codex/pre-tool-use.js', [], { ...captured, session_id: CODEX, cwd: dir, transcript_path: undefined, tool_input: { ...captured.tool_input, command } }, dir);
  const agyShell = command => h.runHook(root, 'adapters/agy/pre-tool-use.js', [], { hookEventName: 'PreToolUse', conversationId: 'agy-one-3', workspacePaths: [dir],
    toolCall: { id: 'tc3', name: 'run_command', args: { CommandLine: command } } }, dir);
  // The hosts that refuse a command as a document write, by name.
  const refusing = command => [['Claude', reasonOf(claudeShell(command))], ['Codex', codexShell(command).stdout], ['agy', agyShell(command).stdout]].filter(([, text]) => docBlock(text)).map(([name]) => name);
  const sed = "sed -i 's/^status: open/status: concluded/' " + open;

  const passes = {
    'rm after cd': 'cd "' + P + '" && rm ' + open,
    'rm followed by another command': 'rm ' + open + ' && echo removed',
    'rm of two documents': 'rm -f ' + open + ' .crabshell/ticket/INDEX.md',
    'rm of a glob': 'rm .crabshell/discussion/*.md',
    'unlink': 'unlink ' + open,
    'find -delete': "find .crabshell/discussion -name '*.bak' -delete",
    'Remove-Item': 'Remove-Item -Path ' + open + ' -Force',
    'node code that removes': "node -e \"require('fs').unlinkSync('" + open + "')\"",
    'a write in another project reached with pushd': 'pushd "' + other + '" && echo x > ' + open + ' && popd',
    'a write in another project in a subshell': '(cd "' + other + '" && ' + sed + ')',
    'code that prints a write': "node -e \"console.log('echo x > .crabshell/discussion/INDEX.md')\"",
    'a write in a python comment': "python - <<'PY'\n# never do open('.crabshell/discussion/INDEX.md','w') here\nprint(open('" + open + "').read()[:80])\nPY",
    'a glob matching no document': "sed -i 's/a/b/' .crabshell/discussion/Z9*",
    'a glob under .crabshell/memory': "sed -i 's/a/b/' .crabshell/memory/*.md",
    'a copy out of a document folder': 'cp .crabshell/discussion/*.md "' + outside + '/"',
    'find reading a document folder': "find .crabshell/discussion -name '*.md' -exec grep -l open {} +",
    'xargs reading documents': 'ls .crabshell/ticket/*.md | xargs wc -l',
    'mkdir of a document folder': 'mkdir -p .crabshell/discussion .crabshell/ticket',
    'a text file in a document folder': 'echo x > .crabshell/discussion/notes.txt',
  };
  const wrong = Object.entries(passes).map(([name, command]) => [name, refusing(command)]).filter(([, hosts]) => hosts.length).map(([name, hosts]) => name + ' (' + hosts.join(', ') + ')');
  report.check('E1 removing documents, a write in another project, and text that only looks like a write are not refused on the three hosts', wrong.length === 0, 'refused: ' + wrong.join('; '));
  const psRemovals = ['rm ' + open, 'del ' + open, 'ri ' + open, 'Remove-Item ' + open + '; Write-Host done'].filter(command => docBlock(reasonOf(claudeShell(command, 'PowerShell'))));
  report.check('E2 the PowerShell tool: rm, del, ri and Remove-Item of a document are not refused', psRemovals.length === 0, 'refused: ' + psRemovals.join(' | '));
  const mixed = reasonOf(claudeShell('rm ' + open + " && sed -i 's/a/b/' .crabshell/discussion/INDEX.md"));
  report.check('E3 a removal mixed with a write: the write is refused, by its own file', mixed.includes('the command writes .crabshell/discussion/INDEX.md, a Crabshell document'), mixed);

  const home = os.homedir().replace(/\\/g, '/');
  const belowHome = P.toLowerCase().startsWith(home.toLowerCase() + '/') ? P.slice(home.length) : null;
  const writes = {
    'a write followed by cd': "node -e \"require('fs').writeFileSync('" + open + "','x')\"; cd /tmp",
    'sed followed by cd': sed + '; cd /tmp',
    '$CLAUDE_PROJECT_DIR as the folder': 'cd "$CLAUDE_PROJECT_DIR" && ' + sed,
    '$CLAUDE_PROJECT_DIR in the path': "sed -i 's/a/b/' \"$CLAUDE_PROJECT_DIR/" + open + '"',
    '$PROJECT_DIR in braces': "sed -i 's/a/b/' \"$" + '{PROJECT_DIR}/' + open + '"',
    '$PWD in the path': "sed -i 's/a/b/' \"$PWD/" + open + '"',
    '$(pwd) in the path': "sed -i 's/a/b/' \"$(pwd)/" + open + '"',
    'a cd that cannot be read, then a relative path': 'cd "$(git rev-parse --show-toplevel)" && ' + sed,
    'cd to an unknown variable, then a relative path': 'cd "$REPO_ROOT" && echo x >> ' + open,
    'cd -, then a relative path': 'cd - && ' + sed,
    'a glob not ending in .md': "sed -i 's/a/b/' .crabshell/discussion/D004*",
    'a glob over the folders': "sed -i 's/a/b/' .crabshell/*/INDEX.md",
    'cp into a document folder': 'cp src/a.js .crabshell/discussion/',
    'cp into a document folder, no slash': 'cp src/a.js .crabshell/discussion',
    'mv into a document folder': 'mv src/a.js .crabshell/ticket/',
    'find -exec sed -i from a document folder': "find .crabshell/ticket -name '*.md' -exec sed -i 's/a/b/' {} +",
    'xargs sed -i over documents': "ls .crabshell/discussion/*.md | xargs sed -i 's/a/b/'",
    'ed': 'ed -s ' + open + " <<'EOF'\n1d\nw\nEOF",
    'patch': 'patch ' + open + ' < fix.patch',
    'a PowerShell literal variable': "$f = '" + open + "'; Set-Content $f 'x'",
  };
  if (belowHome !== null) {
    writes['$HOME in the path'] = "sed -i 's/a/b/' \"$HOME" + belowHome + '/' + open + '"';
    writes['~ in the path'] = "sed -i 's/a/b/' ~" + belowHome + '/' + open;
    writes['$env:USERPROFILE in a PowerShell path'] = 'Set-Content -Path "$env:USERPROFILE' + belowHome + '/' + open + '" -Value x';
  }
  const leaked = Object.entries(writes).map(([name, command]) => [name, refusing(command)]).filter(([, hosts]) => hosts.length !== 3).map(([name, hosts]) => name + ' (refused only on: ' + (hosts.join(', ') || 'none') + ')');
  report.check('E4 a document write is refused on the three hosts: after which a cd follows, through known folder variables, after a cd that cannot be read, by a glob, into a document folder, by find or xargs with sed -i, by ed and patch, through a PowerShell variable',
    leaked.length === 0, leaked.join('; '));
  const psWrites = ["[IO.File]::WriteAllText('" + open + "', 'x')", '[System.IO.File]::AppendAllText("' + P + '/' + open + '", $text)', 'Set-Content -Path "$env:CLAUDE_PROJECT_DIR\\' + open.replace(/\//g, '\\') + '" -Value x',
    '$p = "' + P + '/' + open + '"\n$t = Get-Content $p -Raw\nSet-Content -Path $p -Value $t'].filter(command => !docBlock(reasonOf(claudeShell(command, 'PowerShell'))));
  report.check('E5 the PowerShell tool: a .NET file write, $env:CLAUDE_PROJECT_DIR and a literal variable are refused', psWrites.length === 0, 'not refused: ' + psWrites.join(' | '));
  const byGlob = reasonOf(claudeShell("sed -i 's/a/b/' .crabshell/discussion/D004*")), intoFolder = reasonOf(claudeShell('cp src/a.js .crabshell/discussion/'));
  report.check('E6 the refusal says what was hit: the file a glob matched, or the document folder; and that removing is not blocked',
    byGlob.includes('the command writes ' + open + ' (matched by .crabshell/discussion/D004*), a Crabshell document')
    && intoFolder.includes('the command writes into .crabshell/discussion/, a Crabshell document folder')
    && intoFolder.endsWith('Reading a document, and removing documents, are not blocked.'), byGlob + ' / ' + intoFolder);

  // One long word: each host's hook ends within 2 s (13 s to 161 s before; an ordinary call takes about 0.1 s).
  const blob = Array.from({ length: 300000 }, (_, i) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[(i * 7 + (i >> 3)) % 64]).join('');
  const long = { 'one word of 200,000 characters': 'x'.repeat(200000), '300,000 characters of base64 piped to a decoder': 'echo ' + blob + ' | base64 -d > "' + outside + '/img.png"',
    'one word of 1.1 MB': 'x'.repeat(1100000) + ' ; echo done' };
  const slow = [];
  for (const [name, command] of Object.entries(long)) {
    for (const [host, run] of [['Claude', claudeShell], ['Codex', codexShell], ['agy', agyShell]]) {
      const started = Date.now();
      const result = run(command);
      const ms = Date.now() - started;
      if (ms > 2000 || result.status !== 0) slow.push(name + ' on ' + host + ': ' + ms + ' ms, exit ' + result.status);
    }
  }
  report.check('E7 a command with one very long word ends each host hook within 2 s, exit 0', slow.length === 0, slow.join('; '));

  // apply_patch run through the shell is the same patch: a new ticket gets the same checks (Codex).
  const ticket = (details, criterion) => '---\ntype: ticket\nid: D004_T002\ntitle: "shell"\nstatus: todo\n---\n\n# D004_T002 - shell\n\n## Intent\nx\n\n## Implementation Details\n' + details + '\n\n## Acceptance Criteria\n' + criterion + '\n';
  const shellPatch = text => codexShell("apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: .crabshell/ticket/D004_T002-shell.md\n" + text.split('\n').map(line => '+' + line).join('\n') + '\n*** End Patch\nEOF');
  const empty = shellPatch(ticket('', '- [ ] AC1: works')), whole = shellPatch(ticket('src/a.js → f → change', '- [ ] AC1: works'));
  report.check('E8 Codex: a new ticket made with apply_patch through the shell is refused without Implementation Details and passes with them',
    /deny/.test(empty.stdout) && /Implementation Details is empty/.test(empty.stdout) && !/deny/.test(whole.stdout), empty.stdout.slice(0, 200) + ' / ' + whole.stdout.slice(0, 200));

  // After the one fix round (the separate review's list).
  const BT = '\x60';
  const openWin = open.replace(/\//g, '\\');
  const later = {
    'a node template string that only looks like a command': "node -e 'console.log(" + BT + 'echo x > ' + open + BT + ")'",
    'node code making a document folder': "node -e \"require('fs').mkdirSync('.crabshell/discussion', {recursive:true})\"",
    'python code making a document folder': "python -c \"import os; os.makedirs('.crabshell/ticket', exist_ok=True)\"",
    'perl -Mstrict reading a document': "perl -Mstrict -ne 'print if /open/' " + open,
    'a write in a block comment': "node -e \"/* fs.writeFileSync('" + open + "','x') */ console.log(1)\"",
    'a file in a subfolder of a document folder': 'echo x > .crabshell/discussion/archive/x.md',
    'a move into a subfolder of a document folder': 'mkdir -p .crabshell/discussion/archive && mv .crabshell/discussion/notes.txt .crabshell/discussion/archive/',
    'a copy into a subfolder of a document folder': 'cp src/a.js .crabshell/discussion/archive/',
    'tar extracting into another folder': 'tar -xzf "' + outside + '/docs.tgz" -C "' + outside + '/restore" .crabshell/discussion',
  };
  const laterWrong = Object.entries(later).map(([name, command]) => [name, refusing(command)]).filter(([, hosts]) => hosts.length).map(([name, hosts]) => name + ' (' + hosts.join(', ') + ')');
  report.check('E9 not refused on the three hosts: a template string, code that makes a document folder, perl -M reading, a block comment, files in a subfolder of a document folder, tar -C elsewhere', laterWrong.length === 0, 'refused: ' + laterWrong.join('; '));
  const laterWrites = {
    'cd -- with a known folder variable': 'cd -- "$CLAUDE_PROJECT_DIR" && ' + sed,
    'cd -- into the document folder': "cd -- .crabshell/discussion && sed -i 's/a/b/' INDEX.md",
    'xargs -I {}': "ls .crabshell/discussion/*.md | xargs -I {} sed -i 's/a/b/' {}",
    'xargs -n 1': "ls .crabshell/discussion/*.md | xargs -n 1 sed -i 's/a/b/'",
    'xargs -P 4 -n 1 perl -pi': "ls .crabshell/discussion/*.md | xargs -P 4 -n 1 perl -pi -e 's/a/b/'",
    'perl -0pi': "perl -0pi -e 's/a/b/s' " + open,
    'perl -0777pi': "perl -0777pi -e 's/a/b/' " + open,
    'find -exec perl -0pi': "find .crabshell/discussion -name '*.md' -exec perl -0pi -e 's/a/b/' {} +",
    'nice -n before sed -i': 'nice -n 10 ' + sed,
    'a cmdlet after an assignment': "$null = New-Item -ItemType File -Path '" + openWin + "' -Force",
    'a copy after an assignment': '$r = Copy-Item "' + outside + "\\x.md\" '" + openWin + "' -PassThru",
    'a cmdlet inside an if block': "$f = '" + openWin + "'; if (Test-Path $f) { Set-Content $f 'x' }",
    'a cmdlet inside a try block': "try { Set-Content '" + openWin + "' 'x' } catch { Write-Host $_ }",
    'New-Object StreamWriter': "$w = New-Object System.IO.StreamWriter '" + openWin + "'; $w.Write('x'); $w.Close()",
    'ruby File.write': "ruby -e \"File.write('" + open + "', 'x')\"",
    'php file_put_contents': "php -r \"file_put_contents('" + open + "', 'x');\"",
    'perl open for writing': "perl -e 'open(my $fh, \">\", \"" + open + "\"); print $fh \"x\"'",
  };
  const laterLeaked = Object.entries(laterWrites).map(([name, command]) => [name, refusing(command)]).filter(([, hosts]) => hosts.length !== 3).map(([name, hosts]) => name + ' (refused only on: ' + (hosts.join(', ') || 'none') + ')');
  report.check('E10 refused on the three hosts: cd --, xargs with its own options, perl -0pi, a wrapper with options, a cmdlet after an assignment or inside a block, New-Object StreamWriter, ruby, php and perl write calls', laterLeaked.length === 0, laterLeaked.join('; '));
  const psLater = ["$w = [IO.StreamWriter]::new('" + openWin + "'); $w.Write('x'); $w.Close()", "[System.IO.File]::WriteAllTextAsync('" + openWin + "', 'x').Wait()"]
    .filter(command => !docBlock(reasonOf(claudeShell(command, 'PowerShell'))));
  const psReads = ["$r = [IO.StreamReader]::new('" + openWin + "'); $r.ReadToEnd()", "$t = Get-Content '" + openWin + "' -Raw"].filter(command => docBlock(reasonOf(claudeShell(command, 'PowerShell'))));
  report.check('E11 the PowerShell tool: StreamWriter::new and WriteAllTextAsync are refused, StreamReader and Get-Content after an assignment are not', psLater.length === 0 && psReads.length === 0, 'not refused: ' + psLater.join(' | ') + ' / refused: ' + psReads.join(' | '));
  report.check('E12 a file copied into the document folder is refused, into its subfolder not', refusing('cp src/a.js .crabshell/discussion/').length === 3 && refusing('cp src/a.js .crabshell/discussion/archive/').length === 0,
    JSON.stringify([refusing('cp src/a.js .crabshell/discussion/'), refusing('cp src/a.js .crabshell/discussion/archive/')]));
  // Globs: many stars against a long document name, and many globs in one command.
  fs.mkdirSync(path.join(dir, CRAB, 'ticket'), { recursive: true });
  fs.writeFileSync(path.join(dir, CRAB, 'ticket', 'D004_T009-' + 'a-long-ticket-name-'.repeat(3) + 'end.md'), '# x\n');
  const heavy = { 'a glob of 25 stars': "sed -i 's/a/b/' .crabshell/ticket/" + '*'.repeat(25) + 'z', '2000 globs': 'touch ' + Array.from({ length: 2000 }, (_, i) => 'src/f*' + i + '.js').join(' ') };
  const heavySlow = [];
  for (const [name, command] of Object.entries(heavy)) {
    for (const [host, run] of [['Claude', claudeShell], ['Codex', codexShell], ['agy', agyShell]]) {
      const started = Date.now();
      const result = run(command);
      const ms = Date.now() - started;
      if (ms > 2000 || result.status !== 0 || docBlock(host === 'Claude' ? reasonOf(result) : result.stdout)) heavySlow.push(name + ' on ' + host + ': ' + ms + ' ms, exit ' + result.status);
    }
  }
  report.check('E13 a glob of 25 stars and 2000 globs end each host hook within 2 s, exit 0, with no document refusal', heavySlow.length === 0, heavySlow.join('; '));
}

report.finish();
h.cleanup && h.cleanup();
