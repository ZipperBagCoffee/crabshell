'use strict';

// Static analysis of one shell command: which .crabshell paths it names and whether
// each would be written. It reads the command the way bash does (quotes, escapes,
// comments, heredocs, redirects, pipelines, command substitution) and follows code
// handed to interpreters (node -e, python heredocs, bash -c, cmd /c). A path built
// from a variable set in an earlier command cannot be known here; it is returned
// as written text and the caller decides what an unresolved path means.

const path = require('path');

const WINDOWS = process.platform === 'win32';
// A .crabshell path segment (Windows folders ignore case), and a looser test for
// "this text mentions the folder at all".
const CRABSHELL = WINDOWS ? /\.crabshell(?:[/\\]|$)/i : /\.crabshell(?:[/\\]|$)/;
const MENTIONS = WINDOWS ? /\.crabshell/i : /\.crabshell/;
const MAX_COMMAND_LENGTH = 1024 * 1024;
const MAX_DEPTH = 3;

// Commands whose path operands are all changed (created, removed, moved, modified).
const WRITING_VERBS = new Set([
  'rm', 'rmdir', 'unlink', 'shred', 'mv', 'mkdir', 'touch', 'tee', 'truncate', 'chmod', 'chown', 'chgrp',
  'curl', 'wget', 'aria2c',
  'del', 'erase', 'rd', 'md', 'ren', 'move',
  'set-content', 'add-content', 'out-file', 'new-item', 'remove-item', 'clear-content', 'move-item', 'rename-item',
]);
// Commands that only remove what they name. A caller that lets removals through (the docs
// guard: the file tools cannot delete) reads this mark; other callers count them as writes.
const REMOVAL_VERBS = new Set(['rm', 'rmdir', 'unlink', 'del', 'erase', 'rd', 'remove-item']);
// Commands that run the command that follows them, by their own options (xargs: GNU findutils
// manual; sudo(8); env, nice, stdbuf, nohup: GNU coreutils manual; time(1); exec, command,
// builtin: bash help). leading: the options end at the first operand, which is the command.
// attached: options whose value, if any, is in the same word (xargs -i[R], --replace[=R]).
const PREFIX_SYNTAX = {
  xargs: { leading: true, values: ['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a', '--arg-file', '--delimiter', '--max-args', '--max-chars', '--max-procs', '--process-slot-var'],
    attached: ['-i', '-e', '-l', '--replace', '--eof', '--max-lines'] },
  sudo: { leading: true, values: ['-u', '--user', '-g', '--group', '-h', '--host', '-p', '--prompt', '-C', '--close-from', '-D', '--chdir', '-R', '--chroot',
    '-T', '--command-timeout', '-U', '--other-user', '-r', '--role', '-t', '--type'] },
  env: { leading: true, values: ['-u', '--unset', '-C', '--chdir', '-S', '--split-string'] },
  nice: { leading: true, values: ['-n', '--adjustment'] },
  stdbuf: { leading: true, values: ['-i', '--input', '-o', '--output', '-e', '--error'] },
  time: { leading: true, values: ['-f', '--format', '-o', '--output'] },
  exec: { leading: true, values: ['-a'] },
  command: { leading: true }, builtin: { leading: true }, nohup: { leading: true },
};
// Shell words that stand before a command and take no options.
const KEYWORD_PREFIXES = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);
const POWERSHELLS = new Set(['powershell', 'pwsh']);
const INTERPRETERS = new Set(['node', 'python', 'python3', 'py', 'perl', 'ruby', 'deno', 'bun', 'php']);

// --- parsing ---------------------------------------------------------------

// Index of the ")" closing the "$(" whose "(" is at src[open].
function substitutionEnd(src, open) {
  let depth = 1, quote = null;
  for (let i = open + 1; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') i++;
      continue;
    }
    if (c === '\\') { i++; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return src.length;
}

// Returns pipelines: arrays of segments { words: [{ text, redirect: 'out'|'in'|null }],
// heredocs: [text], substitutions: [text] }. Segments in one pipeline are joined by "|".
function parseShell(command) {
  const src = String(command);
  const pipelines = [];
  let pipeline = [];
  let segment = null;
  let word = '', started = false, quote = null, redirect = null, digitsOnly = true, dynamic = false, depth = 0;
  const pendingHeredocs = [];
  const newSegment = () => ({ words: [], heredocs: [], substitutions: [] });
  segment = newSegment();
  const endWord = () => {
    if (started) {
      segment.words.push({ text: word, redirect, dynamic });
      redirect = null;
    }
    word = ''; started = false; digitsOnly = true; dynamic = false;
  };
  const endSegment = () => {
    endWord();
    if (segment.words.length || segment.heredocs.length || segment.substitutions.length) pipeline.push(segment);
    segment = newSegment();
    redirect = null;
  };
  const endPipeline = () => {
    endSegment();
    // depth: how many "( … )" subshells the pipeline is in; a cd there does not last.
    if (pipeline.length) { pipeline.depth = depth; pipelines.push(pipeline); }
    pipeline = [];
  };
  const addChar = char => { word += char; started = true; if (!/\d/.test(char)) digitsOnly = false; };
  // A word whose value is known only when the shell runs ($NAME, $(…), `…`).
  const variableAt = i => src[i] === '$' && /[\w{@*#?$!-]/.test(src[i + 1] || '');

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote === "'") {
      if (c === "'") quote = null; else addChar(c);
      continue;
    }
    if (c === '$' && src[i + 1] === '(' && src[i + 2] !== '(') {
      const end = substitutionEnd(src, i + 1);
      segment.substitutions.push(src.slice(i + 2, end));
      addChar(src.slice(i, end + 1));
      digitsOnly = false; dynamic = true;
      i = end;
      continue;
    }
    if (c === '`') {
      let end = i + 1;
      while (end < src.length && src[end] !== '`') end += src[end] === '\\' ? 2 : 1;
      segment.substitutions.push(src.slice(i + 1, end));
      addChar(src.slice(i, end + 1));
      dynamic = true;
      i = end;
      continue;
    }
    if (variableAt(i)) dynamic = true;
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && '$`"\\\n'.includes(src[i + 1] || '')) { i++; if (src[i] !== '\n') addChar(src[i]); }
      else addChar(c);
      continue;
    }
    if (c === '"' || c === "'") { quote = c; started = true; digitsOnly = false; continue; }
    if (c === '\\') {
      i++;
      if (src[i] === '\r' && src[i + 1] === '\n') i++;
      else if (i < src.length && src[i] !== '\n') addChar(src[i]);
      continue;
    }
    if (c === '#' && !started) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    if (c === '<' && src[i + 1] === '<') {
      endWord();
      if (src[i + 2] === '<') {
        // Here-string: the next word is input data (code for an interpreter).
        let j = i + 3;
        while (src[j] === ' ' || src[j] === '\t') j++;
        const rest = parseHereString(src, j);
        segment.heredocs.push(rest.text);
        i = rest.end;
        continue;
      }
      const opener = /^<<(-?)[ \t]*\\?(['"]?)([A-Za-z_][\w.-]*)\2/.exec(src.slice(i, i + 200));
      if (opener) { pendingHeredocs.push({ delimiter: opener[3], segment }); i += opener[0].length - 1; }
      else i++;
      continue;
    }
    if (c === '\n') {
      endPipeline();
      while (pendingHeredocs.length) {
        const heredoc = pendingHeredocs.shift();
        const body = [];
        while (i + 1 < src.length) {
          let lineEnd = src.indexOf('\n', i + 1);
          if (lineEnd < 0) lineEnd = src.length;
          const line = src.slice(i + 1, lineEnd).replace(/\r$/, '');
          i = lineEnd;
          if (line.trim() === heredoc.delimiter) break;
          body.push(line);
        }
        heredoc.segment.heredocs.push(body.join('\n'));
      }
      continue;
    }
    if (c === '>' || (c === '<' && src[i + 1] !== '<') || (c === '&' && src[i + 1] === '>')) {
      // "2>file": a word of digits right before the operator is a file descriptor.
      if (started && digitsOnly) { word = ''; started = false; }
      endWord();
      if (c === '&') i++;
      const input = c === '<';
      if (src[i + 1] === '>' || src[i + 1] === '|') i++;
      if (!input && src[i + 1] === '&') {
        i++;
        // ">&2" duplicates a descriptor; ">& file" redirects to a file.
        if (/[\d-]/.test(src[i + 1] || '')) { while (/[\d-]/.test(src[i + 1] || '')) i++; continue; }
      }
      redirect = input ? 'in' : 'out';
      continue;
    }
    if (c === '|') {
      endSegment();
      if (src[i + 1] === '|') { i++; endPipeline(); }
      else if (src[i + 1] === '&') i++;
      continue;
    }
    if (c === ';' || c === '&' || c === '(' || c === ')') {
      endPipeline();
      if ((c === '&' || c === ';') && src[i + 1] === c) i++;
      if (c === '(') depth++;
      else if (c === ')') depth = Math.max(0, depth - 1);
      continue;
    }
    if (/\s/.test(c)) { endWord(); continue; }
    addChar(c);
  }
  endPipeline();
  return pipelines;
}

// The data word after "<<<", quoted or not; returns its text and last index.
function parseHereString(src, start) {
  const open = src[start];
  if (open === '"' || open === "'") {
    let end = start + 1, text = '';
    while (end < src.length && src[end] !== open) {
      if (open === '"' && src[end] === '\\' && end + 1 < src.length) end++;
      text += src[end++];
    }
    return { text, end };
  }
  let end = start;
  while (end < src.length && !/[\s;|&]/.test(src[end])) end++;
  return { text: src.slice(start, end), end: end - 1 };
}

// --- words and paths -------------------------------------------------------

function commandName(text) {
  return path.basename(String(text).replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase();
}

// A word naming a filesystem path that contains .crabshell (globs allowed), not prose,
// a regex, or a fragment to be joined to an unknown prefix.
function isPathToken(text) {
  if (!CRABSHELL.test(text) || /[\r\n^|()]/.test(text) || /^\\\./.test(text)) return false;
  if (/^[/\\]+\.crabshell/i.test(text)) return false;
  return /^(?:[A-Za-z]:[/\\]|[/\\~$]|\.{1,2}[/\\]|\.crabshell)/i.test(text) || /^[\w.@+-]+[/\\]/.test(text);
}

// Split "key=value" and "--option=value" words; the value is the path.
function wordValue(text) {
  const match = /^(--?[\w-]+|[A-Za-z_]\w*)=(.+)$/.exec(text);
  return match ? { key: match[1].replace(/^-+/, ''), value: match[2] } : { key: null, value: text };
}

// Replace $NAME / ${NAME} with values assigned earlier in the same command.
function expand(text, vars) {
  let results = [text];
  for (const [name, values] of vars) {
    const pattern = new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`, 'g');
    if (!pattern.test(text)) continue;
    results = results.flatMap(item => values.map(value => item.replace(pattern, () => value)));
    if (results.length > 64) break;
  }
  return results;
}

// --- per-command rules -----------------------------------------------------

function describe(segment) {
  const plain = segment.words.filter(w => !w.redirect);
  let index = 0, viaXargs = false, placeholder = null;
  while (plain[index]) {
    const text = plain[index].text;
    if (/^[A-Za-z_]\w*=/.test(text)) { index++; continue; }
    if (KEYWORD_PREFIXES.has(text)) { index++; continue; }
    if (Object.prototype.hasOwnProperty.call(PREFIX_SYNTAX, text)) {
      const read = readOptions(PREFIX_SYNTAX[text], plain, index + 1);
      if (text === 'xargs') {
        viaXargs = true;
        // The replace string (-I R, -i[R], --replace[=R]; "{}" when none is given).
        const replace = ['-I', '-i', '--replace'].flatMap(option => read.values.get(option) || []).pop();
        if (replace) placeholder = replace.text || '{}';
      }
      index = read.first < 0 ? plain.length : read.first;
      continue;
    }
    break;
  }
  const verbWord = plain[index] || null;
  return {
    plain,
    verbWord,
    leading: new Set(plain.slice(0, index + 1)),
    verb: verbWord ? commandName(verbWord.text) : '',
    args: plain.slice(index + 1),
    viaXargs,
    placeholder,
  };
}

// A writing xargs can receive grep's file operands (grep -l), never its
// pattern or option values. A pattern file (-f) remains a read for path-guard.
const GREP_PATTERNS = ['-e', '--regexp', '-f', '--file'];
const GREP_OPTIONS = { values: [...GREP_PATTERNS, '-A', '-B', '-C', '-m', '--after-context', '--before-context', '--context', '--max-count',
  '-d', '--directories', '-D', '--devices', '--include', '--exclude', '--exclude-dir', '--exclude-from', '--label', '--binary-files'] };
// The names a command upstream of a writing xargs prints, by its own syntax: a Set of its
// words, or null for a command whose output cannot be read from its words (cat, git, awk).
// find prints what is under its start paths; grep -l its file operands; ls and echo their
// operands; printf its operands after the format.
const LISTING_VERBS = { ls: 0, echo: 0, printf: 1 };
const GREP_VERBS = ['grep', 'egrep', 'fgrep'];
function listedWords(info) {
  if (info.verb === 'find') return new Set(findStarts(info.args).map(item => item.word));
  if (GREP_VERBS.includes(info.verb)) {
    const { operands, values } = readOptions(GREP_OPTIONS, info.args);
    if (!GREP_PATTERNS.some(option => values.has(option))) operands.shift();
    return new Set(operands);
  }
  if (Object.prototype.hasOwnProperty.call(LISTING_VERBS, info.verb)) return new Set(readOptions({}, info.args).operands.slice(LISTING_VERBS[info.verb]));
  return null;
}
// Whether a word of a segment upstream of a writing xargs is a name handed to it.
// unread: the answer for a command whose output cannot be read from its words.
// byMention (the .crabshell reading): every word counts, except grep's pattern and option
// values (as before); otherwise only the words the command's syntax lists.
function upstreamPaths(info, upstreamWrite, byMention) {
  if (!upstreamWrite) return () => false;
  const listed = byMention && !GREP_VERBS.includes(info.verb) ? null : listedWords(info);
  return listed ? word => listed.has(word) : () => byMention;
}

// Words that are sed/perl scripts, not files.
function scriptWords(verb, args) {
  const scripts = new Set();
  if (!IN_PLACE_VERBS.has(verb)) return scripts;
  const spec = POSIX_SYNTAX[verb];
  const { operands, values } = readOptions(spec, args);
  for (const option of spec.scripts) for (const item of values.get(option) || []) scripts.add(item.word);
  if (!scripts.size && verb === 'sed' && operands[0]) scripts.add(operands[0]);
  return scripts;
}

// --- what a writing command writes: its syntax --------------------------------

// Each writing command, by how it names what it writes (D220). Options not listed take no
// value. targets: 'operands' (default: every operand), 'destination' (the last operand, or
// the outputs option's folder), 'output' (only the outputs option's value), 'none'.
// outputs: options whose value is written; values: options whose value is not a file;
// notFirst: the first operand is a mode or owner; switchPrefix: cmd.exe "/q" switches;
// destinationIndex: the operand that is the destination; inPlace: writes its files only
// with -i, and its first operand is the script unless -e gives one.
const POSIX_SYNTAX = {
  rm: {}, rmdir: {}, unlink: {}, mkdir: { values: ['-m', '--mode'] },
  shred: { values: ['-n', '--iterations', '-s', '--size', '--random-source'] },
  mv: { outputs: ['-t', '--target-directory'], values: ['-S', '--suffix'] },
  touch: { values: ['-t', '-d', '--date', '-r', '--reference'] },
  tee: {},
  truncate: { values: ['-s', '--size', '-r', '--reference'] },
  chmod: { notFirst: true, values: ['--reference'] },
  chown: { notFirst: true, values: ['--reference'] },
  chgrp: { notFirst: true, values: ['--reference'] },
  curl: { targets: 'output', outputs: ['-o', '--output'] },
  wget: { targets: 'output', outputs: ['-O', '--output-document', '-o', '--output-file', '-a', '--append-output'] },
  aria2c: { targets: 'output', outputs: ['-o', '--out'] },
  cp: { targets: 'destination', outputs: ['-t', '--target-directory'], values: ['-S', '--suffix'] },
  install: { targets: 'destination', outputs: ['-t', '--target-directory'], values: ['-m', '--mode', '-o', '--owner', '-g', '--group', '-S', '--suffix'] },
  ln: { targets: 'destination', outputs: ['-t', '--target-directory'], values: ['-S', '--suffix'] },
  rsync: { targets: 'destination', values: ['-e', '--rsh', '-f', '--filter', '--exclude', '--include', '--exclude-from', '--include-from', '--files-from', '--rsync-path'] },
  scp: { targets: 'destination', values: ['-P', '-i', '-o', '-F', '-c', '-l', '-S', '-J'] },
  sed: { inPlace: ['-i', '--in-place'], attached: ['-i', '--in-place'], scripts: ['-e', '--expression'], scriptFiles: ['-f', '--file'],
    values: ['-e', '--expression', '-f', '--file', '-l', '--line-length'] },
  perl: { inPlace: ['-i'], attached: ['-i', '-C', '-d', '-D', '-F', '-m', '-M', '-V', '-x'], digits: { '-0': /(?:x[0-9a-fA-F]+|[0-7]+)?/y, '-l': /[0-7]*/y },
    scripts: ['-e', '-E'], scriptFiles: [], values: ['-e', '-E', '-I'] },
  dd: { targets: 'none', keys: ['of'] },
  ed: { values: ['-p', '--prompt'] },
  // patch [options] [file [patchfile]]: the file, or the -o / -r outputs; with no file named
  // the targets are in the patch text, which is not read here.
  patch: { targets: 'destination', destinationIndex: 0, outputs: ['-o', '--output', '-r', '--reject-file'],
    values: ['-p', '--strip', '-i', '--input', '-d', '--directory', '-D', '--ifdef', '-F', '--fuzz', '-B', '--prefix', '-Y', '--basename-prefix',
      '-z', '--suffix', '-V', '--version-control', '-g', '--get'] },
  del: { switchPrefix: '/' }, erase: { switchPrefix: '/' }, rd: { switchPrefix: '/' }, md: { switchPrefix: '/' },
  ren: { switchPrefix: '/' }, move: { switchPrefix: '/' },
  copy: { targets: 'destination', switchPrefix: '/' }, xcopy: { targets: 'destination', switchPrefix: '/' },
  robocopy: { targets: 'destination', switchPrefix: '/', destinationIndex: 1 },
};
const IN_PLACE_VERBS = new Set(Object.keys(POSIX_SYNTAX).filter(verb => POSIX_SYNTAX[verb].inPlace));
const editsInPlace = (spec, values) => spec.inPlace.some(option => values.has(option));
// Whether "verb args", handed files by find -exec or xargs, changes them: a writing command,
// or an in-place editor run with its in-place flag (sed -i, perl -pi).
function changesFiles(verb, args) {
  return WRITING_VERBS.has(verb) || (IN_PLACE_VERBS.has(verb) && editsInPlace(POSIX_SYNTAX[verb], readOptions(POSIX_SYNTAX[verb], args).values));
}

// PowerShell cmdlets, by their own parameter names (Get-Help <cmdlet> -Parameter *):
// paths: parameters whose value is written; positional: parameter names by position;
// switches: parameters that take no value (every other parameter takes the next word);
// values: other declared parameters, so a prefix such as -Dest is resolved as PowerShell
// resolves it; child: a name joined below the path; renamed: a new name beside the path.
const CMDLETS = {
  'remove-item': { paths: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['Recurse', 'Force'], values: ['Filter', 'Include', 'Exclude', 'Credential', 'Stream'] },
  'set-content': { paths: ['Path', 'LiteralPath'], positional: ['Path', 'Value'], switches: ['PassThru', 'Force', 'NoNewline', 'AsByteStream'], values: ['Value', 'Filter', 'Include', 'Exclude', 'Credential', 'Encoding', 'Stream'] },
  'add-content': { paths: ['Path', 'LiteralPath'], positional: ['Path', 'Value'], switches: ['PassThru', 'Force', 'NoNewline', 'AsByteStream'], values: ['Value', 'Filter', 'Include', 'Exclude', 'Credential', 'Encoding', 'Stream'] },
  'clear-content': { paths: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['Force'], values: ['Filter', 'Include', 'Exclude', 'Credential', 'Stream'] },
  'out-file': { paths: ['FilePath', 'LiteralPath'], aliases: { Path: 'FilePath' }, positional: ['FilePath', 'Encoding'], switches: ['Append', 'Force', 'NoClobber', 'NoNewline'], values: ['Encoding', 'Width', 'InputObject'] },
  'tee-object': { paths: ['FilePath', 'LiteralPath'], aliases: { Path: 'FilePath' }, positional: ['FilePath'], switches: ['Append'], values: ['Variable', 'Encoding', 'InputObject'] },
  'new-item': { paths: ['Path'], child: 'Name', positional: ['Path', 'Value'], switches: ['Force'], values: ['ItemType', 'Name', 'Value', 'Credential'], folderWhen: { ItemType: 'directory' } },
  'copy-item': { paths: ['Destination'], positional: ['Path', 'Destination'], switches: ['Container', 'Force', 'PassThru', 'Recurse'], values: ['Path', 'LiteralPath', 'Filter', 'Include', 'Exclude', 'Credential', 'FromSession', 'ToSession'] },
  'move-item': { paths: ['Path', 'LiteralPath', 'Destination'], positional: ['Path', 'Destination'], switches: ['Force', 'PassThru'], values: ['Filter', 'Include', 'Exclude', 'Credential'] },
  'rename-item': { paths: ['Path', 'LiteralPath'], renamed: 'NewName', positional: ['Path', 'NewName'], switches: ['Force', 'PassThru'], values: ['NewName', 'Credential'] },
  'export-csv': { paths: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['Append', 'Force', 'NoClobber', 'NoTypeInformation', 'IncludeTypeInformation', 'UseCulture'], values: ['InputObject', 'Delimiter', 'Encoding', 'QuoteFields', 'UseQuotes'] },
  'export-clixml': { paths: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['Force', 'NoClobber'], values: ['InputObject', 'Depth', 'Encoding'] },
  'expand-archive': { paths: ['DestinationPath'], positional: ['Path', 'DestinationPath'], switches: ['Force', 'PassThru'], values: ['Path', 'LiteralPath'] },
  'compress-archive': { paths: ['DestinationPath'], positional: ['Path', 'DestinationPath'], switches: ['Force', 'Update', 'PassThru'], values: ['Path', 'LiteralPath', 'CompressionLevel'] },
  'invoke-webrequest': { paths: ['OutFile'], positional: ['Uri'], switches: ['UseBasicParsing', 'UseDefaultCredentials', 'DisableKeepAlive', 'PassThru', 'Resume', 'SkipCertificateCheck', 'SkipHeaderValidation'], values: ['Uri', 'Method', 'Body', 'Headers', 'ContentType', 'UserAgent', 'TimeoutSec', 'Credential', 'InFile', 'Proxy', 'WebSession', 'SessionVariable'] },
  'invoke-restmethod': { paths: ['OutFile'], positional: ['Uri'], switches: ['UseBasicParsing', 'UseDefaultCredentials', 'DisableKeepAlive', 'PassThru', 'Resume', 'SkipCertificateCheck', 'SkipHeaderValidation'], values: ['Uri', 'Method', 'Body', 'Headers', 'ContentType', 'UserAgent', 'TimeoutSec', 'Credential', 'InFile', 'Proxy', 'WebSession', 'SessionVariable'] },
};
// Cmdlets that change the folder later relative paths are in (not writers).
const LOCATION_CMDLETS = {
  'set-location': { paths: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['PassThru'], values: ['StackName'] },
  'push-location': { paths: ['Path', 'LiteralPath'], positional: ['Path'], switches: ['PassThru'], values: ['StackName'] },
};
// PowerShell's built-in aliases of those cmdlets (Get-Alias). In a PowerShell command
// "rm" is Remove-Item and takes its parameters; in bash it is rm.
const CMDLET_ALIASES = {
  rm: 'remove-item', ri: 'remove-item', del: 'remove-item', erase: 'remove-item', rd: 'remove-item', rmdir: 'remove-item',
  sc: 'set-content', ac: 'add-content', clc: 'clear-content', ni: 'new-item',
  cp: 'copy-item', cpi: 'copy-item', copy: 'copy-item', mv: 'move-item', mi: 'move-item', move: 'move-item',
  ren: 'rename-item', rni: 'rename-item', tee: 'tee-object', epcsv: 'export-csv', iwr: 'invoke-webrequest', irm: 'invoke-restmethod',
  cd: 'set-location', chdir: 'set-location', sl: 'set-location', pushd: 'push-location', popd: 'pop-location',
};
// Parameters every cmdlet has, and their aliases (about_CommonParameters).
const COMMON_SWITCHES = ['Verbose', 'Debug', 'WhatIf', 'Confirm', 'UseTransaction'];
const COMMON_VALUES = ['ErrorAction', 'WarningAction', 'InformationAction', 'ProgressAction', 'ErrorVariable', 'WarningVariable',
  'InformationVariable', 'OutVariable', 'OutBuffer', 'PipelineVariable'];
const COMMON_ALIASES = { ea: 'ErrorAction', wa: 'WarningAction', infa: 'InformationAction', proga: 'ProgressAction', ev: 'ErrorVariable',
  wv: 'WarningVariable', iv: 'InformationVariable', ov: 'OutVariable', ob: 'OutBuffer', pv: 'PipelineVariable', vb: 'Verbose',
  db: 'Debug', wi: 'WhatIf', cf: 'Confirm', PSPath: 'LiteralPath', LP: 'LiteralPath' };
// PowerShell's approved verbs (Get-Verb) and the built-in ones outside that list; a
// command word Verb-Noun with one of them is a cmdlet.
const CMDLET_VERBS = new Set(('add clear close copy enter exit find format get hide join lock move new open optimize pop push redo '
  + 'remove rename reset resize search select set show skip split step switch undo unlock watch backup checkpoint compare '
  + 'compress convert convertfrom convertto dismount edit expand export group import initialize limit merge mount out publish '
  + 'restore save sync unpublish update approve assert build complete confirm deny deploy disable enable install invoke '
  + 'register request restart resume start stop submit suspend uninstall unregister wait debug measure ping repair resolve '
  + 'test trace connect disconnect read receive send write block grant protect revoke unblock unprotect use foreach where '
  + 'sort tee').split(' '));

// The parameter a PowerShell word names, as PowerShell resolves it: the exact name or
// alias, else the one declared name it is a prefix of; null when unknown or ambiguous.
function cmdletParameter(spec, typed) {
  const aliases = { ...COMMON_ALIASES, ...(spec.aliases || {}) };
  const names = [...new Set([...(spec.paths || []), ...(spec.positional || []), ...(spec.switches || []), ...(spec.values || []),
    ...COMMON_SWITCHES, ...COMMON_VALUES])];
  const lower = typed.toLowerCase();
  const alias = Object.keys(aliases).find(name => name.toLowerCase() === lower);
  if (alias) return aliases[alias];
  const exact = names.find(name => name.toLowerCase() === lower);
  if (exact) return exact;
  const matches = names.filter(name => name.toLowerCase().startsWith(lower));
  return matches.length === 1 ? matches[0] : null;
}
const PARAMETER_WORD = /^-([A-Za-z_]\w*)(:?)([\s\S]*)$/;
const isParameterWord = w => Boolean(w) && !w.quoted && PARAMETER_WORD.test(w.text);

// Binds a cmdlet's words to its parameters: Map(name -> [{ word, text }]). A parameter
// that is not a switch takes the next word; "-Name:value" carries its own; a comma list
// ("a.txt, b.txt") is one argument; the rest fill the positional parameters in order.
function bindCmdlet(spec, args) {
  const bound = new Map();
  const switches = new Set([...(spec.switches || []), ...COMMON_SWITCHES]);
  const positionals = [];
  const take = (i, list) => { while (args[i + 1] && args[i + 1].joined) { list.push({ word: args[i + 1], text: args[i + 1].text }); i++; } return i; };
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const param = isParameterWord(w) ? PARAMETER_WORD.exec(w.text) : null;
    if (!param) {
      const group = [{ word: w, text: w.text }];
      i = take(i, group);
      positionals.push(group);
      continue;
    }
    const name = cmdletParameter(spec, param[1]) || param[1];
    const values = [];
    if (param[2] && param[3]) values.push({ word: w, text: param[3] });
    else if ((param[2] || !switches.has(name)) && args[i + 1] && !isParameterWord(args[i + 1])) { i++; values.push({ word: args[i], text: args[i].text }); }
    if (values.length) i = take(i, values);
    bound.set(name, values);
  }
  const free = (spec.positional || []).filter(name => !bound.has(name));
  positionals.forEach((group, index) => { if (free[index]) bound.set(free[index], group); });
  return bound;
}

// A path joined below a folder, in the folder's separator style.
function joinPath(dir, name, separator) {
  const back = separator ? separator === '\\' : /\\/.test(dir) && !/\//.test(dir);
  const joined = path.posix.normalize(String(dir).replace(/\\/g, '/') + '/' + String(name).replace(/\\/g, '/'));
  return back ? joined.replace(/\//g, '\\') : joined;
}

// folderWhen: { Parameter: value } — with that value the cmdlet only makes a folder, which
// writes no file (as mkdir, which is not a writer here; D220).
function cmdletTargets(spec, args) {
  const bound = bindCmdlet(spec, args);
  const makesFolder = Object.entries(spec.folderWhen || {}).some(([name, value]) => (bound.get(name) || []).some(item => String(item.text).toLowerCase() === value));
  if (makesFolder) return [];
  const out = [];
  for (const name of spec.paths || []) {
    for (const item of bound.get(name) || []) out.push({ word: item.word, path: item.text });
  }
  if (spec.child && bound.has(spec.child)) {
    const parents = (spec.paths || []).flatMap(name => bound.get(name) || []);
    const children = bound.get(spec.child);
    out.length = 0;
    for (const child of children) {
      if (!parents.length) out.push({ word: child.word, path: child.text });
      for (const parent of parents) out.push({ word: parent.word, path: joinPath(parent.text, child.text) });
    }
  }
  if (spec.renamed && bound.has(spec.renamed)) {
    for (const item of bound.get(spec.renamed)) {
      for (const source of (spec.paths || []).flatMap(name => bound.get(name) || [])) {
        const cut = Math.max(source.text.lastIndexOf('/'), source.text.lastIndexOf('\\'));
        out.push({ word: item.word, path: cut < 0 ? item.text : joinPath(source.text.slice(0, cut), item.text, source.text[cut]) });
      }
    }
  }
  return out;
}

// The cmdlet syntax a command word has: a cmdlet by name, or in a PowerShell command one
// of PowerShell's aliases.
function cmdletSyntax(verb, dialect, table = CMDLETS) {
  if (table[verb]) return table[verb];
  return dialect === 'powershell' && CMDLET_ALIASES[verb] ? table[CMDLET_ALIASES[verb]] || null : null;
}
function isCmdletName(text) {
  const match = /^([A-Za-z]+)-([A-Za-z]+)$/.exec(String(text || ''));
  if (!match || !CMDLET_VERBS.has(match[1].toLowerCase())) return false;
  const name = text.toLowerCase();
  return /^[A-Z][a-z]*-[A-Z]/.test(text) || Boolean(CMDLETS[name] || LOCATION_CMDLETS[name]);
}

// Options and operands of a posix (or cmd.exe) command, by its declared options:
// { operands: [word], values: Map(option -> [{ word, text }]) }. Short options may be
// clustered ("-sSo file", "-ofile"); "--name=value" carries its value.
function readOptions(spec, args, start = 0) {
  const declared = new Set([...(spec.outputs || []), ...(spec.values || [])]);
  const attached = new Set(spec.attached || []);
  const digits = spec.digits || {};
  const values = new Map();
  const operands = [];
  let first = -1;
  const record = (option, word, text) => {
    if (!word) return;
    if (!values.has(option)) values.set(option, []);
    values.get(option).push({ word, text: text === undefined ? word.text : text });
  };
  for (let i = start; i < args.length; i++) {
    const w = args[i], text = w.text;
    if (text === '--') { if (i + 1 < args.length) first = i + 1; if (!spec.leading) operands.push(...args.slice(i + 1)); break; }
    const long = /^(--[^=]+)=([\s\S]*)$/.exec(text);
    if (long) { if (declared.has(long[1]) || attached.has(long[1])) record(long[1], w, long[2]); continue; }
    if (/^--./.test(text)) {
      if (attached.has(text)) record(text, w, '');
      else if (declared.has(text)) { record(text, args[i + 1]); i++; }
      continue;
    }
    if (/^-[^-]/.test(text)) {
      for (let k = 1; k < text.length; k++) {
        const option = '-' + text[k];
        if (digits[option]) { digits[option].lastIndex = k + 1; const run = digits[option].exec(text)[0]; record(option, w, run); k += run.length; continue; }
        if (attached.has(option)) { record(option, w, text.slice(k + 1)); break; }
        if (!declared.has(option)) continue;
        const rest = text.slice(k + 1);
        if (rest) record(option, w, rest);
        else { record(option, args[i + 1]); i++; }
        break;
      }
      continue;
    }
    if (spec.switchPrefix && text.startsWith(spec.switchPrefix) && /^\/[\w?]+(?::\S*)?$/.test(text)) continue;
    if (first < 0) first = i;
    if (spec.leading) break;
    operands.push(w);
  }
  return { operands, values, first };
}

const optionTargets = (spec, values) => (spec.outputs || []).flatMap(option => (values.get(option) || []).map(item => ({ word: item.word, path: item.text })));

// tar writes its archive when it creates, appends, updates or deletes, and the members
// (below -C) when it extracts.
const TAR_VALUES = ['-f', '--file', '-C', '--directory', '-T', '--files-from', '-X', '--exclude-from', '-b', '--blocking-factor',
  '-K', '--starting-file', '-N', '--newer', '-g', '--listed-incremental', '-H', '--format', '-V', '--label', '-I', '--use-compress-program'];
function tarTargets(args) {
  if (!args.length) return [];
  // Old style: "tar czf out.tgz src" bundles the letters without a dash.
  const first = args[0].text;
  const oldStyle = /^[A-Za-z]+$/.test(first);
  let letters = '', values = new Map(), operands = [];
  if (oldStyle) {
    letters = first;
    let next = 1;
    for (const letter of first) {
      if (TAR_VALUES.includes('-' + letter) && args[next]) { values.set('-' + letter, [...(values.get('-' + letter) || []), { word: args[next], text: args[next].text }]); next++; }
    }
    const rest = readOptions({ values: TAR_VALUES }, args.slice(next));
    for (const [key, list] of rest.values) values.set(key, [...(values.get(key) || []), ...list]);
    operands = rest.operands;
  } else {
    const read = readOptions({ values: TAR_VALUES }, args);
    values = read.values; operands = read.operands;
    letters = args.filter(w => /^-[A-Za-z]+$/.test(w.text)).map(w => w.text.slice(1)).join('');
  }
  const has = (letter, long) => letters.includes(letter) || args.some(w => w.text === long);
  const archive = [...(values.get('-f') || []), ...(values.get('--file') || [])].map(item => ({ word: item.word, path: item.text }));
  const folders = [...(values.get('-C') || []), ...(values.get('--directory') || [])];
  if (has('x', '--extract') || has('x', '--get')) {
    const below = folders.length ? folders[folders.length - 1].text : null;
    return [...folders.map(item => ({ word: item.word, path: item.text })),
      ...operands.map(w => ({ word: w, path: below ? joinPath(below, w.text) : w.text }))];
  }
  if (has('c', '--create') || has('r', '--append') || has('u', '--update') || has('A', '--concatenate') || args.some(w => w.text === '--delete')) return archive;
  return [];
}

// What find does to what it finds: 'write' (-exec of a command that changes files),
// 'remove' (-exec of a removal command, or -delete), or null.
function findAction(args) {
  const execIndex = args.findIndex(w => /^-(?:exec|execdir|ok|okdir)$/.test(w.text));
  if (execIndex >= 0 && args[execIndex + 1]) {
    const verb = commandName(args[execIndex + 1].text);
    const rest = args.slice(execIndex + 2);
    const end = rest.findIndex(w => w.text === ';' || w.text === '+');
    if (changesFiles(verb, end < 0 ? rest : rest.slice(0, end))) return REMOVAL_VERBS.has(verb) ? 'remove' : 'write';
  }
  return args.some(w => w.text === '-delete') ? 'remove' : null;
}

// find writes only when it deletes or runs a command that changes files, and then under its
// start paths (the words before its first expression word).
function findTargets(args) {
  return findAction(args) ? findStarts(args) : [];
}
function findStarts(args) {
  const starts = [];
  for (let i = 0; i < args.length; i++) {
    const text = args[i].text;
    if (/^-(?:[HLP]|O\d)$/.test(text)) continue;
    if (text === '-D') { i++; continue; }
    if (/^[-(!),]/.test(text) && text !== '-') break;
    starts.push({ word: args[i], path: text });
  }
  return starts;
}

// The paths one command writes, by its syntax: [{ word, path }]. Redirects are not here
// (the caller has them); a command with no declared syntax writes nothing here.
function pathOperands(info, dialect = 'bash') {
  const { verb, args } = info;
  const cmdlet = cmdletSyntax(verb, dialect);
  if (cmdlet) return cmdletTargets(cmdlet, args);
  if (verb === 'find') return findTargets(args);
  if (verb === 'tar') return tarTargets(args);
  const spec = POSIX_SYNTAX[verb];
  if (!spec) return [];
  const { operands, values } = readOptions(spec, args);
  const words = operands.map(w => ({ word: w, path: w.text }));
  if (spec.keys) return args.map(w => ({ word: w, ...wordValue(w.text) })).filter(item => spec.keys.includes(item.key)).map(item => ({ word: item.word, path: item.value }));
  if (spec.inPlace) {
    if (!editsInPlace(spec, values)) return [];
    const scripted = [...spec.scripts, ...spec.scriptFiles].some(option => values.has(option));
    return scripted ? words : words.slice(1);
  }
  const targets = spec.targets || 'operands';
  if (targets === 'output' || targets === 'none') return optionTargets(spec, values);
  if (targets === 'destination') {
    const folder = optionTargets(spec, values);
    if (folder.length) return folder;
    if (spec.destinationIndex !== undefined) return words[spec.destinationIndex] ? [words[spec.destinationIndex]] : [];
    return words.length > 1 ? [words[words.length - 1]] : [];
  }
  const order = new Map(args.map((w, index) => [w, index]));
  return [...optionTargets(spec, values), ...(spec.notFirst ? words.slice(1) : words)].sort((a, b) => order.get(a.word) - order.get(b.word));
}

// For the .crabshell analysis: whether a word of this segment is a written path.
// Map(word -> the paths it writes): a path is not always the word's own text (tar -C joins
// the folder, New-Item -Name the child, "--output=file" carries it after the "=").
function segmentWrites(info, dialect = 'bash') {
  const written = new Map();
  for (const item of pathOperands(info, dialect)) written.set(item.word, [...(written.get(item.word) || []), item.path]);
  return written;
}

// Whether what this command writes is only removed: a removal command (in PowerShell also
// the aliases of Remove-Item) or a find that only deletes.
function removesOnly(info, dialect = 'bash') {
  const verb = dialect === 'powershell' && CMDLET_ALIASES[info.verb] ? CMDLET_ALIASES[info.verb] : info.verb;
  return REMOVAL_VERBS.has(verb) || (info.verb === 'find' && findAction(info.args) === 'remove');
}

// --- code handed to interpreters -------------------------------------------

const CODE_LITERAL = /([rRbBuUfF]{0,2})(['"`])((?:\\[^\r\n]|(?!\2)[^\\\r\n])*)\2/g;
// Calls whose first argument is a written path, by the library that has them: node fs and
// Deno (writeFile, writeTextFile, appendFile, createWriteStream, unlink, rmdir, rm, mkdir, mkdtemp,
// truncate, utimes, chmod, chown, symlink, link, rename, Deno.create), python os / shutil /
// pathlib (remove, removedirs, makedirs, rmtree, move, touch, write_text, write_bytes), ruby File /
// IO / FileUtils (File.write, IO.write, binwrite, File.delete, rm_f, rm_r, rm_rf, mkdir_p), php
// (file_put_contents, unlink, rename, touch, mkdir, rmdir).
const WRITE_CALL_BEFORE = /\b(?:writeFile|writeTextFile|appendFile|createWriteStream|unlink|rmdir|rm|rm_f|rm_r|rm_rf|mkdir|mkdir_p|mkdtemp|truncate|utimes|chmod|chown|symlink|link|rename|move|remove|removedirs|makedirs|rmtree|touch|write_text|write_bytes|file_put_contents|binwrite|(?:File|IO)\.write|File\.delete|Deno\.create)(?:Sync)?\s*\(\s*$/;
const DESTINATION_CALL_BEFORE = /\b(?:copyFile|cp|cp_r|copy|copy2|copyfile|copytree|rename|move|mv|symlink|link|ln|ln_s)(?:Sync)?\s*\([^()]{0,300},\s*$/;
const OPEN_BEFORE = /\bf?open(?:Sync)?\s*\(\s*$/;
// perl: open(HANDLE, '>', path) — the mode is the argument before the path (perlfunc open).
const OPEN_WRITE_MODE_BEFORE = /\bopen\s*\(?\s*[^,()]{1,80},\s*(['"])\s*(?:\+?>>?|\+<)[^'"]*\1\s*,\s*$/;
const OPEN_MODE_AFTER = /^\s*,\s*(?:(?:mode|flags)\s*=\s*)?(['"`])(?=[rbtwax+]{1,4}\1)[rbt]*[wax+]/;
const PATH_BEFORE = /\b(?:Path|PurePath)\s*\(\s*$/;
const PATH_WRITE_AFTER = /^\s*\)\s*\.\s*(?:write_text|write_bytes|unlink|mkdir|rmdir|touch|rename|replace|symlink_to|chmod)\b/;
const RUNS_COMMANDS = /\b(?:execSync|execFileSync|execFile|exec|spawnSync|spawn|fork|system|popen|Popen|subprocess|check_call|check_output|shell_exec|passthru|proc_open)\b/;
const FOLDER_CALL_BEFORE = /\b(?:mkdir|mkdirs|makedirs|mkdtemp|mkdir_p)(?:Sync)?\s*\(\s*$/;
const PATH_FOLDER_AFTER = /^\s*\)\s*\.\s*mkdir\b/;
const REMOVE_CALL_BEFORE = /\b(?:unlink|rmdir|rm|rm_f|rm_r|rm_rf|remove|removedirs|rmtree|File\.delete)(?:Sync)?\s*\(\s*$/;
const PATH_REMOVE_AFTER = /^\s*\)\s*\.\s*(?:unlink|rmdir)\b/;
// The marks that start a comment running to the end of the line, by interpreter. An
// interpreter not listed here has no comment taken out.
const C_BLOCK = { open: /\/\*/y, close: '*/' };
// By interpreter: line: marks starting a comment that runs to the end of the line; block:
// comments with an opening mark (a sticky pattern) and a closing one (ruby =begin/=end and
// perl POD stand at the start of a line); backtick: a backtick string runs a command.
const CODE_SYNTAX = {
  node: { line: ['//'], block: [C_BLOCK] }, deno: { line: ['//'], block: [C_BLOCK] }, bun: { line: ['//'], block: [C_BLOCK] },
  php: { line: ['//', '#'], block: [C_BLOCK], backtick: true },
  python: { line: ['#'], block: [] }, python3: { line: ['#'], block: [] }, py: { line: ['#'], block: [] },
  ruby: { line: ['#'], block: [{ open: /(?<![^\n])=begin\b/y, close: '\n=end' }], backtick: true },
  perl: { line: ['#'], block: [{ open: /(?<![^\n])=[A-Za-z]/y, close: '\n=cut' }], backtick: true },
};

// The code with its line comments turned into spaces (offsets stay). A mark inside a string
// is text; "#" counts only at the start of a line or after a space or ";".
function blankComments(code, syntax) {
  if (!syntax) return code;
  const marks = syntax.line;
  let out = '', quote = null;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < code.length) out += code[++i];
      else if (c === quote || (c === '\n' && quote !== BACKTICK)) quote = null;
      continue;
    }
    const block = syntax.block.find(item => { item.open.lastIndex = i; return item.open.test(code); });
    if (block) {
      const close = code.indexOf(block.close, i + 1);
      const end = close < 0 ? code.length : close + block.close.length;
      out += code.slice(i, end).replace(/[^\n]/g, ' ');
      i = end - 1;
      continue;
    }
    const mark = marks.find(item => code.startsWith(item, i) && (item !== '#' || i === 0 || /[\s;]/.test(code[i - 1])));
    if (mark) {
      let end = code.indexOf('\n', i);
      if (end < 0) end = code.length;
      out += ' '.repeat(end - i);
      i = end - 1;
      continue;
    }
    if (c === '"' || c === "'" || c === BACKTICK) quote = c;
    out += c;
  }
  return out;
}

// options: { interpreter (the command that reads the code), base, folders }.
function analyzeCode(code, depth, vars, options = {}) {
  if (!MENTIONS.test(code)) return [];
  const syntax = CODE_SYNTAX[options.interpreter];
  code = blankComments(code, syntax);
  const literals = [];
  let match;
  CODE_LITERAL.lastIndex = 0;
  while ((match = CODE_LITERAL.exec(code)) !== null) {
    literals.push({ prefix: match[1].toLowerCase(), quote: match[2], raw: match[3], start: match.index, end: match.index + match[0].length });
  }
  const runsCommands = RUNS_COMMANDS.test(code);
  const runsWritingCommand = runsCommands
    && literals.some(l => WRITING_VERBS.has(commandName(l.raw.trim().split(/\s+/)[0] || '')));
  const found = [];
  for (const literal of literals) {
    if (!CRABSHELL.test(literal.raw)) continue;
    const value = literal.prefix.includes('r') ? literal.raw : literal.raw.replace(/\\(.)/g, '$1');
    if (literal.prefix.includes('f') && /\{/.test(value)) continue;
    const before = code.slice(Math.max(0, literal.start - 320), literal.start);
    const after = code.slice(literal.end, literal.end + 80);
    // Joined to something unknown ("dir + '/.crabshell/x'"): cannot be judged.
    if (/\+\s*$/.test(before) || /^\s*\+/.test(after)) continue;
    if (/\s/.test(value.trim()) && /^\s*[\w.-]+(?:\s|$)/.test(value) && !isPathToken(value.trim())) {
      // Text shaped like a command is a command only when this code runs commands (a
      // backtick string runs one in ruby, perl and php); otherwise it is data it prints or keeps.
      if ((runsCommands || (literal.quote === BACKTICK && syntax && syntax.backtick)) && depth < MAX_DEPTH) {
        found.push(...analyzeBashCommand(value, depth + 1, vars, { base: options.base, folders: options.folders }));
      }
      continue;
    }
    if (!isPathToken(value)) continue;
    const write = runsWritingCommand
      || WRITE_CALL_BEFORE.test(before)
      || DESTINATION_CALL_BEFORE.test(before)
      || (OPEN_BEFORE.test(before) && OPEN_MODE_AFTER.test(after))
      || OPEN_WRITE_MODE_BEFORE.test(before)
      || (PATH_BEFORE.test(before) && PATH_WRITE_AFTER.test(after));
    const remove = write && !runsWritingCommand
      && (REMOVE_CALL_BEFORE.test(before) || (PATH_BEFORE.test(before) && PATH_REMOVE_AFTER.test(after)));
    const folder = write && !runsWritingCommand
      && (FOLDER_CALL_BEFORE.test(before) || (PATH_BEFORE.test(before) && PATH_FOLDER_AFTER.test(after)));
    found.push({ path: value, write, remove, folder });
  }
  return found;
}

// --- PowerShell and cmd.exe reading ---------------------------------------------

const BACKTICK = '\x60';
// Index of the quote closing the PowerShell string opened at src[start] ('' and "" are a
// quote inside; in "..." a backtick escapes and $( ... ) may hold quotes).
function psQuoteEnd(src, start) {
  const quote = src[start];
  for (let i = start + 1; i < src.length; i++) {
    const c = src[i];
    if (quote === '"' && c === BACKTICK) { i++; continue; }
    if (quote === '"' && c === '$' && src[i + 1] === '(') { i = psClose(src, i + 1); continue; }
    if (c === quote) { if (src[i + 1] === quote) { i++; continue; } return i; }
  }
  return src.length;
}
// Index of the last character of a here-string (@" ... "@) opened at src[start], or -1.
function hereStringEnd(src, start) {
  const quote = src[start + 1];
  if (src[start] !== '@' || (quote !== '"' && quote !== "'") || !/^[ \t]*\r?\n/.test(src.slice(start + 2, start + 200))) return -1;
  const close = src.indexOf('\n' + quote + '@', start + 2);
  return close < 0 ? src.length - 1 : close + 2;
}
// Index of the bracket closing the "(" or "{" at src[open], skipping strings and comments.
function psClose(src, open) {
  const opener = src[open], closer = opener === '(' ? ')' : '}';
  let depth = 1;
  for (let i = open + 1; i < src.length; i++) {
    const c = src[i];
    if (c === BACKTICK) { i++; continue; }
    const here = hereStringEnd(src, i);
    if (here >= 0) { i = here; continue; }
    if (c === '"' || c === "'") { i = psQuoteEnd(src, i); continue; }
    if (c === '#' && /\s/.test(src[i - 1] || ' ')) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    if (c === opener) depth++;
    else if (c === closer && --depth === 0) return i;
  }
  return src.length;
}

// A PowerShell command (or, with cmd, a cmd.exe one) read into the same pipelines as
// parseShell: backslashes are literal; a backtick escapes (PowerShell); '...' and "..."
// group words; "( ... )", "$( ... )", "@( ... )" and "{ ... }" are code run here
// (substitutions); "a, b" is one argument (the next word is marked joined); words mark
// quoted and dynamic (a variable or code whose value is known only when it runs).
function parsePowerShell(command, { cmd = false } = {}) {
  const src = String(command);
  const pipelines = [];
  let pipeline = [], segment = null;
  // last: the word's last character, kept beside it (reading it back from a long word that
  // is still growing costs the whole word each time).
  let word = '', last = '', started = false, quoted = false, dynamic = false, redirect = null, joined = false, tried = false;
  const newSegment = () => ({ words: [], heredocs: [], substitutions: [] });
  segment = newSegment();
  const endWord = () => {
    if (started) { segment.words.push({ text: word, redirect, quoted, dynamic, joined }); redirect = null; joined = false; }
    word = ''; last = ''; started = false; quoted = false; dynamic = false; tried = false;
  };
  const endSegment = () => {
    endWord();
    if (segment.words.length || segment.substitutions.length) pipeline.push(segment);
    segment = newSegment();
    redirect = null; joined = false;
  };
  const endPipeline = () => { endSegment(); if (pipeline.length) pipelines.push(pipeline); pipeline = []; };
  const add = text => { word += text; started = true; if (text) last = text[text.length - 1]; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\n' || (c === ';' && !cmd)) { endPipeline(); continue; }
    if (/[ \t\r\f]/.test(c) || (cmd && (c === ',' || c === ';'))) { endWord(); continue; }
    if (!cmd && c === BACKTICK) {
      if (/^\r?\n/.test(src.slice(i + 1, i + 3))) { endWord(); i += src[i + 1] === '\r' ? 2 : 1; }
      else if (i + 1 < src.length) add(src[++i]);
      continue;
    }
    if (!cmd && !started && c === '<' && src[i + 1] === '#') { const end = src.indexOf('#>', i + 2); i = end < 0 ? src.length : end + 1; continue; }
    if (!cmd && !started && c === '#') { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    const here = !cmd && (!started || last === '=') ? hereStringEnd(src, i) : -1;
    if (here >= 0) {
      if (started) endWord();
      const hasCloser = src[here] === '@' && src[here - 1] === src[i + 1];
      const bodyEnd = hasCloser ? Math.max(i + 2, here - 2) : src.length;
      const rawBody = src.slice(i + 2, bodyEnd).replace(/^[ \t]*\r?\n/, '').replace(/\r?\n?$/, '');
      let body = rawBody;
      if (src[i + 1] === '"') {
        let text = '';
        for (let k = 0; k < rawBody.length; k++) {
          const d = rawBody[k];
          if (d === BACKTICK) { text += rawBody[++k] || ''; continue; }
          if (d === '$' && rawBody[k + 1] === '(') {
            const inner = psClose(rawBody, k + 1);
            segment.substitutions.push(rawBody.slice(k + 2, inner));
            text += rawBody.slice(k, inner + 1); dynamic = true; k = inner;
            continue;
          }
          if (d === '$' && /[\w{:?^$]/.test(rawBody[k + 1] || '')) dynamic = true;
          text += d;
        }
        body = text;
      }
      add(body); quoted = true;
      i = here;
      continue;
    }
    if (c === "'" && !cmd) {
      const end = psQuoteEnd(src, i);
      add(src.slice(i + 1, end).replace(/''/g, "'")); quoted = true;
      i = end;
      continue;
    }
    if (c === '"') {
      const close = src.indexOf('"', i + 1);
      const end = cmd ? (close < 0 ? src.length : close) : psQuoteEnd(src, i);
      let text = '';
      for (let k = i + 1; k < end; k++) {
        const d = src[k];
        if (cmd) { text += d; continue; }
        if (d === BACKTICK) { text += src[++k] || ''; continue; }
        if (d === '"' && src[k + 1] === '"') { text += '"'; k++; continue; }
        if (d === '$' && src[k + 1] === '(') {
          const inner = psClose(src, k + 1);
          segment.substitutions.push(src.slice(k + 2, inner));
          text += src.slice(k, inner + 1); dynamic = true; k = inner;
          continue;
        }
        if (d === '$' && /[\w{:?^$]/.test(src[k + 1] || '')) dynamic = true;
        text += d;
      }
      add(text); quoted = true;
      i = end;
      continue;
    }
    if (!cmd && (c === '$' || c === '@') && src[i + 1] === '(') {
      const end = psClose(src, i + 1);
      segment.substitutions.push(src.slice(i + 2, end));
      add(src.slice(i, end + 1)); dynamic = true;
      i = end;
      continue;
    }
    if (!cmd && c === '$' && src[i + 1] === '{') {
      const close = src.indexOf('}', i + 2);
      const end = close < 0 ? src.length : close;
      add(src.slice(i, end + 1)); dynamic = true;
      i = end;
      continue;
    }
    if (c === '(' || (!cmd && c === '{')) {
      const end = psClose(src, i);
      segment.substitutions.push(src.slice(i + 1, end));
      add(src.slice(i, end + 1)); dynamic = true;
      i = end;
      continue;
    }
    if (c === '>' || (c === '<' && !cmd)) {
      // "2>file", "*>file": the stream number is not a word.
      if (started && !quoted && /^[\d*]$/.test(word)) { word = ''; last = ''; started = false; }
      endWord();
      const input = c === '<';
      if (!input && src[i + 1] === '>') i++;
      if (!input && src[i + 1] === '&') { i++; while (/\d/.test(src[i + 1] || '')) i++; continue; }
      redirect = input ? 'in' : 'out';
      continue;
    }
    if (c === '|') { if (src[i + 1] === '|') { i++; endPipeline(); } else endSegment(); continue; }
    if (c === '&') {
      if (src[i + 1] === '&') { i++; endPipeline(); continue; }
      // "& tool args" calls a command; a lone "&" elsewhere ends the statement.
      if (!cmd && !started && !segment.words.length) continue;
      endPipeline();
      continue;
    }
    if (!cmd && c === ',') { endWord(); joined = true; continue; }
    // "$name = …", "$name += …" at the start of a statement (about_Assignment_Operators): the
    // command starts after the operator; segment.assigned names the variable.
    const operator = !cmd && !pipeline.length && !quoted && !redirect && !tried && '=+-*/%?'.includes(c) ? ASSIGNMENT.exec(src.slice(i, i + 3)) : null;
    if (operator) {
      tried = started; // a word is tested once: one that failed cannot become a variable by growing
      const target = started && !segment.words.length ? word : !started && segment.words.length === 1 && !segment.words[0].quoted && !segment.words[0].redirect ? segment.words[0].text : null;
      const variable = target === null ? null : ASSIGNED_VARIABLE.exec(target);
      if (variable) {
        segment.words.length = 0;
        segment.assigned = { name: (variable[1] || variable[2] || '').toLowerCase(), compound: operator[0] !== '=' };
        word = ''; last = ''; started = false; dynamic = false; tried = false;
        i += operator[0].length - 1;
        continue;
      }
    }
    if (!cmd && c === '$' && /[\w:?^$]/.test(src[i + 1] || '')) dynamic = true;
    add(c);
  }
  endPipeline();
  return pipelines;
}
const ASSIGNMENT = /^(?:=|\+=|-=|\*=|\/=|%=|\?\?=)/;
// The variable an assignment sets: $name or ${name} (name: its text), or a scoped or typed one ($env:X, [int]$n).
const ASSIGNED_VARIABLE = /^(?:\[[^\]]+\])?\$(?:(\w+)|\{(\w+)\}|[\w:]+)$/;

// True when command contains an unquoted PowerShell here-string (@'...\n'@ / @"...\n"@)
// at a lexical boundary or an unquoted PowerShell call operator (& '...' / & "...") at
// statement start. Skips single/double quoted strings and # comments so Bash expressions
// like `echo "$@"\n` are never misclassified as PowerShell.
function hasPowerShellSyntax(command) {
  const src = String(command || '');
  let atStatementStart = true;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r') continue;
    if (c === '\n' || c === ';') { atStatementStart = true; continue; }
    if (c === '#' && (i === 0 || /[\s;(]/.test(src[i - 1]))) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++;
      continue;
    }
    if (c === "'") {
      atStatementStart = false;
      const end = src.indexOf("'", i + 1);
      i = end < 0 ? src.length : end;
      continue;
    }
    if (c === '"') {
      atStatementStart = false;
      for (i = i + 1; i < src.length; i++) {
        if (src[i] === '\\') { i++; continue; }
        if (src[i] === '"') break;
      }
      continue;
    }
    if (c === '@' && (i === 0 || /[\s=(,;|{]/.test(src[i - 1])) && hereStringEnd(src, i) >= 0) {
      return true;
    }
    if (atStatementStart && c === '&' && src[i + 1] !== '&' && /^[ \t]+['"]/.test(src.slice(i + 1, i + 32))) {
      return true;
    }
    atStatementStart = false;
  }
  return false;
}

// The dialect a command is written in: 'powershell' when it uses PowerShell here-strings
// (@'...'@ / @"..."@), PowerShell call operator (& '...'), a cmdlet (Verb-Noun), or a
// PowerShell alias with a full declared parameter; else 'bash'.
function detectDialect(command) {
  if (typeof command !== 'string' || command.length > MAX_COMMAND_LENGTH) return 'bash';
  // "<<" opens a heredoc or here-string only in a posix shell (PowerShell has no such
  // operator), so its body — text for another program — is never read for cmdlets.
  if (command.includes('<<') && parseShell(command).some(pipeline => pipeline.some(segment => segment.heredocs.length))) return 'bash';
  return hasPowerShellSyntax(command) || hasCmdlet(command, 0) ? 'powershell' : 'bash';
}
// Whether a command word of the code is a cmdlet (or an alias with a declared parameter),
// also inside its blocks and parentheses (if (…) { … }, try { … }, function f { … }).
function hasCmdlet(code, depth) {
  for (const pipeline of parsePowerShell(code)) {
    for (const segment of pipeline) {
      const info = describe(segment);
      if (info.verbWord && isCmdletName(info.verbWord.text)) return true;
      const spec = cmdletSyntax(info.verb, 'powershell');
      if (spec && !CMDLETS[info.verb] && info.args.some(w => namesParameter(spec, w))) return true;
      if (depth < MAX_DEPTH && segment.substitutions.some(inner => hasCmdlet(inner, depth + 1))) return true;
    }
  }
  return false;
}
// Whether a word is "-Name" for a parameter the cmdlet declares, written in full.
function namesParameter(spec, w) {
  const param = isParameterWord(w) ? PARAMETER_WORD.exec(w.text) : null;
  if (!param) return false;
  const typed = param[1].toLowerCase();
  const names = [...(spec.paths || []), ...(spec.positional || []), ...(spec.switches || []), ...(spec.values || []),
    ...Object.keys(spec.aliases || {}), ...COMMON_SWITCHES, ...COMMON_VALUES];
  return names.some(name => name.toLowerCase() === typed);
}

// The PowerShell code "powershell -Command ..." runs: the words after -Command (or any
// prefix PowerShell accepts), else each argument with spaces.
const POWERSHELL_COMMAND_FLAG = /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i;
function powershellScripts(info) {
  const flag = info.args.findIndex(w => POWERSHELL_COMMAND_FLAG.test(w.text));
  if (flag >= 0) return info.args.length > flag + 1 ? [info.args.slice(flag + 1).map(w => w.text).join(' ')] : [];
  if (info.args.some(w => /^-(?:f|file|e|enc|encodedcommand)$/i.test(w.text))) return [];
  return info.args.filter(w => /\s/.test(w.text.trim())).map(w => w.text);
}

// cmd.exe and PowerShell strings for the .crabshell analysis: every .crabshell path named,
// and whether the command's syntax writes it.
function analyzeWindowsCommand(text, { cmd = false, depth = 0 } = {}) {
  const found = [];
  for (const pipeline of parsePowerShell(text, { cmd })) {
    for (const segment of pipeline) {
      const info = describe(segment);
      const dialect = cmd ? 'bash' : 'powershell';
      const writes = segmentWrites(info, dialect);
      const removal = removesOnly(info, dialect), makesFolder = NOT_FILE_WRITES.has(info.verb);
      for (const w of segment.words) {
        if (info.leading.has(w)) continue;
        const bySyntax = w.redirect !== 'out' && writes.has(w);
        for (const text of bySyntax ? writes.get(w) : [w.text]) {
          if (isPathToken(text)) found.push({ path: text, write: w.redirect === 'out' || bySyntax, remove: bySyntax && removal, folder: bySyntax && makesFolder });
        }
      }
      if (depth < MAX_DEPTH) for (const inner of segment.substitutions) found.push(...analyzeWindowsCommand(inner, { cmd, depth: depth + 1 }));
    }
  }
  return found;
}

// --- entry point -----------------------------------------------------------

// --- any path a command writes (D214 work gate) ----------------------------

// Creating a folder changes no file; a null device is no file.
const NOT_FILE_WRITES = new Set(['mkdir', 'md']);
const NULL_DEVICE = /^(?:\/dev\/null|nul|NUL|\$null)$/;
// A word that can name a file: no option, URL, unresolved variable or shell syntax.
const fileToken = text => Boolean(text) && !/[\r\n|()^<>]/.test(text) && !/^[-$&]/.test(text) && !/:\/\//.test(text) && !/\$\{?\w/.test(text);
// A word with no letter or digit is syntax ("{}", ";", "+"), unless it is made only of
// path characters (".", "..", "/", "~", "*": the current folder, its parent, a glob).
const syntaxWord = text => !/[\p{L}\p{N}]/u.test(text) && !/^[./\\~*?]+$/.test(text);
const absolutePath = text => /^(?:[/\\~]|[A-Za-z]:[/\\])/.test(text);
// A path against the folder the command is in: '' = where it started (left relative),
// null = unknown (a relative path is then not returned).
function inFolder(base, text) {
  if (absolutePath(text) || base === '') return text;
  return base === null ? null : joinPath(base, text);
}

// The folder a cd, pushd, popd, Set-Location, Push-Location or Pop-Location moves to:
// { base, stack } after it, or null when the command is none of them.
const POSIX_LOCATION = new Set(['cd', 'chdir', 'pushd', 'popd']);
function moveFolder(info, dialect, place) {
  const verb = dialect === 'powershell' && CMDLET_ALIASES[info.verb] ? CMDLET_ALIASES[info.verb] : info.verb;
  const literal = w => w && !w.dynamic && !/^~|[*?[]/.test(w.text) && w.text !== '-';
  let target;
  // pushd -n and popd -n change the stack only (bash help pushd): the folder stays.
  if ((verb === 'pushd' || verb === 'popd') && info.args.some(w => w.text === '-n')) return { base: place.base, stack: place.stack };
  if (verb === 'pop-location' || verb === 'popd') {
    const stack = place.stack.slice();
    return { base: stack.length ? stack.pop() : null, stack };
  }
  if (LOCATION_CMDLETS[verb]) {
    const bound = bindCmdlet(LOCATION_CMDLETS[verb], info.args);
    const value = ['Path', 'LiteralPath'].map(name => (bound.get(name) || [])[0]).find(Boolean);
    target = value && !value.word.dynamic && literal({ text: value.text }) ? value.text : undefined;
  } else if (POSIX_LOCATION.has(verb)) {
    // cd [-L|-P [-e]] [-@] [--] dir; pushd [-n] [dir | +N | -N] (bash help): no option takes a value.
    const operand = readOptions({}, info.args).operands[0];
    target = literal(operand) && !/^[+-]\d+$/.test(operand.text) ? operand.text : undefined;
  } else return null;
  const next = target === undefined ? null : inFolder(place.base, target);
  const pushes = verb === 'push-location' || verb === 'pushd';
  return { base: next, stack: pushes ? [...place.stack, place.base] : place.stack };
}

// A cleanup must be a standalone removal of a literal path. A redirect, expansion
// or another command must never inherit the removal's treatment in the work gate.
function isLiteralRemoval(command, dialect) {
  if (typeof command !== 'string' || command.length > MAX_COMMAND_LENGTH) return false;
  if ((dialect || detectDialect(command)) !== 'bash') return false;
  const pipelines = parseShell(command);
  if (pipelines.length !== 1 || pipelines[0].length !== 1) return false;
  const [segment] = pipelines[0];
  if (segment.words.some(w => w.dynamic || w.redirect || /[*?[\]{}]/.test(w.text))) return false;
  const info = describe(segment);
  return info.verbWord === segment.words[0] && (info.verb === 'rm' || info.verb === 'rmdir') &&
    pathOperands(info).length === 1;
}

// Follows the folder a command is in, pipeline by pipeline: enter() before a pipeline is
// read (a "( … )" subshell starts and ends in the folder outside it), leave() after it (a
// cd, pushd or popd standing alone moves the folder for what follows). base: '' = where
// the command started, a path after literal moves, null after a move that cannot be read.
function folderWalk(start) {
  const place = { base: start, stack: [], level: 0, saved: [] };
  return {
    get base() { return place.base; },
    enter(pipeline) {
      const level = pipeline.depth || 0;
      while (place.level < level) { place.saved.push({ base: place.base, stack: place.stack }); place.level++; }
      while (place.level > level) { Object.assign(place, place.saved.pop()); place.level--; }
    },
    leave(pipeline, infos, dialect) {
      if (pipeline.length !== 1) return;
      const moved = moveFolder(infos[0], dialect, place);
      if (moved) Object.assign(place, moved);
    },
  };
}

// Puts what the caller knows about folders into the words: folders = { NAME: path } for
// variables whose value is known (core/path-policy knownFolders), "~" (folders.HOME), and
// the current folder ($PWD, $(pwd)) as ".", so the path is placed like any relative one.
// A word left with no other variable is no longer dynamic.
function resolveKnownFolders(pipelines, folders, dialect) {
  const ps = dialect === 'powershell';
  const names = Object.keys(folders);
  const values = new Map(names.map(name => [name.toUpperCase(), folders[name]]));
  const env = ps ? '(?:env:)?' : '';
  const known = names.length
    ? new RegExp('\\$\\{' + env + '(' + names.join('|') + ')\\}|\\$' + env + '(' + names.join('|') + ')(?!\\w)', ps ? 'gi' : 'g') : null;
  const here = ps ? /\$\{PWD\}|\$PWD(?!\w)|\$\((?:pwd|gl|Get-Location)\)/gi : /\$\{PWD\}|\$PWD(?!\w)|\$\(pwd\)|\x60pwd\x60/g;
  for (const pipeline of pipelines) {
    for (const segment of pipeline) {
      for (const w of segment.words) {
        if (!/[$~\x60]/.test(w.text)) continue;
        let text = w.text.replace(here, '.');
        if (known) text = text.replace(known, (whole, braced, bare) => values.get((braced || bare).toUpperCase()));
        if (folders.HOME) text = text.replace(/^~(?=[/\\]|$)/, () => folders.HOME);
        if (text === w.text) continue;
        w.text = text;
        if (!/[$\x60]/.test(text)) w.dynamic = false;
      }
    }
  }
}

// PowerShell variables set to a literal earlier in the command ($f = 'a.md'; Set-Content $f)
// are put into the later words that use them; a variable set from anything else is unknown
// again. Returns the variables known at the end (Map of lower-case name -> text).
const PS_VARIABLE = /\$\{(\w+)\}|\$(\w+)(?![\w:])/g;
function inlinePowerShellVariables(pipelines, seed) {
  const vars = new Map(seed || []);
  const use = w => {
    if (!w.dynamic || !w.text.includes('$')) return;
    let unknown = false;
    const text = w.text.replace(PS_VARIABLE, (whole, braced, bare) => {
      const name = (braced || bare).toLowerCase();
      if (vars.has(name)) return vars.get(name);
      unknown = true;
      return whole;
    });
    if (text === w.text) return;
    w.text = text;
    if (!unknown && !/[$(\x60]/.test(text)) w.dynamic = false;
  };
  for (const pipeline of pipelines) {
    for (const segment of pipeline) segment.words.forEach(use);
    const assigned = pipeline[0] && pipeline[0].assigned;
    if (!assigned || !assigned.name) continue;
    const words = pipeline[0].words;
    const literal = !assigned.compound && pipeline.length === 1 && words.length === 1 && !words[0].dynamic && !words[0].redirect && !pipeline[0].substitutions.length;
    if (literal) vars.set(assigned.name, words[0].text);
    else vars.delete(assigned.name);
  }
  return vars;
}

// .NET file calls in PowerShell code ([IO.File]::WriteAllText('a.md', …)), by the positions
// of the arguments that name a written file.
// By type (System.IO, .NET API reference): File's static methods, and a StreamWriter made
// from a path ("new"). A method named …Async takes the same leading arguments.
const DOTNET_FILE_CALL = /\[(?:System\.)?(IO\.\w+)\]::([A-Za-z]+)\s*\(/gi;
const DOTNET_FILE_WRITES = {
  'io.file': { writealltext: [0], writealllines: [0], writeallbytes: [0], appendalltext: [0], appendalllines: [0],
    appendtext: [0], create: [0], createtext: [0], openwrite: [0], delete: [0], copy: [1], move: [0, 1], replace: [0, 1, 2] },
  'io.streamwriter': { new: [0] },
};
// The words of the first statement of PowerShell code (a call's arguments).
const argumentWords = code => { const call = parsePowerShell(code); return call.length && call[0].length ? call[0][0].words : []; };
// New-Object <type> <arguments>, New-Object <type>(<arguments>), -TypeName <type> -ArgumentList <arguments>.
const NEW_OBJECT = { positional: ['TypeName', 'ArgumentList'], switches: ['Strict'], values: ['TypeName', 'ArgumentList', 'Property', 'ComObject'] };
function newObjectTargets(info) {
  if (info.verb !== 'new-object') return [];
  const bound = bindCmdlet(NEW_OBJECT, info.args);
  const type = (bound.get('TypeName') || [])[0];
  const call = type ? /^(?:System\.)?(IO\.\w+)(?:\(([\s\S]*)\))?$/i.exec(type.text) : null;
  const slots = call && (DOTNET_FILE_WRITES[call[1].toLowerCase()] || {}).new;
  if (!slots) return [];
  const args = call[2] !== undefined ? argumentWords(call[2]) : (bound.get('ArgumentList') || []).map(item => item.word);
  return slots.filter(slot => args[slot] && !args[slot].dynamic).map(slot => ({ word: type.word, path: args[slot].text }));
}
function dotnetFileTargets(word) {
  const out = [];
  if (!word.dynamic || !word.text.includes('::')) return out;
  DOTNET_FILE_CALL.lastIndex = 0;
  let match;
  while ((match = DOTNET_FILE_CALL.exec(word.text)) !== null) {
    const name = match[2].toLowerCase().replace(/async$/, '');
    const slots = (DOTNET_FILE_WRITES[match[1].toLowerCase()] || {})[name];
    if (!slots) continue;
    const open = match.index + match[0].length - 1;
    const args = argumentWords(word.text.slice(open + 1, psClose(word.text, open)));
    for (const slot of slots) if (args[slot] && !args[slot].dynamic) out.push({ path: args[slot].text, remove: name === 'delete' });
  }
  return out;
}

// Every path a command writes: [{ path, remove, unknownFolder }]. path is placed in the
// folder the command was in at that point (as written when it started there); remove: the
// command only removes it; unknownFolder: a relative path named after a move that cannot be
// read, left as written. options: { dialect, depth, base, folders, psVars }.
function shellWrites(command, { dialect, depth = 0, base = '', folders, psVars }) {
  const walk = folderWalk(base);
  const found = [];
  const pipelines = dialect === 'powershell' ? parsePowerShell(command) : parseShell(command);
  if (folders) resolveKnownFolders(pipelines, folders, dialect);
  const variables = dialect === 'powershell' ? inlinePowerShellVariables(pipelines, psVars) : undefined;
  for (const pipeline of pipelines) {
    walk.enter(pipeline);
    const infos = pipeline.map(describe);
    // "... | xargs rm", "... | xargs sed -i": the paths listed upstream are the ones changed.
    const xargsWriter = infos.findIndex(info => info.viaXargs && changesFiles(info.verb, info.args) && !NOT_FILE_WRITES.has(info.verb));
    const xargsRemoves = xargsWriter >= 0 && REMOVAL_VERBS.has(infos[xargsWriter].verb);
    pipeline.forEach((segment, index) => {
      const info = infos[index];
      const inner = (text, innerDialect) => {
        if (depth < MAX_DEPTH) found.push(...shellWrites(text, { dialect: innerDialect, depth: depth + 1, base: walk.base, folders, psVars: variables }));
      };
      const position = new Map(segment.words.map((w, at) => [w, at]));
      const entries = [];
      const add = (word, text, remove) => entries.push({ at: position.has(word) ? position.get(word) : segment.words.length, text, remove });
      const scripts = scriptWords(info.verb, info.args);
      const upstream = upstreamPaths(info, xargsWriter > index, false);
      for (const w of segment.words) {
        if (w.redirect === 'out') add(w, w.text, false);
        else if (!w.redirect && upstream(w) && !info.leading.has(w) && !scripts.has(w)) add(w, wordValue(w.text).value, xargsRemoves);
      }
      // xargs fed by its own heredoc or here-string takes its names from that text.
      if (index === xargsWriter) for (const body of segment.heredocs) for (const name of body.split(/\s+/)) add(null, name, xargsRemoves);
      if (SHELLS.has(info.verb)) {
        for (const w of info.args) if (/[\s;]/.test(w.text.trim())) inner(w.text, 'bash');
      } else if (POWERSHELLS.has(info.verb)) {
        for (const script of powershellScripts(info)) inner(script, 'powershell');
      } else if (!NOT_FILE_WRITES.has(info.verb)) {
        const removal = removesOnly(info, dialect);
        for (const item of pathOperands(info, dialect)) add(item.word, item.path, removal);
      }
      if (dialect === 'powershell') {
        for (const w of segment.words) for (const item of dotnetFileTargets(w)) add(w, item.path, item.remove);
        for (const item of newObjectTargets(info)) add(item.word, item.path, false);
      }
      entries.sort((x, y) => x.at - y.at);
      for (const entry of entries) {
        const { text, remove } = entry;
        // The replace string of "xargs -I R" alone is each name handed over (read upstream), not a path.
        if (!text || text === info.placeholder || NULL_DEVICE.test(text) || /^&\d$|^-$/.test(text) || !fileToken(text) || syntaxWord(text)) continue;
        const placed = inFolder(walk.base, text);
        found.push({ path: placed === null ? text : placed, remove: Boolean(remove), unknownFolder: placed === null });
      }
      for (const text of segment.substitutions) inner(text, dialect);
    });
    walk.leave(pipeline, infos, dialect);
  }
  return found;
}

// The paths a command writes, as written (relative or absolute), whatever folder they
// are in: redirect targets and the words each writing command's syntax puts in a path
// slot (POSIX_SYNTAX, CMDLETS), also inside bash -c strings, powershell -Command strings
// and $( ... ). A relative path after a literal cd is returned below that folder; after a
// cd to a variable it is not returned. Best effort: files written by programs it runs
// (node gen.js, git apply, npm) are not seen. [] for a command that writes nothing.
// options.dialect: 'bash' or 'powershell' when the caller knows the shell; by default a
// command whose command word is a cmdlet (Verb-Noun) is read as PowerShell.
function writtenShellPaths(command, options = {}) {
  if (typeof options === 'number') options = { depth: options };
  if (typeof command !== 'string' || !command || command.length > MAX_COMMAND_LENGTH) return [];
  const dialect = options.dialect || detectDialect(command);
  return shellWrites(command, { dialect, depth: options.depth || 0, base: options.base === undefined ? '' : options.base })
    .filter(item => !item.unknownFolder).map(item => item.path);
}

// Returns [{ path, write, base, remove, folder }] for every .crabshell path the command
// names. base: the folder the command was in when it named the path ('' = where it started,
// null = after a move that cannot be read); remove: the write only removes it; folder: it
// only makes a folder. options: { dialect, base, folders } (folders: see resolveKnownFolders).
function analyzeBashCommand(command, depth = 0, vars = new Map(), options = {}) {
  if (typeof command !== 'string' || !command || command.length > MAX_COMMAND_LENGTH || !MENTIONS.test(command)) return [];
  const dialect = options.dialect === 'powershell' ? 'powershell' : 'bash';
  const walk = folderWalk(options.base === undefined ? '' : options.base);
  const pipelines = dialect === 'powershell' ? parsePowerShell(command) : parseShell(command);
  if (options.folders) resolveKnownFolders(pipelines, options.folders, dialect);
  const found = [];
  const push = items => { for (const item of items) found.push(item.base === undefined ? { ...item, base: walk.base } : item); };
  const inside = extra => ({ base: walk.base, folders: options.folders, ...extra });
  for (const pipeline of pipelines) {
    walk.enter(pipeline);
    const infos = pipeline.map(describe);
    // "... | xargs rm", "... | xargs sed -i": the paths listed upstream are the ones changed.
    const xargsWriter = infos.findIndex(info => info.viaXargs && changesFiles(info.verb, info.args));
    const xargsRemoves = xargsWriter >= 0 && REMOVAL_VERBS.has(infos[xargsWriter].verb);
    pipeline.forEach((segment, index) => {
      const info = infos[index];
      if (!info.verbWord && info.plain.length) {
        for (const w of info.plain) {
          const assignment = /^([A-Za-z_]\w*)=(.*)$/.exec(w.text);
          if (assignment) vars.set(assignment[1], [assignment[2]]);
        }
      }
      if (info.verb === 'export') {
        for (const w of info.args) {
          const assignment = /^([A-Za-z_]\w*)=(.*)$/.exec(w.text);
          if (assignment) vars.set(assignment[1], [assignment[2]]);
        }
      }
      if (info.verb === 'for' && info.args[1] && info.args[1].text === 'in') {
        vars.set(info.args[0].text, info.args.slice(2).map(w => w.text));
        return;
      }
      const writes = segmentWrites(info, dialect);
      const removal = removesOnly(info, dialect), makesFolder = NOT_FILE_WRITES.has(info.verb);
      const scripts = scriptWords(info.verb, info.args);
      const upstream = upstreamPaths(info, xargsWriter > index, true);
      const isShell = SHELLS.has(info.verb), isPowerShell = POWERSHELLS.has(info.verb), isCmd = info.verb === 'cmd';
      const isInterpreter = INTERPRETERS.has(info.verb);
      for (const w of segment.words) {
        // A sed script is not code; the script of an interpreter (perl -e) is read as its code below.
        if (info.leading.has(w) || (scripts.has(w) && !INTERPRETERS.has(info.verb)) || (!MENTIONS.test(w.text) && !w.text.includes('$'))) continue;
        if (isCmd || isPowerShell) { if (!w.redirect && depth < MAX_DEPTH) push(analyzeWindowsCommand(w.text, { cmd: isCmd, depth: depth + 1 })); continue; }
        // An interpreter argument with spaces or statements is code, not a file name.
        if ((isShell || isInterpreter) && !w.redirect && /[\s;]/.test(w.text.trim())) {
          if (depth < MAX_DEPTH) {
            push(isShell ? analyzeBashCommand(w.text, depth + 1, vars, inside({ dialect: 'bash' }))
              : analyzeCode(w.text, depth + 1, vars, inside({ interpreter: info.verb })));
          }
          continue;
        }
        const bySyntax = !w.redirect && writes.has(w);
        const byXargs = !w.redirect && upstream(w);
        // A written word names the paths its command's syntax gives (the word's own text for a read).
        const named = bySyntax ? writes.get(w) : [wordValue(w.text).value];
        for (const text of named.flatMap(value => expand(value, vars))) {
          if (isPathToken(text)) {
            push([{ path: text, write: w.redirect === 'out' || bySyntax || byXargs,
              remove: bySyntax ? removal : byXargs && xargsRemoves, folder: bySyntax && makesFolder && !byXargs }]);
          } else if (isInterpreter && !w.redirect && depth < MAX_DEPTH && MENTIONS.test(text)) {
            push(analyzeCode(text, depth + 1, vars, inside({ interpreter: info.verb })));
          }
        }
      }
      // Heredoc bodies are code for the interpreter that reads them, here or downstream.
      const reader = segment.heredocs.length && depth < MAX_DEPTH
        ? infos.slice(index).find(item => SHELLS.has(item.verb) || INTERPRETERS.has(item.verb) || POWERSHELLS.has(item.verb)) : null;
      for (const body of segment.heredocs) {
        if (!reader) continue;
        if (SHELLS.has(reader.verb)) push(analyzeBashCommand(body, depth + 1, vars, inside({ dialect: 'bash' })));
        else if (POWERSHELLS.has(reader.verb)) push(analyzeWindowsCommand(body, { depth: depth + 1 }));
        else push(analyzeCode(body, depth + 1, vars, inside({ interpreter: reader.verb })));
      }
      for (const inner of segment.substitutions) {
        if (depth < MAX_DEPTH) push(analyzeBashCommand(inner, depth + 1, vars, inside({ dialect })));
      }
    });
    walk.leave(pipeline, infos, dialect);
  }
  return found;
}

// Everything a command writes, for a caller that judges each target by where it lands:
// [{ path, remove, unknownFolder }] — the syntax reading (shellWrites) together with the
// .crabshell paths that code handed to interpreters and shell variables write
// (analyzeBashCommand), each placed in the folder the command was in at that point.
// options: { dialect, folders } (folders: { NAME: path } for known folder variables).
function shellWriteTargets(command, options = {}) {
  if (typeof command !== 'string' || !command || command.length > MAX_COMMAND_LENGTH) return [];
  const dialect = options.dialect || detectDialect(command);
  const targets = shellWrites(command, { dialect, folders: options.folders });
  for (const item of analyzeBashCommand(command, 0, new Map(), { dialect, folders: options.folders })) {
    if (!item.write || item.folder) continue;
    const placed = inFolder(item.base, item.path);
    targets.push({ path: placed === null ? item.path : placed, remove: Boolean(item.remove), unknownFolder: placed === null });
  }
  return targets;
}

// The dialect a shell tool's commands are written in, from the tool's name ("PowerShell"
// → 'powershell'); undefined lets the command's own words decide (detectDialect).
function toolDialect(toolName) {
  return POWERSHELLS.has(String(toolName || '').toLowerCase()) ? 'powershell' : undefined;
}

module.exports = { analyzeBashCommand, detectDialect, isLiteralRemoval, isPathToken, parsePowerShell, parseShell, pathOperands, shellWriteTargets, toolDialect, writtenShellPaths };
