'use strict';
// D215_T001: the special-case detector, the diff and patch parsers it reads, and the CLI.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { findSpecialCases, writeChanges, isTestFile } = require('./core/special-case');
const { fileWrites } = require('./core/tool-shape');
const { diffLines, addedLines } = require('./home-path-notice');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ' -> ' + JSON.stringify(detail)}`);
}
const lines = texts => texts.map((text, index) => ({ text, line: index + 1 }));
const diff = (file, removed, added) => findSpecialCases({ file, removed: lines(removed), added: lines(added) }, { mode: 'diff' });
const kinds = hits => hits.map(hit => hit.kind + ':' + hit.literal);

// AC1: the four D214 patches, as their commits changed them.
check('P1 experiment-run bypass ternary', kinds(diff('scripts/core/experiment-run.js',
  ["  const env = sessionEnv(options.baseEnv, { guardsOff: arm.guardsOff, keepEnv: options.keepEnv });"],
  ["  const alsoOff = options.guard === 'work-gate' ? [] : ['work-gate'];",
    "  const env = sessionEnv(options.baseEnv, { guardsOff: [...new Set([...arm.guardsOff, ...alsoOff])], keepEnv: options.keepEnv });"]))
  .includes('bypass-ternary:work-gate'));
check('P2 plan-entry appended literal', kinds(diff('scripts/core/plan-entry.js',
  ["    if (key && !DOCUMENT_SKILLS.has(key) && !names.includes(key)) names.push(key);"],
  ["    if (key && key !== 'none' && !DOCUMENT_SKILLS.has(key) && !names.includes(key)) names.push(key);"]))
  .join() === 'appended-literal:none');
check('P3 single-source except list item', kinds(diff('scripts/_test-single-source.js',
  ["  const found = hits(line => /x/.test(line), { except: ['constants.js', 'core/skill-flag.js', 'adapters/claude/post-tool-use.js'] });"],
  ["  const found = hits(line => /x/.test(line), { except: ['constants.js', 'core/skill-flag.js', 'adapters/claude/post-tool-use.js', 'adapters/codex/post-tool-use.js'] });"]))
  .join() === 'list-item:adapters/codex/post-tool-use.js');
check('P4 codex CREATED_DOC path alternation', kinds(diff('scripts/adapters/codex/post-tool-use.js', [],
  ["const CREATED_DOC = /(\\.crabshell[\\\\/]+(?:ticket|hotfix)[\\\\/]+[^\\s\"'\\\\]+\\.md)/;"]))
  .join() === 'path-alternation:ticket|hotfix');

// AC2: ordinary code is not flagged.
const rsn = fs.readFileSync(path.join(__dirname, 'rule-source-notice.js'), 'utf8').split(/\r?\n/);
const agyPost = fs.readFileSync(path.join(__dirname, 'adapters/agy/post-tool-use.js'), 'utf8').split(/\r?\n/);
const at = (all, phrase) => all.find(line => line.includes(phrase));
check('N1 rule-source-notice structuredPatch type check (new line)', diff('scripts/rule-source-notice.js', [], [at(rsn, "response.type !== 'create'")]).length === 0);
check('N2 rule-source-notice edit kind check (new line)', diff('scripts/rule-source-notice.js', [], [at(rsn, "write.kind === 'edit'")]).length === 0);
check('N3 agy detectReadSkill tool names (new line)', diff('scripts/adapters/agy/post-tool-use.js', [], [at(agyPost, "name !== 'read_file'")]).length === 0);
check('N4 item added to a declared constant list', diff('a.js', ["const SKIP_DIRS = new Set(['.git', 'node_modules']);"], ["const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist']);"]).length === 0);
check('N5 status regex without a path', diff('scripts/core/plan-entry.js', [], ["const TEMPLATE_MARKER = /^\\((?:pending|placeholder)\\b/i;"]).length === 0);
check('N6 new file is not read in diff mode', findSpecialCases({ file: 'a.js', newFile: true, added: lines(["const x = mode === 'one' ? ['one'] : [];"]) }).length === 0);
check('N7 typeof, length and plain literals', diff('a.js', ["if (ok) run();"], ["if (ok && typeof x !== 'string') run();", "if (ok && list.length !== 0) run();"]).length === 0);
check('N8 non-code file', diff('notes.md', ["if (ok) run();"], ["if (ok && name !== 'x') run();"]).length === 0);
check('N9 moved line is not new', diff('a.js', ["const y = k === 'a' ? 'a' : 'b';"], ["const y = k === 'a' ? 'a' : 'b';"]).length === 0);
check('N10 static mode skips appended-literal', findSpecialCases({ file: 'a.js', added: lines(["if (key && key !== 'none') go();"]) }, { mode: 'static' }).length === 0);
check('N11 whole rule-source-notice.js and agy post-tool-use.js, static', findSpecialCases({ file: 'r.js', added: lines(rsn) }, { mode: 'static' }).length === 0
  && findSpecialCases({ file: 'p.js', added: lines(agyPost) }, { mode: 'static' }).length === 0,
  [...findSpecialCases({ file: 'r.js', added: lines(rsn) }, { mode: 'static' }), ...findSpecialCases({ file: 'p.js', added: lines(agyPost) }, { mode: 'static' })]);
check('N12 test paths skipped when asked', isTestFile('scripts/_test-x.js') && isTestFile('src/a.test.ts') && isTestFile('tests/x.py') && !isTestFile('src/latest.js')
  && findSpecialCases({ file: 'scripts/_test-x.js', removed: lines(['if (a) b();']), added: lines(["if (a && c !== 'z') b();"]) }, { skipTests: true }).length === 0);
check('N13 list built by a comprehension or call', diff('a.py', [], ['    skipped = [d for d in clothes.get("decisions", []) if d]', '    ignored = {part.decode("utf-8") for part in out}']).length === 0);
check('N14 a name that only contains an exception word', diff('a.py', ['x = {"offers": []}'], ['x = {"offers": ["a", "b"]}']).length === 0);
check('N15 regex literal start is not a path', diff('a.js', [], ["  [/^(?:pwsh|powershell)$/, /^-(?:c|command)$/i],"]).length === 0);
check('N16 the literal in a later field of the line is not a branch', diff('a.js', [], ["    job={id:job?.status==='preparing'?job.id:crypto.randomUUID(),status:'preparing'};"]).length === 0);
check('E2 camelCase exception list', kinds(diff('a.js', ["run({ skipNames: ['a'] });"], ["run({ skipNames: ['a', 'b'] });"])).join() === 'list-item:b');
check('E1 appended at the front, python and/or', kinds(diff('a.py', ["if ready:"], ["if name != 'legacy' and ready:"])).join() === 'appended-literal:legacy');

// AC3: parsers.
const patch = ['*** Begin Patch', '*** Update File: src/a.js', '@@', "-if (a) go();", "+if (a && b !== 'x') go();", ' keep();', '*** Add File: src/b.js', '+const b = 1;', '*** End Patch'].join('\n');
const writes = fileWrites({ tool_name: 'apply_patch', tool_input: { command: patch } });
check('A1 Update File carries + and - lines', writes[0].added.join() === "if (a && b !== 'x') go();" && writes[0].removed.join() === 'if (a) go();' && writes[1].content === 'const b = 1;', writes);
check('A2 patch write reaches the detector', kinds(findSpecialCases({ file: 'src/a.js', ...writeChanges(writes[0], {}, false) })).join() === 'appended-literal:x');
check('A3 Add File is a new file', writeChanges(writes[1], {}, false).newFile === true);
const gitDiff = ['diff --git a/x.js b/x.js', '--- a/x.js', '+++ b/x.js', '@@ -3,1 +3,2 @@', '-if (a) go();', "+if (a && b !== 'x') go();", '+next();',
  'diff --git a/n.js b/n.js', 'new file mode 100644', '--- /dev/null', '+++ b/n.js', '@@ -0,0 +1 @@', '+const n = 1;'].join('\n');
const dl = diffLines(gitDiff);
check('A4 diffLines signs, old and new numbers, newFile', JSON.stringify(dl.map(item => [item.file, item.sign, item.line, item.newFile]))
  === JSON.stringify([['x.js', '-', 3, false], ['x.js', '+', 3, false], ['x.js', '+', 4, false], ['n.js', '+', 1, true]]), dl);
check('A5 addedLines unchanged shape', JSON.stringify(addedLines(gitDiff)[0]) === JSON.stringify({ file: 'x.js', line: 3, text: "if (a && b !== 'x') go();" }));
const sp = writeChanges({ kind: 'edit', oldString: 'if (a) go();', newString: "if (a && b !== 'x') go();" },
  { tool_response: { structuredPatch: [{ oldStart: 7, newStart: 7, lines: ['-if (a) go();', "+if (a && b !== 'x') go();"] }] } }, true);
check('A6 structuredPatch gives line numbers', findSpecialCases({ file: 'a.js', ...sp })[0].line === 7);
const ed = writeChanges({ kind: 'edit', oldString: 'if (a) go();', newString: "if (a && b !== 'x') go();" }, {}, false);
check('A7 plain edit compares old and new, no line', findSpecialCases({ file: 'a.js', ...ed })[0].line === null);

// AC4: CLI in a scratch repository.
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'special-cases-'));
try {
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'user.name', 'test']);
  fs.writeFileSync(path.join(repo, 'a.js'), 'function f(a, b) {\n  if (a) go();\n}\n');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'base']);
  const cli = args => execFileSync(process.execPath, [path.join(__dirname, 'special-cases.js'), ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: repo } }).trim();
  check('C1 --diff with no change', cli(['--diff']) === 'No special-case candidates.');
  fs.writeFileSync(path.join(repo, 'a.js'), "function f(a, b) {\n  if (a && b !== 'legacy') go();\n}\n");
  check('C2 --diff names file:line kind literal', cli(['--diff']) === "a.js:2  appended-literal  'legacy'", cli(['--diff']));
  fs.writeFileSync(path.join(repo, 'b.js'), "const mode = kind === 'beta' ? 'beta' : 'main';\n");
  check('C3 --all reads every code file', cli(['--all']) === "b.js:1  bypass-ternary  'beta'", cli(['--all']));
  check('C4 --json', JSON.parse(cli(['--all', '--json']))[0].kind === 'bypass-ternary');
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}

console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
