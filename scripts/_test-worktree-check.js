'use strict';
// D217: git worktrees recorded on tickets, the cleanup question when a discussion's tickets all
// end, the discussion close gate, and the session start line — through real hook processes on
// Claude, Codex and agy, in temporary git repositories with real "git worktree add" worktrees.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const check = require('./core/worktree-check');
const { worktreeProblems } = require('./core/discussion-close');

const report = h.createReporter('worktree-check');
const root = h.makeWorkRoot('worktree-check');
let count = 0;
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// A git repository with one commit and the Crabshell document folders.
function repo({ tickets = [['D001_T001', 'in-progress']] } = {}) {
  const dir = path.join(root, 'r' + (++count));
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  for (const [folder, header] of [['discussion', '| ID | Title | Status | Created | Related |'], ['ticket', '| ID | Title | Status | Created | Parent |']]) {
    fs.mkdirSync(path.join(dir, '.crabshell', folder), { recursive: true });
    fs.writeFileSync(path.join(dir, '.crabshell', folder, 'INDEX.md'), '# Index\n\n' + header + '\n|---|---|---|---|---|\n');
  }
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory'), { recursive: true });
  fs.appendFileSync(path.join(dir, '.crabshell', 'discussion', 'INDEX.md'), '| [[D001-x|D001]] | x | open | 2026-12-08 | |\n');
  for (const [id, status] of tickets) {
    fs.appendFileSync(path.join(dir, '.crabshell', 'ticket', 'INDEX.md'), '| [[' + id + '-t|' + id + ']] | t | ' + status + ' | 2026-12-08 | D001 |\n');
    fs.writeFileSync(path.join(dir, '.crabshell', 'ticket', id + '-t.md'), '# ' + id + '\n\n## Worktrees\nnone\n\n## Log\n');
  }
  return dir;
}
function addWorktree(dir, name) {
  const where = path.join(dir, '.claude', 'worktrees', name);
  git(dir, 'worktree', 'add', '-q', '-b', 'wt-' + name, where);
  return where;
}
function recordOn(dir, id, line) {
  const file = path.join(dir, '.crabshell', 'ticket', id + '-t.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/## Worktrees\n[\s\S]*?\n\n## Log/, '## Worktrees\n' + line + '\n\n## Log'));
}
const ticketIndex = dir => path.join(dir, '.crabshell', 'ticket', 'INDEX.md');
function setStatus(dir, id, from, to) {
  fs.writeFileSync(ticketIndex(dir), fs.readFileSync(ticketIndex(dir), 'utf8').replace('|' + id + ']] | t | ' + from + ' |', '|' + id + ']] | t | ' + to + ' |'));
}

// Claude hooks (hook-harness sets CLAUDE_PROJECT_DIR as Claude does).
const SESSION = 'sess-worktree-check-0001';
const bash = (dir, command, extra = {}) => ({ session_id: SESSION, prompt_id: extra.prompt || 'p1', hook_event_name: 'PostToolUse', tool_name: 'Bash', cwd: dir, tool_input: { command }, tool_response: { stdout: '', stderr: '', interrupted: false }, ...(extra.agent ? { agent_id: extra.agent } : {}) });
const indexEdit = (dir, oldString, newString, extra = {}) => ({ session_id: SESSION, prompt_id: extra.prompt || 'p1', hook_event_name: 'PostToolUse', tool_name: 'Edit', cwd: dir, tool_input: { file_path: ticketIndex(dir), old_string: oldString, new_string: newString }, tool_response: { filePath: ticketIndex(dir) } });
const post = (dir, payload, env) => h.runHook(root, 'adapters/claude/post-tool-use.js', [], payload, dir, env);
const batch = (dir, prompt = 'p1', env) => h.runHook(root, 'adapters/claude/post-tool-batch.js', [], { session_id: SESSION, prompt_id: prompt, hook_event_name: 'PostToolBatch', cwd: dir, tool_calls: [] }, dir, env);
const contextOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.additionalContext || ''; } catch { return ''; } };

// W1-W3: reading git's worktree list and the ticket lines.
{
  const dir = repo();
  const where = addWorktree(dir, 'one');
  const list = check.linkedWorktrees(dir);
  report.check('W1 a real worktree is listed with its path, branch and existence', list.length === 1 && check.pathKey(list[0].path) === check.pathKey(where) && list[0].branch === 'wt-one' && list[0].exists, JSON.stringify(list));
  const fromInside = check.linkedWorktrees(where);
  report.check('W2 from inside a worktree (.git is a file) the shared list is found', fromInside.length === 1 && fromInside[0].branch === 'wt-one', JSON.stringify(fromInside));
  const lines = check.recordedWorktrees('## Worktrees\n- .claude/worktrees/x | wt-x | active\n- y | b | keep: user: later, 2026-12-08\n- z | c | removed (2026-12-08)\n- w | d | keep: maybe\nnone\n\n## Log\n');
  report.check('W3 ## Worktrees lines are read: active, kept with the user\'s decision, removed, kept without one',
    lines.map(l => l.state + (l.decided ? '+' : '')).join(',') === 'active,keep+,removed,keep', JSON.stringify(lines));
  report.check('W3b paths compare across slashes, the \\\\?\\ prefix and (on Windows) case',
    check.pathKey('\\\\?\\' + where.replace(/\//g, '\\') + '\\') === check.pathKey(where.replace(/\\/g, '/')));
}
// W4-W7: a new worktree is announced once, to the main agent only.
{
  const dir = repo();
  addWorktree(dir, 'before');
  post(dir, bash(dir, 'ls'));
  report.check('W4 the first shell call of a session only saves the list (a worktree made before is not announced)', !/New git worktree/.test(contextOf(batch(dir))));
  addWorktree(dir, 'made');
  post(dir, bash(dir, 'git worktree add .claude/worktrees/made', { prompt: 'p2' }));
  const shown = contextOf(batch(dir, 'p2'));
  report.check('W5 a worktree made during the session is announced on the next batch, asking for the ## Worktrees line', /New git worktree: .*made \(wt-made\)/.test(shown) && /## Worktrees/.test(shown) && !/worktrees\/before/.test(shown), shown);
  report.check('W6 it is not announced twice', !/New git worktree/.test(contextOf(batch(dir, 'p3'))));
  addWorktree(dir, 'sub');
  post(dir, bash(dir, 'git worktree add x', { prompt: 'p4', agent: 'agent-1' }));
  report.check('W7 a subagent\'s call is not recorded', !/New git worktree/.test(contextOf(batch(dir, 'p4'))));
}
// W8-W12: the cleanup question when every ticket of a discussion has ended.
{
  const dir = repo({ tickets: [['D001_T001', 'in-progress'], ['D001_T002', 'todo']] });
  const where = addWorktree(dir, 'job');
  recordOn(dir, 'D001_T001', '- ' + where.replace(/\\/g, '/') + ' | wt-job | active');
  setStatus(dir, 'D001_T001', 'in-progress', 'done');
  post(dir, indexEdit(dir, '| t | in-progress |', '| t | done |'));
  report.check('W8 the first ticket INDEX write with no saved state only saves it', !/has ended/.test(contextOf(batch(dir))));
  setStatus(dir, 'D001_T002', 'todo', 'abandoned');
  post(dir, indexEdit(dir, '| t | todo |', '| t | abandoned |', { prompt: 'p2' }));
  const asked = contextOf(batch(dir, 'p2'));
  report.check('W9 the last ticket ending (abandoned counts) asks once, naming the recorded worktree, its ticket, the git checks and the keep line',
    /Every ticket of D001 has ended/.test(asked) && /job \(wt-job, D001_T001\)/.test(asked) && /merge-base --is-ancestor/.test(asked) && /keep: user:/.test(asked) && /ask the user/.test(asked), asked);
  setStatus(dir, 'D001_T001', 'done', 'verified');
  post(dir, indexEdit(dir, '| t | done |', '| t | verified |', { prompt: 'p3' }));
  report.check('W10 done → verified does not ask again', !/has ended/.test(contextOf(batch(dir, 'p3'))));
  setStatus(dir, 'D001_T001', 'verified', 'in-progress');
  post(dir, indexEdit(dir, '| t | verified |', '| t | in-progress |', { prompt: 'p4' }));
  setStatus(dir, 'D001_T001', 'in-progress', 'done');
  post(dir, indexEdit(dir, '| t | in-progress |', '| t | done |', { prompt: 'p5' }));
  report.check('W11 reopened and ended again asks again', /Every ticket of D001 has ended/.test(contextOf(batch(dir, 'p5'))));
  const none = repo({ tickets: [['D001_T001', 'in-progress']] });
  fs.writeFileSync(path.join(none, '.crabshell', 'memory', 'worktree-ended.json'), '{"D001": false}');
  setStatus(none, 'D001_T001', 'in-progress', 'done');
  post(none, indexEdit(none, '| t | in-progress |', '| t | done |'));
  report.check('W12 a discussion with no worktree on disk asks nothing', !/has ended/.test(contextOf(batch(none))));
}
// W13: a worktree no ticket records is listed as maybe another session's.
{
  const dir = repo();
  addWorktree(dir, 'stray');
  fs.writeFileSync(path.join(dir, '.crabshell', 'memory', 'worktree-ended.json'), '{"D001": false}');
  setStatus(dir, 'D001_T001', 'in-progress', 'done');
  post(dir, indexEdit(dir, '| t | in-progress |', '| t | done |'));
  const asked = contextOf(batch(dir));
  report.check('W13 an unrecorded worktree is named as maybe another session\'s', /recorded by no ticket, maybe another session's: stray \(wt-stray\)/.test(asked), asked);
}
// G1-G5: the discussion close gate.
{
  const dir = repo({ tickets: [['D001_T001', 'verified']] });
  const where = addWorktree(dir, 'gate');
  const line = state => recordOn(dir, 'D001_T001', '- ' + where.replace(/\\/g, '/') + ' | wt-gate | ' + state);
  line('active');
  report.check('G1 a recorded worktree still on disk keeps the discussion open', worktreeProblems(dir, 'D001').some(p => /gate .*is still on disk/.test(p)));
  line('removed (2026-12-08)');
  report.check('G2 marked removed but still on disk keeps it open', worktreeProblems(dir, 'D001').some(p => /marked removed but is still on disk/.test(p)));
  line('keep: maybe');
  report.check('G3 kept without the user\'s decision keeps it open', worktreeProblems(dir, 'D001').some(p => /without the user's decision/.test(p)));
  line('keep: user: still needed for D002, 2026-12-08');
  report.check('G4 kept with the user\'s decision and date lets it close', worktreeProblems(dir, 'D001').length === 0);
  line('active');
  git(dir, 'worktree', 'remove', where);
  report.check('G5 a worktree that is gone lets it close', worktreeProblems(dir, 'D001').length === 0);
  const noneDir = repo({ tickets: [['D001_T001', 'verified']] });
  report.check('G6 a ticket with "none" lets it close', worktreeProblems(noneDir, 'D001').length === 0);
}
// G7: through the real Claude hook, with a complete Closing Check.
{
  const dir = repo({ tickets: [['D001_T001', 'verified']] });
  const where = addWorktree(dir, 'live');
  recordOn(dir, 'D001_T001', '- ' + where.replace(/\\/g, '/') + ' | wt-live | active');
  const doc = path.join(dir, '.crabshell', 'discussion', 'D001-x.md');
  fs.writeFileSync(doc, '---\nid: D001\nstatus: open\n---\n# D001\n\n## Intent Anchor\n- IA-1: a\n\n## Closing Check\n| Item | Where it went | Result | State | User decision |\n|---|---|---|---|---|\n| IA-1 | D001_T001 | built | done | |\n| D001_T001 | ticket | verified | done | |\n\n## Discussion Log\n\n---\n### [2026-12-08 10:00] Started\nx\n');
  const close = () => h.runHook(root, 'adapters/claude/pre-tool-use.js', [], { session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Edit', cwd: dir, tool_input: { file_path: path.join(dir, '.crabshell', 'discussion', 'INDEX.md'), old_string: '| x | open |', new_string: '| x | concluded |' } }, dir);
  const blocked = close();
  report.check('G7 Claude: closing with a recorded worktree on disk is denied, giving the removal order and the keep line', /"deny"/.test(blocked.stdout) && /git worktrees its tickets record are not cleaned up/.test(blocked.stdout) && /git worktree remove/.test(blocked.stdout) && /keep: user:/.test(blocked.stdout), blocked.stdout.slice(0, 400));
  recordOn(dir, 'D001_T001', '- ' + where.replace(/\\/g, '/') + ' | wt-live | keep: user: reused next, 2026-12-08');
  report.check('G8 Claude: the same close passes once the user\'s keep decision is written', !/"deny"/.test(close().stdout));
}

// Codex and agy: the project is found from cwd, as the hosts run them.
function runHost(dir, script, payload) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR; delete env.PROJECT_DIR; delete env.CRABSHELL_BACKGROUND; delete env.CRABSHELL_GUARDS_OFF;
  const r = spawnSync(process.execPath, [path.join(__dirname, 'adapters', script)], { cwd: dir, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
{
  const dir = repo();
  const CODEX = '01a0706a-e31a-7802-9355-0abe2e32d217';
  const shell = (turn, command) => ({ session_id: CODEX, turn_id: turn, cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: 'ok' });
  runHost(dir, 'codex/post-tool-use.js', shell('t1', 'ls'));
  addWorktree(dir, 'codexwt');
  runHost(dir, 'codex/post-tool-use.js', shell('t1', 'git worktree add .claude/worktrees/codexwt'));
  const pre = runHost(dir, 'codex/pre-tool-use.js', { session_id: CODEX, turn_id: 't1', cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
  let context = '';
  try { context = JSON.parse(pre.stdout).hookSpecificOutput.additionalContext; } catch {}
  report.check('X1 Codex: a new worktree is announced as additionalContext on the next PreToolUse', /New git worktree: .*codexwt/.test(context), pre.stdout + pre.stderr);
}
{
  const dir = repo();
  const AGY = 'agy-worktree-check-7777';
  const run = command => runHost(dir, 'agy/post-tool-use.js', { hookEventName: 'PostToolUse', conversationId: AGY, workspacePaths: [dir], toolCall: { id: 't', name: 'run_command', args: { CommandLine: command, Cwd: dir } } });
  const pre = n => runHost(dir, 'agy/pre-invocation.js', { hookEventName: 'PreInvocation', conversationId: AGY, workspacePaths: [dir], invocationNum: n, lastUserInput: 'go' });
  const injected = result => { try { return JSON.parse(result.stdout).injectSteps.map(step => step.systemMessage.systemMessage).join('\n'); } catch { return ''; } };
  pre(0);
  run('ls');
  addWorktree(dir, 'agywt');
  run('git worktree add .claude/worktrees/agywt');
  const later = pre(1);
  report.check('Y1 agy: a new worktree is announced before the next model call', /New git worktree: .*agywt/.test(injected(later)), later.stdout + later.stderr);
}
// S1-S3: the session start line.
{
  const dir = repo();
  const where = addWorktree(dir, 'kept');
  addWorktree(dir, 'loose');
  recordOn(dir, 'D001_T001', '- ' + where.replace(/\\/g, '/') + ' | wt-kept | active');
  const start = source => h.runHook(root, 'load-memory.js', [], { session_id: SESSION, hook_event_name: 'SessionStart', source, cwd: dir }, dir);
  const text = r => { try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return r.stdout; } };
  const startup = text(start('startup'));
  report.check('S1 startup lists worktrees on disk with the ticket that records them, or none', /Git worktrees on disk: .*kept \(wt-kept, \d+d, D001_T001, active\)/.test(startup) && /loose \(wt-loose, \d+d, no ticket records it\)/.test(startup), startup.slice(-600));
  report.check('S2 compact and resume do not repeat it', !/Git worktrees on disk/.test(text(start('compact'))) && !/Git worktrees on disk/.test(text(start('resume'))));
  const codexStart = runHost(dir, 'codex/session-start.js', { session_id: '01a0706a-e31a-7802-9355-0abe2e32d218', cwd: dir, hook_event_name: 'SessionStart', source: 'startup' });
  report.check('S3 Codex startup shows it too', /Git worktrees on disk/.test(codexStart.stdout), codexStart.stdout.slice(-300));
  const savedBaseline = fs.existsSync(path.join(dir, '.crabshell', 'memory', 'worktree-ended.json'));
  report.check('S4 startup saves the ended-state baseline', savedBaseline);
}
// F1-F3: failing open and turning off.
{
  const bare = path.join(root, 'bare');
  fs.mkdirSync(bare, { recursive: true });
  report.check('F1 no .git: empty lists, no throw', check.linkedWorktrees(bare).length === 0 && check.sessionStartText(bare) === '' && worktreeProblems(bare, 'D001').length === 0);
  const broken = repo();
  addWorktree(broken, 'b1');
  const meta = path.join(broken, '.git', 'worktrees', 'b1');
  fs.writeFileSync(path.join(meta, 'gitdir'), '');
  report.check('F2 a broken gitdir file is skipped', check.linkedWorktrees(broken).length === 0);
  const off = repo();
  addWorktree(off, 'o1');
  const env = { CRABSHELL_GUARDS_OFF: 'worktree-notice' };
  post(off, bash(off, 'ls'), env);
  addWorktree(off, 'o2');
  post(off, bash(off, 'git worktree add', { prompt: 'p2' }), env);
  report.check('F3 CRABSHELL_GUARDS_OFF=worktree-notice turns it off', !/New git worktree/.test(contextOf(batch(off, 'p2', env))));
  const sources = ['core/worktree-check.js', 'core/worktree-notice.js', 'core/notice-queue.js'].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
  report.check('F4 the new modules start no process and delete no worktree (no child_process, rm, unlink of a worktree)', !/child_process|rmSync|rmdirSync|unlinkSync|execSync|spawn/.test(sources));
}

report.finish();
if (typeof h.cleanup === 'function') h.cleanup();
