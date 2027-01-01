'use strict';
// D120 T1: after compaction Claude Code re-attaches only the first 5,000 tokens of
// each invoked skill (combined 25,000; https://code.claude.com/docs/en/skills.md,
// "carries invoked skills forward within a token budget"). A skill body stays under
// 16,000 bytes so its rules and core steps survive that cut; long templates live
// in the skill's references/ folder. The docs guard tells the model how to reload
// a skill for an existing document.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');

const report = h.createReporter('compaction-skills');
const ROOT = path.resolve(__dirname, '..');
const MAX_SKILL_BYTES = 16000;

function skillFiles(skillsDir) {
  if (!fs.existsSync(skillsDir)) return [];
  return fs.readdirSync(skillsDir)
    .map(name => path.join(skillsDir, name, 'SKILL.md'))
    .filter(file => fs.existsSync(file));
}
const oversized = files => files.filter(file => fs.statSync(file).size > MAX_SKILL_BYTES);

{
  const files = skillFiles(path.join(ROOT, 'skills'));
  const over = oversized(files);
  report.check('S1 every skills/*/SKILL.md is at most 16,000 bytes', files.length > 0 && over.length === 0,
    `discovered=${files.length} over=${over.map(f => `${path.relative(ROOT, f)}:${fs.statSync(f).size}`).join(' ')}`);
}
{
  const root = h.makeWorkRoot('compaction-skills');
  fs.mkdirSync(path.join(root, 'skills', 'big'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', 'big', 'SKILL.md'), 'x'.repeat(MAX_SKILL_BYTES + 1));
  report.check('S2 boundary: a 16,001-byte skill is reported', oversized(skillFiles(path.join(root, 'skills'))).length === 1);
}
function missingReferences(root) {
  const missing = [];
  for (const file of skillFiles(path.join(root, 'skills'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [ref, prefix] of text.matchAll(/((?<![\w./-])skills\/[\w.-]+\/)?references\/[\w.-]+\.md/g)) {
      const base = prefix ? root : path.dirname(file);
      if (!fs.existsSync(path.join(base, ref))) missing.push(`${path.relative(root, file)} -> ${ref}`);
    }
  }
  return missing;
}
{
  const missing = missingReferences(ROOT);
  report.check('S3 every references/ file a skill points at exists', missing.length === 0, missing.join(' | '));
}
{
  const root = h.makeWorkRoot('compaction-references');
  const dir = path.join(root, 'skills', 'example');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), 'skills/other/references/shared.md\nreferences/local.md');
  const missing = missingReferences(root);
  report.check('S4 boundary: missing repository and local references are both reported',
    missing.length === 2 && missing.some(m => m.endsWith(' -> skills/other/references/shared.md')) &&
    missing.some(m => m.endsWith(' -> references/local.md')), missing.join(' | '));
}
{
  // D207 AC4: docs-guard allows writes without a skill flag and keeps content checks.
  const { evaluateDocsGuard } = require('./docs-guard');
  const dir = h.makeProject(h.makeWorkRoot('compaction-docs-guard'), 'guard');
  const target = (rel) => path.join(dir, '.crab' + 'shell', rel).replace(/\\/g, '/');
  for (const rel of ['discussion/D123-topic.md', 'investigation/I001-bad.md']) {
    fs.mkdirSync(path.dirname(target(rel)), { recursive: true });
    fs.writeFileSync(target(rel), '# doc\n\n## Plan\n(placeholder)\n');
  }
  const created = evaluateDocsGuard({ tool_name: 'Write', session_id: 's1', tool_input: { file_path: target('discussion/D124-new.md'), content: '# new\n' } }, dir);
  report.check('G0 a new discussion without an active skill flag is allowed', created === null, JSON.stringify(created));
  const ticketBlocked = evaluateDocsGuard({ tool_name: 'Write', session_id: 's1', tool_input: { file_path: target('ticket/D123_T001-work.md'), content: '# ticket\n' } }, dir);
  report.check('G1 a new ticket under a planless discussion is still blocked', Boolean(ticketBlocked && /no plan yet/.test(ticketBlocked.reason)), JSON.stringify(ticketBlocked));
  const invBlocked = evaluateDocsGuard({ tool_name: 'Edit', session_id: 's1', tool_input: { file_path: target('investigation/I001-bad.md'), old_string: '# doc', new_string: '# doc2' } }, dir);
  report.check('G2 editing an investigation lacking ## Constraints is still blocked', Boolean(invBlocked && /## Constraints/.test(invBlocked.reason)), JSON.stringify(invBlocked));
}

{
  const root = h.makeWorkRoot('compaction-session');
  const project = h.makeProject(root, 'skills');
  const { noteSkillName, loadedSkills, openedSkills } = require('./core/skill-flag');
  const session = 'compact-main';
  noteSkillName(project, session, 'verifying');
  noteSkillName(project, session, 'structuring', 'worker');
  noteSkillName(project, 'another-session', 'investigating');
  const result = h.runHook(root, 'load-memory.js', [], {
    session_id: session, hook_event_name: 'SessionStart', source: 'compact', cwd: project,
  }, project);
  report.check('D232 compaction resets notice state and retains only this agent’s prior skills for work',
    result.status === 0 && loadedSkills(project, session).length === 0 &&
    openedSkills(project, session).join() === 'verifying' &&
    loadedSkills(project, session, 'worker').includes('structuring') &&
    loadedSkills(project, 'another-session').includes('investigating'), result.stderr);
}

{
  // D248: after a compaction the opened skills are named, with where to find them; agy lists them itself.
  const root = h.makeWorkRoot('compaction-reopen');
  const { openedSkills, reopenSkillsText } = require('./core/skill-flag');
  const { skillsReadIn } = require('./core/work-gate');
  const HEADING = '## Skills Opened Before the Conversation Was Shortened';
  const hook = (project, session, script, payload) => {
    const out = h.runHook(root, script, [], { session_id: session, cwd: project, ...payload }, project).stdout;
    return out ? JSON.parse(out).hookSpecificOutput.additionalContext || '' : '';
  };
  const compacted = (project, session, host) => hook(project, session, host === 'codex' ? 'adapters/codex/session-start.js' : 'load-memory.js', { hook_event_name: 'SessionStart', source: 'compact' });

  const cx = h.makeProject(root, 'codex');
  const read = (command, exitCode = 0) => hook(cx, 'reopen-codex', 'adapters/codex/post-tool-use.js', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { exitCode } });
  read('type C:\\skills\\alpha\\SKILL.md; type C:\\skills\\beta\\SKILL.md');
  read('cat /opt/skills/gamma/SKILL.md');
  read('cat /none/skills/delta/SKILL.md', 1);
  const first = compacted(cx, 'reopen-codex', 'codex');
  report.check('D248 Codex: every skill read before the compaction is named with its folder, near the start of the context',
    first.includes(HEADING) && first.includes('- alpha, beta (C:/skills/<name>/SKILL.md)') && first.includes('- gamma (/opt/skills/<name>/SKILL.md)')
    && !first.includes('/none/skills') && first.indexOf(HEADING) < 1200, first.slice(0, 1200));
  report.check('D248 a second compaction names them again', compacted(cx, 'reopen-codex', 'codex').includes('- alpha, beta (C:/skills/<name>/SKILL.md)'));
  report.check('D248 a session that opened no skill gets nothing more on either host',
    !compacted(cx, 'reopen-none', 'codex').includes(HEADING) && !compacted(cx, 'reopen-none', 'claude').includes(HEADING) && reopenSkillsText(cx, 'reopen-none') === '');

  const cl = h.makeProject(root, 'claude');
  hook(cl, 'reopen-claude', 'adapters/claude/post-tool-use.js', { hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'crabshell:verifying' }, tool_response: {} });
  hook(cl, 'reopen-claude', 'adapters/claude/post-tool-use.js', { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'C:\\skills\\alpha\\SKILL.md' }, tool_response: {} });
  report.check('D248 Claude: a skill the main agent only read as a file does not count as opened for the work gate', openedSkills(cl, 'reopen-claude').join() === 'verifying', openedSkills(cl, 'reopen-claude').join());
  for (const time of ['first', 'second']) {
    const text = compacted(cl, 'reopen-claude', 'claude');
    report.check(`D248 Claude: the opened skill and the one read as a file are named after the ${time} compaction`,
      text.includes('- verifying\n') && text.includes('- alpha (C:/skills/<name>/SKILL.md)'), text.slice(0, 900));
  }
  report.check('D248 two files joined by a comma, and a skill in a grouping folder, are each found with their own file',
    skillsReadIn('Get-Content C:\\a\\skills\\x\\SKILL.md,C:\\b\\skills\\.system\\y\\SKILL.md').map(s => `${s.name}=${s.file}`).join(' ') === 'x=C:\\a\\skills\\x\\SKILL.md y=C:\\b\\skills\\.system\\y\\SKILL.md',
    JSON.stringify(skillsReadIn('Get-Content C:\\a\\skills\\x\\SKILL.md,C:\\b\\skills\\.system\\y\\SKILL.md')));
  {
    // D253: a skill outside a skills/ folder, printed in a shell, is named too; a command that only names the file is not.
    const sh = h.makeProject(root, 'claude-shell');
    const shell = (command, extra = {}) => hook(sh, 'reopen-shell', 'adapters/claude/post-tool-use.js', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'x' }, ...extra });
    for (const name of ['near', 'far']) { fs.mkdirSync(path.join(sh, 'guide', name), { recursive: true }); fs.writeFileSync(path.join(sh, 'guide', name, 'SKILL.md'), '# x\n'); }
    shell('cd Z:/work && cat Z:/work/guide/sculpt/SKILL.md');
    shell('cat guide/near/SKILL.md | head -40');
    for (const command of ['ls -la /opt/listed/SKILL.md', 'git diff HEAD -- /opt/compared/SKILL.md', 'wc -c /opt/counted/SKILL.md', "sed -i 's/a/b/' /opt/changed/SKILL.md", 'cat notes.md > /opt/written/SKILL.md', 'cat missing/SKILL.md']) shell(command);
    shell('cat /opt/failed/SKILL.md', { tool_response: { exitCode: 1 } });
    const text = compacted(sh, 'reopen-shell', 'claude');
    const place = sh.replace(/\\/g, '/');
    report.check('D253 Claude: a skill in any folder that a shell command printed is named with its place after a compaction',
      text.includes('- sculpt (Z:/work/guide/<name>/SKILL.md)') && text.includes(`- near (${place}/guide/<name>/SKILL.md)`), text.slice(0, 900));
    report.check('D253 Claude: a command that lists, compares, counts, changes or writes the file, a missing file and a failed read name nothing',
      !/listed|compared|counted|changed|written|missing|failed/.test(text.slice(text.indexOf(HEADING)).split('\nTheir text')[0]), text.slice(0, 900));
    report.check('D253 Claude: a skill the main agent printed in a shell does not count as opened for the work gate', openedSkills(sh, 'reopen-shell').length === 0, openedSkills(sh, 'reopen-shell').join());
  }
  report.check('D248 a relative path is not given as a place', skillsReadIn('cat skills/x/SKILL.md').map(s => s.name + s.file).join() === 'xnull');
}

report.finish();
