'use strict';
// D186: after the first batch of tool calls in a user prompt, the main agent is told once
// when no skill was opened in that prompt. Payload shapes come from real Claude Code
// 2.1.331 runs (scripts/fixtures/hook-payloads/skill-check/, path and session values made
// generic); the adapters run as real hook processes. D189: a prompt the user did not type gets
// no reminder, judged from real transcript entries (claude-transcript-prompt-origins.json).
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const skillCheck = require('./skill-check');
const origin = require('./core/prompt-origin');
const { readSessionState } = require('./core/session-state');

const report = h.createReporter('skill-check');
const FIXTURES = path.join(__dirname, 'fixtures', 'hook-payloads', 'skill-check');
const fixture = name => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
const MAIN_BATCH = fixture('claude-PostToolBatch-main.json');
const SUB_BATCH = fixture('claude-PostToolBatch-subagent.json');
const EXPANSION = fixture('claude-UserPromptExpansion-slash.json');
// Real transcript user entries (Claude Code 2.1.319, values made generic), by kind.
const ENTRIES = fixture('claude-transcript-prompt-origins.json').records;
const root = h.makeWorkRoot('skill-check');
let projects = 0;
const project = () => h.makeProject(root, `p${++projects}`);
const withPrompt = (payload, prompt_id) => ({ ...payload, prompt_id });
// The Skill call's PostToolUse, as the main agent and as a subagent sends it.
const skillUse = (base, extra = {}) => ({ session_id: base.session_id, prompt_id: base.prompt_id, hook_event_name: 'PostToolUse',
  tool_name: 'Skill', tool_input: { skill: 'crabshell:discussing' }, tool_use_id: 'toolu_skill_1', ...extra });
// A Code Mode batch: the script's inner calls, a shell call then a Skill call (measured order).
const codeModeBatch = base => ({ ...base, tool_calls: [
  { tool_name: 'Bash', tool_input: { command: 'echo probe-hello' }, tool_use_id: 'toolu_cc_1', tool_response: 'probe-hello' },
  { tool_name: 'Skill', tool_input: { skill: 'caveman:caveman-help' }, tool_use_id: 'toolu_cc_2', tool_response: 'Launching skill' },
] });

// AC1: once per prompt, again for the next prompt.
{
  const dir = project();
  report.check('S1 first batch of a prompt with no skill opened gets the reminder', skillCheck.batchReminder(MAIN_BATCH, dir) === skillCheck.REMINDER);
  report.check('S1 the next batch of the same prompt gets nothing', skillCheck.batchReminder(MAIN_BATCH, dir) === null);
  report.check('S1 the first batch of the next prompt gets the reminder again', skillCheck.batchReminder(withPrompt(MAIN_BATCH, 'prompt-next'), dir) === skillCheck.REMINDER);
}

// AC2: a skill opened in this prompt, by any of the three ways, means no reminder.
{
  const dir = project();
  skillCheck.recordToolSkill(skillUse(MAIN_BATCH), dir);
  report.check('S2 a Skill call recorded at PostToolUse in this prompt: no reminder', skillCheck.batchReminder(MAIN_BATCH, dir) === null);
  report.check('S2 a skill recorded for an earlier prompt does not count for the next one', skillCheck.batchReminder(withPrompt(MAIN_BATCH, 'prompt-later'), dir) === skillCheck.REMINDER);
}
{
  const dir = project();
  skillCheck.noteExpansion(EXPANSION, dir);
  report.check('S2 a typed /skill (UserPromptExpansion, same prompt id) counts as opened', skillCheck.batchReminder(withPrompt(MAIN_BATCH, EXPANSION.prompt_id), dir) === null);
  skillCheck.noteExpansion({ ...EXPANSION, prompt_id: 'prompt-mcp', expansion_type: 'mcp_prompt', command_name: 'server:prompt' }, dir);
  report.check('S2 an MCP prompt expansion is not a skill', skillCheck.batchReminder(withPrompt(MAIN_BATCH, 'prompt-mcp'), dir) === skillCheck.REMINDER);
}
{
  const dir = project();
  report.check('S2 a Skill call inside the batch itself (Code Mode script) counts', skillCheck.batchReminder(codeModeBatch(MAIN_BATCH), dir) === null);
  report.check('S2 after that batch the prompt is checked: later batches get nothing', skillCheck.batchReminder(MAIN_BATCH, dir) === null);
}

// AC3: subagents neither use up nor change the main agent's check; incomplete input is quiet.
{
  const dir = project();
  report.check('S3 a subagent batch gets no reminder', skillCheck.batchReminder(SUB_BATCH, dir) === null);
  skillCheck.recordToolSkill(skillUse(SUB_BATCH, { agent_id: SUB_BATCH.agent_id, agent_type: SUB_BATCH.agent_type }), dir);
  report.check('S3 the main batch of the same prompt still gets the reminder (subagent batch and skill ignored)',
    SUB_BATCH.prompt_id === MAIN_BATCH.prompt_id && skillCheck.batchReminder(MAIN_BATCH, dir) === skillCheck.REMINDER);
  const noPrompt = { ...MAIN_BATCH }; delete noPrompt.prompt_id;
  const noSession = { ...MAIN_BATCH, prompt_id: 'prompt-x' }; delete noSession.session_id;
  report.check('S3 no prompt id: nothing', skillCheck.batchReminder(noPrompt, project()) === null);
  report.check('S3 no session id: nothing (no place to remember it was asked)', skillCheck.batchReminder(noSession, project()) === null);
}

// D189 (B6): a prompt the user did not type gets no reminder; one whose origin cannot be read does.
const PROMPT = MAIN_BATCH.prompt_id;
const EARLIER = 'prompt-earlier';
const ASSISTANT = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_generic_1', name: 'Bash', input: {} }] } };
let transcripts = 0;
// Transcript lines in file order: [entry kind, prompt id] pairs or whole entries.
const linesOf = rows => rows.map(row => JSON.stringify(Array.isArray(row) ? { ...ENTRIES[row[0]], promptId: row[1] } : row)).join('\n') + '\n';
function transcriptOf(rows) {
  const file = path.join(root, `t${++transcripts}.jsonl`);
  fs.writeFileSync(file, linesOf(rows));
  return file;
}
const batchIn = (file, extra = {}) => ({ ...MAIN_BATCH, transcript_path: file, ...extra });
const HEARTBEAT = [['typed', EARLIER], ['toolResult', EARLIER], ['scheduled', PROMPT], ['metaText', PROMPT], ASSISTANT, ['toolResult', PROMPT]];
const TYPED_TURN = [['scheduled', EARLIER], ['typed', PROMPT], ASSISTANT, ['toolResult', PROMPT]];
{
  const typedDir = project();
  report.check('S5 a typed prompt gets the reminder', skillCheck.batchReminder(batchIn(transcriptOf(TYPED_TURN)), typedDir) === skillCheck.REMINDER);
  const keptTyped = readSessionState(typedDir, MAIN_BATCH.session_id, origin.STATE_NAME, null);
  report.check('S5 a typed origin is kept for this prompt id', keptTyped?.promptId === PROMPT && keptTyped?.origin === origin.TYPED, JSON.stringify(keptTyped));
  for (const kind of ['queued', 'suggestionAccepted']) {
    report.check(`S5 a ${kind} prompt (turnOrigin human) gets the reminder`,
      skillCheck.batchReminder(batchIn(transcriptOf([['typed', EARLIER], [kind, PROMPT], ['toolResult', PROMPT]])), project()) === skillCheck.REMINDER);
  }
  const dir = project();
  const heartbeat = batchIn(transcriptOf(HEARTBEAT));
  report.check('S5 a scheduled heartbeat prompt gets no reminder', skillCheck.batchReminder(heartbeat, dir) === null);
  report.check('S5 its next batch gets nothing either', skillCheck.batchReminder(heartbeat, dir) === null);
  const kept = readSessionState(dir, MAIN_BATCH.session_id, origin.STATE_NAME, null);
  report.check('S5 an other origin is not kept', kept === null, JSON.stringify(kept));
  for (const kind of ['taskNotification', 'peer']) {
    report.check(`S5 a ${kind} prompt at the transcript's start gets no reminder`,
      skillCheck.batchReminder(batchIn(transcriptOf([[kind, PROMPT], ASSISTANT, ['toolResult', PROMPT]])), project()) === null);
  }
  report.check('S5 a message the user typed during a heartbeat turn makes it a typed prompt',
    skillCheck.batchReminder(batchIn(transcriptOf([['scheduled', PROMPT], ['toolResult', PROMPT], ['queued', PROMPT], ['toolResult', PROMPT]])), project()) === skillCheck.REMINDER);
  const bare = { ...ENTRIES.typed, promptId: PROMPT, promptSource: undefined, turnOrigin: undefined };
  report.check('S5 entries without promptSource and turnOrigin (older host) get the reminder',
    skillCheck.batchReminder(batchIn(transcriptOf([['typed', EARLIER], bare, ['metaText', PROMPT], ['toolResult', PROMPT]])), project()) === skillCheck.REMINDER);
  const missingDir = project();
  const missing = batchIn(path.join(root, 'no-such-transcript.jsonl'));
  report.check('S5 a missing transcript gets the reminder', skillCheck.batchReminder(missing, missingDir) === skillCheck.REMINDER);
  report.check('S5 an unknown origin is not kept', readSessionState(missingDir, MAIN_BATCH.session_id, origin.STATE_NAME, null) === null);
}
{
  // The read limit and the steps it reads in.
  const big = { ...ENTRIES.toolResult, promptId: PROMPT, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_generic_1', content: 'x'.repeat(200000) }] } };
  // A typed prompt, then a task notification during the turn: within the limit only the
  // notification is seen, so the prompt's start is not reached.
  const cut = batchIn(transcriptOf([['typed', EARLIER], ['typed', PROMPT], big, ['taskNotification', PROMPT], ['toolResult', PROMPT]]));
  const short = origin.promptOrigin(cut, project(), { maxBytes: 100000 });
  report.check('S6 a prompt whose first entry lies beyond the read limit is unknown, not other', short === origin.UNKNOWN, short);
  const whole = origin.promptOrigin(cut, project());
  report.check('S6 the default limit reads it whole: typed', whole === origin.TYPED, whole);
  const steps = [origin.promptOrigin(batchIn(transcriptOf(HEARTBEAT)), project(), { chunkBytes: 7 }), origin.promptOrigin(batchIn(transcriptOf(TYPED_TURN)), project(), { chunkBytes: 7 })];
  report.check('S6 lines split across 7-byte steps read the same', steps[0] === origin.OTHER && steps[1] === origin.TYPED, steps.join(','));
  const dir = project();
  const file = transcriptOf(HEARTBEAT);
  origin.promptOrigin(batchIn(file), dir);
  fs.writeFileSync(file, linesOf(TYPED_TURN)); // the same prompt id, now recorded as typed
  report.check('S6 other is not cached: a later typed entry for the same prompt id reads as typed',
    origin.promptOrigin(batchIn(file), dir) === origin.TYPED);
  fs.writeFileSync(file, linesOf(HEARTBEAT)); // overwrite back: cached TYPED still answers for this prompt id
  report.check('S6 a kept typed origin answers the same prompt again; another prompt id reads the file',
    origin.promptOrigin(batchIn(file), dir) === origin.TYPED && origin.promptOrigin(batchIn(file, { prompt_id: 'prompt-other' }), dir) === origin.UNKNOWN);
  report.check('S6 a payload without transcript_path or prompt id is unknown',
    origin.promptOrigin({ ...MAIN_BATCH, transcript_path: undefined }, project()) === origin.UNKNOWN && origin.promptOrigin(null, project()) === origin.UNKNOWN);
}

// AC4: the wiring and the real processes.
{
  const hooks = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8')).hooks;
  const scriptOf = event => ((hooks[event] || [])[0]?.hooks?.[0]?.command || '').match(/scripts\/([^"]+\.js)/)?.[1];
  const batchScript = scriptOf('PostToolBatch');
  const expansionScript = scriptOf('UserPromptExpansion');
  report.check('S4 hooks.json wires PostToolBatch and UserPromptExpansion to scripts that exist',
    Boolean(batchScript && expansionScript) && [batchScript, expansionScript].every(s => fs.existsSync(path.join(__dirname, s))), `${batchScript} ${expansionScript}`);
  if (batchScript && expansionScript) {
    // D229 (E1): skill-check was retired from PostToolBatch (4/46 conversion); PostToolBatch stays wired for
    // special-case-notice and worktree-notice, while prompt-expansion still feeds skills-loaded for work-gate.
    const dir = project();
    const first = h.runHook(root, batchScript, [], MAIN_BATCH, dir);
    report.check('S4 (D229) post-tool-batch prints nothing when no special-case/worktree notice is queued (skill-check retired)',
      first.status === 0 && first.stdout.trim() === '', `status=${first.status} out=${first.stdout.slice(0, 200)} err=${first.stderr.slice(0, 200)}`);
    const second = h.runHook(root, batchScript, [], MAIN_BATCH, dir);
    report.check('S4 the second batch process prints nothing', second.status === 0 && second.stdout.trim() === '', second.stdout.slice(0, 200));
    const broken = require('child_process').spawnSync(process.execPath, [path.join(__dirname, batchScript)], { cwd: dir, env: h.hookEnv(dir, root), input: 'not json', encoding: 'utf8', windowsHide: true });
    report.check('S4 broken input: exit 0, nothing printed', broken.status === 0 && (broken.stdout || '').trim() === '', `status=${broken.status} out=${broken.stdout}`);

    const typed = project();
    const expansion = h.runHook(root, expansionScript, [], EXPANSION, typed);
    const { loadedSkills } = require('./core/skill-flag');
    const { skillKey } = require('./core/plan-entry');
    const afterTyped = h.runHook(root, batchScript, [], withPrompt(MAIN_BATCH, EXPANSION.prompt_id), typed);
    report.check('S4 prompt-expansion process records the typed skill in skills-loaded; the batch prints nothing',
      expansion.status === 0 && expansion.stdout.trim() === '' && loadedSkills(typed, EXPANSION.session_id).includes(skillKey(EXPANSION.command_name))
      && afterTyped.status === 0 && afterTyped.stdout.trim() === '', `exp=${expansion.stdout.slice(0, 120)} loaded=${JSON.stringify(loadedSkills(typed, EXPANSION.session_id))}`);

    const used = project();
    const post = h.runHook(root, 'adapters/claude/post-tool-use.js', [], skillUse(MAIN_BATCH), used);
    const afterUse = h.runHook(root, batchScript, [], MAIN_BATCH, used);
    report.check('S4 post-tool-use process records the Skill call; the batch prints nothing',
      post.status === 0 && afterUse.status === 0 && afterUse.stdout.trim() === '', `post=${post.stderr.slice(0, 160)} batch=${afterUse.stdout.slice(0, 160)}`);

    const quiet = h.runHook(root, batchScript, [], batchIn(transcriptOf(HEARTBEAT)), project());
    report.check('S4 post-tool-batch prints nothing for a scheduled heartbeat prompt', quiet.status === 0 && quiet.stdout.trim() === '', `status=${quiet.status} out=${quiet.stdout.slice(0, 160)} err=${quiet.stderr.slice(0, 160)}`);

    // A batch carries every tool result; time one large batch (reported, not asserted).
    const big = { ...MAIN_BATCH, prompt_id: 'prompt-big', tool_calls: [{ ...MAIN_BATCH.tool_calls[0], tool_response: 'x'.repeat(5 * 1024 * 1024) }] };
    const started = Date.now();
    const large = h.runHook(root, batchScript, [], big, project());
    const ms = Date.now() - started;
    report.check('S4 (D229) a 5 MB batch is read whole and exits 0 cleanly', large.status === 0 && large.stdout.trim() === '', `status=${large.status} out=${large.stdout.slice(0, 120)}`);
    console.log(`INFO: 5 MB batch hook process took ${ms} ms`);
  }
}

report.finish();
