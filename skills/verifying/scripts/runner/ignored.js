'use strict';
// The folders and files git ignores, so the project walk can skip them (D143_T021): a
// dependency folder of thousands of files made every walk — and every hook call that needs
// one — slow; an ignored file a check writes (a test report) or a tool leaves (captures,
// logs) changed the project on every run and reran checks that never read it (D196). The
// list comes from git itself (`git ls-files -o -i --exclude-standard --directory`), not
// from a list of names, and is kept beside the records with what it was built from: the
// folders walked then, each folder's names and the rule files (.gitignore files in the
// project and above it, and the repository's info/exclude where git keeps it). Git is asked
// for the whole list again only when a rule file changed or the walk met a folder it had not
// seen; a known folder whose names changed has only its files asked about (`git
// check-ignore`). The verification folder, the folders above it and the files in it are
// walked even when git ignores them, and so is an ignored file a check declares it reads
// (keepFile). Without git (or when it fails) nothing is skipped. A broken or missing list
// counts as none.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { writeWhole } = require('./install');
const { insideRoot } = require('./trace');

const RECORD_FILE = 'ignored-folders.json';
const RULE_FILE = '.gitignore';

function git(cwd, args) {
  try {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return result.status === 0 ? result.stdout : null;
  } catch (_) { return null; }
}
// The given files git ignores (untracked ones only: git never counts a tracked file as
// ignored), or null when git fails. Exit 1 means none of them.
function checkIgnore(cwd, rels) {
  if (rels.length === 0) return [];
  try {
    const result = spawnSync('git', ['check-ignore', '-z', '--stdin'], { cwd, input: rels.join('\0'), encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (result.status === 1) return [];
    return result.status === 0 ? result.stdout.split('\0').filter(Boolean) : null;
  } catch (_) { return null; }
}
const statKey = file => { try { const stat = fs.statSync(file); return `${stat.size}:${stat.mtimeMs}`; } catch (_) { return 'missing'; } };

function readRecord(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!record || !Array.isArray(record.ignored) || !Array.isArray(record.walked) || !record.rules || typeof record.rules !== 'object') return null;
    // A list kept before D196 holds folders only and no folder names: it is made again once.
    if (!record.listings || typeof record.listings !== 'object') return null;
    return record;
  } catch (_) { return null; }
}

// The rule files git reads for this project that lie outside its walk: .gitignore files
// in the folders above it up to the repository's top, and info/exclude where git keeps it
// (a worktree or a subfolder project has no .git/info/exclude at its own root).
function outsideRules(projectRoot) {
  const rules = [];
  const exclude = git(projectRoot, ['rev-parse', '--git-path', 'info/exclude']);
  if (exclude) rules.push(path.resolve(projectRoot, exclude.trim()));
  const top = git(projectRoot, ['rev-parse', '--show-toplevel']);
  if (top) {
    const topDir = path.resolve(top.trim());
    // Up from the project to the repository's top, each folder's .gitignore.
    let dir = path.resolve(projectRoot);
    while (insideRoot(topDir, dir) !== null) {
      dir = path.dirname(dir);
      rules.push(path.join(dir, RULE_FILE));
    }
  }
  return rules;
}

// Whether a .git (folder, or a worktree's file) is in the project or a folder above it.
function repositoryAround(projectRoot) {
  for (let dir = path.resolve(projectRoot); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

// A folder's names, as a short hash: when it changes, files came or went there.
const listingOf = names => crypto.createHash('sha256').update(JSON.stringify(names)).digest('hex').slice(0, 16);
const parentOf = rel => rel.slice(0, rel.lastIndexOf('/') + 1);

// layout: the runner's layout (its launcher folder holds the kept list). keepFile: an ignored
// file that stays in the walk all the same (one a check declares it reads); keepFolder: an
// ignored folder walked all the same, for such files in it (its other files stay out).
function ignoredFolders({ projectRoot, layout, keepFile = () => false, keepFolder = () => false }) {
  const recordPath = path.join(layout.launcherDir, RECORD_FILE);
  const launcher = insideRoot(projectRoot, layout.launcherDir);
  // The folders on the way to the verification folder, and everything in it.
  const keep = rel => Boolean(launcher) && (rel.startsWith(`${launcher}/`) || (rel.endsWith('/') && `${launcher}/`.startsWith(rel)));
  let record = readRecord(recordPath);
  let ignored = new Set(record ? record.ignored : []);
  const save = next => { try { writeWhole(recordPath, Buffer.from(JSON.stringify(next) + '\n')); record = next; } catch (_) {} };
  // The rule files' identities now: those the walk saw in the project, and those outside it.
  const rulesNow = (files, outside) => {
    const rules = {};
    for (const [rel, stat] of files) if (path.posix.basename(rel) === RULE_FILE) rules[rel] = `${stat[0]}:${stat[1]}`;
    for (const file of outside) rules[file] = statKey(file);
    return rules;
  };
  const sameRules = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key]);
  // Whether a folder is ignored or lies in an ignored folder (git lists an ignored folder once,
  // not what is in it), remembered per folder while the list holds.
  const insideMemo = new Map();
  const inside = dir => {
    if (!dir) return false;
    if (!insideMemo.has(dir)) insideMemo.set(dir, ignored.has(dir) || inside(parentOf(dir.slice(0, -1))));
    return insideMemo.get(dir);
  };
  const ignoredAt = rel => ignored.has(rel) || inside(parentOf(rel.endsWith('/') ? rel.slice(0, -1) : rel));
  const skip = rel => ignoredAt(rel) && !keep(rel) && (rel.endsWith('/') ? !keepFolder(rel) : !keepFile(rel));
  const setIgnored = next => { ignored = next; insideMemo.clear(); };
  const folderSet = set => new Set([...set].filter(rel => rel.endsWith('/')));
  // The walk's files that are skipped from now on leave the walk's list.
  const dropSkipped = files => { for (const rel of ignored) if (!rel.endsWith('/') && files.has(rel) && skip(rel)) files.delete(rel); };
  // The list to keep: folders, and the files whose folder this walk saw (a file entry of a
  // folder that is gone goes with it).
  const kept = folders => [...ignored].filter(rel => rel.endsWith('/') || folders.has(parentOf(rel))).sort();
  const listingsOf = folders => {
    const listings = {};
    for (const [rel, names] of folders) listings[rel] = listingOf(names);
    return listings;
  };

  return {
    recordPath,
    skip,
    // After a walk (its files and folders): whether the kept list still holds. When it does
    // not, git is asked — about the files of the folders whose names changed, or for the
    // whole list — and the list saved. The walk's files git ignores leave `files`. True when
    // the walk must run again (the folders to skip changed).
    refresh(files, folders) {
      const walked = [...folders.keys()].filter(Boolean);
      const outside = record ? Object.keys(record.rules).filter(key => path.isAbsolute(key)) : [];
      const listings = listingsOf(folders);
      // A list made without git holds only while there is still no repository around the
      // project (a later `git init` must be noticed).
      const gitAppeared = record && record.git === false && repositoryAround(projectRoot);
      if (record && !gitAppeared && sameRules(record.rules, rulesNow(files, outside))) {
        const seen = new Set(record.walked);
        if (walked.every(rel => seen.has(rel))) {
          const changed = Object.keys(listings).filter(rel => record.listings[rel] !== listings[rel]);
          if (changed.length === 0) return false;
          if (record.git !== false) {
            // Only the files of the folders whose names changed are asked about; an entry
            // whose file is gone leaves the list.
            const changedSet = new Set(changed);
            const namesNow = rel => new Set(folders.get(parentOf(rel)) || []);
            const next = new Set(ignored);
            for (const rel of ignored) {
              if (rel.endsWith('/') || !changedSet.has(parentOf(rel))) continue;
              if (!namesNow(rel).has(rel.slice(parentOf(rel).length))) next.delete(rel);
            }
            const ask = changed.flatMap(dir => (folders.get(dir) || []).map(name => dir + name)).filter(rel => files.has(rel) && !keep(rel));
            const found = checkIgnore(projectRoot, ask);
            // Git failed: those folders keep their old names, so the next walk asks again.
            if (found === null) for (const dir of changed) listings[dir] = record.listings[dir];
            for (const rel of found || []) next.add(rel);
            setIgnored(next);
            dropSkipped(files);
          }
          save({ ...record, ignored: kept(folders), listings });
          return false;
        }
      }
      const listed = git(projectRoot, ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z']);
      const lines = listed === null ? [] : listed.split('\0').filter(Boolean);
      // A folder git lists together with files in it is one whose files the rules ignore one
      // by one (`data/*.csv`), not the folder: it is walked, its listed files left out, so a
      // file added there later that git does not ignore is seen.
      const holdsListedFiles = new Set();
      for (const rel of lines) {
        if (rel.endsWith('/')) continue;
        for (let at = rel.indexOf('/'); at >= 0; at = rel.indexOf('/', at + 1)) holdsListedFiles.add(rel.slice(0, at + 1));
      }
      const next = new Set(lines.filter(rel => !rel.endsWith('/') || !holdsListedFiles.has(rel)));
      const before = folderSet(ignored);
      const after = folderSet(next);
      const changed = after.size !== before.size || [...after].some(rel => !before.has(rel));
      setIgnored(next);
      dropSkipped(files);
      save({ git: listed !== null, ignored: kept(folders), walked: walked.sort(), listings, rules: rulesNow(files, listed === null ? [] : outsideRules(projectRoot)) });
      return changed;
    },
    // Files that appeared after the walk (written while checks ran): those git ignores join
    // the list and are returned, so they do not count as written project files. One git call,
    // only when there are such files.
    learn(rels) {
      if (!record || record.git === false) return [];
      const ask = rels.filter(rel => !rel.endsWith('/') && !ignoredAt(rel) && !keep(rel));
      const found = checkIgnore(projectRoot, ask);
      if (!found || found.length === 0) return [];
      const next = new Set(ignored);
      for (const rel of found) next.add(rel);
      setIgnored(next);
      save({ ...record, ignored: [...next].sort() });
      return found.filter(rel => skip(rel));
    },
    // The folders of the walk that counted, so a later walk knows which ones are new.
    remember(folders) {
      if (!record) return;
      const walked = [...folders.keys()].filter(Boolean).sort();
      if (walked.length === record.walked.length && walked.every((rel, index) => rel === record.walked[index])) return;
      save({ ...record, walked });
    },
  };
}

module.exports = { ignoredFolders, RECORD_FILE };
