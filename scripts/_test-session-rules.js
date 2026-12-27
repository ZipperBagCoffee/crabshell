'use strict';
// D240_T005: a project whose instruction file holds no Crabshell rules gets them at Claude's
// SessionStart, in pieces the host passes whole. The commands run as hooks/hooks.json wires them.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');
const { RULES, claudeSessionRules, rulesParts } = require('./core/rules-text');
const { LEGACY_MARKER_START, MARKER_START, MARKER_END } = require('./core/claude-md-rules');

const PLUGIN = path.join(__dirname, '..');
const HOST_INLINE_LIMIT = 10000; // https://code.claude.com/docs/en/hooks, additionalContext
const SID = 'abcd1234-0000-4000-8000-000000000005';
const root = h.makeWorkRoot('session-rules');
const report = h.createReporter('session-rules');
const groups = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks.SessionStart;
const commandsFor = source => groups
  .filter(group => !group.matcher || group.matcher === '*' || new RegExp(`^(?:${group.matcher})$`).test(source))
  .flatMap(group => group.hooks.map(hook => hook.command));

function project(name, files = {}) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}
// One hook command of hooks.json, as the host starts it. Returns its additionalContext ('' for none).
function runCommand(command, dir, source, env = {}) {
  const [, script, rest] = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"(.*)$/.exec(command);
  const result = spawnSync(process.execPath, [path.join(PLUGIN, script), ...rest.trim().split(/\s+/).filter(Boolean)], {
    cwd: dir, env: { ...h.hookEnv(dir, root), CLAUDE_PLUGIN_ROOT: PLUGIN, ...env }, encoding: 'utf8', timeout: 60000, windowsHide: true,
    input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: SID, cwd: dir }),
  });
  if (result.status !== 0) throw new Error(`${command} exit ${result.status}: ${result.stderr}`);
  const out = result.stdout.trim();
  if (!out) return '';
  const specific = JSON.parse(out).hookSpecificOutput;
  if (specific.hookEventName !== 'SessionStart') throw new Error(out.slice(0, 200));
  return specific.additionalContext;
}
const start = (dir, source, env) => commandsFor(source).map(command => runCommand(command, dir, source, env));
const holdsRules = contexts => contexts.some(context => context.includes('Crabshell working rules') || context.includes(MARKER_START));
const withoutHeading = context => context.replace(/^# Crabshell working rules, part [^\n]*\n+/, '');
const squeeze = text => text.replace(/\s+/g, ' ').trim();

for (const [name, files] of [['empty', {}], ['own-notes', { 'CLAUDE.md': '# My notes\n- keep\n' }], ['agents-only', { 'AGENTS.md': '# Agents\n' }]]) {
  for (const source of ['startup', 'clear', 'compact']) {
    const dir = project(`${name}-${source}`, files);
    const contexts = start(dir, source);
    const pieces = contexts.filter(context => context.includes('Crabshell working rules'));
    report.check(`S1 ${name}, ${source}: the pieces together are the whole rules, each inside the host's limit`,
      squeeze(pieces.map(withoutHeading).join('\n')) === squeeze(RULES) && contexts.every(context => context.length <= HOST_INLINE_LIMIT),
      contexts.map(context => context.length).join(','));
    report.check(`S2 ${name}, ${source}: every piece says which part it is`,
      pieces.length > 1 && pieces.every((piece, index) => piece.startsWith(`# Crabshell working rules, part ${index + 1} of ${pieces.length} `)));
  }
}

{
  const dir = project('prompts-only');
  start(dir, 'startup');
  for (const prompt of ['이 폴더에는 뭐가 있어?', 'README를 만들어줘']) h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: SID, prompt, cwd: dir }, dir);
  report.check('S3 a prompt, a question or an order, leaves no instruction file, so the next start sends the rules again', !fs.existsSync(path.join(dir, 'CLAUDE.md')) && !fs.existsSync(path.join(dir, 'AGENTS.md')) && holdsRules(start(dir, 'startup')), fs.readdirSync(dir).join(','));
  const readme = path.join(dir, 'README.md');
  fs.writeFileSync(readme, '# Fixture\n');
  h.runHook(root, 'adapters/claude/post-tool-use.js', [], { hook_event_name: 'PostToolUse', session_id: SID, cwd: dir, tool_name: 'Write', tool_input: { file_path: readme, content: '# Fixture\n' }, tool_response: { success: true } }, dir);
  report.check('S4 once the first written file brought the rules to CLAUDE.md, the next start sends none',
    fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8').includes(MARKER_START) && !holdsRules(start(dir, 'startup')));
}

{
  const current = `${RULES.trim()}\n\n${MARKER_END}\n`;
  const older = `${LEGACY_MARKER_START}\n\nolder rules\n\n${MARKER_END}\n`;
  const pluginName = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).name;
  for (const [name, files] of [
    ['current rules', { 'CLAUDE.md': current }], ['older rules', { 'CLAUDE.md': older }],
    ['rules under the oldest heading', { 'CLAUDE.md': '## Memory Keeper Plugin Rules\n\n- one\n' }], ['rules in .claude/CLAUDE.md', { '.claude/CLAUDE.md': current }],
    ['rules in an AGENTS.md that CLAUDE.md imports', { 'CLAUDE.md': '# Mine\n\n@AGENTS.md\n', 'AGENTS.md': current }],
    ["this plugin's own source checkout", { '.claude-plugin/plugin.json': JSON.stringify({ name: pluginName }) }],
  ]) {
    const dir = project(name.replace(/\W+/g, '-'), files);
    report.check(`S5 ${name}: nothing is sent`, !holdsRules(start(dir, 'startup')));
  }
}

for (const source of ['resume', 'fork']) {
  report.check(`S6 ${source}: the conversation still holds the rules, no command sends them`, !commandsFor(source).some(command => command.includes('session-rules.js')));
}

{
  const parts = commandsFor('startup').filter(command => command.includes('session-rules.js')).map(command => Number(/--part=(\d+)/.exec(command)[1]));
  report.check('S7 hooks.json has one command for each piece of the rules, in order', JSON.stringify(parts) === JSON.stringify(rulesParts().map((_, index) => index + 1)),
    `wired ${parts.join(',')}; pieces ${rulesParts().length}`);
  const small = rulesParts(2000);
  report.check('S8 a line longer than a piece is cut, nothing is lost and no piece passes its limit',
    small.every(piece => piece.length <= 2000) && small.map(withoutHeading).join('').replace(/\s+/g, '') === RULES.replace(/\s+/g, ''), `${small.length} pieces`);
}

{
  const dir = project('background');
  report.check('S9 a background summarizer run gets nothing', start(dir, 'startup', { CRABSHELL_BACKGROUND: '1' }).every(context => context === ''));
  fs.mkdirSync(path.join(dir, 'CLAUDE.md'));
  report.check('S10 an instruction file that cannot be read never breaks the start', holdsRules(start(dir, 'startup')));
}

{
  const current = `${RULES.trim()}\n\n${MARKER_END}\n`;
  for (const [name, folder, files] of [
    ['CLAUDE.local.md beside it', '', { 'CLAUDE.local.md': '# Local notes\n', 'AGENTS.md': current }],
    ['a CLAUDE.md in the folder above', 'inner', { 'CLAUDE.md': '# Above\n', 'inner/AGENTS.md': current }],
    ['CLAUDE.md that only quotes the import', '', { 'CLAUDE.md': 'Write `@AGENTS.md`:\n\n```\n@AGENTS.md\n```\n', 'AGENTS.md': current }],
  ]) {
    const dir = path.join(project(`unread-${name.replace(/\W+/g, '-')}`, files), folder);
    report.check(`S11 rules in an AGENTS.md Claude does not read (${name}): the rules are sent`, holdsRules(start(dir, 'startup')));
  }
  // A folder above the temp folder may hold a CLAUDE.md on this machine, so only this project's files are seen.
  const dir = project('agents-alone', { 'AGENTS.md': current });
  const exists = fs.existsSync;
  fs.existsSync = file => path.resolve(file).startsWith(root) && exists(file);
  try { report.check('S12 rules in AGENTS.md with no CLAUDE file there or above: nothing is sent', claudeSessionRules(dir).length === 0); } finally { fs.existsSync = exists; }
}

report.finish();
