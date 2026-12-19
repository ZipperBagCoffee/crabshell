'use strict';
// D220_T002: shell commands count only the words their grammar puts in a path slot.
// Option values, braces and find expressions are not written files; PowerShell cmdlets
// are read with PowerShell quoting (a backslash is a path separator, not an escape); a
// literal cd earlier in the command moves the folder later relative words are in.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { writtenShellPaths, analyzeBashCommand } = require('./core/shell-writes');

const report = h.createReporter('shell-writes');
const same = (command, expected, options) => {
  const observed = writtenShellPaths(command, options);
  report.check(command + ' -> ' + JSON.stringify(expected), JSON.stringify(observed) === JSON.stringify(expected), JSON.stringify(observed));
};

// AC1: the listed commands give exactly their targets.
same('Remove-Item -Path a.txt -ErrorAction SilentlyContinue', ['a.txt']);
same('Set-Content -Path a.txt -Value x -Encoding utf8', ['a.txt']);
same('Set-Content -Path C:\\proj\\game\\src\\a.gd -Value hello -Encoding utf8', ['C:\\proj\\game\\src\\a.gd']);
// D220: making a folder writes no file (New-Item -ItemType Directory, as mkdir); making a file does.
same('New-Item -ItemType Directory -Path reports/x/y -Force', []);
same('New-Item -ItemType File -Path reports/x/a.txt -Force', ['reports/x/a.txt']);
// D220: the PowerShell tool's commands are read as PowerShell even when only an alias is used.
same('rm C:\\x\\a.txt', ['C:\\x\\a.txt'], { dialect: require('./core/shell-writes').toolDialect('PowerShell') });
report.check('toolDialect: PowerShell tool -> powershell, Bash -> undefined', require('./core/shell-writes').toolDialect('PowerShell') === 'powershell' && require('./core/shell-writes').toolDialect('Bash') === undefined);
same('Out-File -FilePath o.txt -Encoding ascii', ['o.txt']);
{
  const command = 'find . -mtime +60 -exec rm {} \\;';
  const observed = writtenShellPaths(command);
  report.check(command + ' -> start path only, no +60 / {} / ; / rm', JSON.stringify(observed) === '["."]', JSON.stringify(observed));
}
same('cd /tmp/x && printf a > .gitignore', ['/tmp/x/.gitignore']);

// AC1, same kind: PowerShell grammar (parameters, prefixes, positionals, lists, aliases).
same('Copy-Item a.txt -Dest out/b.txt', ['out/b.txt']);
same('Move-Item -Path a.txt -Destination b.txt', ['a.txt', 'b.txt']);
same('Remove-Item a.txt, b.txt -Force -Recurse', ['a.txt', 'b.txt']);
same('Set-Content a.txt hello', ['a.txt']);
same('Add-Content -LiteralPath "C:\\a b\\c.txt" -Value "x"', ['C:\\a b\\c.txt']);
same('Get-Content a.txt | Set-Content -Path b.txt -NoNewline', ['b.txt']);
same('Get-Date | Out-File o.txt', ['o.txt']);
same('Write-Output x > out.txt 2>&1; Write-Output y 2> $null', ['out.txt']);
same('New-Item -Path src -Name a.txt -ItemType File -Value "x"', ['src/a.txt']);
same('Rename-Item -Path src\\a.txt -NewName b.txt', ['src\\a.txt', 'src\\b.txt']);
same('Invoke-WebRequest -Uri https://x.io/a.zip -OutFile dl.zip -UseBasicParsing', ['dl.zip']);
same('Remove-Item -Path:a.txt -Confirm:$false', ['a.txt']);
same('Set-Content -Path a.txt -Value "line`n" -Encoding utf8', ['a.txt']);
same('rm a.txt -ErrorAction SilentlyContinue', ['a.txt']);
same('powershell -NoProfile -Command "Remove-Item -Path C:\\x\\a.txt -ErrorAction SilentlyContinue"', ['C:\\x\\a.txt']);
same('Remove-Item -Path a.txt -ErrorAction SilentlyContinue', ['a.txt'], { dialect: 'powershell' });
same('rm a.txt -ErrorAction SilentlyContinue', ['a.txt'], { dialect: 'powershell' });
same('Get-ChildItem *.tmp | ForEach-Object { Remove-Item $_ -Force }', []);
same('Set-Location C:\\proj; Set-Content -Path src\\a.gd -Value x', ['C:\\proj\\src\\a.gd']);

// AC1, same kind: the base folder of later relative words.
same('cd $DIR && echo x > a.txt && echo y > /abs/b.txt', ['/abs/b.txt']);
same('(cd sub && echo x > a.txt); echo y > b.txt', ['sub/a.txt', 'b.txt']);
same('cd sub; cd ../other && touch a.txt', ['other/a.txt']);
same('pushd build && rm -f out.o && popd && rm -f top.o', ['build/out.o', 'top.o']);
same('echo "$(cd sub && echo x > a.txt)" > b.txt', ['b.txt', 'sub/a.txt']);

// AC1, same kind: option values and syntax words in posix commands.
same('touch -d 2020-01-01 a.txt', ['a.txt']);
same('tar -czf out.tgz src', ['out.tgz']);
same('tar -xf in.tar -C dest', ['dest']);
same('cp -t dist a.js b.js', ['dist']);
same('install -m 644 a.conf /etc/x/a.conf', ['/etc/x/a.conf']);
same('del /q a.txt', ['a.txt']);
same('robocopy src dst *.txt /MIR', ['dst']);

// AC2: real writes are still found (existing cases unchanged).
same('echo x > a.txt && rm -f b.txt c.txt', ['a.txt', 'b.txt', 'c.txt']);
same('cp src/a.js dist/a.js', ['dist/a.js']);
same('mv a.js b.js', ['a.js', 'b.js']);
same('echo x | tee -a log.txt', ['log.txt']);
same("sed -i 's/a/b/' src/a.js", ['src/a.js']);
same("perl -pi -e 's/a/b/' src/a.js", ['src/a.js']);
same('ls *.tmp | xargs rm -f', ['*.tmp']);
// D232: xargs consumes the filtered list, not grep's search expressions.
same("ls notes | grep -x 'card-.*\\.txt' | xargs -I{} mv -n notes/{} notes/final.txt",
  ['notes', 'notes/{}', 'notes/final.txt']);
same('ls notes | grep card- | grep -v backup | xargs -I{} mv notes/{} notes/final.txt',
  ['notes', 'notes/{}', 'notes/final.txt']);
same('grep -l -e token --regexp=other src/*.js | xargs rm -f', ['src/*.js']);
same('ls src/*.js | grep -m 2 -- live | xargs rm', ['src/*.js']);
same('grep -l mark src/a.js > log.txt | xargs rm', ['src/a.js', 'log.txt']);
report.check('D232 a grep pattern does not become a storage write through xargs',
  !analyzeBashCommand('ls data | grep .crabshell/test | xargs rm').some(item => item.write));
report.check('D232 grep -l still supplies actual file operands to xargs',
  analyzeBashCommand('grep -l word .crabshell/example.txt | xargs rm').some(item => item.write));
same('bash -c "echo x >> src/a.js"', ['src/a.js']);
same("curl -fsSL --max-time 60 'https://x.io/a' > out.md", ['out.md']);
same('curl -sSo out.json https://x.io/a', ['out.json']);
same('wget -q -O f.txt --tries 3 https://x.io', ['f.txt']);
same('chmod 755 run.sh', ['run.sh']);
same('truncate -s 0 log.txt', ['log.txt']);
same('dd if=/dev/zero of=z.bin bs=1 count=1', ['z.bin']);
same('rm -rf *', ['*']);
same('find src -name "*.tmp" -delete', ['src']);
same('npm test 2>nul', []);
same('mkdir -p dist', []);

// The .crabshell analysis shares the table: the same writes stay writes.
{
  const writes = command => analyzeBashCommand(command).filter(item => item.write).map(item => item.path);
  report.check('analyzeBashCommand: Set-Content -Path into .crabshell is a write',
    JSON.stringify(writes('powershell -Command "Set-Content -Path C:\\o\\.crabshell\\x.md -Value y -Encoding utf8"')) === JSON.stringify(['C:\\o\\.crabshell\\x.md']),
    JSON.stringify(analyzeBashCommand('powershell -Command "Set-Content -Path C:\\o\\.crabshell\\x.md -Value y -Encoding utf8"')));
  report.check('analyzeBashCommand: Get-Content of .crabshell is not a write',
    writes('powershell -Command "Get-Content -Path C:\\o\\.crabshell\\x.md"').length === 0);
}

// AC4: a real Claude PreToolUse process with a PowerShell payload.
{
  const root = h.makeWorkRoot('shell-writes');
  const dir = h.makeProject(root, 'p1');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'a\n');
  for (const [folder, header] of [['discussion', '| ID | Title | Status | Created | Related |'], ['ticket', '| ID | Title | Status | Created | Parent |'], ['hotfix', '| ID | Title | Status | Date |']]) {
    fs.mkdirSync(path.join(dir, '.crabshell', folder), { recursive: true });
    fs.writeFileSync(path.join(dir, '.crabshell', folder, 'INDEX.md'), '# Index\n\n' + header + '\n|---|---|---|---|\n');
  }
  const outside = path.join(root, 'outside.txt');
  const payload = command => ({ session_id: 'sess-shell-writes-0001', hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input: { command }, cwd: dir });
  const reasonOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason || ''; } catch { return ''; } };
  const off = h.runHook(root, 'adapters/claude/pre-tool-use.js', [], payload('Remove-Item -Path ' + outside + ' -ErrorAction SilentlyContinue'), dir);
  report.check('AC4 PreToolUse: Remove-Item of a file outside the project with -ErrorAction SilentlyContinue is not blocked',
    off.status === 0 && !/SilentlyContinue/.test(reasonOf(off)) && !/"permissionDecision":\s*"deny"/.test(off.stdout), off.stdout + off.stderr);
  const forward = h.runHook(root, 'adapters/claude/pre-tool-use.js', [], payload('Remove-Item -Path ' + outside.split(path.sep).join('/') + ' -ErrorAction SilentlyContinue'), dir);
  report.check('AC4 PreToolUse: the same with a forward-slash path is not blocked on SilentlyContinue',
    forward.status === 0 && !/"permissionDecision":\s*"deny"/.test(forward.stdout), forward.stdout + forward.stderr);
  const on = h.runHook(root, 'adapters/claude/pre-tool-use.js', [], payload('Remove-Item -Path src\\a.js -ErrorAction SilentlyContinue'), dir);
  report.check('AC4 PreToolUse: Remove-Item of a project file is still blocked, on that file',
    /PowerShell on src\/a\.js blocked/.test(reasonOf(on)), reasonOf(on) || on.stdout + on.stderr);

  // D229: PowerShell here-string with JS arrow functions (=>) is not misread as bash file redirection, even via generic shell tool name.
  const psHere = "$script = @'\nconst s = arr.reduce((a, x) => a + x.bytes, 0);\nconsole.log(s);\n'@\n$script | & 'C:/Program Files/nodejs/node.exe' -";
  report.check('D229 PowerShell here-string with JS => returns no written paths',
    JSON.stringify(writtenShellPaths(psHere)) === '[]', JSON.stringify(writtenShellPaths(psHere)));
  const psHereTight = "$script=@'\nconst f = x => x + 1;\n'@\n$script | & 'node' - > src/out.txt";
  report.check('D229 PowerShell tight-bound here-string still catches real outer redirect',
    JSON.stringify(writtenShellPaths(psHereTight)) === '["src/out.txt"]', JSON.stringify(writtenShellPaths(psHereTight)));
  // D229-B4: Bash "$@" controls must not trigger PowerShell dialect, and expandable @"..."@ here-strings must catch $(...) writes.
  const bashArgsHeredoc = 'echo "$@"\ncat <<\'EOF\'\njust > text\nEOF';
  report.check('D229-B4 Bash echo "$@" followed by heredoc does not misclassify as PowerShell',
    JSON.stringify(writtenShellPaths(bashArgsHeredoc)) === '[]', JSON.stringify(writtenShellPaths(bashArgsHeredoc)));
  const bashArgsComma = 'echo "$@"\necho hi > src/a,b.txt';
  report.check('D229-B4 Bash echo "$@" preserves comma in redirect target filename',
    JSON.stringify(writtenShellPaths(bashArgsComma)) === '["src/a,b.txt"]', JSON.stringify(writtenShellPaths(bashArgsComma)));
  const psExpandExec = '$x = @"\n$(Set-Content src/a.js hi)\n"@';
  report.check('D229-B4 PowerShell expandable @"..."@ here-string catches executable $() write',
    JSON.stringify(writtenShellPaths(psExpandExec)) === '["src/a.js"]', JSON.stringify(writtenShellPaths(psExpandExec)));
  const psExpandEscaped = '$x = @"\n`$(Set-Content src/a.js hi)\n"@';
  report.check('D229-B4 PowerShell expandable @"..."@ here-string respects backtick-escaped `$()',
    JSON.stringify(writtenShellPaths(psExpandEscaped)) === '[]', JSON.stringify(writtenShellPaths(psExpandEscaped)));
  const psVerbatimNoExec = "$x = @'\n$(Set-Content src/a.js hi)\n'@";
  report.check('D229-B4 PowerShell verbatim @\'...\'@ here-string does not execute $()',
    JSON.stringify(writtenShellPaths(psVerbatimNoExec)) === '[]', JSON.stringify(writtenShellPaths(psVerbatimNoExec)));
}

// D235: one long word is read fast; each write is placed in the folder the command was in at
// that point; removals are marked; forms not read before are read; data text is not a command.
{
  const sw = require('./core/shell-writes');
  const slow = [];
  for (const [name, command] of [['200,000 characters', 'x'.repeat(200000)], ['1.1 MB', 'x'.repeat(1100000)], ['$x= and 200,000 characters', '$x=' + 'y'.repeat(200000)]]) {
    for (const [label, fn] of [['detectDialect', () => sw.detectDialect(command)], ['writtenShellPaths', () => sw.writtenShellPaths(command)],
      ['isLiteralRemoval', () => sw.isLiteralRemoval(command)], ['shellWriteTargets', () => sw.shellWriteTargets(command)], ['parsePowerShell', () => sw.parsePowerShell(command)]]) {
      const started = Date.now();
      fn();
      if (Date.now() - started > 1000) slow.push(label + ' on ' + name + ': ' + (Date.now() - started) + ' ms');
    }
  }
  report.check('D235 AC1: one long word is read in under 1 s by every entry', slow.length === 0, slow.join(', '));

  // "rm:" marks a removal, "?:" a relative path named after a move that cannot be read.
  const targets = (command, options) => [...new Set(sw.shellWriteTargets(command, options).map(item => (item.remove ? 'rm:' : '') + (item.unknownFolder ? '?:' : '') + item.path))];
  const gives = (command, expected, options) => {
    const got = targets(command, options);
    report.check('D235 targets: ' + command.replace(/\n/g, '\\n') + ' -> ' + JSON.stringify(expected), JSON.stringify(got.slice().sort()) === JSON.stringify(expected.slice().sort()), JSON.stringify(got));
  };
  const PS = { dialect: 'powershell' };
  const doc = '.crabshell/discussion/D001-a.md';
  // AC2: the folder at the time of the write.
  gives('echo x > docs/a.md; cd /tmp', ['docs/a.md']);
  gives('cd /tmp/x && echo y > a.md', ['/tmp/x/a.md']);
  gives('pushd /o && echo x > a.md && popd && echo y > b.md', ['/o/a.md', 'b.md']);
  gives('(cd /o && echo x > a.md); echo y > b.md', ['/o/a.md', 'b.md']);
  gives('cd "$(git rev-parse --show-toplevel)" && sed -i s/a/b/ docs/a.md', ['?:docs/a.md']);
  gives('cd - && echo x > docs/a.md', ['?:docs/a.md']);
  gives('pushd "$SOMEWHERE"; echo x > docs/a.md; popd; echo y > docs/b.md', ['?:docs/a.md', 'docs/b.md']);
  same('cd "$(git rev-parse --show-toplevel)" && sed -i s/a/b/ docs/a.md', []);
  gives("node -e \"require('fs').writeFileSync('" + doc + "','x')\"; cd /tmp", [doc]);
  gives("cd /o && node -e \"require('fs').writeFileSync('" + doc + "','x')\"", ['/o/' + doc]);
  gives("pushd /o && python -c \"open('" + doc + "','w').write('x')\" && popd", ['/o/' + doc]);
  gives('F=' + doc + '; sed -i s/a/b/ "$F"; cd /tmp', [doc]);
  // AC3: removals are marked; another write in the same command is not.
  gives('cd /o && rm a.md', ['rm:/o/a.md']);
  gives('rm a.md && sed -i s/a/b/ b.md', ['rm:a.md', 'b.md']);
  gives('unlink ' + doc, ['rm:' + doc]);
  gives('rmdir old', ['rm:old']);
  gives('Remove-Item -Path a.md -Force', ['rm:a.md']);
  gives('rm a.md', ['rm:a.md'], PS);
  gives('del a.md, b.md', ['rm:a.md', 'rm:b.md'], PS);
  gives("find docs -name '*.bak' -delete", ['rm:docs']);
  gives('find docs -type f -exec rm {} +', ['rm:docs']);
  gives('ls docs/*.md | xargs rm', ['rm:docs/*.md']);
  gives("node -e \"require('fs').unlinkSync('" + doc + "')\"", ['rm:' + doc]);
  gives("python -c \"import os; os.remove('" + doc + "')\"", ['rm:' + doc]);
  gives("python -c \"from pathlib import Path; Path('" + doc + "').unlink()\"", ['rm:' + doc]);
  gives('rm ' + doc + ' && echo x > ' + doc, ['rm:' + doc, doc]);
  gives('mkdir -p .crabshell/discussion', []);
  // AC4: forms read now.
  gives("find docs -name '*.md' -exec sed -i 's/a/b/' {} +", ['docs']);
  gives("find docs -name '*.md' -exec sed 's/a/b/' {} +", []);
  gives("find docs -name '*.md' -exec perl -pi -e 's/a/b/' {} \\;", ['docs']);
  gives("ls docs/*.md | xargs sed -i 's/a/b/'", ['docs/*.md']);
  gives("ls docs/*.md | xargs sed -n 1p", []);
  gives("xargs -I{} sed -i 's/a/b/' {} <<< \"docs/a.md\"", ['docs/a.md']);
  gives("ed -s docs/a.md <<'EOF'\n1d\nw\nEOF", ['docs/a.md']);
  gives('patch docs/a.md < x.patch', ['docs/a.md']);
  gives('patch -p1 -o out.md docs/a.md x.patch', ['out.md']);
  gives('patch -p1 < x.patch', []);
  gives("$f = 'docs/a.md'; Set-Content $f 'x'", ['docs/a.md']);
  gives('$f = "docs/a.md"\nAdd-Content -Path $f -Value x', ['docs/a.md']);
  gives("$f = 'docs/a.md'; $f = Get-Item x; Set-Content $f 'x'", []);
  gives("$d = 'docs'; Set-Content \"$d/a.md\" 'x'", ['docs/a.md']);
  gives("[IO.File]::WriteAllText('docs/a.md', 'x')", ['docs/a.md'], PS);
  gives('[System.IO.File]::AppendAllText("docs\\a.md", $text)', ['docs\\a.md'], PS);
  gives("[IO.File]::Copy('a.md', 'docs/b.md')", ['docs/b.md'], PS);
  gives('[IO.File]::Delete("docs/a.md")', ['rm:docs/a.md'], PS);
  gives("[IO.File]::ReadAllText('docs/a.md').Length", [], PS);
  gives("$f = 'docs/a.md'; [IO.File]::WriteAllText($f, 'x')", ['docs/a.md'], PS);
  // Text that only looks like a command is data unless the code runs commands; comments are not code.
  gives("node -e \"console.log('echo x > .crabshell/discussion/INDEX.md')\"", []);
  gives("node -e \"require('child_process').execSync('echo x > .crabshell/discussion/INDEX.md')\"", ['.crabshell/discussion/INDEX.md']);
  gives("python - <<'PY'\n# never do open('.crabshell/discussion/INDEX.md','w') here\nprint(1)\nPY", []);
  gives("node -e \"// fs.writeFileSync('.crabshell/discussion/INDEX.md','x')\nconsole.log(1)\"", []);
  gives("python -c \"open('.crabshell/discussion/INDEX.md','w').write('# not a comment')\"", ['.crabshell/discussion/INDEX.md']);
  gives("python -c \"u = 'http://x/#a'; open('.crabshell/discussion/INDEX.md','w').write(u)\"", ['.crabshell/discussion/INDEX.md']);
  // Folder variables the caller knows, "~" and the current folder.
  const folders = { folders: { CLAUDE_PROJECT_DIR: '/proj', PROJECT_DIR: '/proj', HOME: '/home/u', USERPROFILE: '/home/u' } };
  gives('cd "$CLAUDE_PROJECT_DIR" && sed -i s/a/b/ docs/a.md', ['/proj/docs/a.md'], folders);
  gives('sed -i s/a/b/ "${PROJECT_DIR}/docs/a.md"', ['/proj/docs/a.md'], folders);
  gives('echo x > "$PWD/docs/a.md"', ['./docs/a.md'], folders);
  gives('echo x > "$(pwd)/docs/a.md"', ['./docs/a.md'], folders);
  gives('cd /o && echo x > "$PWD/docs/a.md"', ['/o/docs/a.md'], folders);
  gives('echo x > ~/docs/a.md', ['/home/u/docs/a.md'], folders);
  gives('echo x > "$HOME/docs/a.md"; echo y > "$HOMEDIR/b.md"', ['/home/u/docs/a.md'], folders);
  gives('Set-Content -Path "$env:CLAUDE_PROJECT_DIR\\docs\\a.md" -Value x', ['/proj\\docs\\a.md'], folders);
  gives('Set-Content -Path ~\\docs\\a.md -Value x', ['/home/u\\docs\\a.md'], { ...folders, ...PS });
  gives('cd "$OTHER" && echo x > docs/a.md', ['?:docs/a.md'], folders);
  // Callers that pass no folders get what they got before.
  same('echo x > "$PWD/docs/a.md"', []);
  same('echo x > ~/docs/a.md', ['~/docs/a.md']);
  // The .crabshell analysis keeps its answers and adds the folder and the removal mark.
  const marks = command => JSON.stringify(analyzeBashCommand(command).map(item => [item.path, item.write, item.base, Boolean(item.remove)]));
  report.check('D235 analyzeBashCommand: a write after pushd carries that folder, the one after popd the start folder',
    marks('pushd /o && echo x > .crabshell/a.md && popd && rm .crabshell/b.md') === JSON.stringify([['.crabshell/a.md', true, '/o', false], ['.crabshell/b.md', true, '', true]]),
    marks('pushd /o && echo x > .crabshell/a.md && popd && rm .crabshell/b.md'));
  report.check('D235 analyzeBashCommand: grep piped to xargs sed -i changes the files grep names',
    analyzeBashCommand("grep -l word .crabshell/example.txt | xargs sed -i 's/a/b/'").some(item => item.write)
    && !analyzeBashCommand("grep -l word .crabshell/example.txt | xargs sed -n 1p").some(item => item.write));
}

// D235 fix round: options are read by each tool's own grammar; names upstream of a writing
// xargs come from the listing command's syntax; code is read by its interpreter's syntax; a
// PowerShell statement may start with an assignment; the dialect is read from blocks too.
{
  const sw = require('./core/shell-writes');
  const targets = (command, options) => [...new Set(sw.shellWriteTargets(command, options).map(item => (item.remove ? 'rm:' : '') + (item.unknownFolder ? '?:' : '') + item.path))];
  const gives = (command, expected, options) => {
    const got = targets(command, options);
    report.check('D235 fix: ' + command.replace(/\n/g, '\\n') + ' -> ' + JSON.stringify(expected), JSON.stringify(got.slice().sort()) === JSON.stringify(expected.slice().sort()), JSON.stringify(got));
  };
  const PS = { dialect: 'powershell' };
  const INDEX = '.crabshell/discussion/INDEX.md';
  // sed and perl: the in-place option inside any cluster, never a letter of another option's value.
  for (const flags of ['-i.bak', '-Ei.bak', '-ni', '--in-place=.b']) gives('sed ' + flags + " 's/a/b/' f.md", ['f.md']);
  gives('sed -n -e 1p -i f.md g.md', ['f.md', 'g.md']);
  gives("sed -e 's/-i/x/' f.md", []);
  for (const flags of ['-0pi', '-0777pi', '-l012pi', '-0x1Fpi', '-Mstrict -pi', '-i.bak -p']) gives('perl ' + flags + " -e 's/a/b/' f.md", ['f.md']);
  for (const flags of ['-Mi18n -n', '-Ilib -n', '-I lib -n', '-F: -lan', '-CSD -n', '-Mstrict -n']) gives('perl ' + flags + "e 'print' f.md", []);
  gives("perl -pie 's/a/b/' f.md", ['f.md']);
  gives('perl -' + 'l'.repeat(200000) + "pi -e 's/a/b/' f.md", ['f.md']);
  // Commands that run the next command: their own options are not the command.
  for (const options of ['-I {}', '-n 1', '-P 4 -n 1', "-d '\\n'", '-L 1', '--max-args 1', '-0 -n 1', '-r -t']) {
    gives('ls docs/*.md | xargs ' + options + " sed -i 's/a/b/'" + (options === '-I {}' ? ' {}' : ''), ['docs/*.md']);
  }
  gives("ls a.md b.md | xargs -I FILE sed -i 's/a/b/' FILE", ['a.md', 'b.md']);
  gives('ls docs/*.md | xargs -I {} cp {} out/', ['out/']);
  gives('sudo -u build rm src/a.js', ['rm:src/a.js']);
  gives('nice -n 10 sed -i s/a/b/ f.md', ['f.md']);
  gives('env -u A sed -i s/a/b/ f.md', ['f.md']);
  gives('exec -a x sed -i s/a/b/ f.md', ['f.md']);
  gives('command -v sed', []);
  // Upstream of a writing xargs: only the names the listing command's syntax gives.
  gives("find /o -name '*.txt' -print0 | xargs -0 sed -i 's/a/b/'", ['/o']);
  gives("find /o -maxdepth 1 -newer /o/x.md -type f -print | xargs sed -i 's/a/b/'", ['/o']);
  gives("printf '%s\\n' /o/x.md /o/y.md | xargs sed -i 's/a/b/'", ['/o/x.md', '/o/y.md']);
  gives("git -C /p2 ls-files '*.txt' | xargs -I{} sed -i 's/a/b/' \"/p2/{}\"", ['/p2/{}']);
  gives('cat list.txt | xargs rm -f', []);
  gives("grep -l word src/a.js src/b.js | xargs sed -i 's/a/b/'", ['src/a.js', 'src/b.js']);
  // cd and pushd by their own options.
  gives('cd -- /o && echo x > a.md', ['/o/a.md']);
  gives('cd -P /o && echo x > a.md', ['/o/a.md']);
  gives('pushd -n /o; echo x > a.md', ['a.md']);
  gives('cd - && echo x > a.md', ['?:a.md']);
  gives('pushd +1 && echo x > a.md', ['?:a.md']);
  // tar: a member lands under the -C folder (both readers).
  gives('tar -xzf a.tgz -C /other/restore .crabshell/discussion', ['/other/restore', '/other/restore/.crabshell/discussion']);
  // Code, by its interpreter.
  gives("node -e \"/* fs.writeFileSync('" + INDEX + "','x') */ console.log(1)\"", []);
  gives("node -e 'console.log(" + '\x60' + 'echo x > ' + INDEX + '\x60' + ")'", []);
  gives("bun -e 'const cmd = " + '\x60' + 'sed -i s/a/b/ ' + INDEX + '\x60' + "; console.log(cmd)'", []);
  gives("ruby -e 'puts " + '\x60' + 'echo x > ' + INDEX + '\x60' + "'", [INDEX]);
  gives("node -e 'require(\"child_process\").execSync(" + '\x60' + 'echo x > ' + INDEX + '\x60' + ")'", [INDEX]);
  gives("node -e \"require('fs').mkdirSync('.crabshell/discussion', {recursive:true})\"", []);
  gives("python -c \"import os; os.makedirs('.crabshell/ticket', exist_ok=True)\"", []);
  gives("python -c \"from pathlib import Path; Path('.crabshell/discussion').mkdir(parents=True, exist_ok=True)\"", []);
  gives("ruby -e \"File.write('" + INDEX + "', 'x')\"", [INDEX]);
  gives("ruby -e \"puts File.read('" + INDEX + "')\"", []);
  gives("php -r \"file_put_contents('" + INDEX + "', 'x');\"", [INDEX]);
  gives("deno eval \"Deno.writeTextFileSync('" + INDEX + "', 'x')\"", [INDEX]);
  gives("perl -e 'open(my $fh, \">\", \"" + INDEX + "\"); print $fh \"x\"'", [INDEX]);
  gives("perl -e 'open(my $fh, \"<\", \"" + INDEX + "\"); print <$fh>'", []);
  // PowerShell: a statement may start with an assignment; the command comes after it.
  gives("$null = New-Item -ItemType File -Path 'docs\\a.md' -Force", ['docs\\a.md']);
  gives("$r = Copy-Item src.md 'docs/a.md' -PassThru", ['docs/a.md']);
  gives("$f='docs/a.md';Set-Content $f 'x'", ['docs/a.md']);
  gives("[string]$f = 'docs/a.md'; Set-Content $f 'x'", ['docs/a.md']);
  gives("$" + "{f} = 'docs/a.md'; Set-Content $" + "{f} x", ['docs/a.md']);
  gives("$f = 'docs/a.md'; $f += '.bak'; Set-Content $f 'x'", []);
  gives('$x.y = 1; $n = 5 -eq 5; Write-Host $n', []);
  // The dialect, when the tool does not name the shell.
  const dialect = (command, expected) => report.check('D235 fix dialect: ' + command.replace(/\n/g, '\\n') + ' -> ' + expected, sw.detectDialect(command) === expected, sw.detectDialect(command));
  dialect("$f = 'a.md'; if (Test-Path $f) { Set-Content $f 'x' }", 'powershell');
  dialect("try { Set-Content 'a.md' 'x' } catch { Write-Host $_ }", 'powershell');
  dialect("function w { Set-Content 'a.md' 'x' }; w", 'powershell');
  dialect("cat > notes.md <<'EOF'\nRun Set-Content to write it\nGet-Content x\nEOF", 'bash');
  dialect('echo "(Get-Content x)"', 'bash');
  dialect("sed -i 's/a/b/' f.md", 'bash');
  gives("$f = 'a.md'; if (Test-Path $f) { Set-Content $f 'x' }", ['a.md']);
  gives("try { Set-Content 'a.md' 'x' } catch { Write-Host $_ }", ['a.md']);
  // .NET: File's write methods (also …Async) and a StreamWriter made from a path.
  gives("$w = [IO.StreamWriter]::new('docs/a.md'); $w.Write('x'); $w.Close()", ['docs/a.md'], PS);
  gives("$w = New-Object System.IO.StreamWriter 'docs/a.md'; $w.Write('x')", ['docs/a.md']);
  gives("$w = New-Object -TypeName IO.StreamWriter -ArgumentList 'docs/a.md'", ['docs/a.md']);
  gives("[System.IO.File]::WriteAllTextAsync('docs/a.md', 'x').Wait()", ['docs/a.md'], PS);
  gives("$r = [IO.StreamReader]::new('docs/a.md'); $r.ReadToEnd()", [], PS);
  gives("[IO.File]::ReadAllTextAsync('docs/a.md').Result", [], PS);
  // Heavy shapes are read in time that grows with their size, not faster (each under 2 s, the IA-1 bar).
  const timed = (name, fn) => { const started = Date.now(); let threw = ''; try { fn(); } catch (error) { threw = String(error && error.message); } const ms = Date.now() - started; report.check('D235 fix speed: ' + name + ' under 2 s, no error', ms < 2000 && !threw, ms + ' ms ' + threw); };
  const pipes = 'cat .crabshell/memory/a.txt ' + '| cat '.repeat(30000);
  timed('30000 pipeline stages', () => { sw.shellWriteTargets(pipes); sw.analyzeBashCommand(pipes); });
  const nested = 'powershell -NoProfile -Command "Write-Host ' + '('.repeat(20000) + 'Get-Content .crabshell/memory/a.txt' + ')'.repeat(20000) + '"';
  timed('20000 nested parentheses', () => { sw.shellWriteTargets(nested); sw.analyzeBashCommand(nested); });
  const names = 'grep -l foo ' + Array.from({ length: 30000 }, (_, i) => 'src/f' + i + '.txt').join(' ') + " | xargs sed -i 's/a/b/'";
  timed('30000 names handed to xargs', () => sw.shellWriteTargets(names));
}

report.finish();
