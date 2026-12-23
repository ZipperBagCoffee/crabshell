'use strict';

// D148: CLAUDE.md's managed rules block follows the installed rules at
// SessionStart and on every execution prompt (not once per session), questions
// stay read-only, and a plugin's own source checkout is never rewritten by an
// installed copy that lives at another path.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const injectRules = path.join(__dirname, 'inject-rules.js');
const loadMemory = path.join(__dirname, 'load-memory.js');
const { RULES, MARKER_START, MARKER_END, classifyUserIntent } = require('./inject-rules');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-claude-md-sync-'));
const pluginData = path.join(tempRoot, 'plugin data');
const claudeConfig = path.join(tempRoot, 'claude config');
const OLD_BLOCK = `${MARKER_START}\n\nOLD RULES TEXT FROM AN EARLIER RELEASE\n\n${MARKER_END}`;
const PROJECT_TAIL = '\n\n- project rule written by the user\n';
const EXECUTION_PROMPT = '진행해';
const QUESTION_PROMPT = '왜 안 바뀜?';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL: ${name} --- ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function snapshot(root) {
  const result = {};
  (function visit(current, relative) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      const key = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        result[key] = '<dir>';
        visit(child, key);
      } else {
        result[key] = crypto.createHash('sha256').update(fs.readFileSync(child)).digest('hex');
      }
    }
  })(root, '');
  return result;
}
function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => before[key] !== after[key]).sort();
}

function makeProject(name, claudeMd, options = {}) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  if (claudeMd !== null) fs.writeFileSync(path.join(dir, 'CLAUDE.md'), claudeMd);
  if (options.pluginName) {
    fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: options.pluginName }));
  }
  return dir;
}

function run(script, project, payload, options = {}) {
  const result = spawnSync(process.execPath, [script], {
    cwd: project,
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: project,
      CLAUDE_PLUGIN_DATA: pluginData,
      CLAUDE_CONFIG_DIR: claudeConfig,
      CLAUDE_PLUGIN_ROOT: options.pluginRoot || repoRoot,
    },
    input: JSON.stringify({ cwd: project, ...payload }),
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  assert(result.status === 0, `${path.basename(script)} exit ${result.status}: ${result.stderr}`);
  return result;
}
const prompt = (project, sessionId, text, options) => run(injectRules, project, { hook_event_name: 'UserPromptSubmit', session_id: sessionId, prompt: text }, options);
const sessionStart = (project, sessionId, extra = {}) => run(loadMemory, project, { hook_event_name: 'SessionStart', source: 'startup', session_id: sessionId, ...extra });

const read = project => fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8');
function assertSynced(content, tail) {
  assert(content.startsWith(RULES.trim()), 'rules block was not rewritten to the installed RULES');
  assert(!content.includes('OLD RULES TEXT'), 'old rules text is still present');
  const end = content.indexOf(MARKER_END);
  assert(end !== -1, 'end marker missing');
  assert(content.slice(end + MARKER_END.length) === tail, 'text below the marker changed');
}

try {
  test('preconditions: the prompts are classified as the test assumes', () => {
    assert(classifyUserIntent(EXECUTION_PROMPT) === 'execution', `${EXECUTION_PROMPT} is not execution`);
    assert(classifyUserIntent(QUESTION_PROMPT) !== 'execution', `${QUESTION_PROMPT} is execution`);
  });

  // (a) A later execution prompt in a session that already used its first one.
  const projectA = makeProject('session-already-ran', OLD_BLOCK + PROJECT_TAIL);
  test('(a) later execution prompt in the same session rewrites a stale rules block', () => {
    prompt(projectA, 'sync-a', EXECUTION_PROMPT);
    fs.writeFileSync(path.join(projectA, 'CLAUDE.md'), OLD_BLOCK + PROJECT_TAIL);
    prompt(projectA, 'sync-a', EXECUTION_PROMPT);
    assertSynced(read(projectA), PROJECT_TAIL);
  });

  // (b) Questions stay read-only.
  test('(b) a question leaves a stale CLAUDE.md byte-identical', () => {
    fs.writeFileSync(path.join(projectA, 'CLAUDE.md'), OLD_BLOCK + PROJECT_TAIL);
    const before = read(projectA);
    prompt(projectA, 'sync-a', QUESTION_PROMPT);
    assert(read(projectA) === before, 'question turn changed CLAUDE.md');
  });

  // (c) Nothing is written when the block already matches.
  test('(c) an execution prompt does not touch an up-to-date CLAUDE.md', () => {
    prompt(projectA, 'sync-a', EXECUTION_PROMPT);
    const file = path.join(projectA, 'CLAUDE.md');
    const synced = read(projectA);
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(file, past, past);
    const mtime = fs.statSync(file).mtimeMs;
    prompt(projectA, 'sync-a', EXECUTION_PROMPT);
    assert(fs.statSync(file).mtimeMs === mtime, 'up-to-date CLAUDE.md was rewritten');
    assert(read(projectA) === synced, 'content changed');
  });

  // (d) A plugin's own source checkout is not rewritten by a copy at another path.
  const ownName = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')).name;
  test('(d) own source checkout: an installed copy at another path does not rewrite it', () => {
    const own = makeProject('own-source-checkout', OLD_BLOCK + PROJECT_TAIL, { pluginName: ownName });
    prompt(own, 'sync-d', EXECUTION_PROMPT);
    sessionStart(own, 'sync-d2');
    assert(read(own) === OLD_BLOCK + PROJECT_TAIL, 'own source checkout was rewritten');
  });
  test('(d) own source checkout: the checkout itself as plugin root does rewrite it', () => {
    const own = makeProject('own-source-self', OLD_BLOCK + PROJECT_TAIL, { pluginName: ownName });
    const { syncRulesToClaudeMd } = require('./core/claude-md-rules');
    const result = syncRulesToClaudeMd(own, { rules: RULES, pluginRoot: own });
    assert(result.written === true && !result.error, `result ${JSON.stringify(result)}`);
    assertSynced(read(own), PROJECT_TAIL);
  });
  test('(d) own source checkout: the same folder spelled with another drive-letter case still counts as itself (Windows)', () => {
    if (process.platform !== 'win32') return;
    const own = makeProject('own-source-drive-case', OLD_BLOCK + PROJECT_TAIL, { pluginName: ownName });
    const first = own[0];
    const respelled = (first === first.toLowerCase() ? first.toUpperCase() : first.toLowerCase()) + own.slice(1);
    const { syncRulesToClaudeMd } = require('./core/claude-md-rules');
    const result = syncRulesToClaudeMd(own, { rules: RULES, pluginRoot: respelled });
    assert(result.written === true && !result.skipped, `result ${JSON.stringify(result)}`);
  });
  test('(d) a project declaring another plugin name is rewritten', () => {
    const other = makeProject('other-plugin-checkout', OLD_BLOCK + PROJECT_TAIL, { pluginName: `${ownName}-not-the-same` });
    prompt(other, 'sync-d3', EXECUTION_PROMPT);
    assertSynced(read(other), PROJECT_TAIL);
  });

  // (f) SessionStart updates the managed block of an existing CLAUDE.md, nothing else.
  test('(f) SessionStart rewrites a stale rules block and changes no other file', () => {
    const project = makeProject('session-start-stale', OLD_BLOCK + PROJECT_TAIL);
    const before = snapshot(project);
    sessionStart(project, 'sync-f');
    const changed = changedKeys(before, snapshot(project));
    assert(JSON.stringify(changed) === JSON.stringify(['CLAUDE.md']), `changed: ${JSON.stringify(changed)}`);
    assertSynced(read(project), PROJECT_TAIL);
  });
  test('(f) a /load-memory call (no SessionStart event) does not write', () => {
    const project = makeProject('load-memory-call', OLD_BLOCK + PROJECT_TAIL);
    run(loadMemory, project, { session_id: 'sync-f2' });
    assert(read(project) === OLD_BLOCK + PROJECT_TAIL, '/load-memory rewrote CLAUDE.md');
  });
  test('(f) SessionStart neither creates a missing CLAUDE.md nor prepends rules to one without markers', () => {
    const missing = makeProject('session-start-missing', null);
    const plain = makeProject('session-start-plain', '# My project notes\n');
    const beforeMissing = snapshot(missing);
    const beforePlain = snapshot(plain);
    sessionStart(missing, 'sync-f3');
    sessionStart(plain, 'sync-f4');
    assert(changedKeys(beforeMissing, snapshot(missing)).length === 0, 'SessionStart created a file');
    assert(changedKeys(beforePlain, snapshot(plain)).length === 0, 'SessionStart changed a CLAUDE.md without markers');
  });

  // (g) SessionStart writes nothing when the block already matches.
  test('(g) SessionStart leaves an up-to-date project unchanged', () => {
    const project = makeProject('session-start-current', OLD_BLOCK + PROJECT_TAIL);
    sessionStart(project, 'sync-g1');
    const before = snapshot(project);
    sessionStart(project, 'sync-g2');
    assert(changedKeys(before, snapshot(project)).length === 0, 'up-to-date project changed');
  });

  // (h) A failed write never breaks the hook and is reported.
  test('(h) a failing rewrite exits 0 and reports one stderr line', () => {
    const project = makeProject('write-fails', null);
    fs.mkdirSync(path.join(project, 'CLAUDE.md'));
    const result = prompt(project, 'sync-h', EXECUTION_PROMPT);
    assert(/Claude rule synchronization failed/.test(result.stderr), `stderr: ${result.stderr}`);
  });

  // (i) D209_T001 F1: user heading starting with "## CRITICAL RULES" is preserved.
  test('(i) user "## CRITICAL RULES FOR DEPLOYMENT" section survives sync', () => {
    const project = makeProject('f1-user-heading', '# My Project\n\n## CRITICAL RULES FOR DEPLOYMENT\n- Never deploy on Friday\n- Always run migrations first\n');
    prompt(project, 'sync-i', EXECUTION_PROMPT);
    const after = read(project);
    assert(after.includes('## CRITICAL RULES FOR DEPLOYMENT'), 'user heading was removed');
    assert(after.includes('- Never deploy on Friday'), 'user bullet 1 was removed');
    assert(after.includes('- Always run migrations first'), 'user bullet 2 was removed');
  });

  // (j) D209_T001 F1: end marker quoted above the block does not multiply over 3 syncs.
  test('(j) quoted end marker above the managed block stays idempotent across 3 syncs', () => {
    const initial = `Note: end marker is ${MARKER_END}\n\n${OLD_BLOCK}${PROJECT_TAIL}`;
    const project = makeProject('f1-quoted-end', initial);
    prompt(project, 'sync-j', EXECUTION_PROMPT);
    const after1 = read(project);
    prompt(project, 'sync-j', EXECUTION_PROMPT);
    const after2 = read(project);
    prompt(project, 'sync-j', EXECUTION_PROMPT);
    const after3 = read(project);
    assert(after1 === after2 && after2 === after3, `multiplied across syncs: ${after1.length}, ${after2.length}, ${after3.length}`);
    assert(after1.includes('Note: end marker is'), 'note above block lost');
    assert(after1.includes('project rule written by the user'), 'user tail lost');
  });

  // (k) D209_T001 F1: wrong marker order (end before start, no end after start) prepends and keeps text across 3 syncs.
  test('(k) wrong marker order treats file as unmarked, keeps text, and is idempotent across 3 syncs', () => {
    const initial = `Quote: ${MARKER_END}\n\n${MARKER_START}\nUser custom note below\n`;
    const project = makeProject('f1-wrong-order', initial);
    prompt(project, 'sync-k', EXECUTION_PROMPT);
    const after1 = read(project);
    prompt(project, 'sync-k', EXECUTION_PROMPT);
    const after2 = read(project);
    prompt(project, 'sync-k', EXECUTION_PROMPT);
    const after3 = read(project);
    assert(after1 === after2 && after2 === after3, `wrong-order sync not idempotent: ${after1.length}, ${after2.length}, ${after3.length}`);
    assert(after1.includes('User custom note below'), 'user text below wrong-order heading lost');
  });

  test('D232 Claude execution keeps an AGENTS-only project readable across prompts', () => {
    const project = makeProject('agents-only', null);
    const agents = path.join(project, 'AGENTS.md');
    fs.writeFileSync(agents, PROJECT_TAIL.trim() + '\n');
    prompt(project, 'agents-only', EXECUTION_PROMPT);
    const first = fs.readFileSync(agents, 'utf8');
    assertSynced(first, PROJECT_TAIL);
    prompt(project, 'agents-only', EXECUTION_PROMPT);
    assert(!fs.existsSync(path.join(project, 'CLAUDE.md')), 'AGENTS.md was shadowed');
    assert(fs.readFileSync(agents, 'utf8') === first, 'repeat sync changed AGENTS.md');
    fs.writeFileSync(path.join(project, 'CLAUDE.md'), OLD_BLOCK + PROJECT_TAIL);
    fs.writeFileSync(agents, 'separate instructions\n');
    prompt(project, 'agents-only', EXECUTION_PROMPT);
    assertSynced(read(project), PROJECT_TAIL);
    assert(fs.readFileSync(agents, 'utf8') === 'separate instructions\n', 'both files were changed');
  });

  // (l) D209_T001 AC5: generalized sync preserves user AGENTS.md text and second sync is a no-op.
  test('(l) syncing AGENTS.md preserves user text and second sync changes nothing', () => {
    const project = makeProject('agents-user-text', null);
    const agentsPath = path.join(project, 'AGENTS.md');
    fs.writeFileSync(agentsPath, '# Mine\n- keep this\n');
    const { syncRulesToClaudeMd } = require('./core/claude-md-rules');
    const r1 = syncRulesToClaudeMd(project, { rules: RULES, fileName: 'AGENTS.md', pluginRoot: repoRoot });
    assert(r1.written === true && !r1.error, `first sync: ${JSON.stringify(r1)}`);
    const after1 = fs.readFileSync(agentsPath, 'utf8');
    assert(after1.includes('# Mine\n- keep this'), 'user text lost in AGENTS.md');
    const r2 = syncRulesToClaudeMd(project, { rules: RULES, fileName: 'AGENTS.md', pluginRoot: repoRoot });
    assert(r2.written === false && !r2.error, `second sync should not write: ${JSON.stringify(r2)}`);
    assert(fs.readFileSync(agentsPath, 'utf8') === after1, 'second sync altered AGENTS.md');
  });
  // (m) D237_T003: the shared block finder.
  test('(m) RULES has no second # or ## heading, so a section inside a converted block is the user\'s', () => {
    assert((RULES.match(/^#{1,2} /gm) || []).length === 1, 'RULES has another # or ## heading');
  });
  test('(m) a heading quoted inside a sentence above a converted block does not start a block', () => {
    const { convert } = require('./claude-to-agents');
    const { findManagedBlocks } = require('./core/claude-md-rules');
    const text = `The original heading is ${MARKER_START} in CLAUDE.md.\n\n${convert(`${RULES.trim()}\n\n${MARKER_END}\n`)}`;
    const blocks = findManagedBlocks(text);
    assert(blocks.length === 1 && blocks[0].converted, JSON.stringify(blocks));
  });
  test('(m) Claude: an edited older conversion in AGENTS.md is untouched at SessionStart, gets one current block at the first execution prompt, then nothing changes', () => {
    const { OLDER_COPY_NOTE } = require('./core/claude-md-rules');
    const old = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8')
      .replace('### WORKING RULES', '- my own rule\n\n### WORKING RULES');
    const project = makeProject('edited-older-copy', null);
    const agents = path.join(project, 'AGENTS.md');
    fs.writeFileSync(agents, old);
    const states = [() => sessionStart(project, 'sync-m'), () => prompt(project, 'sync-m', EXECUTION_PROMPT), () => prompt(project, 'sync-m', EXECUTION_PROMPT), () => sessionStart(project, 'sync-m2')]
      .map(step => { step(); return fs.readFileSync(agents, 'utf8'); });
    const expected = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}\n\n${old}`;
    assert(states[0] === old, 'SessionStart added rules');
    assert(states.slice(1).every(state => state === expected), 'the block on top is not written exactly once');
    assert(!fs.existsSync(path.join(project, 'CLAUDE.md')), 'CLAUDE.md was created');
  });
  test('(m) the older-copy note is one line, starts no heading, and also closes a converted block that is a shipped text', () => {
    const { CONVERTED_HEADING, OLDER_COPY_NOTE, findManagedBlocks } = require('./core/claude-md-rules');
    assert(!/^#|\n/.test(OLDER_COPY_NOTE) && OLDER_COPY_NOTE.includes(CONVERTED_HEADING), OLDER_COPY_NOTE);
    const old = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8');
    const text = `${old}\n${OLDER_COPY_NOTE}\n\n${MARKER_END}\nmine\n`;
    const blocks = findManagedBlocks(text);
    assert(blocks.length === 1 && text.slice(blocks[0].nextIdx) === '\nmine\n', JSON.stringify(blocks));
  });
  test('(m) converting a CLAUDE.md whose rules have no end marker does not mark the user text as managed', () => {
    const { convert } = require('./claude-to-agents');
    const { findManagedBlock } = require('./core/claude-md-rules');
    const converted = convert(`${MARKER_START}\n\nold rules\n\n- my rule\n`);
    assert(converted.includes('- my rule') && !converted.includes(MARKER_END) && findManagedBlock(converted) === null, converted);
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
