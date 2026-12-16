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

report.finish();
