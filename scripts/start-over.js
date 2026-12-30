#!/usr/bin/env node
'use strict';

// D250_T002: work whose way of making was rejected starts over in a folder of its own, which holds
// only what is named for it, and the accepted files come back from there.
//
//   start:  node scripts/start-over.js --project-dir=<project> --to=<new folder> --keep="a;b" --rejected-files="c;d"
//             --goal="what to make" --start="what to start from" --rejected="which way, and why" --first="the first part"
//   return: node scripts/start-over.js --project-dir=<project> --return=<new folder> --files="a;b"
//
// The new folder is no git worktree: one shares the branches and objects of the old repository, so
// the rejected result can still be read there. Its own .git and .crabshell make every host take it
// as a project of its own (findProjectRoot in the hook contracts walks up to the first of either).
// What the way back needs (the old root, hashes) is kept in the old project's .crabshell.
// Every check runs before anything is written.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { STORAGE_ROOT } = require('./constants');
const { claudeConfigDir } = require('./core/claude-config-dir');
const { documentArgs } = require('./core/doc-types');
const { START_OVER, START_OVER_FILE } = require('./core/handoff-brief');
const { canonicalPath } = require('./core/path-policy');
const { ensureMemoryStructure } = require('./init');
const { normalizePath } = require('./transcript-utils');
const { readJsonOrDefault, writeJson } = require('./utils');

const RECORDS = 'start-over'; // under the old project's STORAGE_ROOT
const START_ARGS = ['to', 'keep', 'rejected-files', 'goal', 'start', 'rejected', 'first'];
const RETURN_ARGS = ['return', 'files'];
const NONE = 'none'; // for --keep or --rejected-files when there is no such file
// Records of the old work, at any depth: its history, Crabshell's folder, and what Claude Code (and
// Crabshell before .crabshell) remember inside a project.
const RECORD_FOLDERS = ['.git', STORAGE_ROOT];
const HOST_MEMORY = ['.claude/memory', '.claude/agent-memory', '.claude/agent-memory-local'];
// The hosts' own records outside a project, where only a link leads: sessions and memories.
const hostRecords = () => [
  path.join(claudeConfigDir(), 'projects'),
  path.join(os.homedir(), '.claude', 'projects'),
  ...['memories', 'sessions'].map(name => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), name)),
  ...['brain', 'conversations'].map(name => path.join(os.homedir(), '.gemini', 'antigravity-cli', name)),
];
const CHUNK = 1 << 20; // files are read in pieces of this size, whatever their length
const SHOWN = 20;      // lines of one list on screen; the record holds them all

const IGNORE_CASE = process.platform !== 'linux'; // Windows and macOS folders ignore case
const keyOf = file => (IGNORE_CASE ? file.toLowerCase() : file).normalize('NFC');
const unique = items => [...new Set(items)];
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

function sizeText(bytes) {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  const step = bytes < 1024 ? 0 : Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10));
  return (step ? (bytes / 1024 ** step).toFixed(1) : bytes) + ' ' + units[step];
}

function parseArgs(argv) {
  const { _: extra, ...args } = documentArgs(argv);
  const allowed = ['project-dir', ...(args.return === undefined ? START_ARGS : RETURN_ARGS)];
  const unknown = [...extra, ...Object.keys(args).filter(name => !allowed.includes(name)).map(name => '--' + name)];
  if (unknown.length) throw new Error('Not known here: ' + unknown.join(', ') + '. Options: ' + allowed.map(name => '--' + name).join(', ') + '.');
  const missing = allowed.filter(name => typeof args[name] !== 'string' || !args[name].trim());
  if (missing.length) throw new Error('Missing: ' + missing.map(name => '--' + name + '=…').join(' '));
  return args;
}

// --- Files -------------------------------------------------------------------------------------

function inside(folder, file) {
  const rel = path.relative(folder, file);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function folderArg(name, value) {
  const folder = canonicalPath(value.trim());
  if (!path.isAbsolute(folder)) throw new Error('--' + name + ' needs an absolute path: ' + value);
  return path.resolve(folder);
}

const isRecordFolder = rel => rel.split('/').some(name => RECORD_FOLDERS.some(folder => keyOf(folder) === keyOf(name)))
  || HOST_MEMORY.some(folder => keyOf('/' + rel + '/').includes('/' + folder + '/'));

// The files and folders an option names, as absolute paths. All that is wrong is said at once.
function namedItems(root, option, value) {
  if (value.trim() === NONE) return [];
  const items = value.split(';').map(item => item.trim()).filter(Boolean).map(item => ({ item, file: path.resolve(root, canonicalPath(item)) }));
  const outside = items.filter(({ file }) => !inside(root, file));
  const absent = items.filter(({ file }) => inside(root, file) && !fs.existsSync(file));
  const problems = [
    outside.length && 'outside ' + normalizePath(root) + ' (the brief can name such a file by its path): ' + outside.map(({ item }) => item).join(', '),
    absent.length && 'not there: ' + absent.map(({ item }) => item).join(', '),
  ].filter(Boolean);
  if (problems.length) throw new Error('--' + option + ' names files that are ' + problems.join('; and '));
  return items.map(({ file }) => file);
}

// Every file under the named items: { files: Map(key → { rel, file, real }), links, records }.
// A link inside a named folder is not followed: what it points to was not named. A named link is, so
// what is a record is judged by the real place too.
function expand(root, items) {
  const found = { files: new Map(), links: [], records: [] };
  const realRoot = fs.realpathSync(root);
  const outside = [...RECORD_FOLDERS.map(name => path.join(root, name)), ...hostRecords()].filter(folder => fs.existsSync(folder)).map(folder => fs.realpathSync(folder));
  const isRecord = (rel, place) => isRecordFolder(rel) || isRecordFolder(normalizePath(inside(realRoot, place) ? path.relative(realRoot, place) : place)) || outside.some(folder => inside(folder, place));
  for (const item of items) {
    const real = fs.realpathSync(item);
    const visit = (file, entry) => {
      const rel = normalizePath(path.relative(root, file));
      const place = path.join(real, path.relative(item, file));
      if (isRecord(rel, place)) found.records.push(rel);
      else if (entry.isSymbolicLink()) found.links.push(rel);
      else if (entry.isDirectory()) for (const child of fs.readdirSync(file, { withFileTypes: true })) visit(path.join(file, child.name), child);
      else if (entry.isFile()) found.files.set(keyOf(rel), { rel, file, real: keyOf(place) });
    };
    visit(item, fs.statSync(item));
  }
  return found;
}

// Whether a folder holds a path, from folder listings read once each.
function existsIn(root) {
  const listings = new Map();
  const names = folder => {
    if (!listings.has(folder)) {
      let list = null;
      try { list = new Set(fs.readdirSync(folder).map(keyOf)); } catch {} // not a folder
      listings.set(folder, list);
    }
    return listings.get(folder);
  };
  return rel => {
    let folder = root;
    return rel.split('/').every(name => {
      const list = names(folder);
      folder = path.join(folder, name);
      return Boolean(list && list.has(keyOf(name)));
    });
  };
}

// The same for files that are still to be put somewhere.
function existsAmong(files) {
  const known = new Set();
  for (const { rel } of files) for (let at = keyOf(rel); at !== '.'; at = path.posix.dirname(at)) known.add(at);
  return rel => known.has(keyOf(rel));
}

function hashFile(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(CHUNK);
    for (let count; (count = fs.readSync(fd, buffer, 0, CHUNK, null));) hash.update(buffer.subarray(0, count));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

// --- Text, byte for byte -------------------------------------------------------------------------
// Text is changed as bytes held in a latin1 string, so encoding, BOM and line endings stay as they
// are; UTF-16 (known by its BOM) as its characters.

// The double-byte Windows code pages (949, 932, 936, 950): scripts saved in one hold a folder's name in it.
const CODE_PAGES = ['euc-kr', 'shift_jis', 'gbk', 'big5'];
const DECODERS = ['utf-8', ...CODE_PAGES].map(label => new TextDecoder(label, { fatal: true }));

function charsOf(bytes) {
  if (!/[\x80-\xff]/.test(bytes)) return bytes;
  const buffer = Buffer.from(bytes, 'latin1');
  for (const decoder of DECODERS) try { return decoder.decode(buffer); } catch {}
  return bytes;
}

const pageTables = new Map();
// A name as a code page writes it, or null when that page has no such character.
function inCodePage(label, name) {
  if (/^[\x00-\x7f]*$/.test(name)) return name; // the same in every page
  if (!pageTables.has(label)) {
    const decoder = new TextDecoder(label);
    const table = new Map();
    for (let lead = 0x81; lead <= 0xfe; lead++) for (let trail = 0x40; trail <= 0xfe; trail++) {
      const chars = decoder.decode(Buffer.from([lead, trail]));
      if (chars.length === 1 && !table.has(chars)) table.set(chars, String.fromCharCode(lead, trail));
    }
    table.delete('\ufffd');
    pageTables.set(label, table);
  }
  const chars = [...name.normalize('NFC')].map(char => (char < '\x80' ? char : pageTables.get(label).get(char)));
  return chars.includes(undefined) ? null : chars.join('');
}

const utf8Bytes = text => Buffer.from(text, 'utf8').toString('latin1');
const wideBytes = text => Buffer.from(text, 'utf16le').toString('latin1');
const inUrl = text => encodeURIComponent(text);
const inJson = text => text.replace(/[\x80-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

const BYTES = { decode: buffer => buffer.toString('latin1'), encode: text => Buffer.from(text, 'latin1'), chars: charsOf, styles: [utf8Bytes, inUrl, inJson, ...CODE_PAGES.map(label => name => inCodePage(label, name))] };
const CHARS = { chars: text => text, styles: [text => text, inUrl, inJson] };
const UTF16LE = { ...CHARS, decode: buffer => buffer.toString('utf16le'), encode: text => Buffer.from(text, 'utf16le') };
const UTF16BE = { ...CHARS, decode: buffer => Buffer.from(buffer).swap16().toString('utf16le'), encode: text => Buffer.from(text, 'utf16le').swap16() };

// A file as strings that end at a line end, so no path is cut; a longer line at a quote, which no
// path holds, and only 4 MB with neither are cut anywhere.
function* pieces(file, codec, onBytes = () => {}) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(CHUNK);
    let rest = '';
    for (;;) {
      let count = 0;
      for (let got; count < CHUNK && (got = fs.readSync(fd, buffer, count, CHUNK - count, null));) count += got;
      if (!count) break;
      onBytes(buffer.subarray(0, count));
      const text = rest + codec.decode(buffer.subarray(0, count));
      const cut = text.lastIndexOf('\n') + 1 || text.lastIndexOf('"') + 1 || (text.length < 4 * CHUNK ? 0 : text.length);
      if (cut) yield text.slice(0, cut);
      rest = text.slice(cut);
    }
    if (rest) yield rest;
  } finally { fs.closeSync(fd); }
}

// --- The old folder's path -----------------------------------------------------------------------

const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function rootParts(root) {
  const [, drive = '', rest] = /^(?:([A-Za-z]):)?(.*)$/s.exec(normalizePath(root));
  return { drive, names: rest.split('/').filter(Boolean), share: rest.startsWith('//') };
}

// Finds a folder's path in text however it is spelled, and writes another folder's path in the same
// spelling: any run of / and \ (Z:/P, Z:\P, Z:\\P), /z/P, from the home folder (~/P), in a URL
// (%20), as JSON escapes, in another code page, in any case. Z:/P2 and Z:/P.bak are other folders.
function pathWriter(from, to) {
  const roots = unique([from, fs.realpathSync(from)]).map(root => ({ root, ...rootParts(root) }));
  const next = rootParts(to);
  if (roots.some(root => !root.names.length) || !next.names.length) throw new Error('A whole drive cannot be the project or the new folder.');
  const absolute = sep => (next.drive ? next.drive + ':' + sep : next.share ? sep + sep : sep);
  const name = '[\\w.~\\x80-\\uffff-]';
  const home = path.resolve(os.homedir());
  const heads = roots.flatMap(({ root, drive, names }) => [
    ...(drive ? [
      { head: drive + ':', names, write: (head, sep) => absolute(sep) },
      { head: '(?<!' + name + ')(?:/mnt|/cygdrive)?/' + drive, names, write: (head, sep) => (next.drive ? head.slice(0, -1) + next.drive.toLowerCase() + sep : absolute(sep)) },
    ] : [{ head: '(?<!' + name + '|:)', names, write: (head, sep) => absolute(sep) }]),
    ...(inside(home, root) && path.relative(home, root) ? [
      { head: '(?<!' + name + ')~|\\$HOME|\\$\\{HOME\\}|%USERPROFILE%|\\$env:USERPROFILE|\\$\\{env:USERPROFILE\\}', names: normalizePath(path.relative(home, root)).split('/'), write: (head, sep) => absolute(sep) },
    ] : []),
  ]);
  // Relative ways into it from the new folder (../P when the two stand side by side): how many steps up
  // at least, and the names from there.
  const ways = roots.flatMap(({ root }) => unique([to, realPlace(to)]).flatMap(target => {
    const found = [];
    for (let at = path.dirname(root), below = root; at !== below; below = at, at = path.dirname(at)) {
      if (inside(at, target)) found.push({ ups: path.relative(at, target).split(path.sep).length, names: path.relative(at, root).split(path.sep) });
    }
    return found;
  }));
  // Folders next to it whose name begins with its name: "Z:/P 2" is not "Z:/P" and a word after it.
  const base = path.basename(from);
  let beside = [];
  try { beside = fs.readdirSync(path.dirname(from)).filter(item => keyOf(item).startsWith(keyOf(base)) && item.length > base.length).map(item => item.slice(base.length)); } catch {}

  const spell = (item, style) => unique([item, item.toLowerCase(), item.toUpperCase()].flatMap(text => [text.normalize('NFC'), text.normalize('NFD')])).map(style).filter(text => text !== null).map(literal);
  const step = '["\'\\s,]*[\\\\/"\'][\\\\/"\'\\s,]*'; // in a relative way also in pieces: "..", "P" or ".." / "P"
  const oneOf = list => '(?:' + unique(list).join('|') + ')';
  const build = styles => {
    const spelled = heads.flatMap(({ head, names, write }) => {
      const forms = styles.map(style => ({
        head, write,
        names: names.map(item => spell(item, style)),
        next: next.names.map(style),
      })).filter(form => form.names.every(list => list.length));
      const seen = new Set(); // a plain name is the same in every style: the first one stands for all
      return forms.filter(form => { const key = JSON.stringify(form.names); return !seen.has(key) && seen.add(key); });
    });
    const other = unique(beside.flatMap(tail => styles.map(style => style(tail)))).filter(Boolean).map(literal);
    const after = '(?!' + ['[\\w-]', '\\.\\w', ...other].join('|') + ')';
    const one = form => '(' + form.head + ')([\\\\/]+)(' + form.names.map(oneOf).join('[\\\\/]+') + ')';
    const pattern = new RegExp('(?:' + spelled.map(one).join('|') + ')' + after, IGNORE_CASE ? 'gi' : 'g');
    const read = groups => {
      const at = spelled.findIndex((_, index) => groups[index * 3] !== undefined);
      const [head, sep] = groups.slice(at * 3);
      const { write, next: names } = spelled[at];
      return names.includes(null) ? null : write(head, sep) + names.join(sep);
    };
    const relative = ways.map(({ ups, names }) => '(?:\\.\\.' + step + '){' + ups + ',}' + names.map(item => oneOf(styles.flatMap(style => spell(item, style)))).join(step));
    return { pattern, read, relative: new RegExp(relative.length ? '(?<!\\.)' + oneOf(relative) + after + '[^\\s"\'`<>|*?,;()]*' : '(?!)', IGNORE_CASE ? 'gi' : 'g') };
  };
  const inBytes = build(BYTES.styles);
  const inChars = build(CHARS.styles);
  const of = codec => (codec === BYTES ? inBytes : inChars);
  const wide = new RegExp(roots.map(({ drive, names }) => literal(wideBytes(drive && drive + ':')) + names.map(item => '(?:[\\\\/]\\0)+' + literal(wideBytes(item))).join('')).join('|') + '(?![\\w-]\\0)', IGNORE_CASE ? 'i' : '');

  return {
    // A new name outside ASCII goes into a file as UTF-8 unless the old name showed another code page.
    needsUtf8: /[^\x00-\x7f]/.test(next.names.join('')) && roots.every(root => /^[\x00-\x7f]*$/.test(root.names.join(''))),
    matches: (text, codec) => [...text.matchAll(of(codec).pattern)].map(match => ({ index: match.index, end: match.index + match[0].length, written: of(codec).read(match.slice(1)) })),
    blank: (text, codec) => text.replace(of(codec).pattern, ' '),
    rewrite: (text, codec) => text.replace(of(codec).pattern, (match, ...groups) => of(codec).read(groups) ?? match),
    relative: (text, codec) => (text.match(of(codec).relative) || []).map(found => found.replace(new RegExp(step, 'g'), '/')), // the relative ways into it
    inWide: text => wide.test(text), // UTF-16 text inside a binary file
  };
}

// --- What a file names ----------------------------------------------------------------------------

const NAMES_SOMETHING = /[\\/]|\.[A-Za-z]|\b(?:from|import)\s/;
const QUOTED = /"([^"\n]* [^"\n]*)"|'([^'\n]* [^'\n]*)'/g; // only here may a path hold a space
const WORD = /[^\s"'`<>|*?:,;()[\]{}=]+/g;
const IMPORTS = /(?:^|;)\s*(?:from\s+([\w.]+)\s+)?import\s+([^;#]+)/g; // Python names a file without its ending
const tidy = text => text.replace(/[\\/]+/g, '/').replace(/^(?:\.?\/)+|[\s.,/]+$/g, '');

// The files and folders one line names that will not be where the line then stands. A full path into
// the old folder counts always; any other name only when there is such a file now, looked for from
// the file's own folder up (scripts, res://, the project root).
function missingNames(line, rel, { writer, existsNow, arrives }, holdsPath = true) {
  const missing = new Set();
  for (const { end } of holdsPath ? writer.matches(line, CHARS) : []) {
    const [whole] = /^[^"'`<>|*?\r\n]*/.exec(line.slice(end));
    const names = unique([whole, whole.split(/[\s,;:()[\]{}=]/)[0]].map(tidy).filter(Boolean).map(path.posix.normalize)).filter(name => !name.startsWith('.'));
    if (names.length && !names.some(arrives)) missing.add(names.find(existsNow) || names[names.length - 1]);
  }
  const rest = holdsPath ? writer.blank(line, CHARS) : line;
  const suffix = path.posix.extname(rel);
  const modules = [...rest.matchAll(IMPORTS)].flatMap(([, from, list]) => {
    const names = list.split(',').map(item => item.trim().split(/\s/)[0]);
    return from ? [from, ...names.map(item => from + '.' + item)] : names;
  }).map(item => item.replace(/^\.+/, '')).filter(item => /^[\w.]+$/.test(item));
  const words = [...[...rest.matchAll(QUOTED)].map(match => match[1] || match[2]), ...(rest.match(WORD) || [])]
    .filter(word => /[A-Za-z\x80-\uffff]/.test(word) && /[\\/]|\.[A-Za-z]\w*$/.test(word));
  if (suffix) words.push(...modules.map(item => item.replace(/\./g, '/') + suffix));
  for (const word of unique(words)) {
    const parents = /^(?:\.\.[\\/]+)+/.exec(word)?.[0] || '';
    const name = tidy(word.slice(parents.length));
    if (!name) continue;
    for (let folder = path.posix.dirname(rel); ; folder = path.posix.dirname(folder)) {
      const near = [name, name + suffix].map(item => path.posix.join(folder, normalizePath(parents), item)).filter(item => !item.startsWith('..'));
      if (near.some(arrives)) break;
      const now = near.find(existsNow);
      if (now) { missing.add(now); break; }
      if (folder === '.') break;
    }
  }
  return missing;
}

// The files --start names that are not there, neither among what goes in nor in the project. A name
// with a space in it is found by its words put together again.
function absentStarts(text, project, files) {
  const kept = files.map(({ rel }) => '/' + keyOf(rel) + '\n').join('');
  const there = name => {
    const file = path.resolve(project, canonicalPath(name));
    if (path.isAbsolute(canonicalPath(name)) && inside(project, file)) return true; // named with the missing files
    return fs.existsSync(file) || kept.includes('/' + keyOf(tidy(name)) + '\n');
  };
  return unique(text.split('\n').flatMap(line => {
    const starts = [];
    return [...line.matchAll(/(?:[A-Za-z]:[\\/])?[^\s"'`,;:()[\]{}<>|*?]+/g)].flatMap(({ 0: word, index }) => {
      starts.push(index);
      // Up to its ending: "base.obj에서." names base.obj. No URL, and no "e.g.".
      const [name] = /^.*\.[A-Za-z]\w*(?=[^\x00-\x7f]*\.*$)/.exec(word) || [];
      if (!name || /^[\\/]{2}|^(?:\w\.)+\w$/.test(name)) return [];
      return starts.some(at => there(line.slice(at, index + name.length))) ? [] : [name];
    });
  }));
}

const SQUEEZED = [[0x1f, 0x8b], [0x28, 0xb5, 0x2f, 0xfd], [0x50, 0x4b, 0x03, 0x04]]; // gzip, zstd, zip

// Reads a file once: its size and hash, whether it is text, whether the old folder's path is in it
// and can be written anew, and the names in it that will be missing.
function inspect({ rel, file }, view) {
  const { size } = fs.statSync(file);
  const start = Buffer.alloc(4);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, start, 0, 4, 0); } finally { fs.closeSync(fd); }
  const mark = size % 2 ? 0 : start.readUInt16BE(0);
  const codec = mark === 0xfffe ? UTF16LE : mark === 0xfeff ? UTF16BE : BYTES;
  const hash = crypto.createHash('sha256');
  const utf8 = view.writer.needsUtf8 && codec === BYTES ? new TextDecoder('utf-8', { fatal: true }) : null;
  const seen = { rel, file, size, codec, text: true, holdsPath: false, fixed: true, missing: new Map(), relative: new Map(), squeezed: SQUEEZED.some(bytes => bytes.every((byte, index) => start[index] === byte)) };
  let isUtf8 = true;
  let number = 1;
  const note = (map, name, line) => {
    const lines = map.get(name) || [];
    if (line && lines[lines.length - 1] !== line) lines.push(line);
    map.set(name, lines);
  };
  const onBytes = buffer => {
    hash.update(buffer);
    if (utf8 && isUtf8) try { utf8.decode(buffer, { stream: true }); } catch { isUtf8 = false; }
  };
  for (const piece of pieces(file, codec, onBytes)) {
    if (seen.text && codec === BYTES && piece.includes('\0')) { seen.text = false; seen.missing.clear(); seen.relative.clear(); }
    const paths = view.writer.matches(piece, codec);
    if (paths.length) seen.holdsPath = true;
    if (paths.some(({ written }) => written === null)) seen.fixed = false;
    if (!seen.text) { // a binary file has no lines
      if (view.writer.inWide(piece)) seen.holdsPath = true;
      for (const name of view.writer.relative(piece, codec)) note(seen.relative, codec.chars(name));
      continue;
    }
    const rows = piece.split('\n');
    rows.forEach((line, index) => {
      if (line.includes('..')) for (const name of view.writer.relative(codec.chars(line), CHARS)) note(seen.relative, name, number + index);
      if (!NAMES_SOMETHING.test(line)) return;
      for (const name of missingNames(codec.chars(line), rel, view, paths.length > 0)) note(seen.missing, name, number + index);
    });
    number += rows.length - 1;
  }
  seen.sha256 = hash.digest('hex');
  if (!isUtf8 || !seen.text) seen.fixed = false;
  return seen;
}

// Puts an inspected file at its new place, with the path in it changed when it can be.
function put(seen, target, writer) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const { atime, mtime, mode } = fs.statSync(seen.file);
  if (!seen.holdsPath || !seen.fixed) fs.copyFileSync(seen.file, target);
  else {
    const fd = fs.openSync(target, 'w', mode);
    try { for (const piece of pieces(seen.file, seen.codec)) fs.writeFileSync(fd, seen.codec.encode(writer.rewrite(piece, seen.codec))); } finally { fs.closeSync(fd); }
  }
  fs.utimesSync(target, atime, mtime);
}

// --- git --------------------------------------------------------------------------------------------

function git(folder, args, input) {
  // Without GIT_*: a hook or a host may point git at another repository, or name the user.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  const run = spawnSync('git', ['-C', folder, '-c', 'safe.directory=*', '-c', 'core.longpaths=true', ...args], { env, input, encoding: 'utf8', maxBuffer: Infinity, windowsHide: true });
  if (run.error) throw new Error('git could not be started: ' + run.error.message);
  if (run.status !== 0) throw new Error('git ' + args.find(arg => /^[a-z]/.test(arg) && !arg.includes('=')) + ' in ' + normalizePath(folder) + ': ' + run.stderr.trim());
  return run.stdout;
}

// Which of the kept files the project's repository ignores (none when it has no repository).
function ignoredFiles(project, items) {
  let folder = project;
  while (!fs.existsSync(path.join(folder, '.git'))) {
    if (folder === path.dirname(folder)) return () => false;
    folder = path.dirname(folder);
  }
  if (!items.length) return () => false;
  const list = git(project, ['--literal-pathspecs', 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...items.map(item => normalizePath(path.relative(project, item)) || '.')]).split('\0').filter(Boolean).map(keyOf);
  const files = new Set(list);
  const folders = list.filter(name => name.endsWith('/')); // a repository inside it is named as a folder
  return rel => files.has(keyOf(rel)) || folders.some(name => keyOf(rel).startsWith(name));
}

const ignoreLine = rel => '/' + rel.replace(/[\\*?[]/g, '\\$&').replace(/ +$/, spaces => '\\ '.repeat(spaces.length));

function startRepository(folder, committed, ignored) {
  const neutral = ['-c', 'user.name=start-over', '-c', 'user.email=start-over@localhost', '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null'];
  git(folder, ['-c', 'init.defaultBranch=main', 'init', '-q', '--template=']);
  fs.mkdirSync(path.join(folder, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(folder, '.git', 'info', 'exclude'), ['/' + STORAGE_ROOT + '/', '/' + START_OVER_FILE, ...ignored.map(ignoreLine)].join('\n') + '\n');
  // As the bytes are: with core.autocrlf the files would differ from the commit for a git set up otherwise.
  git(folder, ['-c', 'core.autocrlf=false', 'update-index', '--add', '-z', '--stdin'], committed.map(rel => rel + '\0').join(''));
  git(folder, [...neutral, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'Start: the accepted files']);
}

// --- Start ------------------------------------------------------------------------------------------

function briefText({ goal, start, rejected, first }) {
  const [line] = goal.trim().split(/\r?\n/);
  const title = [...line.replace(/^#+\s*/, '')];
  return [
    '# ' + (title.length > 80 ? title.slice(0, 79).join('') + '…' : title.join('')),
    START_OVER,
    '',
    '## What to make', goal.trim(),
    '',
    '## What to start from', start.trim(),
    '',
    '## The way that was rejected, and why', rejected.trim(),
    'That result is not in this folder. What is here was accepted, or is an original to work from.',
    '',
    '## Make this first, then stop', first.trim(),
    'Then report what you started from, how you made it and where the result is. The rest is made after this part has been looked at.',
    '',
  ].join('\n');
}

const recordFile = (project, folder) => path.join(project, STORAGE_ROOT, RECORDS, path.basename(folder) + '-' + crypto.createHash('sha256').update(keyOf(normalizePath(folder))).digest('hex').slice(0, 8) + '.json');

function nearestFolder(folder) {
  while (!fs.existsSync(folder)) folder = path.dirname(folder);
  return folder;
}

// Where a path leads with every link followed, also when its last part is not there yet.
function realPlace(file) {
  const near = nearestFolder(file);
  return path.join(fs.realpathSync(near), path.relative(near, file));
}

function checkedTarget(project, to) {
  const near = nearestFolder(to);
  const real = realPlace(to);
  if ([project, fs.realpathSync(project)].some(root => inside(root, to) || inside(root, real))) throw new Error('--to is inside the project: ' + normalizePath(to) + '. The new folder has to be outside it.');
  if (near === to && (!fs.statSync(to).isDirectory() || fs.readdirSync(to).length)) throw new Error('--to is there already and is not an empty folder: ' + normalizePath(to));
  return near;
}

function start(args) {
  const project = folderArg('project-dir', args['project-dir']);
  if (!fs.existsSync(project)) throw new Error('--project-dir is not there: ' + args['project-dir']);
  const to = folderArg('to', args.to);
  const near = checkedTarget(project, to);
  const keep = namedItems(project, 'keep', args.keep);
  const rejectedItems = namedItems(project, 'rejected-files', args['rejected-files']);
  const kept = expand(project, keep);
  const recordsNamed = keep.map(item => ({ rel: normalizePath(path.relative(project, item)), real: fs.realpathSync(item) })).filter(({ rel }) => kept.records.includes(rel))
    .map(({ rel, real }) => rel + (isRecordFolder(rel) ? '' : ' (it leads to ' + normalizePath(real) + ')'));
  if (recordsNamed.length) throw new Error('--keep names records of the old work, which do not go into the new folder: ' + recordsNamed.join(', ') + '. Say what they teach in --rejected.');
  const files = [...kept.files.values()];
  const rejected = [...expand(project, rejectedItems).files.values()];
  const rejectedReal = new Set(rejected.map(item => item.real));
  const clash = files.filter(item => rejectedReal.has(item.real));
  if (clash.length) throw new Error('--keep holds ' + plural(clash.length, 'rejected file') + ': ' + listed(clash.map(item => item.rel)) + '. Name the accepted files themselves, or folders without a rejected one.');
  if (files.some(item => keyOf(item.rel) === keyOf(START_OVER_FILE))) throw new Error('--keep holds ' + START_OVER_FILE + ' at the top of the project, where the new brief goes.');

  const ignored = ignoredFiles(project, keep);
  const sizes = new Map(files.map(item => [item.rel, fs.statSync(item.file).size]));
  const total = files.reduce((sum, item) => sum + sizes.get(item.rel), 0);
  const inGit = files.filter(item => !ignored(item.rel));
  const needed = total + inGit.reduce((sum, item) => sum + sizes.get(item.rel), 0); // git keeps a copy of what is committed
  if (fs.statfsSync) { // Node 18.15 or later
    const { bavail, bsize } = fs.statfsSync(near);
    if (bavail * bsize < needed) throw new Error('Not enough free space for ' + normalizePath(to) + ': ' + sizeText(needed) + ' needed, ' + sizeText(bavail * bsize) + ' free.');
  }

  const startedAt = Date.now();
  const writer = pathWriter(project, to);
  const view = { writer, existsNow: existsIn(project), arrives: existsAmong([...files, { rel: START_OVER_FILE }, { rel: STORAGE_ROOT }]) };
  const seen = files.map(item => inspect(item, view));
  const rejectedHashes = new Map(rejected.map(item => [item.rel, hashFile(item.file)]));
  const rejectedBy = new Map([...rejectedHashes].map(([rel, sha256]) => [sha256, rel]));
  const copies = seen.filter(item => item.size && rejectedBy.has(item.sha256)); // under another name, or a hard link
  if (copies.length) throw new Error('--keep holds ' + plural(copies.length, 'file') + ' with the same content as a rejected one: ' + listed(copies.map(item => item.rel + ' = ' + rejectedBy.get(item.sha256))) + '. Leave each out of --keep, or out of --rejected-files when it was not rejected.');
  const brief = writer.rewrite(briefText(args), CHARS);
  const isRejected = name => rejectedItems.some(item => inside(item, path.join(project, name)));
  const look = {
    start: absentStarts(args.start, project, files),
    relative: [
      ...seen.flatMap(item => namesOf(item, 'relative')),
      ...unique(brief.split('\n').flatMap(line => writer.relative(line, CHARS))).map(name => ({ file: START_OVER_FILE, lines: [], name })),
    ],
    missing: [
      ...seen.flatMap(item => namesOf(item, 'missing')).map(item => ({ ...item, rejected: isRejected(item.name) })),
      ...[...new Set(brief.split('\n').flatMap(line => [...missingNames(line, START_OVER_FILE, view)]))].map(name => ({ file: START_OVER_FILE, lines: [], name, rejected: isRejected(name) })),
    ].sort((a, b) => b.rejected - a.rejected),
    holdsOldPath: seen.filter(item => item.holdsPath && !item.fixed).map(item => item.rel),
    squeezed: seen.filter(item => item.squeezed).map(item => item.rel),
    links: kept.links,
    records: kept.records,
  };

  const record = recordFile(project, to);
  const made = fs.mkdirSync(to, { recursive: true });
  try {
    ensureMemoryStructure(to); // before the copies: it would add a line to a .gitignore among them
    for (const item of seen) put(item, path.join(to, item.rel), writer);
    fs.writeFileSync(path.join(to, START_OVER_FILE), brief);
    startRepository(to, inGit.map(item => item.rel), files.filter(item => ignored(item.rel)).map(item => item.rel));
    writeJson(record, {
      from: normalizePath(project), to: normalizePath(to), startedAt,
      kept: Object.fromEntries(seen.map(item => [item.rel, item.sha256])),
      rejected: Object.fromEntries(rejectedHashes),
      returned: {}, look,
    });
  } catch (error) { // it was not there or empty before: only what was just made is taken back
    for (const item of made ? [made] : fs.readdirSync(to).map(name => path.join(to, name))) fs.rmSync(item, { recursive: true, force: true });
    throw error;
  }
  return startReport({ project, to, keep, seen, ignored, look, record, total });
}

// --- Return -----------------------------------------------------------------------------------------

// Why a file of the project is no longer what it was at the start, or null.
function changedSince(record, rel, target) {
  const known = list => Object.entries(list).find(([name]) => keyOf(name) === keyOf(rel))?.[1];
  const hash = known(record.returned) || known(record.kept) || known(record.rejected);
  let stat;
  try { stat = fs.statSync(target); } catch { return known(record.returned) || known(record.kept) ? 'is gone from the project' : null; }
  if (!stat.isFile()) return 'is a folder in the project';
  if (hash) return hashFile(target) === hash ? null : 'was changed in the project';
  // A copy keeps the time of its original, so the time it was made counts too.
  return Math.max(stat.mtimeMs, stat.birthtimeMs) > record.startedAt ? 'was made or changed in the project' : null;
}

function freeBackup(target) {
  for (let number = 1; ; number++) {
    const backup = target + '.bak' + (number === 1 ? '' : number);
    if (!fs.existsSync(backup)) return backup;
  }
}

function bringBack(args) {
  const project = folderArg('project-dir', args['project-dir']);
  const folder = folderArg('return', args.return);
  const recordAt = recordFile(project, folder);
  const record = readJsonOrDefault(recordAt, null);
  if (!record) throw new Error('No start from ' + normalizePath(project) + ' into ' + normalizePath(folder) + ' is recorded (' + normalizePath(recordAt) + ').');
  const named = expand(folder, namedItems(folder, 'files', args.files));
  named.files.delete(keyOf(START_OVER_FILE));
  const files = [...named.files.values()];
  if (!files.length) throw new Error('--files names no file to bring back.');

  const realProject = fs.realpathSync(project);
  const away = files.map(({ rel }) => ({ rel, real: realPlace(path.join(project, rel)) })).filter(({ real }) => !inside(realProject, real));
  if (away.length) {
    throw new Error('Nothing was brought back. A link in the project leads out of it:\n'
      + away.map(({ rel, real }) => '  ' + rel + ' → ' + normalizePath(real)).join('\n')
      + '\nAsk the user whether these belong there, and copy them by hand if so.');
  }
  const refuseChanged = () => {
    const changed = files.map(item => ({ rel: item.rel, why: changedSince(record, item.rel, path.join(project, item.rel)) })).filter(item => item.why);
    if (!changed.length) return;
    throw new Error('Nothing was brought back. Since the start of ' + normalizePath(folder) + ':\n'
      + changed.map(item => '  ' + item.rel + ' ' + item.why).join('\n')
      + '\nCompare each with the one in the new folder and join the two by hand, or ask the user which one stays.');
  };
  refuseChanged();

  const writer = pathWriter(folder, project);
  const inProject = existsIn(project);
  const comes = existsAmong(files);
  const view = { writer, existsNow: existsIn(folder), arrives: rel => comes(rel) || inProject(rel) };
  const seen = files.map(item => inspect(item, view));
  const steps = [];
  const undo = [];
  try { // every file is written beside its place first, then all are put in place, or none
    for (const item of seen) {
      const target = path.join(project, item.rel);
      const temp = target + '.start-over-' + process.pid + '.tmp';
      const parent = path.dirname(target);
      const near = nearestFolder(parent);
      fs.mkdirSync(parent, { recursive: true });
      undo.push(() => { try { for (let at = parent; at !== near; at = path.dirname(at)) fs.rmdirSync(at); } catch {} }); // stops at one that someone uses by now
      steps.push({ item, target, temp });
      undo.push(() => fs.rmSync(temp, { force: true }));
      put(item, temp, writer);
    }
    for (const step of steps) step.sha256 = hashFile(step.temp);
    for (const step of steps) {
      // Once more, right before it is put in place: someone may have worked in the project meanwhile.
      if (changedSince(record, step.item.rel, step.target)) throw new Error(step.item.rel + ' was changed in the project.');
      step.was = fs.existsSync(step.target);
      if (step.was && hashFile(step.target) === step.sha256) { step.same = true; continue; }
      if (step.was) {
        step.backup = freeBackup(step.target);
        fs.renameSync(step.target, step.backup);
        undo.push(() => fs.renameSync(step.backup, step.target));
      }
      fs.renameSync(step.temp, step.target);
      undo.push(() => fs.rmSync(step.target));
    }
    writeJson(recordAt, { ...record, returned: { ...record.returned, ...Object.fromEntries(steps.map(step => [step.item.rel, step.sha256])) } });
  } catch (error) {
    for (const back of undo.reverse()) back();
    refuseChanged(); // names all of them, now that every file is where it was
    throw error;
  } finally {
    for (const { temp } of steps) fs.rmSync(temp, { force: true });
  }
  return returnReport({ project, steps, seen, links: named.links });
}

// --- What the coordinator reads ---------------------------------------------------------------------

function listed(items) {
  return items.slice(0, SHOWN).join(', ') + (items.length > SHOWN ? ' and ' + (items.length - SHOWN) + ' more' : '');
}

function lookList(title, items, all) {
  if (!items.length) return [];
  const more = items.length > SHOWN ? ['      … and ' + (items.length - SHOWN) + ' more' + (all ? ' in ' + all : '')] : [];
  return ['  - ' + title, ...items.slice(0, SHOWN).map(item => '      ' + item), ...more];
}

const namesOf = (seen, kind) => [...seen[kind]].map(([name, lines]) => ({ file: seen.rel, lines, name }));

// The lines that name something, at most three names of one file, so that a long list in one hides no other file.
function nameLines(named) {
  const files = new Map();
  for (const item of named) {
    if (!files.has(item.file)) files.set(item.file, []);
    files.get(item.file).push(item);
  }
  return [...files].flatMap(([file, items]) => [
    ...items.slice(0, 3).map(({ lines, name, rejected }) => file + (lines.length ? ':' + lines.slice(0, 5).join(',') + (lines.length > 5 ? ',…' : '') : '') + ' → ' + name + (rejected ? ' (rejected)' : '')),
    ...(items.length > 3 ? [file + ' → ' + (items.length - 3) + ' more names'] : []),
  ]);
}

function startReport({ project, to, keep, seen, ignored, look, record, total }) {
  const folder = normalizePath(to);
  const brief = folder + '/' + START_OVER_FILE;
  const all = normalizePath(record);
  const read = '"Read all of ' + brief + ' and do what it says."';
  const went = keep.map(item => {
    const own = seen.filter(({ file }) => inside(item, file));
    const out = own.filter(({ rel }) => ignored(rel)).length;
    return '  ' + (normalizePath(path.relative(project, item)) || '.') + ': ' + plural(own.length, 'file') + ', ' + sizeText(own.reduce((sum, { size }) => sum + size, 0))
      + (out ? ' (' + (out === own.length ? 'not' : out + ' of them not') + ' in git, as in the project)' : '');
  });
  const changed = seen.filter(item => item.holdsPath && item.fixed).map(item => item.rel);
  const looks = [
    ...lookList('--start names a file that is neither in the new folder nor in the project:', look.start, all),
    ...lookList('These can still lead to the old project, and would then read from it or write to it:', [...nameLines(look.relative), ...look.holdsOldPath.map(rel => rel + ' (its full path is in it and could not be changed)')], all),
    ...lookList('These lines name a file that is not in the new folder. If the work needs it, start again with it in --keep, in another new folder:', nameLines(look.missing), all),
    ...lookList('These files are compressed, so nobody looked for the old path in them:', look.squeezed, all),
    ...lookList('These links were left out, and so was what they point to:', look.links, all),
    ...lookList('These records of the old work were left out:', look.records, all),
  ];
  return [
    'New folder: ' + folder,
    '  It has its own git repository with one commit, its own ' + STORAGE_ROOT + ', and ' + START_OVER_FILE + ' (not in git).',
    'What went in: ' + plural(seen.length, 'file') + ', ' + sizeText(total),
    ...went,
    ...(changed.length ? ["  The old folder's path was changed to the new one in " + plural(changed.length, 'file') + ': ' + listed(changed)] : []),
    'Look at before a worker starts:' + (looks.length ? '' : ' nothing found.'),
    ...looks,
    'Start a new worker there, with a command of its own:',
    '  Codex:  codex exec -C "' + folder + '" -s workspace-write --no-read-memories ' + read,
    '  Claude: cd "' + folder + '"; claude -p --permission-mode acceptEdits ' + read,
    '  agy:    cd "' + folder + '"; agy --mode accept-edits --print ' + read,
    '  Orca:   orca repo add --path "' + folder + '" --kind git --json',
    '          orca orchestration worker-start --environment local --worktree "path:' + folder + '" --agent <agent> --spec-file "' + brief + '" --json',
    'Bring accepted files back:',
    '  node "' + normalizePath(process.argv[1] || __filename) + '" --project-dir="' + normalizePath(project) + '" --return="' + folder + '" --files="<file>;<file>"',
  ].join('\n');
}

function returnReport({ project, steps, seen, links }) {
  const looks = [
    ...lookList('These lines name a file that the project does not have and that was not brought back:', nameLines(seen.flatMap(item => namesOf(item, 'missing')))),
    ...lookList('These can still lead to the new folder:', [...nameLines(seen.flatMap(item => namesOf(item, 'relative'))), ...seen.filter(item => item.holdsPath && !item.fixed).map(item => item.rel + ' (its full path is in it and could not be changed)')]),
    ...lookList('These files are compressed, so nobody looked for the new folder\'s path in them:', seen.filter(item => item.squeezed).map(item => item.rel)),
    ...lookList('These links were left out:', links),
  ];
  return [
    'Brought back into ' + normalizePath(project) + ': ' + plural(steps.length, 'file'),
    ...steps.map(({ item, backup, same }) => '  ' + item.rel + (same ? ' (already the same)' : backup ? ' (the one before is ' + path.basename(backup) + ')' : ' (new)')),
    'Look at:' + (looks.length ? '' : ' nothing found.'),
    ...looks,
  ].join('\n');
}

function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    console.log(args.return === undefined ? start(args) : bringBack(args));
  } catch (error) {
    console.error('ERROR: ' + error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { main, parseArgs, pathWriter, BYTES, CHARS };
