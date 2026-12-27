'use strict';

// D148, D242: the managed rules block of an instruction file follows the installed rules at
// SessionStart; a project whose instruction file holds no rules gets them after the first call
// that writes one of its files; a prompt never writes one. A plugin's own source checkout is
// never rewritten by an installed copy that lives at another path.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const injectRules = path.join(__dirname, 'inject-rules.js');
const loadMemory = path.join(__dirname, 'load-memory.js');
const postToolUse = path.join(__dirname, 'adapters', 'claude', 'post-tool-use.js');
const { RULES, MARKER_START, MARKER_END } = require('./inject-rules');
const { LEGACY_MARKER_START } = require('./core/claude-md-rules');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-claude-md-sync-'));
const pluginData = path.join(tempRoot, 'plugin data');
const claudeConfig = path.join(tempRoot, 'claude config');
// Releases up to v21.241.0 wrote the legacy heading.
const OLD_BLOCK = `${LEGACY_MARKER_START}\n\nOLD RULES TEXT FROM AN EARLIER RELEASE\n\n${MARKER_END}`;
const PROJECT_TAIL = '\n\n- project rule written by the user\n';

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
    timeout: 60000,
    windowsHide: true,
  });
  assert(result.status === 0, `${path.basename(script)} exit ${result.status}: ${result.stderr}`);
  return result;
}
const prompt = (project, sessionId, text, options) => run(injectRules, project, { hook_event_name: 'UserPromptSubmit', session_id: sessionId, prompt: text }, options);
const sessionStart = (project, sessionId, extra = {}) => run(loadMemory, project, { hook_event_name: 'SessionStart', source: 'startup', session_id: sessionId, ...extra });

// A Write call of the session, after the host made the file.
function writeFile(project, sessionId, file = 'app.js', options) {
  const target = path.resolve(project, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'content\n');
  return run(postToolUse, project, { hook_event_name: 'PostToolUse', session_id: sessionId, tool_name: 'Write', tool_input: { file_path: target, content: 'content\n' }, tool_response: { success: true } }, options);
}

const read = project => fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8');
function assertSynced(content, tail) {
  assert(content.startsWith(RULES.trim()), 'rules block was not rewritten to the installed RULES');
  assert(!content.includes('OLD RULES TEXT'), 'old rules text is still present');
  const end = content.indexOf(MARKER_END);
  assert(end !== -1, 'end marker missing');
  assert(content.slice(end + MARKER_END.length) === tail, 'text below the marker changed');
}

try {
  // (a) A prompt writes no instruction file, whatever it asks for.
  test('(a) a prompt, a question or an order, leaves a stale CLAUDE.md byte-identical and makes no missing one', () => {
    const stale = makeProject('prompt-stale', OLD_BLOCK + PROJECT_TAIL);
    const missing = makeProject('prompt-missing', null);
    for (const text of ['왜 안 바뀜?', '진행해', 'Implement the requested change.']) {
      prompt(stale, 'sync-a', text);
      prompt(missing, 'sync-a2', text);
    }
    assert(read(stale) === OLD_BLOCK + PROJECT_TAIL, 'a prompt changed CLAUDE.md');
    assert(fs.readdirSync(missing).sort().join() === '.crabshell,.git', `a prompt left ${fs.readdirSync(missing)}`);
  });

  // (b) The first file the session writes brings the rules to a project that has none.
  test('(b) the first file written in a project without rules puts them in CLAUDE.md, above what the user wrote there', () => {
    for (const [name, before, tail] of [['none', null, '\n'], ['notes', '# My project notes\n', '\n\n# My project notes\n']]) {
      const project = makeProject(`first-write-${name}`, before);
      writeFile(project, 'sync-b');
      const after = read(project);
      assert(after === `${RULES.trim()}\n\n${MARKER_END}${tail}`, after.slice(-300));
      writeFile(project, 'sync-b', 'second.js');
      assert(read(project) === after, 'the second written file changed CLAUDE.md');
    }
  });
  test('(b) a call that writes no file of the project makes no CLAUDE.md', () => {
    const project = makeProject('no-project-file', null);
    const elsewhere = path.join(tempRoot, 'outside.txt');
    writeFile(project, 'sync-b2', elsewhere);
    writeFile(project, 'sync-b2', path.join('.crabshell', 'discussion', 'D001-topic.md'));
    for (const [name, input] of [['Read', { file_path: elsewhere }], ['Bash', { command: 'git log --oneline -3' }]]) {
      run(postToolUse, project, { hook_event_name: 'PostToolUse', session_id: 'sync-b2', tool_name: name, tool_input: input, tool_response: 'ok' });
    }
    assert(fs.readdirSync(project).sort().join() === '.crabshell,.git', `left ${fs.readdirSync(project)}`);
  });

  // (c) Nothing is written when the block already matches.
  test('(c) neither a session start nor a written file touches an up-to-date CLAUDE.md', () => {
    const project = makeProject('up-to-date', OLD_BLOCK + PROJECT_TAIL);
    sessionStart(project, 'sync-c');
    const file = path.join(project, 'CLAUDE.md');
    const synced = read(project);
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(file, past, past);
    const mtime = fs.statSync(file).mtimeMs;
    sessionStart(project, 'sync-c2');
    writeFile(project, 'sync-c2');
    assert(fs.statSync(file).mtimeMs === mtime, 'up-to-date CLAUDE.md was rewritten');
    assert(read(project) === synced, 'content changed');
  });

  // (d) A plugin's own source checkout is not rewritten by a copy at another path.
  const ownName = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')).name;
  test('(d) own source checkout: an installed copy at another path does not rewrite it', () => {
    const own = makeProject('own-source-checkout', OLD_BLOCK + PROJECT_TAIL, { pluginName: ownName });
    sessionStart(own, 'sync-d');
    assert(read(own) === OLD_BLOCK + PROJECT_TAIL, 'own source checkout was rewritten');
    const plain = makeProject('own-source-plain', '# Notes\n', { pluginName: ownName });
    writeFile(plain, 'sync-d2');
    assert(read(plain) === '# Notes\n', 'a written file brought the installed rules to the source checkout');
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
    sessionStart(other, 'sync-d3');
    assertSynced(read(other), PROJECT_TAIL);
  });

  // (f) SessionStart updates the managed block of an existing CLAUDE.md, nothing else but the storage folder it makes (D240).
  const changedOutsideStorage = (before, after) => changedKeys(before, after).filter(key => key.split(/[\\/]/)[0] !== '.crabshell');
  test('(f) SessionStart rewrites a stale rules block and changes no other file', () => {
    const project = makeProject('session-start-stale', OLD_BLOCK + PROJECT_TAIL);
    const before = snapshot(project);
    sessionStart(project, 'sync-f');
    const changed = changedOutsideStorage(before, snapshot(project));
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
    assert(changedOutsideStorage(beforeMissing, snapshot(missing)).length === 0, 'SessionStart created a file');
    assert(changedOutsideStorage(beforePlain, snapshot(plain)).length === 0, 'SessionStart changed a CLAUDE.md without markers');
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
    const started = sessionStart(project, 'sync-h');
    assert(/Claude rule synchronization failed/.test(started.stderr), `session start stderr: ${started.stderr}`);
    const written = writeFile(project, 'sync-h');
    assert((written.stderr.match(/\[CRABSHELL RULES\]/g) || []).length === 1, `written file stderr: ${written.stderr}`);
  });

  // (i) D209_T001 F1: user heading starting with "## CRITICAL RULES" is preserved.
  test('(i) user "## CRITICAL RULES FOR DEPLOYMENT" section survives sync', () => {
    const project = makeProject('f1-user-heading', '# My Project\n\n## CRITICAL RULES FOR DEPLOYMENT\n- Never deploy on Friday\n- Always run migrations first\n');
    writeFile(project, 'sync-i');
    const after = read(project);
    assert(after.includes('## CRITICAL RULES FOR DEPLOYMENT'), 'user heading was removed');
    assert(after.includes('- Never deploy on Friday'), 'user bullet 1 was removed');
    assert(after.includes('- Always run migrations first'), 'user bullet 2 was removed');
  });

  // (j) D209_T001 F1: end marker quoted above the block does not multiply over 3 syncs.
  test('(j) quoted end marker above the managed block stays idempotent across 3 syncs', () => {
    const initial = `Note: end marker is ${MARKER_END}\n\n${OLD_BLOCK}${PROJECT_TAIL}`;
    const project = makeProject('f1-quoted-end', initial);
    sessionStart(project, 'sync-j');
    const after1 = read(project);
    sessionStart(project, 'sync-j');
    const after2 = read(project);
    sessionStart(project, 'sync-j');
    const after3 = read(project);
    assert(after1 === after2 && after2 === after3, `multiplied across syncs: ${after1.length}, ${after2.length}, ${after3.length}`);
    assert(after1.includes('Note: end marker is'), 'note above block lost');
    assert(after1.includes('project rule written by the user'), 'user tail lost');
  });

  // (k) D209_T001 F1: wrong marker order (end before start, no end after start) prepends and keeps text across 3 syncs.
  test('(k) wrong marker order treats file as unmarked, keeps text, and is idempotent across 3 syncs', () => {
    const initial = `Quote: ${MARKER_END}\n\n${MARKER_START}\nUser custom note below\n`;
    const project = makeProject('f1-wrong-order', initial);
    sessionStart(project, 'sync-k');
    const after1 = read(project);
    sessionStart(project, 'sync-k');
    const after2 = read(project);
    sessionStart(project, 'sync-k');
    const after3 = read(project);
    assert(after1 === after2 && after2 === after3, `wrong-order sync not idempotent: ${after1.length}, ${after2.length}, ${after3.length}`);
    assert(after1.includes('User custom note below'), 'user text below wrong-order heading lost');
  });

  // Claude Code reads AGENTS.md only while the project has no CLAUDE.md, so making one would hide
  // the user's AGENTS.md (https://code.claude.com/docs/en/memory).
  test('D232 SessionStart updates the rules an AGENTS-only project holds there; beside a CLAUDE.md only that one', () => {
    const project = makeProject('agents-only', null);
    const agents = path.join(project, 'AGENTS.md');
    fs.writeFileSync(agents, OLD_BLOCK + PROJECT_TAIL);
    sessionStart(project, 'agents-only');
    assertSynced(fs.readFileSync(agents, 'utf8'), PROJECT_TAIL);
    assert(!fs.existsSync(path.join(project, 'CLAUDE.md')), 'AGENTS.md was shadowed');
    fs.writeFileSync(path.join(project, 'CLAUDE.md'), OLD_BLOCK + PROJECT_TAIL);
    fs.writeFileSync(agents, 'separate instructions\n');
    sessionStart(project, 'agents-only-2');
    assertSynced(read(project), PROJECT_TAIL);
    assert(fs.readFileSync(agents, 'utf8') === 'separate instructions\n', 'both files were changed');
  });
  test('D232 a file Claude writes in an AGENTS-only project puts missing rules in AGENTS.md and makes no CLAUDE.md that hides it', () => {
    for (const [name, before] of [['without-rules', PROJECT_TAIL.trim() + '\n'], ['with-rules', `${RULES.trim()}\n\n${MARKER_END}${PROJECT_TAIL}`]]) {
      const project = makeProject(`agents-only-${name}`, null);
      const agents = path.join(project, 'AGENTS.md');
      fs.writeFileSync(agents, before);
      writeFile(project, 'agents-only-write');
      assert(!fs.existsSync(path.join(project, 'CLAUDE.md')), `${name}: AGENTS.md was shadowed`);
      assertSynced(fs.readFileSync(agents, 'utf8'), PROJECT_TAIL);
    }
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
  test('(m) Claude: an edited older conversion in AGENTS.md gets one current block on top at SessionStart, then nothing changes', () => {
    const { OLDER_COPY_NOTE } = require('./core/claude-md-rules');
    const old = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8')
      .replace('### WORKING RULES', '- my own rule\n\n### WORKING RULES');
    const project = makeProject('edited-older-copy', null);
    const agents = path.join(project, 'AGENTS.md');
    fs.writeFileSync(agents, old);
    const states = [() => sessionStart(project, 'sync-m'), () => prompt(project, 'sync-m', '진행해'), () => sessionStart(project, 'sync-m2')]
      .map(step => { step(); return fs.readFileSync(agents, 'utf8'); });
    const expected = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}\n\n${old}`;
    assert(states.every(state => state === expected), 'the block on top is not written exactly once');
    assert(!fs.existsSync(path.join(project, 'CLAUDE.md')), 'CLAUDE.md was created');
  });
  test('(m) the older-copy note is one line, starts no heading, and also closes a converted block that is a shipped text', () => {
    const { CONVERTED_HEADING, OLDER_COPY_NOTE, findManagedBlocks } = require('./core/claude-md-rules');
    assert(!/^#|\n/.test(OLDER_COPY_NOTE), OLDER_COPY_NOTE);
    const old = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8');
    for (const note of [OLDER_COPY_NOTE, `Where the older copy of these rules under "${CONVERTED_HEADING}" elsewhere in this file differs, this block applies.`]) {
      const text = `${old}\n${note}\n\n${MARKER_END}\nmine\n`;
      const blocks = findManagedBlocks(text);
      assert(blocks.length === 1 && text.slice(blocks[0].nextIdx) === '\nmine\n', JSON.stringify(blocks));
    }
  });
  // D238: the end marker was deleted, so where Crabshell's text ends is known only for a shipped text.
  const { CONVERTED_HEADING, OLDER_COPY_NOTE } = require('./core/claude-md-rules');
  const shippedRules = fs.readFileSync(path.join(__dirname, 'fixtures', 'converted-agents', 'v21.226.0.md'), 'utf8').replace(CONVERTED_HEADING, () => LEGACY_MARKER_START);
  const shippedBlock = shippedRules.slice(shippedRules.indexOf(LEGACY_MARKER_START)).trimEnd();
  const USER_TEXT = '\n\n- 배포는 금요일에 하지 않는다\n\n### 내 메모\n- keep me\n\n## Mine\n- and me\n';
  const twoStarts = (name, claudeMd) => {
    const project = makeProject(name, claudeMd);
    return ['first', 'second'].map(session => { sessionStart(project, `sync-n-${session}`); return read(project); });
  };
  test('(n) unedited old rules without their end marker are replaced and every user line under them stays', () => {
    const [first, second] = twoStarts('no-marker-shipped', shippedBlock + USER_TEXT);
    assert(first === `${RULES.trim()}\n\n${MARKER_END}${USER_TEXT}`, first.slice(-400));
    assert(second === first, 'the second start changed the file');
  });
  test('(n) edited old rules without an end marker, and the first rules section, stay byte for byte under the current block', () => {
    const top = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}\n\n`;
    for (const [index, old] of [shippedBlock.replace('\n', '\n- my own rule\n') + USER_TEXT, `## Memory Keeper Plugin Rules\n\n- mine${USER_TEXT}`, `${MARKER_START}\n- mine\n\n## Mine\n- text\n\n${MARKER_END}\n- tail\n`].entries()) {
      const [first, second] = twoStarts(`no-marker-edited-${index}`, old);
      assert(first === top + old, first.slice(-600));
      assert(second === first, 'the second start changed the file');
    }
  });
  test('(o) rules text quoted in a code block, and a line under an oldest heading, stay byte for byte (D238)', () => {
    const example = `\n\n## How the markers work\n\n\`\`\`markdown\n${MARKER_START}\nexample\n${MARKER_END}\n\`\`\`\n\n- tail\n`;
    const oldest = `\n\n- rule 1\n\n## Memory Keeper Plugin Rules\n\n- my line\n\n${MARKER_END}\n\n- rule 2\n`;
    const stale = `${MARKER_START}\n\nold rules\n\n${MARKER_END}`;
    const [withExample, again] = twoStarts('fenced-example', stale + example);
    assert(withExample === `${RULES.trim()}\n\n${MARKER_END}${example}` && again === withExample, withExample.slice(-400));
    const [withOldest, same] = twoStarts('oldest-marker', stale + oldest);
    assert(withOldest === `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}${oldest}` && same === withOldest, withOldest.slice(-400));
    const { hasRulesSection } = require('./core/claude-md-rules');
    assert(!hasRulesSection(example) && hasRulesSection('```\n' + stale), 'only a closed code block is an example');
  });
  test('(o) an end marker quoted in a code block ends no section, and a user line in a second rules section stays (D238)', () => {
    const quoted = `${MARKER_START}\n- edited rule\n\n- my line\n\n### How it works\n\n\`\`\`\n${MARKER_END}\n\`\`\`\n\n- tail\n`;
    const second = `\n\n- rule 1\n\n${MARKER_START}\n\n- my line\n\n${MARKER_END}\n\n- rule 2\n`;
    const top = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}`;
    for (const [name, before, after] of [['quoted-marker', quoted, `${top}\n\n${quoted}`], ['second-section', `${MARKER_START}\nold rules\n\n${MARKER_END}${second}`, `${top}${second}`]]) {
      const project = makeProject(name, before);
      const [first, again] = [1, 2].map(start => { sessionStart(project, `sync-o-${start}`); return read(project); });
      assert(first === after && again === first, `${name}: ${first.slice(-500)}`);
    }
  });
  test('(o) whatever stands around the rules, no user line is lost and a second update changes nothing (D238)', () => {
    const { syncRulesToClaudeMd, hasRulesSection } = require('./core/claude-md-rules');
    const { hasCurrentRulesBlock } = require('./core/rules-text');
    const pieces = [
      n => `- U${n} my line`,
      n => `${MARKER_START}\n\nold rules\n\n\`\`\`bash\n# a comment\n\`\`\`\n\n${MARKER_END}\n\n- U${n} under the marker`,
      n => `${CONVERTED_HEADING}\n\n- U${n} in a section without an end marker`,
      n => `~~~markdown\n${MARKER_START}\n- U${n} quoted\n${MARKER_END}\n~~~`,
      n => `\`\`\`\n- U${n} under a code block that is never closed`,
      () => shippedBlock,
    ];
    const project = makeProject('combinations', '');
    const update = () => {
      const { error } = syncRulesToClaudeMd(project, { rules: RULES, pluginRoot: repoRoot });
      assert(!error, error);
      return read(project);
    };
    let count = 0;
    for (const a of pieces) for (const b of pieces) for (const c of pieces) {
      const crlf = count % 4 > 1;
      const text = `${count++ % 2 ? '\u{FEFF}' : ''}${[a, b, c].map((piece, index) => piece(index + 1)).join('\n\n')}\n`;
      const before = crlf ? text.replace(/\n/g, '\r\n') : text;
      fs.writeFileSync(path.join(project, 'CLAUDE.md'), before);
      const first = update();
      const userLines = text => text.replace('\u{FEFF}', '').split('\n').filter(line => /\bU\d /.test(line));
      const lost = userLines(before).filter(line => !userLines(first).includes(line));
      assert(!lost.length && hasCurrentRulesBlock(project, 'CLAUDE.md'), `lost ${lost.join(' | ')} from ${JSON.stringify(before.slice(0, 600))}`);
      assert(update() === first, `the second update changed ${JSON.stringify(before.slice(0, 600))}`);
      assert(first.startsWith('\u{FEFF}') === before.startsWith('\u{FEFF}') && /\r/.test(first) === crlf && !(crlf && /[^\r]\n/.test(first)), `other bytes in ${JSON.stringify(before.slice(0, 600))}`);
    }
    assert(count === 216 && hasRulesSection(pieces[1](1)), 'the combinations did not run');
  });
  test('(p) an update keeps the line ending and the byte order mark, leaves a current file alone, and never writes a file that is not UTF-8 (D238)', () => {
    const { syncRulesToClaudeMd } = require('./core/claude-md-rules');
    const { hasCurrentRulesBlock } = require('./core/rules-text');
    const project = makeProject('line-endings', '');
    const file = path.join(project, 'CLAUDE.md');
    const sync = () => syncRulesToClaudeMd(project, { rules: RULES, pluginRoot: repoRoot });
    const current = `${RULES.trim()}\n\n${MARKER_END}`;
    for (const bom of ['', '\u{FEFF}']) for (const eol of ['\n', '\r\n']) {
      const form = text => bom + text.replace(/\n/g, eol);
      for (const [before, after] of [[OLD_BLOCK + USER_TEXT, current + USER_TEXT], [shippedBlock + USER_TEXT, current + USER_TEXT], ['# Mine\n- keep\n', `${current}\n\n# Mine\n- keep\n`]]) {
        fs.writeFileSync(file, form(before));
        sync();
        assert(read(project) === form(after), JSON.stringify([bom, eol, before.slice(0, 60)]));
        assert(hasCurrentRulesBlock(project, 'CLAUDE.md') && !sync().written, `a current file was written: ${JSON.stringify([bom, eol])}`);
      }
    }
    const codePage949 = Buffer.concat([Buffer.from('# '), Buffer.from([0xb3, 0xbb, 0x20, 0xb1, 0xd4, 0xc4, 0xa2]), Buffer.from('\n')]);
    fs.writeFileSync(file, codePage949);
    const { error } = sync();
    assert(/not UTF-8/.test(error) && fs.readFileSync(file).equals(codePage949), String(error));
  });
  test('(p) the current block goes above an edited older copy, and a user section or line before a later end marker stays (D238)', () => {
    const top = `${RULES.trim()}\n\n${OLDER_COPY_NOTE}\n\n${MARKER_END}`;
    const edited = `${MARKER_START}\n- edited rule\n\n## Mine\n- my line\n\n`;
    const cases = [
      ...[shippedBlock, shippedBlock.replace(LEGACY_MARKER_START, () => CONVERTED_HEADING)].map(copy => [`${edited}${copy}\n\n- tail\n`, `${top}\n\n${edited}\n\n- tail\n`]),
      ...['  ## Mine', '##\tMine', 'Mine\n---', 'Mine\n==='].map(heading => {
        const text = `${MARKER_START}\n- edited rule\n\n${heading}\n- my line\n\n${MARKER_END} is the marker.\n`;
        return [text, `${top}\n\n${text}`];
      }),
      [`${shippedBlock}\n- my line\n\n${MARKER_END}\n\n- tail\n`, `${RULES.trim()}\n\n${MARKER_END}\n- my line\n\n\n\n- tail\n`],
    ];
    for (const [index, [before, after]] of cases.entries()) {
      const [first, second] = twoStarts(`above-older-${index}`, before);
      assert(first === after, `case ${index}: ${first.slice(-300)}`);
      assert(second === first, `case ${index}: the second start changed the file`);
    }
  });
  test('(o) rules added to a session say that they apply over the older copy it loaded; a plugin checkout keeps its own (D238)', () => {
    const { sessionStartRulesNotice } = require('./core/rules-text');
    const notice = (name, options) => {
      const project = makeProject(name, null, options);
      if (name !== 'notice-none') fs.writeFileSync(path.join(project, 'AGENTS.md'), `${MARKER_START}\n- newer or older rule\n`);
      return sessionStartRulesNotice(project, 'codex');
    };
    assert(notice('notice-none') === RULES.trim(), 'no older copy, no note');
    assert(/^These are the current Crabshell rules\. Where an older copy/.test(notice('notice-older')) && notice('notice-older').endsWith(RULES.trim()), 'the note is missing');
    assert(notice('notice-checkout', { pluginName: 'crabshell' }) === '', 'an installed copy added its rules to the plugin checkout');
    const checkout = makeProject('checkout-rules', `${MARKER_START}\n\nnewer rules\n\n${MARKER_END}\n\n- mine\n`, { pluginName: 'crabshell' });
    assert(sessionStartRulesNotice(checkout, 'codex') === `${MARKER_START}\n\nnewer rules`, 'a checkout without AGENTS.md did not get its own newer rules');
  });
  test('(q) rules under the legacy heading become the current block in place, once, and every user character stays (D244)', () => {
    const above = '# My project\n- note above\n\n';
    const below = '\n\n- project rule written by the user\n\n## CRITICAL RULES FOR DEPLOYMENT\n- never on Friday\n';
    const current = `${RULES.trim()}\n\n${MARKER_END}`;
    const cases = [
      ['shipped', `${shippedBlock}\n\n${MARKER_END}`, current],
      ['other-words', OLD_BLOCK, current],
      // A host whose plugin is still older does not know the new heading and adds its own block on top.
      ['older-host-added-its-block', `${shippedBlock}\n\n${MARKER_END}\n\n${current}`, `${current}\n\n`],
    ];
    for (const [name, before, after] of cases) {
      assert(before.startsWith(LEGACY_MARKER_START), `${name}: not a legacy file`);
      const [first, second] = twoStarts(`legacy-${name}`, above + before + below);
      assert(first === above + after + below, `${name}: ${first.slice(0, 200)} ... ${first.slice(-300)}`);
      assert(first.split(MARKER_START).length === 2 && !first.includes(LEGACY_MARKER_START) && first.split(MARKER_END).length === 2, `${name}: not exactly one block`);
      assert(second === first, `${name}: the second start changed the file`);
    }
  });
  test('(q) both start headings convert to the same AGENTS.md, and a shipped text without its end marker is found under both (D244)', () => {
    const { convert } = require('./claude-to-agents');
    const { conversionHash, convertRules, findManagedBlocks } = require('./core/claude-md-rules');
    const legacyRules = RULES.trim().replace(MARKER_START, () => LEGACY_MARKER_START);
    const [current, legacy] = [RULES.trim(), legacyRules].map(text => convert(`${text}\n\n${MARKER_END}\n\n- use pnpm\n`));
    assert(current === legacy && current.split(CONVERTED_HEADING).length === 2 && current.endsWith('- use pnpm\n'), 'the conversions differ');
    assert(![MARKER_START, LEGACY_MARKER_START].some(heading => current.includes(heading)), 'an unconverted heading is left');
    const lines = convertRules(RULES.trim()).split('\n').map(line => line.trimEnd()).filter(Boolean);
    assert(require('./core/shipped-conversions.json').some(([count, hash]) => count === lines.length && hash === conversionHash(lines)),
      `the current RULES are not in shipped-conversions.json: [${lines.length},"${conversionHash(lines)}"]`);
    for (const rules of [RULES.trim(), legacyRules, shippedBlock]) {
      const text = `${rules}\n\n- my line\n`;
      const blocks = findManagedBlocks(text);
      assert(blocks.length === 1 && text.slice(blocks[0].nextIdx) === '\n\n- my line\n', `${rules.slice(0, 60)}: ${JSON.stringify(blocks)}`);
    }
  });
  // The start heading quoted in a closed example, or opening a longer line of the user's, is not the block.
  const FENCE_ABOVE = `# Mine\n\n~~~markdown\n${MARKER_START}\n- Claude reads CLAUDE.md here\n~~~`;
  const APPENDIX_ABOVE = `${MARKER_START} - local appendix\n- Claude keeps this note in CLAUDE.md`;
  const PREFIXES = { 'closed example': FENCE_ABOVE, 'longer heading': APPENDIX_ABOVE };
  for (const [name, prefix] of Object.entries(PREFIXES)) for (const [kind, rules] of [['legacy', shippedBlock], ['current', RULES.trim()]]) {
    test(`(r) converting a ${kind} block under a ${name} leaves that text as it is, converts the block, and a later sync updates it in place (D244)`, () => {
      const { convert } = require('./claude-to-agents');
      const { findManagedBlock, syncRulesToClaudeMd } = require('./core/claude-md-rules');
      const source = text => `${prefix}\n\n${text}\n\n${MARKER_END}\n\n- use pnpm\n`;
      const output = convert(source(rules));
      assert(rules.startsWith(kind === 'legacy' ? LEGACY_MARKER_START : MARKER_START), 'not the block this case is about');
      assert(output.includes(`\n\n${prefix}\n\n${CONVERTED_HEADING}\n`), output.slice(0, 700));
      assert(findManagedBlock(output).converted === true && !output.includes(LEGACY_MARKER_START) && output.endsWith('- use pnpm\n'), 'the real block was not converted');
      const project = makeProject(`converted-under-${name.replace(' ', '-')}-${kind}`, null);
      const agents = path.join(project, 'AGENTS.md');
      fs.writeFileSync(agents, output.replace('### VERIFICATION', '### STALE SECTION'));
      const result = syncRulesToClaudeMd(project, { rules: RULES, fileName: 'AGENTS.md', pluginRoot: repoRoot, updateOnly: true });
      assert(result.written && !result.error, JSON.stringify(result));
      assert(fs.readFileSync(agents, 'utf8') === convert(source(RULES.trim())), 'the sync did not update the block in place');
    });
  }
  test('(r) convertRules converts only a start heading that stands alone outside a closed example, and keeps BOM and CRLF (D244)', () => {
    const { convertRules } = require('./core/claude-md-rules');
    assert(convertRules(`${MARKER_START} - local appendix\n`) === `${MARKER_START} - local appendix\n`, 'a longer heading was converted');
    const example = `~~~markdown\n${MARKER_START}\n~~~\n\n`;
    assert(convertRules(`${example}${LEGACY_MARKER_START}\n- a\n`) === `${example}${CONVERTED_HEADING}\n- a\n`, 'the example was converted instead of the heading');
    for (const heading of [MARKER_START, LEGACY_MARKER_START]) {
      assert(convertRules(`\u{FEFF}${heading}\r\n- a\r\n`) === `\u{FEFF}${CONVERTED_HEADING}\r\n- a\r\n`, `${heading}: BOM or CRLF changed`);
    }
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
