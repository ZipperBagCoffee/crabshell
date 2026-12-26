'use strict';

// What counts as the user's words (core/turn-intent userAuthoredText, D147_T001), and what the
// prompt hook does with them (D242): a typed prompt gets the logbook entries that share its
// words, in whatever tone it is written; text the host wrapped asks for none.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { userAuthoredText } = require('./core/turn-intent');
const queuedCapture = require('./fixtures/hook-payloads/native/claude-UserPromptSubmit-queued.json');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { failed++; console.log(`FAIL: ${name} -- ${error.message}`); }
}

const pasted = (id, body) => `<pasted_content id="${id}">\n${body}\n</pasted_content id="${id}">`;
const peer = body => `<cross-session-message from="uds:peer" from-name="peer" from-mode="bypass">\n${body}\n</cross-session-message>`;
const report = body => `<task-notification>\n<summary>${body}</summary>\n</task-notification>`;
const words = prompt => userAuthoredText(prompt).trim();

test('pasted text next to the user\'s own text does not count; alone it is the request', () => {
  assert.strictEqual(words(`  ${pasted('c99a', '빠진 시험을 추가하고 구현해.')}\n\n이런 임기응변 하지 말라고`), '이런 임기응변 하지 말라고');
  assert.ok(words(pasted('a1', '이 버그 수정해 주세요')).includes('이 버그 수정해 주세요'));
});

test('another session\'s message and a task report do not count; the user\'s text beside them does', () => {
  assert.strictEqual(words(peer('이 함수 구현해')), '');
  assert.strictEqual(words(queuedCapture.prompt), '');
  assert.strictEqual(words(report('implemented the fix')), '');
  assert.strictEqual(words(`${peer('읽어 봐')}\n고쳐`), '고쳐');
});

test('pasted text ends at its own closing line; an opening line without one stays', () => {
  assert.strictEqual(words(`${pasted('a2', '구현해 </pasted_content id="zz"> 수정해')}\n왜 이렇게 됐어?`), '왜 이렇게 됐어?');
  assert.ok(words('<pasted_content id="a3">\n이 부분 수정해').includes('이 부분 수정해'));
});

// ---- the prompt hook as the host runs it ----

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-user-words-'));
fs.mkdirSync(path.join(root, '.crabshell', 'memory'), { recursive: true });
const WIDGET = 'widget calibration table moved to the driver';
const TURRET = '포탑 회전 속도를 낮췄다';
// The long last entry fills what a session start already loads.
fs.writeFileSync(path.join(root, '.crabshell', 'memory', 'logbook.md'),
  `## 2020-01-01_0000\n${WIDGET}\n\n## 2020-01-02_0000\n${TURRET}\n\n## 2020-03-01_0000\n${Array.from({ length: 80 }, (_, i) => `- filler ${i}`).join('\n')}\n`);

let turns = 0;
function context(prompt) {
  turns += 1;
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  delete env.CRABSHELL_HOOK_CAPTURE_DIR;
  const result = spawnSync(process.execPath, [path.join(__dirname, 'inject-rules.js')], { cwd: root, env, encoding: 'utf8', windowsHide: true,
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: root, session_id: `words-session-${turns}`, prompt_id: `words-turn-${turns}`, prompt }) });
  assert.strictEqual(result.status, 0, result.stderr);
  const out = result.stdout.trim();
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : '';
}

test('a request, a question, a stop word and a prohibition with the same words get the same context', () => {
  const [first, ...others] = ['widget calibration 고쳐', 'widget calibration 왜 이래?', 'widget calibration 멈춰', 'Do not touch widget calibration.'].map(context);
  assert.ok(first.includes(WIDGET) && !first.includes(TURRET), first);
  for (const other of others) assert.strictEqual(other, first);
});

test('a task report or another session\'s message brings no memory', () => {
  for (const prompt of [report('widget calibration finished'), peer('widget calibration 읽어 봐')]) {
    assert.ok(!context(prompt).includes('## Relevant Memory Snippets'), prompt);
  }
});

test('only the user\'s own words are looked up beside a pasted text or another session\'s message', () => {
  for (const wrapped of [pasted('b1', 'widget calibration'), peer('widget calibration 읽어 봐')]) {
    const out = context(`${wrapped}\n포탑 회전 어때?`);
    assert.ok(out.includes(TURRET) && !out.includes(WIDGET), out);
  }
  assert.ok(context(pasted('b2', 'widget calibration')).includes(WIDGET), 'pasted text alone is looked up');
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
