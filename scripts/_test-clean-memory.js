'use strict';

// Tests for scripts/core/memory-usage.js, scripts/clean-memory.js, and
// skills/clean-memory/SKILL.md (D208_T001).
// Uses temporary directories under os.tmpdir(); never touches the real repository
// or ~/.claude.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { collectUsedNames, classifyEntry } = require('./core/memory-usage');

const PLUGIN_ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(__dirname, 'clean-memory.js');
const LOAD_MEMORY_SCRIPT = path.join(__dirname, 'load-memory.js');
const SKILL_FILE = path.join(PLUGIN_ROOT, 'skills', 'clean-memory', 'SKILL.md');
const OLD_SKILL_FILE = path.join(PLUGIN_ROOT, 'skills', 'clear-memory', 'SKILL.md');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL: ${name}: ${error.message}`);
  }
}

function runClean(args, envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  if (!('CLAUDE_PROJECT_DIR' in envOverrides)) delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env,
  });
}

function snapshotTree(rootDir) {
  const out = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        out.push(`D:${rel}`);
        walk(full);
      } else {
        out.push(`F:${rel}:${fs.readFileSync(full, 'utf8')}`);
      }
    }
  }
  walk(rootDir);
  return out.join('\n');
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-clean-memory-'));
try {
  test('skills/clean-memory/SKILL.md declares disable-model-invocation: true and clear-memory is removed', () => {
    assert.strictEqual(fs.existsSync(OLD_SKILL_FILE), false, 'skills/clear-memory/SKILL.md must be deleted');
    const text = fs.readFileSync(SKILL_FILE, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    assert.ok(fm, 'missing frontmatter');
    assert.match(fm[1], /^name:\s*clean-memory\s*$/m);
    assert.match(fm[1], /^disable-model-invocation:\s*true\s*$/m);
  });

  test('memory-usage classifies referenced files as used, unreferenced files as unused, and *.bak as backup copy', () => {
    const used = collectUsedNames(PLUGIN_ROOT);
    assert.ok(used.scriptsScanned > 10, `expected >10 scripts scanned, got ${used.scriptsScanned}`);

    for (const name of [
      'logbook.md',
      'logbook_20260101_000000.md',
      'logbook_20260101_000000.summary.json',
      'memory-index.json',
      'counter.json',
      'sessions',
      'delta-jobs',
      'logs',
      'session-state',
    ]) {
      const result = classifyEntry(name, used);
      assert.strictEqual(result.used, true, `expected ${name} to be classified as used`);
      assert.ok(result.why && result.why.startsWith('scripts/'), `expected script source for ${name}, got ${result.why}`);
    }

    const unused = classifyEntry('old.json', used);
    assert.strictEqual(unused.used, false);
    assert.ok(unused.why.includes('쓰지 않음'), unused.why);

    const bak = classifyEntry('logbook.md.bak', used);
    assert.strictEqual(bak.used, false);
    assert.strictEqual(bak.why, '백업 사본');
  });

  test('list -> confirm -> second list lifecycle with used files, unused file, .bak, finished delta job, and in-progress delta job', () => {
    const proj = path.join(tempRoot, 'proj-main');
    const mem = path.join(proj, '.crabshell', 'memory');
    const sessions = path.join(mem, 'sessions');
    const doneJobId = '11111111-2222-4333-8444-555555555555';
    const activeJobId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const doneJobDir = path.join(mem, 'delta-jobs', doneJobId);
    const activeJobDir = path.join(mem, 'delta-jobs', activeJobId);

    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(sessions, { recursive: true });
    fs.mkdirSync(doneJobDir, { recursive: true });
    fs.mkdirSync(activeJobDir, { recursive: true });

    // Used files
    fs.writeFileSync(
      path.join(mem, 'logbook.md'),
      `## 2026-01-02_0000\n- Sample memory entry\n<!-- crabshell-delta:${doneJobId}:${'a'.repeat(64)} -->\n`
    );
    fs.writeFileSync(path.join(mem, 'logbook_20260101_000000.md'), '## 2026-01-01_0000\n- Archived\n');
    fs.writeFileSync(
      path.join(mem, 'logbook_20260101_000000.summary.json'),
      JSON.stringify({ overallSummary: 'Archived summary' }, null, 2)
    );
    fs.writeFileSync(
      path.join(mem, 'memory-index.json'),
      JSON.stringify({
        version: 1,
        current: 'logbook.md',
        rotatedFiles: [{
          file: 'logbook_20260101_000000.md',
          summary: 'logbook_20260101_000000.summary.json',
          summaryGenerated: true,
        }],
        deltaJob: { id: activeJobId, status: 'ready', inputSha256: 'b'.repeat(64) },
      }, null, 2)
    );
    fs.writeFileSync(path.join(mem, 'counter.json'), JSON.stringify({ counter: 3 }));
    fs.writeFileSync(path.join(sessions, 'x.l1.jsonl'), '{"ts":"2026-01-02T00:00:00Z","role":"user","text":"hi"}\n');

    // In-progress delta job keeps its input.txt
    fs.writeFileSync(path.join(activeJobDir, 'input.txt'), 'pending delta payload\n');

    // Leftover items (3 total): unused file, .bak copy, finished delta job
    fs.writeFileSync(path.join(mem, 'old.json'), '{"legacy":true}\n');
    fs.writeFileSync(path.join(mem, 'logbook.md.bak'), 'old backup copy\n');

    // (a) List mode: no file changes at all
    const beforeSnapshot = snapshotTree(proj);
    const listRes = runClean([`--project-dir=${proj}`]);
    assert.strictEqual(listRes.status, 0, listRes.stderr);
    assert.strictEqual(snapshotTree(proj), beforeSnapshot, 'list mode must not modify any file');
    assert.ok(listRes.stdout.includes('old.json'), listRes.stdout);
    assert.ok(listRes.stdout.includes('logbook.md.bak'), listRes.stdout);
    assert.ok(listRes.stdout.includes(`delta-jobs/${doneJobId}`), listRes.stdout);
    assert.ok(!listRes.stdout.includes(activeJobId), 'in-progress delta job must not be listed to move');
    assert.ok(listRes.stdout.includes('KB') || listRes.stdout.includes('MB'), listRes.stdout);
    assert.ok(listRes.stdout.includes('logbook.md'), listRes.stdout);
    assert.ok(listRes.stdout.includes('memory-index.json'), listRes.stdout);
    assert.ok(listRes.stdout.includes('counter.json'), listRes.stdout);
    assert.ok(listRes.stdout.includes('sessions'), listRes.stdout);

    // (b) Confirm mode: only the 3 leftovers move to .crabshell/backup/<timestamp>/memory/
    const confirmRes = runClean(['확인', `--project-dir=${proj}`]);
    assert.strictEqual(confirmRes.status, 0, confirmRes.stderr);
    assert.ok(confirmRes.stdout.includes('3개'), confirmRes.stdout);

    // Leftovers moved out of .crabshell/memory/
    assert.strictEqual(fs.existsSync(path.join(mem, 'old.json')), false);
    assert.strictEqual(fs.existsSync(path.join(mem, 'logbook.md.bak')), false);
    assert.strictEqual(fs.existsSync(doneJobDir), false);

    // Used files and in-progress delta job untouched
    assert.strictEqual(fs.existsSync(path.join(mem, 'logbook.md')), true);
    assert.strictEqual(fs.existsSync(path.join(mem, 'logbook_20260101_000000.md')), true);
    assert.strictEqual(fs.existsSync(path.join(mem, 'logbook_20260101_000000.summary.json')), true);
    assert.strictEqual(fs.existsSync(path.join(mem, 'memory-index.json')), true);
    assert.strictEqual(fs.existsSync(path.join(mem, 'counter.json')), true);
    assert.strictEqual(fs.existsSync(path.join(sessions, 'x.l1.jsonl')), true);
    assert.strictEqual(fs.readFileSync(path.join(activeJobDir, 'input.txt'), 'utf8'), 'pending delta payload\n');

    // Backed up under .crabshell/backup/<YYYYMMDD_HHMMSS>/memory/
    const backupStamps = fs.readdirSync(path.join(proj, '.crabshell', 'backup'));
    assert.strictEqual(backupStamps.length, 1);
    assert.match(backupStamps[0], /^\d{8}_\d{6}$/);
    const backupMem = path.join(proj, '.crabshell', 'backup', backupStamps[0], 'memory');
    assert.strictEqual(fs.readFileSync(path.join(backupMem, 'old.json'), 'utf8'), '{"legacy":true}\n');
    assert.strictEqual(fs.readFileSync(path.join(backupMem, 'logbook.md.bak'), 'utf8'), 'old backup copy\n');
    assert.strictEqual(fs.existsSync(path.join(backupMem, 'delta-jobs', doneJobId)), true);

    // (c) Second list prints None (없음) and exits 0
    const secondList = runClean([`--project-dir=${proj}`]);
    assert.strictEqual(secondList.status, 0, secondList.stderr);
    assert.ok(secondList.stdout.includes('None (없음)'), secondList.stdout);

    // load-memory still loads logbook.md from the cleaned project
    const loadRes = spawnSync(process.execPath, [LOAD_MEMORY_SCRIPT], {
      encoding: 'utf8',
      windowsHide: true,
      input: '',
      env: { ...process.env, CLAUDE_PROJECT_DIR: proj },
    });
    assert.strictEqual(loadRes.status, 0, loadRes.stderr);
    assert.ok(loadRes.stdout.includes('Sample memory entry'), 'load-memory must load logbook content after cleanup');
  });

  test('undetermined delta job without marker is kept; --confirm also archives 30+ day sessions', () => {
    const proj = path.join(tempRoot, 'proj-extra');
    const mem = path.join(proj, '.crabshell', 'memory');
    const sessions = path.join(mem, 'sessions');
    const unknownJobId = '99999999-9999-4999-8999-999999999999';
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(sessions, { recursive: true });
    fs.mkdirSync(path.join(mem, 'delta-jobs', unknownJobId), { recursive: true });
    fs.writeFileSync(path.join(mem, 'logbook.md'), '## 2026-01-02_0000\n- Active\n');
    fs.writeFileSync(path.join(mem, 'stray.tmp'), 'leftover\n');
    fs.writeFileSync(path.join(sessions, '2020-01-15_0100.md'), 'Old session log\n');

    const preview = runClean([`--project-dir=${proj}`]);
    assert.strictEqual(preview.status, 0, preview.stderr);
    assert.ok(preview.stdout.includes('stray.tmp'), preview.stdout);
    assert.ok(!preview.stdout.includes(unknownJobId), 'undetermined delta job must not be listed to move');
    assert.ok(preview.stdout.includes('30일 지난 세션 묶기 대상: 1개'), preview.stdout);

    const apply = runClean(['--confirm', `--project-dir=${proj}`]);
    assert.strictEqual(apply.status, 0, apply.stderr);
    assert.strictEqual(fs.existsSync(path.join(mem, 'delta-jobs', unknownJobId)), true);
    assert.strictEqual(fs.existsSync(path.join(mem, 'stray.tmp')), false);
    assert.strictEqual(fs.existsSync(path.join(sessions, '2020-01-15_0100.md')), false);
    assert.strictEqual(fs.existsSync(path.join(sessions, 'archive', '2020-01.md')), true);
  });

  test('D209_T004 T5: 30+ day .l1.jsonl and .raw.jsonl session files are counted and bundled into archive/ while recent ones stay', () => {
    const proj = path.join(tempRoot, 'proj-t5-real-sessions');
    const mem = path.join(proj, '.crabshell', 'memory');
    const sessions = path.join(mem, 'sessions');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(mem, 'logbook.md'), '## 2026-12-05_0000\n- Active\n');

    const oldL1 = '2020-01-15_0100_aaaaaaaaaaaa.l1.jsonl';
    const oldCompactL1 = '20200120_120000_bbbbbbbbbbbb.l1.jsonl';
    const oldRaw = '2020-01-15_0100_aaaaaaaaaaaa.raw.jsonl';
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const recentL1 = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_1000_cccccccccccc.l1.jsonl`;
    const recentRaw = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_1000_cccccccccccc.raw.jsonl`;

    fs.writeFileSync(path.join(sessions, oldL1), '{"ts":"2020-01-15T01:00:00Z","role":"user","text":"old dash l1"}\n');
    fs.writeFileSync(path.join(sessions, oldCompactL1), '{"ts":"2020-01-20T12:00:00Z","role":"user","text":"old compact l1"}\n');
    fs.writeFileSync(path.join(sessions, oldRaw), '{"type":"user","text":"old raw"}\n');
    fs.writeFileSync(path.join(sessions, recentL1), '{"ts":"2026-12-05T10:00:00Z","role":"user","text":"recent l1"}\n');
    fs.writeFileSync(path.join(sessions, recentRaw), '{"type":"user","text":"recent raw"}\n');

    const preview = runClean([`--project-dir=${proj}`]);
    assert.strictEqual(preview.status, 0, preview.stderr);
    assert.ok(preview.stdout.includes('30일 지난 세션 묶기 대상: 3개'), preview.stdout);

    const apply = runClean(['--confirm', `--project-dir=${proj}`]);
    assert.strictEqual(apply.status, 0, apply.stderr);
    assert.ok(apply.stdout.includes('30일 지난 세션 묶기: 3개 묶음'), apply.stdout);

    assert.strictEqual(fs.existsSync(path.join(sessions, oldL1)), false);
    assert.strictEqual(fs.existsSync(path.join(sessions, oldCompactL1)), false);
    assert.strictEqual(fs.existsSync(path.join(sessions, oldRaw)), false);
    assert.strictEqual(fs.existsSync(path.join(sessions, recentL1)), true);
    assert.strictEqual(fs.existsSync(path.join(sessions, recentRaw)), true);

    const archivedL1 = fs.readFileSync(path.join(sessions, 'archive', '2020-01.l1.jsonl'), 'utf8');
    const archivedRaw = fs.readFileSync(path.join(sessions, 'archive', '2020-01.raw.jsonl'), 'utf8');
    assert.ok(archivedL1.includes('old dash l1') && archivedL1.includes('old compact l1'), archivedL1);
    assert.ok(archivedRaw.includes('old raw'), archivedRaw);
    for (const line of archivedL1.trim().split('\n')) JSON.parse(line);
    for (const line of archivedRaw.trim().split('\n')) JSON.parse(line);
  });

  test('(d) folder without .crabshell/memory exits 0 and writes nothing', () => {
    const emptyProj = path.join(tempRoot, 'proj-no-memory');
    fs.mkdirSync(emptyProj, { recursive: true });
    const res = runClean([`--project-dir=${emptyProj}`]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('.crabshell/memory'), res.stdout);
    assert.strictEqual(fs.existsSync(path.join(emptyProj, '.crabshell')), false);
  });

  test('D209_T002 F2: runtime lock/tmp/steal files are kept under "남길 것" and held state locks are not moved', () => {
    const { withStateLock } = require('./core/state-lock');
    const proj = path.join(tempRoot, 'proj-f2');
    const mem = path.join(proj, '.crabshell', 'memory');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(mem, { recursive: true });
    fs.writeFileSync(path.join(mem, 'logbook.md'), '## 2026-12-05_0000\n- Active\n');
    const runtimeFiles = [
      'completion-control.json.lock',
      'logbook.md.tmp',
      `memory-index.json.${process.pid}.tmp`,
      '.memory-index.lock.steal',
    ];
    for (const name of runtimeFiles) {
      fs.writeFileSync(path.join(mem, name), 'live\n');
    }
    fs.writeFileSync(path.join(mem, 'old-unused.json'), '{}\n');

    const preview = runClean([`--project-dir=${proj}`]);
    assert.strictEqual(preview.status, 0, preview.stderr);
    const keptIdx = preview.stdout.indexOf('남길 것 (');
    assert.ok(keptIdx > 0, preview.stdout);
    const moveSection = preview.stdout.slice(0, keptIdx);
    const keptSection = preview.stdout.slice(keptIdx);
    for (const name of runtimeFiles) {
      assert.ok(!moveSection.includes(name), `${name} must not be listed under 옮길 것:\n${preview.stdout}`);
      assert.ok(keptSection.includes(name), `${name} must be listed under 남길 것:\n${preview.stdout}`);
    }
    assert.ok(moveSection.includes('old-unused.json'), preview.stdout);

    // Hold a real state lock via core/state-lock.js during confirm: lock must remain untouched.
    const stateFile = path.join(mem, 'best-answer.json');
    fs.writeFileSync(stateFile, '{}');
    withStateLock(stateFile, () => {
      const confirmRes = runClean(['--confirm', `--project-dir=${proj}`]);
      assert.strictEqual(confirmRes.status, 0, confirmRes.stderr);
      assert.strictEqual(fs.existsSync(stateFile + '.lock'), true, 'held state lock must not be moved');
      for (const name of runtimeFiles) {
        assert.strictEqual(fs.existsSync(path.join(mem, name)), true, `${name} must remain in memory`);
      }
      assert.strictEqual(fs.existsSync(path.join(mem, 'old-unused.json')), false, 'unused file should move');
    });
  });

  test('D209_T002 F3: per-item move failure continues, prints moved/failed summary, runs bundling, exits 0', () => {
    const { spawn } = require('child_process');
    const proj = path.join(tempRoot, 'proj-f3');
    const mem = path.join(proj, '.crabshell', 'memory');
    const sessions = path.join(mem, 'sessions');
    const lockedDir = path.join(mem, 'z-locked-leftover');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(sessions, { recursive: true });
    fs.mkdirSync(lockedDir, { recursive: true });
    fs.writeFileSync(path.join(mem, 'logbook.md'), '## 2026-12-05_0000\n- Active\n');
    fs.writeFileSync(path.join(mem, 'a-first-leftover.json'), '{"first":true}\n');
    fs.writeFileSync(path.join(lockedDir, 'held.txt'), 'locked\n');
    fs.writeFileSync(path.join(sessions, '2020-01-15_0100.md'), 'Old session log\n');

    if (process.platform === 'win32') {
      // Spawn a child whose cwd is lockedDir so Windows blocks renaming lockedDir (EBUSY).
      const readyFile = path.join(tempRoot, 'f3-ready.txt');
      const holder = spawn(process.execPath, [
        '-e',
        'const fs=require("fs");fs.writeFileSync(process.argv[1],"ready");setInterval(()=>{},1000);',
        readyFile,
      ], { cwd: lockedDir, windowsHide: true, stdio: 'ignore' });
      try {
        const deadline = Date.now() + 5000;
        while (!fs.existsSync(readyFile) && Date.now() < deadline) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        }
        assert.ok(fs.existsSync(readyFile), 'lock holder child did not start');
        const res = runClean(['--confirm', `--project-dir=${proj}`]);
        assert.strictEqual(res.status, 0, res.stderr || res.stdout);
        assert.strictEqual(fs.existsSync(path.join(mem, 'a-first-leftover.json')), false, 'first item must be moved');
        assert.strictEqual(fs.existsSync(lockedDir), true, 'locked second item remains in place');
        assert.ok(res.stdout.includes('옮긴 것 1개'), res.stdout);
        assert.ok(res.stdout.includes('못 옮긴 것 1개'), res.stdout);
        assert.ok(res.stdout.includes('z-locked-leftover'), res.stdout);
        assert.strictEqual(fs.existsSync(path.join(sessions, 'archive', '2020-01.md')), true, 'bundling must still run');
      } finally {
        holder.kill();
      }
    } else {
      // On POSIX, simulate failure by verifying cleanMemory handles thrown move errors via direct unit check.
      const { cleanMemory } = require('./clean-memory');
      const origRename = fs.renameSync;
      fs.renameSync = function patchedRename(src, dst) {
        if (String(src).endsWith('z-locked-leftover')) {
          const err = new Error('EBUSY: resource busy');
          err.code = 'EBUSY';
          throw err;
        }
        return origRename.call(fs, src, dst);
      };
      try {
        const res = cleanMemory(proj, { confirm: true });
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.moved.length, 1);
        assert.strictEqual(res.failed.length, 1);
        assert.strictEqual(res.failed[0].name, 'z-locked-leftover');
        assert.strictEqual(fs.existsSync(path.join(sessions, 'archive', '2020-01.md')), true);
      } finally {
        fs.renameSync = origRename;
      }
    }
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log(`RESULT: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
