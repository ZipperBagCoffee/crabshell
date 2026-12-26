'use strict';
// Which files one shell command writes (core/shell-writes shellWriteTargets): the writing
// commands of bash and PowerShell by their own syntax, each path in the folder the command was
// in at that point. What another program writes (node -e, python, xargs, find -exec) is not read.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { detectDialect, shellWriteTargets, toolDialect } = require('./core/shell-writes');

const report = h.createReporter('shell-writes');
const PS = { dialect: 'powershell' };
const shown = command => (command.length > 120 ? command.slice(0, 120) + '…' : command).replace(/\n/g, '\\n');
// "rm:" marks a path that is only deleted, "dir:" a folder that is only made.
const targets = (command, options) => [...new Set(shellWriteTargets(command, options).map(item => (item.remove ? 'rm:' : item.folder ? 'dir:' : '') + item.path))];
const gives = (command, expected, options) => {
  const got = targets(command, options);
  report.check(shown(command) + ' -> ' + JSON.stringify(expected), JSON.stringify(got.slice().sort()) === JSON.stringify(expected.slice().sort()), JSON.stringify(got));
};

// bash: redirects and the writing commands, with option values and modes left out.
gives('echo x > a.txt && rm -f b.txt c.txt', ['a.txt', 'rm:b.txt', 'rm:c.txt']);
gives('npm test > out.log 2>&1', ['out.log']);
gives('npm test 2>nul; npm test > /dev/null', []);
gives('cp src/a.js dist/a.js', ['dist/a.js']);
gives('cp -t dist a.js b.js', ['dist']);
gives('mv a.js b.js', ['a.js', 'b.js']);
gives('mv -t out a.js b.js', ['out', 'a.js', 'b.js']);
gives('ln -s ../real link', ['link']);
gives('echo x | tee -a log.txt', ['log.txt']);
gives('touch -d 2020-01-01 a.txt', ['a.txt']);
gives('robocopy src dst *.txt /MIR', ['dst']);
gives("curl -fsSL --max-time 60 'https://x.io/a' > out.md", ['out.md']);
gives('curl -sSo out.json https://x.io/a', ['out.json']);
gives('rm -rf *', ['rm:*']);
gives('rmdir old', ['rm:old']);
gives('mkdir -p dist', ['dir:dist']);
gives('rm a.md && echo x > a.md', ['rm:a.md', 'a.md']);
// sed writes its files only in place, whatever cluster holds the option.
for (const flags of ['-i', '-i.bak', '-Ei.bak', '-ni', '--in-place=.b']) gives('sed ' + flags + " 's/a/b/' f.md", ['f.md']);
gives('sed -n -e 1p -i f.md g.md', ['f.md', 'g.md']);
gives("sed -e 's/-i/x/' f.md", []);
// A command inside another shell, a heredoc for one, "$( … )" and after "do" is a command.
gives('bash -c "echo x >> src/a.js"', ['src/a.js']);
gives("bash <<'EOF'\nrm a.md\nEOF", ['rm:a.md']);
gives('echo "removed: $(rm -v a.md)"', ['rm:a.md']);
gives('for i in 1 2; do echo $i >> a.md; done', ['a.md']);
// Text is not a command: quoted, in a heredoc for a file, after "#".
gives("cat > notes.md <<'EOF'\nrm a.md\necho x > b.md\nEOF", ['notes.md']);
gives('git commit -m "echo x > a.md"', []);
gives('ls # > a.md', []);
gives('echo "$@"\necho hi > src/a,b.txt', ['src/a,b.txt']);

// The folder of a relative path is the one the command was in at that point.
gives('echo x > docs/a.md; cd /tmp', ['docs/a.md']);
gives('cd /tmp/x && printf a > .gitignore', ['/tmp/x/.gitignore']);
gives('cd -- /o && echo x > a.md', ['/o/a.md']);
gives('cd sub; cd ../other && touch a.txt', ['other/a.txt']);
gives('pushd build && rm -f out.o && popd && rm -f top.o', ['rm:build/out.o', 'rm:top.o']);
gives('(cd sub && echo x > a.txt); echo y > b.txt', ['sub/a.txt', 'b.txt']);
gives('echo "$(cd sub && echo x > a.txt)" > b.txt', ['b.txt', 'sub/a.txt']);
// After a move whose folder is known only when it runs, a relative path is left out.
gives('cd $DIR && echo x > a.txt && echo y > /abs/b.txt', ['/abs/b.txt']);
gives('cd - && echo x > a.txt', []);
gives('pushd "$SOMEWHERE"; echo x > a.md; popd; echo y > b.md', ['b.md']);

// Variables: a literal set earlier in the command, and the folders the caller knows.
gives('F=docs/a.md; sed -i s/a/b/ "$F"', ['docs/a.md']);
gives('for f in a.md b.md; do rm "$f"; done', []);
const folders = { folders: { CLAUDE_PROJECT_DIR: '/proj', PROJECT_DIR: '/proj', HOME: '/home/u', USERPROFILE: '/home/u' } };
gives('cd "$CLAUDE_PROJECT_DIR" && sed -i s/a/b/ docs/a.md', ['/proj/docs/a.md'], folders);
gives('sed -i s/a/b/ "$' + '{PROJECT_DIR}/docs/a.md"', ['/proj/docs/a.md'], folders);
gives('cd /o && echo x > "$PWD/docs/a.md"', ['/o/docs/a.md'], folders);
gives('echo x > ~/docs/a.md', ['/home/u/docs/a.md'], folders);
gives('echo x > "$HOME/docs/a.md"; echo y > "$HOMEDIR/b.md"', ['/home/u/docs/a.md'], folders);
gives('Set-Content -Path "$env:CLAUDE_PROJECT_DIR\\docs\\a.md" -Value x', ['/proj\\docs\\a.md'], folders);
gives('Set-Content -Path ~\\docs\\a.md -Value x', ['/home/u\\docs\\a.md'], { ...folders, ...PS });

// PowerShell: the parameters that name a written file; a backslash is a path separator.
gives('Remove-Item -Path a.txt -ErrorAction SilentlyContinue', ['rm:a.txt']);
gives('Remove-Item a.txt, b.txt -Force -Recurse', ['rm:a.txt', 'rm:b.txt']);
gives('Remove-Item -Path:a.txt -Confirm:$false', ['rm:a.txt']);
gives('Set-Content -Path C:\\proj\\game\\src\\a.gd -Value hello -Encoding utf8', ['C:\\proj\\game\\src\\a.gd']);
gives('Set-Content a.txt hello', ['a.txt']);
gives('Add-Content -LiteralPath "C:\\a b\\c.txt" -Value "x"', ['C:\\a b\\c.txt']);
gives('Get-Content a.txt | Set-Content -Path b.txt -NoNewline', ['b.txt']);
gives('Get-Date | Out-File -FilePath o.txt -Encoding ascii', ['o.txt']);
gives('Write-Output x > out.txt 2>&1; Write-Output y 2> $null', ['out.txt']);
gives('New-Item -ItemType Directory -Path reports/x/y -Force', ['dir:reports/x/y']);
gives('New-Item -ItemType File -Path reports/x/a.txt -Force', ['reports/x/a.txt']);
gives('Copy-Item a.txt -Destination out/b.txt', ['out/b.txt']);
gives('Move-Item -Path a.txt -Destination b.txt', ['a.txt', 'b.txt']);
gives('Invoke-WebRequest -Uri https://x.io/a.zip -OutFile dl.zip -UseBasicParsing', ['dl.zip']);
gives('Set-Location C:\\proj; Set-Content -Path src\\a.gd -Value x', ['C:\\proj\\src\\a.gd']);
gives('powershell -NoProfile -Command "Remove-Item -Path C:\\x\\a.txt -ErrorAction SilentlyContinue"', ['rm:C:\\x\\a.txt']);
gives('rm C:\\x\\a.txt -ErrorAction SilentlyContinue', ['rm:C:\\x\\a.txt'], PS);
// Codex names its Windows shell Bash too: a named parameter shows the cmdlet's alias.
gives('rm a.txt -Force -ErrorAction SilentlyContinue', ['rm:a.txt']);
gives('rm -Rf a.txt', ['rm:a.txt']);
gives('New-Item -Path src -Name a.txt', ['src/a.txt']);
gives('Copy-Item a.txt -Dest out/b.txt', ['out/b.txt']);
gives('del a.md, b.md', ['rm:a.md', 'rm:b.md'], PS);
gives('Get-ChildItem *.tmp | ForEach-Object { Remove-Item $_ -Force }', []);
// A statement may start with an assignment; blocks and "$( … )" are code.
gives("$null = New-Item -ItemType File -Path 'docs\\a.md' -Force", ['docs\\a.md']);
gives("$f = 'docs/a.md'; Set-Content $f 'x'", ['docs/a.md']);
gives("$d = 'docs'; Set-Content \"$d/a.md\" 'x'", ['docs/a.md']);
gives("$f = 'docs/a.md'; $f = Get-Item x; Set-Content $f 'x'", []);
gives("$f = 'docs/a.md'; $f += '.bak'; Set-Content $f 'x'", []);
gives("$f = 'a.md'; if (Test-Path $f) { Set-Content $f 'x' }", ['a.md']);
gives("try { Set-Content 'a.md' 'x' } catch { Write-Host $_ }", ['a.md']);
// Here-strings: text, except "$( … )" in the expandable kind.
gives("$script = @'\nconst s = arr.reduce((a, x) => a + x.bytes, 0);\n'@\n$script | & 'C:/Program Files/nodejs/node.exe' -", []);
gives("$script=@'\nconst f = x => x + 1;\n'@\n$script | & 'node' - > src/out.txt", ['src/out.txt']);
gives('$x = @"\n$(Set-Content src/a.js hi)\n"@', ['src/a.js']);
gives('$x = @"\n' + '\x60' + '$(Set-Content src/a.js hi)\n"@', []);
gives("$x = @'\n$(Set-Content src/a.js hi)\n'@", []);
// .NET: the methods of [IO.File] that write.
gives("[IO.File]::WriteAllText('docs/a.md', 'x')", ['docs/a.md'], PS);
gives("$f = 'docs/a.md'; [IO.File]::WriteAllText($f, 'x')", ['docs/a.md'], PS);
gives('[System.IO.File]::AppendAllText("docs\\a.md", $text)', ['docs\\a.md'], PS);
gives("[IO.File]::Copy('a.md', 'docs/b.md')", ['docs/b.md'], PS);
gives('[IO.File]::Delete("docs/a.md")', ['rm:docs/a.md'], PS);
gives("[IO.File]::ReadAllText('docs/a.md').Length", [], PS);

// Which shell: the tool's name when it says so, else the command's own words.
report.check('toolDialect: PowerShell tool -> powershell, Bash -> undefined', toolDialect('PowerShell') === 'powershell' && toolDialect('Bash') === undefined);
for (const [command, expected] of [
  ["$f = 'a.md'; if (Test-Path $f) { Set-Content $f 'x' }", 'powershell'],
  ["function w { Set-Content 'a.md' 'x' }; w", 'powershell'],
  ["cat > notes.md <<'EOF'\nRun Set-Content to write it\nGet-Content x\nEOF", 'bash'],
  ['echo "$@"\ncat <<\'EOF\'\njust > text\nEOF', 'bash'],
  ['echo "(Get-Content x)"', 'bash'],
  ["sed -i 's/a/b/' f.md", 'bash'],
]) report.check('dialect: ' + shown(command) + ' -> ' + expected, detectDialect(command) === expected, detectDialect(command));

// What another program does with its arguments or code is not read, so neither its text nor its
// reads are taken for writes.
{
  const file = '.crabshell/discussion/INDEX.md';
  const unread = ["node -e \"console.log('echo x > " + file + "')\"", "python - <<'PY'\nprint(open('" + file + "').read())\nPY", "node -e \"require('fs').writeFileSync('" + file + "','x')\"",
    'ls docs/*.md | xargs grep -l foo', "find docs -name '*.md' -exec grep -l foo {} +", 'tar -xzf a.tgz -C out', 'chmod 755 run.sh'];
  const read = unread.filter(command => targets(command).length);
  report.check('code and arguments of another program name no written file', read.length === 0, read.join(' | '));
}

// Heavy shapes end quickly and without an error (a hook that runs out of time checks nothing).
{
  const names = Array.from({ length: 30000 }, (_, i) => 'src/f' + i + '.txt').join(' ');
  const heavy = {
    'one word of 200,000 characters': 'x'.repeat(200000),
    'one word of 1.1 MB': 'x'.repeat(1100000),
    '$x= and 200,000 characters': '$x=' + 'y'.repeat(200000),
    '30000 pipeline stages': 'cat a.txt ' + '| cat '.repeat(30000),
    '20000 nested parentheses': 'powershell -NoProfile -Command "Write-Host ' + '('.repeat(20000) + 'Get-Content a.txt' + ')'.repeat(20000) + '"',
    '30000 operands': 'touch ' + names,
  };
  for (const [name, command] of Object.entries(heavy)) {
    const started = Date.now();
    let threw = '';
    try { shellWriteTargets(command); } catch (error) { threw = String(error && error.message); }
    const ms = Date.now() - started;
    report.check(name + ': read within 2 s, no error', ms < 2000 && !threw, ms + ' ms ' + threw);
  }
}

// A real Claude PreToolUse process with a PowerShell payload.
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
  const run = command => h.runHook(root, 'adapters/claude/pre-tool-use.js', [], { session_id: 'sess-shell-writes-0001', hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input: { command }, cwd: dir }, dir);
  const reasonOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason || ''; } catch { return ''; } };
  for (const target of [outside, h.forward(outside)]) {
    const result = run('Remove-Item -Path ' + target + ' -ErrorAction SilentlyContinue');
    report.check('PreToolUse: Remove-Item of a file outside the project is not blocked (' + (target === outside ? 'backslashes' : 'slashes') + ')',
      result.status === 0 && !/"permissionDecision":\s*"deny"/.test(result.stdout), result.stdout + result.stderr);
  }
  const inside = run('Remove-Item -Path src\\a.js -ErrorAction SilentlyContinue');
  report.check('PreToolUse: Remove-Item of a project file is blocked, on that file alone',
    /PowerShell on src\/a\.js blocked/.test(reasonOf(inside)), reasonOf(inside) || inside.stdout + inside.stderr);
}

report.finish();
