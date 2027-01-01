'use strict';
// D193_T002: rule-source-notice. A write that adds lines to a rule file (CLAUDE.md and the
// other instruction and skill files, .claude/rules|agents|commands, .crabshell/project.md) or
// to Claude's auto memory gets one notice per file and prompt; a second write of the file in
// the same prompt, and a write that only removes lines, stay silent. A document's new
// [Project] line is noticed only when its sources (project.md ## Constraints, the project
// instruction files outside Crabshell's managed block) do not hold it. The real hook path is
// checked through post-tool-use.js.

const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { convert } = require('./claude-to-agents');
const { LEGACY_MARKER_START, MARKER_END, MARKER_START } = require('./core/claude-md-rules');
const { RULES } = require('./core/rules-text');
const { MANAGED_NOTICE, MUST_DO_NOTICE, OLDER_COPY_NOTICE, PROJECT_NOTICE, RULE_NOTICE, ruleSourceNotice } = require('./rule-source-notice');

const report = h.createReporter('rule-source-notice');
const check = (name, fn) => {
  let ok = false;
  let detail = '';
  try { const result = fn(); ok = result === true; if (!ok) detail = String(result); } catch (error) { detail = error.message; }
  report.check(name, ok, detail);
};

const root = h.makeWorkRoot('rule-source');
const project = h.makeProject(root, 'project');
const configDir = path.join(root, '_claude-config');
const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir };
const SESSION = '0a1b2c3d-0000-4000-8000-000000000000';
const memoryFile = path.join(configDir, 'projects', 'project-key', 'memory', 'notes.md');
fs.mkdirSync(path.dirname(memoryFile), { recursive: true });
const rel = file => path.relative(project, file).replace(/\\/g, '/');
const forward = file => file.replace(/\\/g, '/');

let prompt = 0;
const nextPrompt = () => `prompt-${++prompt}`;
const base = promptId => ({ hook_event_name: 'PostToolUse', session_id: SESSION, prompt_id: promptId, cwd: project });
// A Write as Claude Code reports it after the call (transcript toolUseResult shape).
const created = (file, content, promptId) => ({ ...base(promptId), tool_name: 'Write', tool_input: { file_path: file, content },
  tool_response: { type: 'create', filePath: file, content, structuredPatch: [], originalFile: null } });
const patched = (file, lines, promptId, kind = 'Edit') => ({ ...base(promptId), tool_name: kind,
  tool_input: kind === 'Edit' ? { file_path: file, old_string: 'x', new_string: 'y' } : { file_path: file, content: 'y' },
  tool_response: { filePath: file, ...(kind === 'Write' ? { type: 'update' } : {}), structuredPatch: lines === null ? [] : [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines }] } });
const edited = (file, oldString, newString, promptId) => ({ ...base(promptId), tool_name: 'Edit', tool_input: { file_path: file, old_string: oldString, new_string: newString } });
const notice = payload => ruleSourceNotice(payload, project, { env });

// AC3 (D207): auto memory writes produce no notice; rule files still get noticed once per prompt.
check('AC3 writes to Claude\'s auto memory folder stay silent', () => {
  const first = notice(created(memoryFile, '- always use tabs\n', nextPrompt()));
  const second = notice(patched(memoryFile, [' - always use tabs', '+- and spaces in YAML'], nextPrompt()));
  return (first === null && second === null) || `unexpected: ${first} / ${second}`;
});
for (const [label, file] of [
  ['CLAUDE.md', path.join(project, 'CLAUDE.md')],
  ['CLAUDE.local.md', path.join(project, 'CLAUDE.local.md')],
  ['AGENTS.md', path.join(project, 'AGENTS.md')],
  ['GEMINI.md', path.join(project, 'GEMINI.md')],
  ['a skill\'s SKILL.md', path.join(project, 'skills', 'demo', 'SKILL.md')],
  ['.claude/rules/*.md', path.join(project, '.claude', 'rules', 'style.md')],
  ['.claude/agents/*.md', path.join(project, '.claude', 'agents', 'helper.md')],
  ['.claude/commands/*.md', path.join(project, '.claude', 'commands', 'ship.md')],
  ['rules/*.md in the configuration folder', path.join(configDir, 'rules', 'global.md')],
  ['.crabshell/project.md', path.join(project, '.crabshell', 'project.md')],
  ['.crabshell/memory/project.md (the earlier place)', path.join(project, '.crabshell', 'memory', 'project.md')],
]) {
  check(`AC5 a line added to ${label} gets the rule-source notice`, () => {
    const text = notice(patched(file, [' kept', '+- a new rule'], nextPrompt()));
    return text === RULE_NOTICE(file.startsWith(project) ? rel(file) : forward(file)) || `unexpected: ${text}`;
  });
}
check('AC5 a write that only removes lines is silent', () => notice(patched(path.join(project, 'CLAUDE.md'), [' kept', '-- an old rule'], nextPrompt())) === null || 'noticed');
check('AC5 a Write that changed nothing (an update with an empty patch) is silent', () => notice(patched(path.join(project, 'AGENTS.md'), null, nextPrompt(), 'Write')) === null || 'noticed');
check('AC5 without a patch, an Edit is judged by the lines only in its new text', () => {
  const file = path.join(project, 'CLAUDE.md');
  const removal = notice(edited(file, '- rule A\n- rule B', '- rule A', nextPrompt()));
  const addition = notice(edited(file, '- rule A', '- rule A\n- rule B', nextPrompt()));
  return (removal === null && addition === RULE_NOTICE('CLAUDE.md')) || `removal ${removal} / addition ${addition}`;
});
check('AC5 files that are not rule files are silent: a script, a .txt under .claude/rules, a memory file of another folder', () => {
  const files = [path.join(project, 'src', 'app.js'), path.join(project, '.claude', 'rules', 'notes.txt'), path.join(configDir, 'projects', 'project-key', 'other', 'a.md')];
  const texts = files.map(file => notice(patched(file, ['+- a line'], nextPrompt())));
  return texts.every(text => text === null) || JSON.stringify(texts);
});
if (process.platform === 'win32') {
  check('AC5 on Windows, backslashes and another letter case still name a rule file while auto memory stays silent', () => {
    const upper = notice(patched(path.join(project, 'Claude.MD').replace(/\//g, '\\'), ['+- a rule'], nextPrompt()));
    const memory = notice(patched(memoryFile.toUpperCase(), ['+- a memory line'], nextPrompt()));
    return (upper !== null && memory === null) || `${upper} / ${memory}`;
  });
}

// D252: a skill file created without a Must Do list gets one more sentence; one created with the
// list, a change to an existing skill file, and another rule file get the notice as before.
const skillFile = path.join(project, 'skills', 'listed', 'SKILL.md');
const LISTED = '# Skill\n\n## Must Do\n- M1: a step. Leaves: a file\n';
check('D252 a skill file created without a Must Do list is told to add one', () => {
  const texts = ['# Skill\n\n## Steps\n- a step\n', '# Skill\nMust Do: later\n### Must Do\n- a step\n',
    '# Skill\n\n## Must Do\n\n## Steps\n- a step\n', `# Skill\n\n\`\`\`\n${LISTED}\`\`\`\n\n- a step\n`].map(text => notice(created(skillFile, text, nextPrompt())));
  return texts.every(text => text === RULE_NOTICE(rel(skillFile)) + MUST_DO_NOTICE) || JSON.stringify(texts);
});
check('D252 a skill file created with the list (LF or CRLF) gets only the rule-source notice', () => {
  const texts = [LISTED, LISTED.replace(/\n/g, '\r\n'), LISTED.replace('## Must', '  ## Must').replace('- M1', 'Three sentences.\n\n- M1')].map(text => notice(created(skillFile, text, nextPrompt())));
  return texts.every(text => text === RULE_NOTICE(rel(skillFile))) || JSON.stringify(texts);
});
check('D252 twins: a change to an existing skill file, and a new AGENTS.md, are not asked for the list', () => {
  const agents = path.join(project, 'docs', 'AGENTS.md');
  const texts = [notice(patched(skillFile, [' kept', '+- a step'], nextPrompt())), notice(patched(skillFile, [' kept', '+- a step'], nextPrompt(), 'Write'))];
  return (texts.every(text => text === RULE_NOTICE(rel(skillFile))) && notice(created(agents, '- a rule\n', nextPrompt())) === RULE_NOTICE(rel(agents))) || JSON.stringify(texts);
});

// AC6 -------------------------------------------------------------------------------------
const discussion = path.join(project, '.crabshell', 'discussion', 'D001-topic.md');
fs.mkdirSync(path.dirname(discussion), { recursive: true });
fs.writeFileSync(path.join(project, '.crabshell', 'project.md'), ['# Project', '', '## Constraints', '- Never call a paid API.', '', '## Notes', '- notes only'].join('\n'));
fs.writeFileSync(path.join(project, 'CLAUDE.md'), ['# fixture', MARKER_START, '- a rule Crabshell ships', MARKER_END, '- keep every reply short'].join('\n'));
fs.writeFileSync(path.join(project, 'AGENTS.md'), '- run the linter before a commit\n- **Never push** to `main` without a review.\n');
const projectLine = (text, promptId = nextPrompt()) => notice(patched(discussion, ['+- [Project] ' + text], promptId));
check('AC6 a [Project] line found in project.md ## Constraints is silent (whitespace aside)', () => projectLine('Never  call a paid API.') === null || 'noticed');
check('AC6 a [Project] line found in CLAUDE.md below the managed block, or in AGENTS.md, is silent', () => {
  const texts = [projectLine('keep every reply short'), projectLine('run the linter before a commit')];
  return texts.every(text => text === null) || JSON.stringify(texts);
});
check('AC6 a [Project] line not in the sources gets the [Project] notice', () => {
  const text = projectLine('always write tests first');
  return text === PROJECT_NOTICE(rel(discussion), '.crabshell/project.md') || `unexpected: ${text}`;
});
check('AC6 twins: words only in the managed block or in another section of project.md are not sources', () => {
  const texts = [projectLine('a rule Crabshell ships'), projectLine('notes only')];
  return texts.every(text => text !== null) || JSON.stringify(texts);
});
check('D220 a [Project] line copied from the managed rules block (source note included) gets the managed-block notice, not "not in the file"', () => {
  const texts = [projectLine('a rule Crabshell ships'), projectLine('a rule Crabshell ships (CLAUDE.md Rows and columns)')];
  return texts.every(text => text === MANAGED_NOTICE(rel(discussion))) || JSON.stringify(texts);
});
check('D244 a managed block still under the legacy heading is recognized, the notice names both headings, and the rule below it stays a project rule', () => {
  const other = h.makeProject(root, 'legacy-heading');
  fs.writeFileSync(path.join(other, 'CLAUDE.md'), [LEGACY_MARKER_START, '- a rule Crabshell shipped', MARKER_END, '- use bun here'].join('\n'));
  const doc = path.join(other, '.crabshell', 'discussion', 'D001-topic.md');
  const [managed, own] = ['a rule Crabshell shipped', 'use bun here'].map(text => notice(patched(doc, ['+- [Project] ' + text], nextPrompt())));
  return (/managed rules block/.test(managed || '') && [MARKER_START, LEGACY_MARKER_START].every(heading => managed.includes(heading)) && own === null) || JSON.stringify([managed, own]);
});
check('D237_T003 a rule copied from a converted AGENTS.md (new, or an old one without an end marker) gets the managed-block notice; its project rules stay silent', () => {
  const converted = {
    new: convert(`${RULES.trim()}\n\n${MARKER_END}\n\n- use pnpm here\n`),
    old: fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8') + '\n---\n\n## Project-Specific Rules\n\n- use pnpm here\n',
  };
  const texts = Object.entries(converted).map(([name, agents]) => {
    const other = h.makeProject(root, `converted-${name}`);
    fs.writeFileSync(path.join(other, 'AGENTS.md'), agents);
    const doc = path.join(other, '.crabshell', 'discussion', 'D001-topic.md');
    const line = agents.split('\n').find(text => text.startsWith('- **Personal data:**')).slice(2);
    return [line, 'use pnpm here'].map(text => notice(patched(doc, ['+- [Project] ' + text], nextPrompt())));
  });
  return texts.every(([managed, own]) => /managed rules block/.test(managed || '') && own === null) || JSON.stringify(texts);
});
check('D238 a line copied from an edited older copy of the rules gets its own notice; a project rule outside it stays silent', () => {
  const other = h.makeProject(root, 'edited-older-copy');
  const old = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8').replace('### WORKING RULES', '- my own rule\n\n### WORKING RULES');
  fs.writeFileSync(path.join(other, 'AGENTS.md'), `${RULES.trim()}\n\n${MARKER_END}\n\n- use yarn here\n\n${old}\n## Project-Specific Rules\n\n- use pnpm here\n`);
  const doc = path.join(other, '.crabshell', 'discussion', 'D001-topic.md');
  const [shipped] = old.split('\n').filter(text => text.startsWith('- ') && !RULES.includes(text.slice(2)));
  const [older, own, above, none] = [shipped.slice(2), 'use pnpm here', 'use yarn here', 'use npm here'].map(text => notice(patched(doc, ['+- [Project] ' + text], nextPrompt())));
  return (older === OLDER_COPY_NOTICE('.crabshell/discussion/D001-topic.md') || older.includes('older copy')) && own === null && above === null && /not word for word/.test(none) || JSON.stringify([older, own, above, none]);
});
check('D238 a project rule in GEMINI.md is a project rule', () => {
  const other = h.makeProject(root, 'gemini-rule');
  fs.writeFileSync(path.join(other, 'GEMINI.md'), `${RULES.trim()}\n\n${MARKER_END}\n\n- use deno here\n`);
  const own = notice(patched(path.join(other, '.crabshell', 'discussion', 'D001-topic.md'), ['+- [Project] use deno here'], nextPrompt()));
  return own === null || own;
});
check('AC6 the skills\' template line "[Project] none declared" is silent; a line that only starts with it is not', () => {
  const none = projectLine('none declared');
  const more = projectLine('none declared, but always lint first');
  return (none === null && more !== null) || `${none} / ${more}`;
});
check('AC6 another project in the earlier layout (memory/project.md only): its constraints are read and nothing is written there', () => {
  const other = h.makeProject(root, 'legacy-project');
  fs.mkdirSync(path.join(other, '.crabshell', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(other, '.crabshell', 'memory', 'project.md'), ['# Project', '', '## Constraints', '- Keep files under 300 lines.'].join('\n'));
  const otherDoc = path.join(other, '.crabshell', 'discussion', 'D001-topic.md');
  const found = notice(patched(otherDoc, ['+- [Project] Keep files under 300 lines.'], nextPrompt()));
  const missing = notice(patched(otherDoc, ['+- [Project] always write tests first'], nextPrompt()));
  if (fs.existsSync(path.join(other, '.crabshell', 'project.md'))) return 'the hook copied memory/project.md into the other project';
  return (found === null && missing !== null) || `${found} / ${missing}`;
});
check('AC6 a document write with no added [Project] line is silent', () => notice(patched(discussion, ['+- [Inferred] my own reading'], nextPrompt())) === null || 'noticed');
// D193_T005: a [Project] line copies the rule's own words; a source note may follow it.
check('T005 AC2 a clause copied word for word, with a trailing note naming a source file, is silent', () => {
  const texts = [projectLine('keep every reply short (CLAUDE.md, below the managed block)'), projectLine('Never call a paid API. (project.md Constraints)'), projectLine('run the linter (agents.md)')];
  return texts.every(text => text === null) || JSON.stringify(texts);
});
check('T005 AC2 a rule copied with its emphasis marks kept or dropped is silent', () => {
  const texts = [projectLine('**Never push** to `main` without a review.'), projectLine('Never push to main without a review.')];
  return texts.every(text => text === null) || JSON.stringify(texts);
});
check('T005 AC4 a translated or summarized rule gets the [Project] notice, which says to copy the rule word for word', () => {
  const texts = [projectLine('유료 API 호출 금지'), projectLine('no paid APIs')];
  const expected = PROJECT_NOTICE(rel(discussion), '.crabshell/project.md');
  if (!expected.includes('word for word') || !expected.includes('[Inferred]')) return `notice text: ${expected}`;
  return texts.every(text => text === expected) || JSON.stringify(texts);
});
check('T005 AC4 twins: a source clause with a constraint of Claude\'s own added (after a comma, or in parentheses that name no source file), or an unsourced line with a file-named note, gets the notice', () => {
  const texts = [projectLine('keep every reply short, and use tabs'), projectLine('keep every reply short (and use tabs)'), projectLine('always write tests first (CLAUDE.md)')];
  return texts.every(text => text !== null) || JSON.stringify(texts);
});

// The real hook path ---------------------------------------------------------------------
const runPost = payload => h.runHook(root, 'adapters/claude/post-tool-use.js', [], payload, project);
const contextOf = run => {
  const out = run.stdout.trim();
  if (!out) return '';
  try { const parsed = JSON.parse(out); return (parsed.hookSpecificOutput && parsed.hookSpecificOutput.additionalContext) || ''; } catch { return out; }
};
check('real path: post-tool-use.js gives the notice for a rule file write once per prompt and stays silent for auto memory', () => {
  const promptId = 'hook-prompt-1';
  const ruleTarget = path.join(project, 'CLAUDE.md');
  const first = runPost(patched(ruleTarget, [' kept', '+- prefer short names'], promptId));
  const second = runPost(patched(ruleTarget, [' kept', '+- and short files'], promptId));
  const mem = runPost(created(memoryFile, '- prefer short names\n', nextPrompt()));
  if (/rule-source-notice skipped/.test(first.stderr + second.stderr)) return first.stderr + second.stderr;
  const expected = RULE_NOTICE('CLAUDE.md');
  if (!contextOf(first).includes(expected)) return `first: ${first.stdout} ${first.stderr}`;
  if (contextOf(second).includes('is read by later sessions as rules')) return `second: ${second.stdout}`;
  return !contextOf(mem).includes('is read by later sessions as rules') || `mem: ${mem.stdout}`;
});

check('D252 real path: post-tool-use.js asks for the list when a skill file is created without one', () => {
  const run = runPost(created(skillFile, '# Skill\n\n## Steps\n- a step\n', 'hook-prompt-skill'));
  return contextOf(run).includes(RULE_NOTICE(rel(skillFile)) + MUST_DO_NOTICE) || `${run.stdout} ${run.stderr}`;
});

// D229 (E1): subagents do not trigger rule-source notices.
check('D229 subagent payload (agent_id) is skipped silently', () => {
  const sub = { ...patched(path.join(project, 'CLAUDE.md'), ['+- prefer short names'], nextPrompt()), agent_id: 'worker-1' };
  return ruleSourceNotice(sub, project, { env }) === null || 'subagent was noticed';
});

// Fails open --------------------------------------------------------------------------------
check('fail-open: a payload of the wrong shape gives no notice', () => {
  const results = [null, {}, { tool_input: 'text' }, { tool_name: 'Write', tool_input: { file_path: 7, content: 'x' } }].map(payload => ruleSourceNotice(payload, project, { env }));
  return results.every(result => result === null) || JSON.stringify(results);
});

report.finish();
