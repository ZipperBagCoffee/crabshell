'use strict';
// D214: a project file edit needs a ticket or hotfix this session is working on, with the
// skills it lists open. The Claude adapters run as real hook processes (PostToolUse records
// documents and skills, UserPromptExpansion records typed skills, PreToolUse decides).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { evaluateWorkGate } = require('./core/work-gate');
const { writtenShellPaths } = require('./core/shell-writes');
const { evaluateDocsGuard } = require('./docs-guard');

const report = h.createReporter('work-gate');
const root = h.makeWorkRoot('work-gate');
let count = 0;
const SESSION = 'sess-work-gate-0001';
const OTHER = 'sess-work-gate-0002';

function project({ indexes = true } = {}) {
  const dir = h.makeProject(root, `p${++count}`);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'a\n');
  if (indexes) {
    for (const [folder, header] of [['discussion', '| ID | Title | Status | Created | Related |'], ['ticket', '| ID | Title | Status | Created | Parent |'], ['hotfix', '| ID | Title | Status | Date |']]) {
      fs.mkdirSync(path.join(dir, '.crabshell', folder), { recursive: true });
      fs.writeFileSync(path.join(dir, '.crabshell', folder, 'INDEX.md'), `# Index\n\n${header}\n|---|---|---|---|\n`);
    }
  }
  return dir;
}
const rel = (dir, file) => path.join(dir, file);
const write = (dir, file, session = SESSION, extra = {}) => ({ session_id: session, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: rel(dir, file), content: 'x\n' }, cwd: dir, ...extra });
const bash = (dir, command, session = SESSION) => ({ session_id: session, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: dir });
const pre = (dir, payload) => h.runHook(root, 'adapters/claude/pre-tool-use.js', [], payload, dir);
const denied = result => /"permissionDecision":\s*"deny"/.test(result.stdout);
const reasonOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason || ''; } catch { return ''; } };
// The document write as Claude sends it: the file is written, then PostToolUse records it.
function writeDoc(dir, relative, content, session = SESSION) {
  fs.mkdirSync(path.dirname(rel(dir, relative)), { recursive: true });
  fs.writeFileSync(rel(dir, relative), content);
  return h.runHook(root, 'adapters/claude/post-tool-use.js', [], { ...write(dir, relative, session), hook_event_name: 'PostToolUse', tool_response: { success: true } }, dir);
}
const indexRow = (dir, folder, row) => fs.appendFileSync(path.join(dir, '.crabshell', folder, 'INDEX.md'), row + '\n');
const setStatus = (dir, folder, id, from, to) => {
  const file = path.join(dir, '.crabshell', folder, 'INDEX.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`|${id}]] | t | ${from} |`, `|${id}]] | t | ${to} |`));
};
const hotfix = (skills) => `---\ntype: hotfix\nid: H001\nstatus: in-progress\n---\n# H001\n## Problem\nx\n## Fix\nsrc/a.js\n\n**Skills:**${skills}\n\n## Check\nx\n`;

// AC1: no document → denied, the way out named.
{
  const dir = project();
  const result = pre(dir, write(dir, 'src/a.js'));
  report.check('W1 Write to a project file with no ticket or hotfix is denied', denied(result), result.stdout);
  report.check('W1 the reason names the file and the hotfix way out', /Write on src\/a\.js blocked: no ticket or hotfix is active/.test(reasonOf(result)) && /\/hotfix/.test(reasonOf(result)), reasonOf(result));
}
// AC2: in-progress hotfix with Skills none → allowed; done → denied again.
{
  const dir = project();
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  writeDoc(dir, '.crabshell/hotfix/H001-x.md', hotfix(' none: tiny'));
  report.check('W2 after this session writes an in-progress hotfix (Skills none) the edit passes', !denied(pre(dir, write(dir, 'src/a.js'))));
  setStatus(dir, 'hotfix', 'H001', 'in-progress', 'done');
  report.check('W2 once the hotfix is done, edits are denied again', denied(pre(dir, write(dir, 'src/a.js'))));
  report.check('W2 another session gets nothing from this session\'s hotfix', (() => { setStatus(dir, 'hotfix', 'H001', 'done', 'in-progress'); return denied(pre(dir, write(dir, 'src/a.js', OTHER))); })());
}
// The Skills line written as a list item "- none: <reason>" means no skill (seen in live sessions).
{
  const dir = project();
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  writeDoc(dir, '.crabshell/hotfix/H001-x.md', hotfix('\n- none: one-word typo'));
  report.check('W2b a Skills list item "- none: <reason>" requires no skill', !denied(pre(dir, write(dir, 'src/a.js'))));
  // D215: "none" is read the same way wherever the entry stands, inline or in any list position.
  const { planSkills } = require('./core/plan-entry');
  report.check('W2c a "none" entry among real skills is skipped; the others stay required',
    JSON.stringify(planSkills(hotfix('\n- verifying: run it\n- none: n/a\n- structuring: words'))) === JSON.stringify(['verifying', 'structuring'])
    && JSON.stringify(planSkills(hotfix(' none: tiny'))) === '[]');
  // D215: one document-path reader for every document type, slashes of any kind.
  const { documentPathIn } = require('./core/doc-types');
  const found = ['.crabshell\\hotfix\\H001-x.md\n', '{"out":".crabshell\\\\discussion\\\\D002-y.md"}', 'wrote C:/p/.crabshell/investigation/I003-z.md', 'notes/crabshell/ticket/x.md']
    .map(text => (documentPathIn(text) || {}).path || null);
  report.check('W2d documentPathIn reads any document type with / or \\ (single or JSON-escaped) and nothing else',
    JSON.stringify(found) === JSON.stringify(['.crabshell/hotfix/H001-x.md', '.crabshell/discussion/D002-y.md', '.crabshell/investigation/I003-z.md', null]), JSON.stringify(found));
}
// AC3: ticket done passes, verified denies; the parent discussion's Skills apply.
{
  const dir = project();
  fs.writeFileSync(rel(dir, '.crabshell/discussion/D001-x.md'), '# D001\n## Plan\n**Skills:** none: test\n');
  indexRow(dir, 'ticket', '| [[D001_T001-x|D001_T001]] | t | in-progress | 2026-12-07 | D001 |');
  writeDoc(dir, '.crabshell/ticket/D001_T001-x.md', '# D001_T001\n## Implementation Details\n- src/a.js → f()\n');
  report.check('W3 an in-progress ticket written by this session allows edits', !denied(pre(dir, write(dir, 'src/a.js'))));
  setStatus(dir, 'ticket', 'D001_T001', 'in-progress', 'done');
  report.check('W3 a done ticket still allows edits (fixes found in verification)', !denied(pre(dir, write(dir, 'src/a.js'))));
  setStatus(dir, 'ticket', 'D001_T001', 'done', 'verified');
  report.check('W3 a verified ticket no longer allows edits', denied(pre(dir, write(dir, 'src/a.js'))));
}
// D216 stage 3c: a file the active ticket (or hotfix) does not name is blocked.
{
  const dir = project();
  fs.mkdirSync(path.join(dir, 'src', 'core'), { recursive: true });
  fs.writeFileSync(rel(dir, '.crabshell/discussion/D001-x.md'), '# D001\n## Plan\n**Skills:** none: test\n');
  indexRow(dir, 'ticket', '| [[D001_T001-x|D001_T001]] | t | in-progress | 2026-12-07 | D001 |');
  writeDoc(dir, '.crabshell/ticket/D001_T001-x.md', '# D001_T001\n## Implementation Details\n- a.js → f()\n- src/core/ → new helpers\n\n## Acceptance Criteria\n- [ ] AC1: src/b.js is not named here\n');
  report.check('U1 a file named by its file name passes', !denied(pre(dir, write(dir, 'src/a.js'))));
  report.check('U2 a file in a folder named at two levels passes', !denied(pre(dir, write(dir, 'src/core/new.js'))));
  const blocked = pre(dir, write(dir, 'src/b.js'));
  report.check('U3 a file the Implementation Details does not name is denied (a name elsewhere in the ticket does not count)', denied(blocked), blocked.stdout);
  report.check('U4 the reason names the file, the ticket, both ways out and the hotfix skill',
    /src\/b\.js/.test(reasonOf(blocked)) && /D001_T001/.test(reasonOf(blocked)) && /D001's Plan and D001_T001's ## Implementation Details/.test(reasonOf(blocked)) && /\/hotfix|hotfix/.test(reasonOf(blocked)), reasonOf(blocked));
  report.check('U5 a top folder alone ("src/") names nothing; a backup beside a named file (a.js.bak) counts as named', (() => {
    const { namesFile } = require('./core/work-gate');
    return namesFile('- src/a.js → x', 'src/a.js.bak') && !namesFile('- src/a.js → x', 'src/b.js.bak') && !namesFile('- a.js', 'src/a.bak')
      && !namesFile('- src/ → anything', 'src/b.js') && namesFile('- src/core/ → x', 'src/core/b.js') && !namesFile('- xa.js', 'src/a.js') && namesFile('edit `a.js`', 'src/a.js');
  })());
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  writeDoc(dir, '.crabshell/hotfix/H001-x.md', hotfix(' none: tiny').replace('## Fix\nsrc/a.js', '## Fix\nsrc/b.js → fix the typo'));
  report.check('U6 a hotfix naming the file under ## Fix lets it through while the ticket stays active', !denied(pre(dir, write(dir, 'src/b.js'))));
}
// D232: a file entry does not authorize a destructive operation on its parents.
{
  const dir = project();
  indexRow(dir, 'ticket', '| [[D001_T001-x|D001_T001]] | t | in-progress | 2026-12-07 | D001 |');
  const plan = entries => writeDoc(dir, '.crabshell/ticket/D001_T001-x.md', '# D001_T001\n## Implementation Details\n' + entries + '\n');
  plan('- src/main.js');
  const remove = pre(dir, bash(dir, 'rm -rf src'));
  report.check('D232 a file entry cannot authorize removing src', denied(remove) && /on src blocked/.test(reasonOf(remove)), remove.stdout);
  const planned = pre(dir, write(dir, 'src/main.js'));
  report.check('D232 writing the planned file passes', planned.status === 0 && !denied(planned));
  plan('- src/src.js');
  report.check('D232 repeating the folder name in the file name cannot open its parent', denied(pre(dir, bash(dir, 'rm -rf src'))));
  plan('- src/lib/main.js\n- archive\n- src/generated/');
  const move = pre(dir, bash(dir, 'mv src/lib archive'));
  report.check('D232 a nested parent cannot be moved even to a planned target', denied(move) && /on src\/lib blocked/.test(reasonOf(move)), move.stdout);
  const nested = pre(dir, write(dir, 'src/generated/deep/b.js'));
  report.check('D232 a two-level folder still covers nested writes', nested.status === 0 && !denied(nested));
}
// D220: which document owns a write — folder trees, nested work trees, outputs, the owner's skills.
{
  const dir = project();
  const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  fs.writeFileSync(rel(dir, '.crabshell/discussion/D001-x.md'), '# D001\n## Plan\n**Skills:** none: test\n');
  indexRow(dir, 'ticket', '| [[D001_T001-x|D001_T001]] | t | in-progress | 2026-12-07 | D001 |');
  writeDoc(dir, '.crabshell/ticket/D001_T001-x.md', '# D001_T001\n## Implementation Details\n- game/src/presentation/ → ui\n- .claude/worktrees/w-x/reports/r1/t018/ → outputs\n- `scripts/core/work-gate.js` → x\n\n## Acceptance Criteria\n- [ ] AC1: x\n');
  for (const tree of ['w-x', 'w-y']) {
    const wt = rel(dir, '.claude/worktrees/' + tree);
    fs.mkdirSync(wt, { recursive: true });
    git(wt, 'init', '-q');
    fs.writeFileSync(path.join(wt, '.gitignore'), 'reports/\nbuilds/\n');
  }
  // A source file tracked under an ignored folder stays a source file.
  const tracked = rel(dir, '.claude/worktrees/w-y/builds/keep.cfg');
  fs.mkdirSync(path.dirname(tracked), { recursive: true });
  fs.writeFileSync(tracked, 'x\n');
  git(rel(dir, '.claude/worktrees/w-y'), 'add', '-f', 'builds/keep.cfg');
  report.check('D220-1 a folder entry ending in "/" covers files in its subfolders', !denied(pre(dir, write(dir, 'game/src/presentation/widgets/bar.gd'))));
  report.check('D220-2 a worktree write matches a repo-path folder entry by its path inside the worktree', !denied(pre(dir, write(dir, '.claude/worktrees/w-x/game/src/presentation/hud.gd'))));
  report.check('D220-3 a worktree-prefixed folder entry covers its subfolders (the reported tmp/a.png)', !denied(pre(dir, write(dir, '.claude/worktrees/w-x/reports/R1/t018/tmp/a.png'))));
  const deep = pre(dir, write(dir, 'scripts/core/x/deep.js'));
  report.check('D220-4 a named file does not open the folder tree around it', denied(deep), deep.stdout);
  const sameDirSibling = pre(dir, write(dir, 'scripts/core/path-policy.js'));
  report.check('D229-B2 a named file does not open an unplanned immediate sibling file in the same folder', denied(sameDirSibling), sameDirSibling.stdout);
  const sibling = pre(dir, write(dir, '.claude/worktrees/w-y/game/src/a.gd'));
  report.check('D220-5 one worktree\'s entry does not open a sibling worktree, nor a mention passing through a folder', denied(sibling), sibling.stdout);
  report.check('D220-6 an output git ignores in its own worktree passes without being named', !denied(pre(dir, write(dir, '.claude/worktrees/w-y/reports/run1/log.txt'))));
  report.check('D220-6b an ignored output with a non-ASCII name passes too (git -z answer)', !denied(pre(dir, write(dir, '.claude/worktrees/w-y/reports/run1/결과 보고.txt'))));
  const trackedResult = pre(dir, write(dir, '.claude/worktrees/w-y/builds/keep.cfg'));
  report.check('D220-7 a tracked file under an ignored folder is still checked', denied(trackedResult), trackedResult.stdout);
  report.check('D220-8 the unplanned reason says how to name a folder once', /folder entry ending in "\/"/.test(reasonOf(sibling)), reasonOf(sibling));
  report.check('D220-9 a top folder alone ("src/") still names nothing', (() => {
    const { namesFile } = require('./core/work-gate');
    return !namesFile('- src/ → anything', 'src/b.js') && !namesFile('- src/ → anything', 'src/x/b.js') && namesFile('- src/core/ → x', 'src/core/deep/b.js');
  })());
}
// D232: a worker's scratch cleanup has an owner even when git does not ignore it.
// Only send the command to the gate; the fixture and its files stay in place.
{
  const dir = project();
  const tree = '.claude/worktrees/copper';
  const other = '.claude/worktrees/indigo';
  const scratch = tree + '/.buildtmp';
  const remove = folder => ({ ...bash(dir, "rm -rf '" + h.forward(rel(dir, folder)) + "'"), cwd: rel(dir, other) });
  for (const folder of [scratch, other + '/.buildtmp', tree + '/lib', tree + '/.testtemp', tree + '/.ignoredtmp']) {
    fs.mkdirSync(rel(dir, folder), { recursive: true });
    fs.writeFileSync(rel(dir, folder + '/a.js'), 'x\n');
  }
  const git = (cwd, ...args) => spawnSync('git', ['-C', rel(dir, cwd), ...args], { encoding: 'utf8' });
  for (const wt of [tree, other]) git(wt, 'init', '-q');
  const tracked = git(tree, 'add', '.testtemp/a.js');
  fs.writeFileSync(rel(dir, tree + '/.gitignore'), '.ignoredtmp/\n');
  const probe = remove(scratch);
  report.check('D232 scratch cleanup without a document is denied', denied(pre(dir, probe)));
  fs.writeFileSync(rel(dir, '.crabshell/discussion/D001-x.md'), '# D001\n## Plan\n**Skills:**\n- verifying: check outputs\n');
  indexRow(dir, 'ticket', '| [[D001_T001-x|D001_T001]] | t | in-progress | 2026-12-07 | D001 |');
  writeDoc(dir, '.crabshell/ticket/D001_T001-x.md',
    '# D001_T001\n## Worktrees\n- ' + h.forward(rel(dir, tree)) + ' | copper | active\n\n## Implementation Details\n- src/main.js\n');
  report.check('D232 cleanup still needs the owning ticket skill', /not opened.*verifying/.test(reasonOf(pre(dir, probe))));
  report.check('D232 ignored scratch output remains exempt', !denied(pre(dir, remove(tree + '/.ignoredtmp'))));
  h.runHook(root, 'adapters/claude/post-tool-use.js', [], { ...probe, hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'verifying' }, tool_response: { success: true } }, dir);
  const allowed = pre(dir, probe);
  report.check('D232 exact cleanup in a recorded worktree passes from a sibling cwd',
    allowed.status === 0 && !denied(allowed) && evaluateWorkGate(probe, dir) === null, allowed.stdout);
  report.check('D232 tracked contents prevent the exception', tracked.status === 0 && denied(pre(dir, remove(tree + '/.testtemp'))));
  report.check('D232 another worktree, source directory and individual files are still checked',
    [other + '/.buildtmp', tree + '/lib', scratch + '/a.js'].every(folder => denied(pre(dir, remove(folder)))));
  report.check('D232 cleanup does not authorize a write, a mixed command or another session',
    [write(dir, scratch + '/new.js'), bash(dir, 'rm -rf ' + scratch + ' && echo x > src/a.js'),
      { ...probe, session_id: OTHER }].every(p => denied(pre(dir, p))));
}
{
  const dir = project();
  const pipeline = "ls .crabshell/ticket | grep -x 'note-.*\\.md' | grep -v old | xargs -I{} mv .crabshell/ticket/{} ";
  const docs = bash(dir, pipeline + '.crabshell/ticket/new.md');
  const code = bash(dir, pipeline + 'src/a.js');
  report.check('D232 grep filters do not block a storage-only move', evaluateWorkGate(docs, dir) === null);
  report.check('D232 the same pipeline moving into source is denied on the destination',
    /Bash on src\/a\.js blocked: no ticket/.test(reasonOf(pre(dir, code))));
}
// D220: the skills required are those of a document that plans the file, not of the last written one.
{
  const dir = project();
  fs.writeFileSync(rel(dir, '.crabshell/discussion/D001-x.md'), '# D001\n## Plan\n**Skills:** none: test\n');
  fs.writeFileSync(rel(dir, '.crabshell/discussion/D002-y.md'), '# D002\n## Plan\n**Skills:**\n- verifying: run it\n');
  indexRow(dir, 'ticket', '| [[D001_T001-x|D001_T001]] | t | in-progress | 2026-12-07 | D001 |');
  indexRow(dir, 'ticket', '| [[D002_T001-y|D002_T001]] | t | in-progress | 2026-12-07 | D002 |');
  writeDoc(dir, '.crabshell/ticket/D001_T001-x.md', '# D001_T001\n## Implementation Details\n- reports/brief.txt → wording\n\n## Acceptance Criteria\n- [ ] AC1: x\n');
  writeDoc(dir, '.crabshell/ticket/D002_T001-y.md', '# D002_T001\n## Implementation Details\n- src/a.js → x\n\n## Acceptance Criteria\n- [ ] AC1: x\n');
  report.check('D220-10 an edit planned by a ticket with no skills passes though a later-written ticket lists unopened skills', !denied(pre(dir, write(dir, 'reports/brief.txt'))));
  const owned = pre(dir, write(dir, 'src/a.js'));
  report.check('D220-11 the owning ticket\'s unopened skills still block its own files', denied(owned) && /D002_T001 lists skills not opened/.test(reasonOf(owned)), reasonOf(owned));
}
// AC4: listed skills must be open; a Skill call or a typed /skill opens them.
{
  const dir = project();
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  writeDoc(dir, '.crabshell/hotfix/H001-x.md', hotfix('\n- verifying: run it\n- crabshell:structuring: words'));
  const first = pre(dir, write(dir, 'src/a.js'));
  report.check('W4 with listed skills not open the edit is denied, naming them', denied(first) && /H001 lists skills not opened in this session: verifying, structuring/.test(reasonOf(first)), reasonOf(first));
  h.runHook(root, 'adapters/claude/post-tool-use.js', [], { session_id: SESSION, hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'crabshell:verifying' }, tool_response: 'ok' }, dir);
  const second = pre(dir, write(dir, 'src/a.js'));
  report.check('W4 after a Skill call only the unopened skill is named', denied(second) && /: structuring\. Open them/.test(reasonOf(second)), reasonOf(second));
  h.runHook(root, 'adapters/claude/prompt-expansion.js', [], { session_id: SESSION, hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'crabshell:structuring', prompt: '/crabshell:structuring' }, dir);
  report.check('W4 a skill the user typed counts as open; the edit passes', !denied(pre(dir, write(dir, 'src/a.js'))));
}
// D229 (E2): subagents still stay inside planned file scope (Stage 3c), but skip the
// skill check. The main agent needs each listed skill once per session.
{
  const dir = project();
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  writeDoc(dir, '.crabshell/hotfix/H001-x.md', hotfix('\n- verifying: run it'));
  const post = payload => h.runHook(root, 'adapters/claude/post-tool-use.js', [], { session_id: SESSION, hook_event_name: 'PostToolUse', tool_response: 'ok', ...payload }, dir);
  const skillCall = agent => post({ tool_name: 'Skill', tool_input: { skill: 'crabshell:verifying' }, ...(agent ? { agent_id: agent } : {}) });
  const skillFile = path.join(__dirname, '..', 'skills', 'verifying', 'SKILL.md');
  const readSkill = agent => post({ tool_name: 'Read', tool_input: { file_path: skillFile }, tool_response: { type: 'text' }, ...(agent ? { agent_id: agent } : {}) });
  const compact = () => h.runHook(root, 'load-memory.js', [], { session_id: SESSION, hook_event_name: 'SessionStart', source: 'compact', cwd: dir }, dir);
  const as = (agent, file = 'src/a.js') => write(dir, file, SESSION, agent ? { agent_id: agent } : {});
  skillCall('agent-1');
  readSkill('agent-2');
  readSkill(null);
  report.check('W9 subagent calls and a main-agent Read do not open a main-agent skill', denied(pre(dir, as(null))));
  skillCall(null);
  const before = [pre(dir, as(null)), pre(dir, as('agent-1'))];
  report.check('W9 the main agent opened the skill: its edits and a subagent\'s pass', before.every(result => !denied(result)));
  compact();
  report.check('W9 after compaction the main agent and a subagent can still edit a planned file',
    !denied(pre(dir, as('agent-1'))) && !denied(pre(dir, as(null))));
  report.check('W9 (D229 E2) subagents are still denied when editing an unplanned file or unplanned sibling in the same nested folder',
    denied(pre(dir, as('agent-1', 'src/unplanned.js'))) && denied(pre(dir, as('agent-1', 'scripts/core/sibling.js'))));
  writeDoc(dir, '.crabshell/hotfix/H001-x.md', hotfix('\n- verifying: run it\n- structuring: outline'));
  const missing = pre(dir, as(null));
  report.check('W9 after compaction only the never-opened skill blocks', denied(missing) && /: structuring\. Open them/.test(reasonOf(missing)), reasonOf(missing));
  post({ tool_name: 'Skill', tool_input: { skill: 'crabshell:structuring' } });
  compact();
  report.check('W9 a second compaction retains both skills', !denied(pre(dir, as(null))));
  const files = fs.readdirSync(path.join(dir, '.crabshell', 'memory', 'session-state'), { recursive: true }).map(String).filter(name => /skills-loaded/.test(name));
  report.check('W9 each subagent keeps its own record file (no shared read-modify-write)', files.length === 3, files.join(', '));
}
// AC5: what passes without a document.
{
  const dir = project();
  const outside = path.join(root, 'elsewhere.txt');
  report.check('W5 a write inside .crabshell passes', !denied(pre(dir, write(dir, '.crabshell/discussion/D009-x.md'))));
  report.check('W5 a write outside the project passes', evaluateWorkGate({ ...write(dir, 'x'), tool_input: { file_path: outside, content: 'x' } }, dir) === null);
  report.check('W5 a project without a discussion, ticket or hotfix INDEX.md passes', evaluateWorkGate(write(project({ indexes: false }), 'src/a.js'), path.join(root, `p${count}`)) === null);
  report.check('W5 a call without a session id passes', evaluateWorkGate({ ...write(dir, 'src/a.js'), session_id: undefined }, dir) === null);
  for (const command of ['npm test', 'git status', 'echo x > /dev/null', 'cat src/a.js', 'mkdir -p dist', 'node scripts/build.js 2>nul', 'npm test > ../out.log']) {
    report.check(`W5 shell command that writes no project file passes: ${command}`, evaluateWorkGate(bash(dir, command), dir) === null);
  }
}
// AC6: shell writes to project files are denied.
{
  const dir = project();
  for (const command of ['echo x > src/a.js', "sed -i 's/a/b/' src/a.js", 'rm src/a.js', 'cp /tmp/x src/b.js', 'bash -c "echo x >> src/a.js"']) {
    const result = evaluateWorkGate(bash(dir, command), dir);
    report.check(`W6 shell write to a project file is denied: ${command}`, Boolean(result && /^\[CRABSHELL\] Bash on src\//.test(result.reason)), result && result.reason);
  }
  {
    const outside = path.join(root, 'outside-dl.md');
    report.check('W6c a curl to a file outside the project with --max-time 60 passes (seen live: blocked as "Bash on 60")', !denied(pre(dir, bash(dir, `curl -fsSL --max-time 60 'https://x.io/a' > '${outside.split(path.sep).join('/')}'`))));
  }
  report.check('W6b a downloader writes only its output file; option values, modes and URLs are not files',
    JSON.stringify(writtenShellPaths("curl -fsSL --max-time 60 'https://x.io/a' > out.md")) === '["out.md"]'
    && JSON.stringify(writtenShellPaths('wget -q -O f.txt --tries 3 https://x.io')) === '["f.txt"]'
    && JSON.stringify(writtenShellPaths('chmod 755 run.sh')) === '["run.sh"]'
    && JSON.stringify(writtenShellPaths('truncate -s 0 log.txt')) === '["log.txt"]');
  report.check('W6 writtenShellPaths names redirect and operand targets', JSON.stringify(writtenShellPaths('echo x > a.txt && rm -f b.txt c.txt')) === JSON.stringify(['a.txt', 'b.txt', 'c.txt']), JSON.stringify(writtenShellPaths('echo x > a.txt && rm -f b.txt c.txt')));
}
// AC8: malformed input never denies or throws.
{
  const dir = project();
  const result = pre(dir, { session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: null });
  report.check('W8 a malformed payload exits 0 without a deny', result.status === 0 && !denied(result), result.stdout + result.stderr);
  fs.mkdirSync(path.join(dir, '.crabshell', 'memory', 'session-state'), { recursive: true });
  let threw = false;
  try { evaluateWorkGate({ ...write(dir, 'src/a.js'), tool_input: { file_path: 42 } }, dir); } catch { threw = true; }
  report.check('W8 an unexpected path type does not throw', !threw);
}
// T003: Codex and agy adapters as real hook processes (their payload shapes; the project is
// found from cwd, as the hosts run them).
function runHost(dir, script, payload) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR; delete env.PROJECT_DIR; delete env.CRABSHELL_BACKGROUND;
  const r = spawnSync(process.execPath, [path.join(__dirname, 'adapters', script)], { cwd: dir, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 30000, windowsHide: true });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
// D231: one CLI call can create several work documents. Read the host's
// actual session state after dispatch, including failed and output-less calls.
{
  const { readSessionState } = require('./core/session-state');
  const { STATE_NAME } = require('./doc-watchdog');
  const paths = ['.crabshell/ticket/D001_T001-x.md', '.crabshell/ticket/D001_T002-y.md'];
  const hintOnly = '.crabshell/ticket/D001_T004-hint.md';
  const output = paths[0].replace(/\//g, '\\') + '\r\n' + paths[1] + '\n'
    + 'Next: open skills before editing: verifying, ' + hintOnly + '\n'
    + '| old | .crabshell/ticket/D009_T001-old.md |\nsee .crabshell/ticket/D009_T001-old.md\n';
  const command = 'cd "C:/project" && MSYS_NO_PATHCONV=1 env LANG=C "C:/Program Files/nodejs/node.exe" '
    + '"C:/plugin space/scripts/codex-docs.js" --parent="[[D001-topic|D001]]" tickets && cat .crabshell/ticket/INDEX.md';
  const recorded = dir => Object.keys(readSessionState(dir, SESSION, STATE_NAME)?.docsWritten || {});
  const agy = { conversationId: SESSION, toolCall: { name: 'run_command', id: 'batch', args: { CommandLine: command } } };
  for (const host of ['claude', 'codex', 'agy']) {
    for (const failed of [false, true]) {
      const dir = project();
      for (const file of [...paths, hintOnly, '.crabshell/ticket/D009_T001-old.md']) fs.writeFileSync(rel(dir, file), '# Ticket\n');
      const response = { stdout: output, stderr: '.crabshell/ticket/D001_T003-ignore.md', exitCode: failed ? 1 : 0 };
      const payload = host === 'agy'
        ? { ...agy, hookEventName: 'PostToolUse', workspacePaths: [dir], toolResponse: response }
        : { ...bash(dir, command), hook_event_name: 'PostToolUse', tool_response: host === 'codex'
          ? { output, exit_code: response.exitCode } : response };
      const result = h.runHook(root, 'adapters/' + host + '/post-tool-use.js', [], payload, dir);
      const actual = recorded(dir);
      report.check(host + ' ' + (failed ? 'failed call records nothing' : 'env and cd prefixes record both path lines only, ignoring table, prose, stderr and hint'),
        result.status === 0 && JSON.stringify(actual) === JSON.stringify(failed ? [] : paths),
        JSON.stringify({ result, actual }));
    }
  }
  {
    const dir = project();
    const call = { conversationId: SESSION, workspacePaths: [dir],
      toolCall: { name: 'run_command', id: 'alias', args: { CommandLine: 'env X=1 node codex-docs.js --topic=probe investigating Check' } } };
    const file = '.crabshell/investigation/I001-check.md';
    h.runHook(root, 'adapters/agy/pre-tool-use.js', [], { ...call, hookEventName: 'PreToolUse' }, dir);
    fs.mkdirSync(rel(dir, '.crabshell/investigation'), { recursive: true });
    fs.writeFileSync(rel(dir, file), '# Check\n');
    h.runHook(root, 'adapters/agy/post-tool-use.js', [], { ...call, hookEventName: 'PostToolUse' }, dir);
    report.check('agy without stdout recognizes investigating after flags', recorded(dir).join() === file, JSON.stringify(recorded(dir)));
  }
  for (const failed of [false, true]) {
    const dir = project();
    const payload = { ...agy, workspacePaths: [dir] };
    const call = (event, script, extra) => h.runHook(root, 'adapters/agy/' + script + '.js', [],
      { ...payload, hookEventName: event, ...extra }, dir);
    fs.writeFileSync(rel(dir, '.crabshell/ticket/D001_T000-old.md'), '# old\n');
    const start = call('PreToolUse', 'pre-tool-use');
    for (const file of [...paths, '.crabshell/ticket/D002_T001-other.md']) fs.writeFileSync(rel(dir, file), '# Ticket\n');
    const end = call('PostToolUse', 'post-tool-use', failed ? { error: 'command failed' } : {});
    const actual = recorded(dir).sort();
    report.check('agy without output ' + (failed ? 'ignores failed call' : 'detects only new files of this parent'),
      start.status === 0 && end.status === 0 && JSON.stringify(actual) === JSON.stringify(failed ? [] : paths),
      JSON.stringify({ start, end, actual }));
  }
}

const hotfixSkills = '\n- structuring: words\n- verifying: run it';
{
  const dir = project();
  const CODEX = '01a0706a-e31a-7802-9355-0abe2e32c836';
  const patch = { session_id: CODEX, cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src/a.js\n@@\n-a\n+b\n*** End Patch\n' } };
  const first = runHost(dir, 'codex/pre-tool-use.js', patch);
  report.check('X1 Codex apply_patch to a project file with no ticket or hotfix is denied, naming the hotfix skill', denied(first) && /codex-docs\.js hotfix/.test(reasonOf(first)), first.stdout + first.stderr);
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  fs.writeFileSync(rel(dir, '.crabshell/hotfix/H001-x.md'), hotfix(hotfixSkills));
  runHost(dir, 'codex/post-tool-use.js', { session_id: CODEX, cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'node "C:/p/codex-skills/hotfix/scripts/codex-docs.js" hotfix "x" --skills="structuring: words"' }, tool_response: '.crabshell\\hotfix\\H001-x.md\n' });
  const second = runHost(dir, 'codex/pre-tool-use.js', patch);
  report.check('X2 after codex-docs.js prints the new hotfix, Codex is asked for both skills it has (structuring, verifying)',
    denied(second) && /not opened in this session: structuring, verifying\./.test(reasonOf(second)) && /codex-skills\/verifying\/SKILL\.md/.test(reasonOf(second)), reasonOf(second));
  runHost(dir, 'codex/post-tool-use.js', { session_id: CODEX, cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'cat "C:/p/codex-skills/structuring/SKILL.md"' }, tool_response: '# Structuring' });
  runHost(dir, 'codex/post-tool-use.js', { session_id: CODEX, cwd: dir, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'cat "C:/p/codex-skills/verifying/SKILL.md"' }, tool_response: '# Verifying' });
  report.check('X3 reading the skill files opens them; the Codex edit passes', !denied(runHost(dir, 'codex/pre-tool-use.js', patch)));
  const newHotfix = runHost(dir, 'codex/pre-tool-use.js', { ...patch, tool_input: { command: '*** Begin Patch\n*** Add File: .crabshell/hotfix/H002-y.md\n+# H002\n+## Problem\n+x\n*** End Patch\n' } });
  report.check('X4 Codex docs-guard blocks a new hotfix without a Skills line', denied(newHotfix) && /New hotfix blocked/.test(reasonOf(newHotfix)), newHotfix.stdout);
}
{
  const dir = project();
  const AGY = 'agy-work-gate-7777';
  const agyCall = (event, name, args) => ({ hookEventName: event, conversationId: AGY, workspacePaths: [dir], toolCall: { id: 't', name, args } });
  const agyDenied = r => /"decision":"deny"/.test(r.stdout);
  const edit = agyCall('PreToolUse', 'write_file', { Path: rel(dir, 'src/a.js'), Content: 'b\n' });
  report.check('Y1 agy write to a project file with no ticket or hotfix is denied', agyDenied(runHost(dir, 'agy/pre-tool-use.js', edit)));
  indexRow(dir, 'hotfix', '| [[H001-x|H001]] | t | in-progress | 2026-12-07 |');
  fs.writeFileSync(rel(dir, '.crabshell/hotfix/H001-x.md'), hotfix(hotfixSkills));
  runHost(dir, 'agy/post-tool-use.js', agyCall('PostToolUse', 'write_file', { Path: rel(dir, '.crabshell/hotfix/H001-x.md'), Content: hotfix(hotfixSkills) }));
  const second = runHost(dir, 'agy/pre-tool-use.js', edit);
  report.check('Y2 after agy writes the hotfix, it is asked to read the listed skills', agyDenied(second) && /structuring, verifying\. Open them by reading \S*skills\/structuring\/SKILL\.md, \S*skills\/verifying\/SKILL\.md, then edit/.test(second.stdout), second.stdout);
  for (const skill of ['structuring', 'verifying']) runHost(dir, 'agy/post-tool-use.js', agyCall('PostToolUse', 'view_file', { Path: path.join(__dirname, '..', 'skills', skill, 'SKILL.md') }));
  const third = runHost(dir, 'agy/pre-tool-use.js', edit);
  report.check('Y3 once agy has read both skills the edit goes to the normal permission flow', !agyDenied(third) && /"decision":"ask"/.test(third.stdout), third.stdout);
}

// Use actual CLI files and stdout. Both bullet styles must require opening the skills.
for (const kind of ['hotfix', 'discussion']) {
  const dir = project();
  const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'codex-docs.js'), ...args, '--project-dir=' + dir], { encoding: 'utf8' });
  const skills = '--skills=- verifying: run; * structuring: read';
  let result = cli(kind, 'Bullet skills', skills, '--fix=src/a.js → change',
    '--how=change a label', '--reader=menu', '--values=label', '--structure=one file',
    '--start-state=old', '--user-burden=none: built in', '--design-review=none: reversible');
  if (kind === 'discussion' && result.status === 0) {
    result = cli('ticket', 'Label', '--parent=D001', '--details=src/a.js → change', '--ac=- [ ] AC1: label updated');
  }
  const action = kind === 'discussion' ? 'ticket' : kind;
  h.runHook(root, 'adapters/claude/post-tool-use.js', [], {
    ...bash(dir, 'node codex-docs.js ' + action + ' Label'), hook_event_name: 'PostToolUse', tool_response: { stdout: result.stdout },
  }, dir);
  const decision = pre(dir, write(dir, 'src/a.js'));
  report.check(kind + ' CLI bullet skills are required by work-gate',
    result.status === 0 && denied(decision) && /not opened in this session: verifying, structuring\./.test(reasonOf(decision)),
    JSON.stringify([result.stderr, reasonOf(decision)]));
}

// T001: the hotfix document itself.
{
  const dir = project();
  const run = args => spawnSync(process.execPath, [path.join(__dirname, 'codex-docs.js'), 'hotfix', 'fix typo', `--project-dir=${dir}`, ...args], { encoding: 'utf8' });
  const made = run(['--skills=none: one word']);
  const doc = made.status === 0 ? fs.readFileSync(path.join(dir, made.stdout.trim()), 'utf8') : '';
  report.check('H1 codex-docs.js hotfix makes an in-progress H with Problem, Fix, Skills, Check, Log and an INDEX row',
    /status: in-progress/.test(doc) && /## Problem[\s\S]*## Fix[\s\S]*\*\*Skills:\*\* none: one word[\s\S]*## Check[\s\S]*## Log/.test(doc)
    && /\| \[\[H001-fix-typo\|H001\]\] \| fix typo \| in-progress \|/.test(fs.readFileSync(path.join(dir, '.crabshell', 'hotfix', 'INDEX.md'), 'utf8')), made.stdout + made.stderr);
  report.check('H2 codex-docs.js hotfix without --skills fails', run([]).status === 1);
  const newH = content => evaluateDocsGuard({ tool_name: 'Write', tool_input: { file_path: path.join(dir, '.crabshell', 'hotfix', 'H002-y.md'), content } }, dir);
  report.check('H3 docs-guard blocks a new hotfix without a Skills line and passes one with it',
    /New hotfix blocked/.test((newH('# H002\n## Problem\nx\n') || {}).reason || '') && newH('# H002\n**Skills:** none: tiny\n') === null);
}

// D235 fix round: the shared shell reader reads options by each tool's grammar, so an option
// value or a word of another command is not taken for a project file, and more real writes are seen.
{
  const dir = project();
  const outside = path.join(root, 'outside-d235').replace(/\\/g, '/');
  const judged = command => { const result = pre(dir, bash(dir, command)); return denied(result) ? reasonOf(result) : ''; };
  const passes = {
    'find outside | xargs sed -i': 'find "' + outside + "\" -name '*.txt' -print0 | xargs -0 sed -i 's/a/b/'",
    'printf of outside names | xargs sed -i': "printf '%s\\n' \"" + outside + '/x.md" "' + outside + "/notes.md\" | xargs sed -i 's/a/b/'",
    'git ls-files of another repository | xargs': 'git -C "' + outside + "\" ls-files '*.txt' | xargs -I{} sed -i 's/a/b/' \"" + outside + '/{}"',
    'perl -Mstrict reading a code file': "perl -Mstrict -ne 'print if /a/' src/a.js",
    'cd -- outside, then a write there': 'cd -- "' + outside + "\" && sed -i 's/a/b/' x.js",
  };
  const wrong = Object.entries(passes).map(([name, command]) => [name, judged(command)]).filter(([, reason]) => reason).map(([name, reason]) => name + ': ' + reason.slice(0, 90));
  report.check('R1 not denied: writes outside the project named through find, printf or git before xargs, perl -M reading, cd -- outside', wrong.length === 0, wrong.join('; '));
  const denies = {
    'perl -0pi on a code file': ["perl -0pi -e 's/a/b/' src/a.js", /on src\/a\.js blocked/],
    'ls | xargs -n 1 sed -i': ["ls src/a.js | xargs -n 1 sed -i 's/a/b/'", /on src\/a\.js blocked/],
    'sudo -u x rm': ['sudo -u build rm src/a.js', /on src\/a\.js blocked/],
    'a cmdlet after an assignment': ["$null = New-Item -ItemType File -Path 'src\\b.js' -Force", /on src\/b\.js blocked/],
    'rm (control)': ['rm src/a.js', /on src\/a\.js blocked/],
  };
  const missed = Object.entries(denies).map(([name, [command, names]]) => [name, judged(command), names]).filter(([, reason, names]) => !names.test(reason)).map(([name, reason]) => name + ': ' + (reason.slice(0, 90) || 'not denied'));
  report.check('R2 denied without a ticket, naming the file: perl -0pi, xargs with its own options, sudo -u, a cmdlet after an assignment, rm', missed.length === 0, missed.join('; '));
  const many = 'grep -l foo ' + Array.from({ length: 30000 }, (_, i) => 'src/f' + i + '.txt').join(' ') + " | xargs sed -i 's/a/b/'";
  const started = Date.now();
  const result = pre(dir, bash(dir, many));
  report.check('R3 30000 names handed to a writing xargs end the hook within 2 s, exit 0', Date.now() - started < 2000 && result.status === 0, (Date.now() - started) + ' ms, exit ' + result.status);
}

report.finish();
