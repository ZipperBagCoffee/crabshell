'use strict';

// Which files one shell command writes. The command is read the way its shell reads it
// (quotes, escapes, comments, heredocs, redirects, pipelines, command substitution), and each
// command's own syntax says which of its words are written. Files written by a program the
// command runs (node gen.js, python -c, git apply, tar) are not seen: a caller that must know
// them looks at the files. The commands listed here are the writing commands found in 271,496
// real commands of Claude Code sessions (D242).

const path = require('path');

const MAX_COMMAND_LENGTH = 1024 * 1024;
const MAX_DEPTH = 3;

// --- reading a bash command ------------------------------------------------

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

// --- reading a PowerShell command -----------------------------------------------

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

// A PowerShell command read into the same pipelines as
// parseShell: backslashes are literal; a backtick escapes; '...' and "..."
// group words; "( ... )", "$( ... )", "@( ... )" and "{ ... }" are code run here
// (substitutions); "a, b" is one argument (the next word is marked joined); words mark
// quoted and dynamic (a variable or code whose value is known only when it runs).
function parsePowerShell(command) {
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
    if (c === '\n' || c === ';') { endPipeline(); continue; }
    if (/[ \t\r\f]/.test(c)) { endWord(); continue; }
    if (c === BACKTICK) {
      if (/^\r?\n/.test(src.slice(i + 1, i + 3))) { endWord(); i += src[i + 1] === '\r' ? 2 : 1; }
      else if (i + 1 < src.length) add(src[++i]);
      continue;
    }
    if (!started && c === '<' && src[i + 1] === '#') { const end = src.indexOf('#>', i + 2); i = end < 0 ? src.length : end + 1; continue; }
    if (!started && c === '#') { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    const here = (!started || last === '=') ? hereStringEnd(src, i) : -1;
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
    if (c === "'") {
      const end = psQuoteEnd(src, i);
      add(src.slice(i + 1, end).replace(/''/g, "'")); quoted = true;
      i = end;
      continue;
    }
    if (c === '"') {
      const end = psQuoteEnd(src, i);
      let text = '';
      for (let k = i + 1; k < end; k++) {
        const d = src[k];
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
    if ((c === '$' || c === '@') && src[i + 1] === '(') {
      const end = psClose(src, i + 1);
      segment.substitutions.push(src.slice(i + 2, end));
      add(src.slice(i, end + 1)); dynamic = true;
      i = end;
      continue;
    }
    if (c === '$' && src[i + 1] === '{') {
      const close = src.indexOf('}', i + 2);
      const end = close < 0 ? src.length : close;
      add(src.slice(i, end + 1)); dynamic = true;
      i = end;
      continue;
    }
    if (c === '(' || c === '{') {
      const end = psClose(src, i);
      segment.substitutions.push(src.slice(i + 1, end));
      add(src.slice(i, end + 1)); dynamic = true;
      i = end;
      continue;
    }
    if (c === '>' || c === '<') {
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
      if (!started && !segment.words.length) continue;
      endPipeline();
      continue;
    }
    if (c === ',') { endWord(); joined = true; continue; }
    // "$name = …", "$name += …" at the start of a statement (about_Assignment_Operators): the
    // command starts after the operator; segment.assigned names the variable.
    const operator = !pipeline.length && !quoted && !redirect && !tried && '=+-*/%?'.includes(c) ? ASSIGNMENT.exec(src.slice(i, i + 3)) : null;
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
    if (c === '$' && /[\w:?^$]/.test(src[i + 1] || '')) dynamic = true;
    add(c);
  }
  endPipeline();
  return pipelines;
}
const ASSIGNMENT = /^(?:=|\+=|-=|\*=|\/=|%=|\?\?=)/;
// The variable an assignment sets: $name or ${name} (name: its text), or a scoped or typed one ($env:X, [int]$n).
const ASSIGNED_VARIABLE = /^(?:\[[^\]]+\])?\$(?:(\w+)|\{(\w+)\}|[\w:]+)$/;

// --- what a command writes ----------------------------------------------------

const PATH = ['path', 'literalpath'];
// writes: which operands are written ('all', 'last', 'second'; none when absent).
// outputs: options whose value is written instead; values: options whose value is no file.
// removes: it only deletes; folder: it only makes a folder.
const COMMANDS = {
  rm: { writes: 'all', removes: true },
  rmdir: { writes: 'all', removes: true },
  mkdir: { writes: 'all', folder: true, values: ['-m', '--mode'] },
  touch: { writes: 'all', values: ['-d', '--date', '-t', '-r', '--reference'] },
  tee: { writes: 'all' },
  mv: { writes: 'all' },
  cp: { writes: 'last', outputs: ['-t', '--target-directory'] },
  ln: { writes: 'last' },
  robocopy: { writes: 'second' },
  curl: { outputs: ['-o', '--output'] },
};
// PowerShell cmdlets by their parameters (Get-Help <cmdlet>): written: the parameters that
// name a written file; positions: the parameters its bare words fill, in order; child: the
// parameter that names the new file below the written path.
const CMDLETS = {
  'remove-item': { written: PATH, positions: ['path'], removes: true },
  'set-content': { written: PATH, positions: ['path', 'value'] },
  'add-content': { written: PATH, positions: ['path', 'value'] },
  'clear-content': { written: PATH, positions: ['path'] },
  'out-file': { written: ['filepath', ...PATH], positions: ['filepath'] },
  'tee-object': { written: ['filepath', ...PATH], positions: ['filepath'] },
  'new-item': { written: ['path'], positions: ['path', 'value'], child: 'name' },
  'copy-item': { written: ['destination'], positions: ['path', 'destination'] },
  'move-item': { written: [...PATH, 'destination'], positions: ['path', 'destination'] },
  'rename-item': { written: PATH, positions: ['path', 'newname'] },
  'expand-archive': { written: ['destinationpath'], positions: ['path', 'destinationpath'] },
  'invoke-webrequest': { written: ['outfile'], positions: ['uri'] },
};
// Get-Alias, for the cmdlets above and Set-Location.
const ALIASES = {
  rm: 'remove-item', ri: 'remove-item', del: 'remove-item', erase: 'remove-item', rd: 'remove-item', rmdir: 'remove-item',
  sc: 'set-content', ac: 'add-content', clc: 'clear-content', tee: 'tee-object', ni: 'new-item', iwr: 'invoke-webrequest',
  cp: 'copy-item', cpi: 'copy-item', copy: 'copy-item', mv: 'move-item', mi: 'move-item', move: 'move-item', ren: 'rename-item', rni: 'rename-item',
  chdir: 'cd', sl: 'cd', 'set-location': 'cd', 'push-location': 'pushd', 'pop-location': 'popd',
};
// Parameters of those cmdlets that take no value; any other -Name takes the next word.
const SWITCHES = new Set(['recurse', 'force', 'append', 'nonewline', 'noclobber', 'passthru', 'container', 'asbytestream',
  'usebasicparsing', 'verbose', 'whatif', 'confirm']);
const SHELLS = new Set(['bash', 'sh', 'zsh']);
const WINDOWS_SHELLS = new Set(['powershell', 'pwsh']);
// Words that stand before a command in a script.
const BEFORE_COMMAND = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'nohup', 'command', 'exec', 'sudo', 'env']);

const commandName = text => path.basename(String(text).replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase();

// { verb, args }: the command of a segment without redirects and the words before it.
function commandOf(segment, dialect) {
  const words = segment.words.filter(w => !w.redirect);
  let at = 0;
  while (words[at] && (/^[A-Za-z_]\w*=/.test(words[at].text) || BEFORE_COMMAND.has(words[at].text))) at++;
  const name = words[at] ? commandName(words[at].text) : '';
  return { verb: dialect === 'powershell' && ALIASES[name] || name, args: words.slice(at + 1) };
}

// The operands and the values of the options a rule names; an option may end a cluster ("-sSo file").
function readArguments(args, { outputs = [], values = [] } = {}) {
  const operands = [], written = [];
  for (let i = 0; i < args.length; i++) {
    const text = args[i].text;
    if (text === '--') { operands.push(...args.slice(i + 1)); break; }
    if (!/^-./.test(text)) { operands.push(args[i]); continue; }
    const [, name, value] = /^(--[^=]+)=([\s\S]*)$/.exec(text) || [];
    if (name) { if (outputs.includes(name)) written.push({ ...args[i], text: value }); continue; }
    const option = text.startsWith('--') ? text : '-' + text[text.length - 1];
    if (outputs.includes(option)) written.push(args[++i]);
    else if (values.includes(option)) i++;
  }
  return { operands, written: written.filter(Boolean) };
}

// sed writes its files only with -i; its first operand is the script unless -e or -f gives one.
function sedFiles(args) {
  const { operands } = readArguments(args, { values: ['-e', '--expression', '-f', '--file'] });
  if (!args.some(w => /^(?:-[A-Za-z]*i|--in-place)/.test(w.text))) return [];
  return args.some(w => /^(?:-[A-Za-z]*[ef]$|--(?:expression|file))/.test(w.text)) ? operands : operands.slice(1);
}

function cmdletFiles(rule, args) {
  const given = new Map(), bare = [];
  // PowerShell takes the start of a parameter's name for the whole name.
  const parameters = [...rule.positions, ...rule.written, rule.child, 'itemtype'].filter(Boolean);
  const whole = name => parameters.find(full => full.startsWith(name)) || [...SWITCHES].find(full => full.startsWith(name)) || name;
  for (let i = 0; i < args.length; i++) {
    const group = [args[i]];
    const [, typed, , value] = !args[i].quoted && /^-([A-Za-z]\w*)(:([\s\S]*))?$/.exec(args[i].text) || [];
    const name = typed && whole(typed.toLowerCase());
    if (name) {
      group.length = 0;
      if (value) group.push({ ...args[i], text: value });
      else if (!SWITCHES.has(name) && args[i + 1]) group.push(args[++i]);
    }
    while (args[i + 1] && args[i + 1].joined) group.push(args[++i]);
    if (name) given.set(name, group); else bare.push(group);
  }
  for (const name of rule.positions.filter(name => !given.has(name))) if (bare.length) given.set(name, bare.shift());
  const folder = (given.get('itemtype') || []).some(w => /^dir/i.test(w.text));
  const words = rule.written.flatMap(name => given.get(name) || []);
  const [child] = given.get(rule.child) || [];
  if (child) return { words: words.length ? words.map(w => ({ ...w, text: `${w.text}/${child.text}` })) : [child], folder };
  return { words, folder };
}

// [IO.File]::WriteAllText('a.md', ...) and File's other writing methods, by the argument that names the file.
const FILE_CALL = /\[(?:System\.)?IO\.File\]::(Write|Append|Create|Copy|Move|Delete)\w*\s*\(/gi;
const FILE_CALL_SLOTS = { copy: [1], move: [0, 1] };
function fileCalls(word) {
  const found = [];
  if (!word.dynamic || !word.text.includes('::')) return found;
  for (const call of word.text.matchAll(FILE_CALL)) {
    const open = call.index + call[0].length - 1, method = call[1].toLowerCase();
    const statement = parsePowerShell(word.text.slice(open + 1, psClose(word.text, open)))[0];
    const args = statement ? statement[0].words : [];
    for (const slot of FILE_CALL_SLOTS[method] || [0]) if (args[slot]) found.push({ word: args[slot], remove: method === 'delete' });
  }
  return found;
}

// The words one command writes: [{ word, remove, folder }].
function writtenWords(segment, { verb, args }, dialect) {
  const found = segment.words.filter(w => w.redirect === 'out').map(word => ({ word }));
  if (dialect === 'powershell') for (const w of segment.words) found.push(...fileCalls(w));
  const cmdlet = CMDLETS[verb], rule = COMMANDS[verb];
  if (cmdlet) {
    const { words, folder } = cmdletFiles(cmdlet, args);
    return found.concat(words.map(word => ({ word, remove: cmdlet.removes, folder })));
  }
  if (verb === 'sed') return found.concat(sedFiles(args).map(word => ({ word })));
  if (!rule) return found;
  const { operands, written } = readArguments(args, rule);
  const words = written.length ? written : rule.writes === 'all' ? operands
    : rule.writes === 'last' ? operands.slice(1).slice(-1) : rule.writes === 'second' ? operands.slice(1, 2) : [];
  return found.concat(words.map(word => ({ word, remove: rule.removes, folder: rule.folder })));
}

// --- where it writes ----------------------------------------------------------

const absolute = text => /^(?:[/\\~]|[A-Za-z]:[/\\])/.test(text);
// A path below the folder the command is in: '' = where it started, null = not known.
function below(base, text) {
  if (absolute(text) || base === '') return text;
  if (base === null) return null;
  const joined = path.posix.normalize(base.replace(/\\/g, '/') + '/' + text.replace(/\\/g, '/'));
  return /\\/.test(base) && !/\//.test(base) ? joined.replace(/\//g, '\\') : joined;
}
const NULL_DEVICE = /^(?:\/dev\/(?:null|std\w+)|nul|\$null)$/i;
const namesFile = text => Boolean(text) && !NULL_DEVICE.test(text) && !/[\r\n|()^<>]|:\/\/|\$\{?\w/.test(text) && !/^[-$&]/.test(text);

// Every path a command writes: [{ path, remove, folder }], each placed in the folder the
// command was in at that point (as written when it started there). A path that depends on a
// value known only when it runs is left out. remove: it is only deleted; folder: only a folder
// is made. options: { dialect, folders } (folders: { NAME: path } for variables with a known value).
function shellWriteTargets(command, { dialect, folders = {}, depth = 0, base = '', vars } = {}) {
  if (typeof command !== 'string' || !command || command.length > MAX_COMMAND_LENGTH) return [];
  const shell = dialect || detectDialect(command);
  const fold = name => (shell === 'powershell' ? name.toLowerCase() : name);
  // Variables with a value known here: the given folders, the current folder, and literals set earlier in the command.
  const known = new Map(vars || Object.entries({ ...folders, PWD: '.' }).flatMap(([name, value]) => [[name, value], [name.toLowerCase(), value]]));
  const resolve = w => {
    if (folders.HOME) w.text = w.text.replace(/^~(?=[/\\]|$)/, () => folders.HOME);
    if (!w.dynamic || !w.text.includes('$')) return;
    w.text = w.text.replace(/\$(?:env:)?(\w+)|\$\{(?:env:)?(\w+)\}/gi, (whole, bare, braced) => {
      const value = known.get(fold(bare || braced));
      return value === undefined ? whole : value;
    });
  };
  const found = [], outer = [];
  let place = { base, stack: [] };
  for (const pipeline of shell === 'powershell' ? parsePowerShell(command) : parseShell(command)) {
    // A cd inside "( ... )" ends with it.
    while (outer.length < (pipeline.depth || 0)) outer.push({ ...place, stack: place.stack.slice() });
    while (outer.length > (pipeline.depth || 0)) place = outer.pop();
    const inner = (text, innerDialect) => {
      if (depth < MAX_DEPTH) found.push(...shellWriteTargets(text, { dialect: innerDialect, folders, depth: depth + 1, base: place.base, vars: known }));
    };
    for (const segment of pipeline) {
      segment.words.forEach(resolve);
      const info = commandOf(segment, shell);
      const nested = SHELLS.has(info.verb) ? 'bash' : WINDOWS_SHELLS.has(info.verb) ? 'powershell' : null;
      if (nested) for (const text of [...info.args.map(w => w.text).filter(text => /\s/.test(text.trim())), ...segment.heredocs]) inner(text, nested);
      for (const { word, remove = false, folder = false } of writtenWords(segment, info, shell)) {
        const placed = namesFile(word.text) ? below(place.base, word.text) : null;
        if (placed !== null) found.push({ path: placed, remove, folder });
      }
      for (const text of segment.substitutions) inner(text, shell);
      remember(segment, info, pipeline.length === 1);
    }
    if (pipeline.length === 1) place = moved(place, commandOf(pipeline[0], shell));
  }
  return found;

  // NAME=value (bash) and $name = value (PowerShell) with a literal value; anything else makes the name unknown.
  function remember(segment, info, alone) {
    if (segment.assigned) {
      const [value] = segment.words;
      const literal = alone && !segment.assigned.compound && segment.words.length === 1 && !value.redirect && namesFile(value.text);
      if (literal) known.set(segment.assigned.name, value.text); else known.delete(segment.assigned.name);
      return;
    }
    if (info.verb === 'for' && info.args[0]) known.delete(info.args[0].text);
    if (info.verb && info.verb !== 'export') return;
    for (const w of segment.words) {
      const set = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w.text);
      if (!set) continue;
      if (namesFile(set[2])) known.set(set[1], set[2]); else known.delete(set[1]);
    }
  }
}

// The folder after a cd, pushd or popd.
function moved(place, { verb, args }) {
  if (verb === 'popd') return { base: place.stack.length ? place.stack[place.stack.length - 1] : null, stack: place.stack.slice(0, -1) };
  if (verb !== 'cd' && verb !== 'pushd') return place;
  const target = args.find(w => !/^-./.test(w.text));
  const literal = target && namesFile(target.text) && !/[*?[]/.test(target.text);
  return { base: literal ? below(place.base, target.text) : null, stack: verb === 'pushd' ? [...place.stack, place.base] : place.stack };
}

// --- which shell ----------------------------------------------------------------

// The shell a tool's commands are for, by the tool's name; undefined lets the command decide.
function toolDialect(toolName) {
  return WINDOWS_SHELLS.has(String(toolName || '').toLowerCase()) ? 'powershell' : undefined;
}

// PowerShell when the command has what bash cannot have: a here-string (@'...'@), a call of a
// quoted program (& '...'), "$name =" at the start of a statement, a .NET call ([Type]::Method), a cmdlet (Verb-Noun),
// or a cmdlet's alias with a named parameter (rm a.txt -ErrorAction ...; bash letters cluster as -Rf).
function detectDialect(command) {
  if (typeof command !== 'string' || command.length > MAX_COMMAND_LENGTH || /<<-?\s*\\?['"]?[A-Za-z_]/.test(command)) return 'bash';
  if (/(?:^|[\s=(,;|{])@['"][ \t]*\r?\n/.test(command) || /(?:^|[\n;])\s*(?:&\s+['"]|\[[\w.]+\]::)/.test(command)) return 'powershell';
  return usesPowerShell(command, 0) ? 'powershell' : 'bash';
}
function usesPowerShell(code, depth) {
  return parsePowerShell(code).flat().some(segment => {
    const word = segment.words[0] ? segment.words[0].text : '';
    return Boolean(segment.assigned) || /^[A-Z][a-z]+-[A-Z]\w+$/.test(word) || Boolean(CMDLETS[word.toLowerCase()])
      || Boolean(ALIASES[word.toLowerCase()] && segment.words.some(w => /^-[A-Z][a-z]{3}/.test(w.text)))
      || (depth < MAX_DEPTH && segment.substitutions.some(inner => usesPowerShell(inner, depth + 1)));
  });
}

// The words of a command, for a caller that looks for a name in it.
function shellWords(command, { dialect } = {}) {
  if (typeof command !== 'string' || command.length > MAX_COMMAND_LENGTH) return [];
  return ((dialect || detectDialect(command)) === 'powershell' ? parsePowerShell(command) : parseShell(command))
    .flat().flatMap(segment => segment.words.map(w => w.text));
}

module.exports = { detectDialect, parsePowerShell, parseShell, shellWords, shellWriteTargets, toolDialect };
