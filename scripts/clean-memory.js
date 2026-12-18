#!/usr/bin/env node
'use strict';

// Crabshell /crabshell:clean-memory helper script (D208).
// Inspects top-level entries under <projectDir>/.crabshell/memory/ and finished
// job folders under delta-jobs/. Never deletes user memory files.
// Stage 1 (default): prints what would move and what stays without changing files.
// Stage 2 ("확인" or --confirm): moves targets to
//   <projectDir>/.crabshell/backup/<YYYYMMDD_HHMMSS>/memory/<originalName>
// and runs counter.js compress for the same project directory.

const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./transcript-utils');
const { spawnSync } = require('child_process');
const {
  STORAGE_ROOT,
  MEMORY_DIR,
  SESSIONS_DIR,
  MEMORY_FILE,
  INDEX_FILE,
  ARCHIVE_PREFIX,
  DELTA_JOBS_DIR,
} = require('./constants');
const { formatBackupTimestamp, moveDirToBackup } = require('./core/claude-backup');
const { tryWithMemoryIndex } = require('./core/memory-lock');
const { collectUsedNames, classifyEntry } = require('./core/memory-usage');

const BACKUP_DIR_NAME = 'backup';
const PLUGIN_ROOT = path.join(__dirname, '..');
const DELTA_MARKER_RE = /<!--\s*crabshell-delta:([0-9a-f-]+):[0-9a-f]+\s*-->/gi;
const SESSION_DASH_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const SESSION_COMPACT_DATE_RE = /^(\d{4})(\d{2})(\d{2})/;
const DELTA_JOB_SUMMARY_LIMIT = 5;

function parseArgs(argv = []) {
  const parsed = { confirm: false, projectDir: null, help: false };
  for (const arg of argv) {
    if (arg === '확인' || arg === '--confirm' || arg === 'confirm') {
      parsed.confirm = true;
    } else if (arg.startsWith('--project-dir=')) {
      const value = arg.slice('--project-dir='.length);
      if (!value) throw new Error('--project-dir requires a path');
      parsed.projectDir = value;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

function resolveProjectDir(projectDirArg, env = process.env) {
  if (projectDirArg) return path.resolve(projectDirArg);
  if (env.CLAUDE_PROJECT_DIR) return path.resolve(env.CLAUDE_PROJECT_DIR);
  return process.cwd();
}

function formatSize(bytes) {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safeBytes >= 1024 * 1024) {
    return `${(safeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(safeBytes / 1024).toFixed(1)} KB`;
}

function measureSize(targetPath) {
  let stat;
  try {
    stat = fs.lstatSync(targetPath);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(targetPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    total += measureSize(path.join(targetPath, entry.name));
  }
  return total;
}

function calendarDaysSince(localMidnight, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - localMidnight) / (1000 * 60 * 60 * 24));
}

function isArchivableSessionFile(file) {
  if (file.includes('week-') || file.startsWith('archive')) return false;
  return file.endsWith('.l1.jsonl') || file.endsWith('.raw.jsonl') || file.endsWith('.md');
}

// Read-only count matching counter.js compress() selection (>30 calendar days old).
function countCompressibleSessions(projectDir, now = new Date()) {
  const sessionsDir = path.join(projectDir, STORAGE_ROOT, SESSIONS_DIR);
  if (!fs.existsSync(sessionsDir)) return 0;
  let files;
  try {
    files = fs.readdirSync(sessionsDir);
  } catch {
    return 0;
  }
  let count = 0;
  for (const file of files) {
    if (!isArchivableSessionFile(file)) continue;
    const match = SESSION_DASH_DATE_RE.exec(file) || SESSION_COMPACT_DATE_RE.exec(file);
    if (!match) continue;
    const fileDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (Number.isNaN(fileDate.getTime())) continue;
    if (calendarDaysSince(fileDate, now) > 30) count += 1;
  }
  return count;
}

// Reads append-memory.js / core/delta-transaction.js completion markers from
// logbook.md and rotated logbook_*.md archives.
function collectCommittedDeltaJobIds(memoryDir) {
  const committed = new Set();
  let entries;
  try {
    entries = fs.readdirSync(memoryDir);
  } catch {
    return committed;
  }
  const logbookFiles = entries.filter(
    name => name === MEMORY_FILE || (name.startsWith(ARCHIVE_PREFIX) && name.endsWith('.md'))
  );
  for (const fileName of logbookFiles) {
    let text;
    try {
      text = fs.readFileSync(path.join(memoryDir, fileName), 'utf8');
    } catch {
      continue;
    }
    DELTA_MARKER_RE.lastIndex = 0;
    let match;
    while ((match = DELTA_MARKER_RE.exec(text)) !== null) {
      committed.add(match[1]);
    }
  }
  return committed;
}

function readActiveDeltaJob(memoryDir) {
  const indexPath = path.join(memoryDir, INDEX_FILE);
  if (!fs.existsSync(indexPath)) return null;
  try {
    const raw = fs.readFileSync(indexPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return parsed && parsed.deltaJob && typeof parsed.deltaJob === 'object' ? parsed.deltaJob : null;
  } catch {
    return null;
  }
}

// Inspects delta-jobs/ subfolders using append-memory.js completion evidence:
// - Active non-complete index.deltaJob -> always kept.
// - Complete index.deltaJob OR committed <!-- crabshell-delta:<id>:<sha> -->
//   marker in logbook*.md -> finished job ("끝난 저장 작업").
// - Anything else (in-progress or undetermined) -> kept.
function inspectDeltaJobs(memoryDir) {
  const jobsDir = path.join(memoryDir, DELTA_JOBS_DIR);
  const finished = [];
  const keptJobs = [];
  if (!fs.existsSync(jobsDir)) return { finished, keptJobs };

  let entries;
  try {
    entries = fs.readdirSync(jobsDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return { finished, keptJobs };
  }

  const activeJob = readActiveDeltaJob(memoryDir);
  const committedIds = collectCommittedDeltaJobIds(memoryDir);

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const jobId = entry.name;
    const fullPath = path.join(jobsDir, jobId);

    if (activeJob && activeJob.id === jobId && activeJob.status !== 'complete') {
      keptJobs.push(jobId);
      continue;
    }
    const markedCompleteInIndex = Boolean(activeJob && activeJob.id === jobId && activeJob.status === 'complete');
    if (markedCompleteInIndex || committedIds.has(jobId)) {
      finished.push({
        name: `${DELTA_JOBS_DIR}/${jobId}`,
        relName: path.join(DELTA_JOBS_DIR, jobId),
        fullPath,
        bytes: measureSize(fullPath),
        reason: '끝난 저장 작업',
        kind: 'delta-job',
      });
    } else {
      keptJobs.push(jobId);
    }
  }

  return { finished, keptJobs };
}

function inspectMemory(projectDir, options = {}) {
  const memoryDir = path.join(projectDir, STORAGE_ROOT, MEMORY_DIR);
  if (!fs.existsSync(memoryDir)) {
    return {
      missing: true,
      projectDir,
      memoryDir,
      toMove: [],
      kept: [],
      compressCount: 0,
      keptDeltaJobs: [],
    };
  }

  const used = options.usedNames || collectUsedNames(options.pluginRoot || PLUGIN_ROOT);
  const entries = fs.readdirSync(memoryDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  const toMove = [];
  const kept = [];
  let keptDeltaJobs = [];

  for (const entry of entries) {
    const fullPath = path.join(memoryDir, entry.name);
    if (entry.name === DELTA_JOBS_DIR && entry.isDirectory()) {
      const deltaResult = inspectDeltaJobs(memoryDir);
      keptDeltaJobs = deltaResult.keptJobs;
      for (const job of deltaResult.finished) {
        toMove.push(job);
      }
      kept.push({
        name: entry.name,
        why: used.exact.get(entry.name) || 'scripts/constants.js',
        keptSubJobs: deltaResult.keptJobs.length,
      });
      continue;
    }

    const verdict = classifyEntry(entry.name, used);
    if (verdict.used) {
      kept.push({ name: entry.name, why: verdict.why });
    } else {
      toMove.push({
        name: entry.name,
        relName: entry.name,
        fullPath,
        bytes: measureSize(fullPath),
        reason: verdict.why,
        kind: verdict.reason === 'backup' ? 'backup' : 'unused',
      });
    }
  }

  const compressCount = countCompressibleSessions(projectDir, options.now);
  return {
    missing: false,
    projectDir,
    memoryDir,
    toMove,
    kept,
    compressCount,
    keptDeltaJobs,
  };
}

function buildProjectBackupDir(projectDir, now = new Date()) {
  const root = path.join(projectDir, STORAGE_ROOT, BACKUP_DIR_NAME);
  const stamp = formatBackupTimestamp(now);
  let candidate = path.join(root, stamp);
  let suffix = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(root, `${stamp}-${suffix}`);
    suffix += 1;
  }
  return candidate;
}

function runCounterCompress(projectDir) {
  const counterScript = path.join(__dirname, 'counter.js');
  const res = spawnSync(
    process.execPath,
    [counterScript, 'compress', `--project-dir=${projectDir}`],
    { encoding: 'utf8', windowsHide: true }
  );
  const stdout = res.stdout || '';
  const archived = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\[CRABSHELL\]\s+Archived:\s+(.+)$/.exec(line.trim());
    if (match) archived.push(match[1].trim());
  }
  return {
    ok: res.status === 0,
    status: res.status,
    archived,
    stderr: (res.stderr || '').trim(),
  };
}

function cleanMemory(projectDir, options = {}) {
  const inspection = inspectMemory(projectDir, options);
  if (inspection.missing) {
    return { ok: true, ...inspection, empty: true, moved: [], failed: [], backupDir: null, backupMemoryDir: null, compressResult: null };
  }

  const nothingToDo = inspection.toMove.length === 0 && inspection.compressCount === 0;
  if (nothingToDo) {
    return { ok: true, ...inspection, empty: true, moved: [], failed: [], backupDir: null, backupMemoryDir: null, compressResult: null };
  }

  if (!options.confirm) {
    return { ok: true, ...inspection, empty: false, moved: [], failed: [], backupDir: null, backupMemoryDir: null, compressResult: null };
  }

  let backupDir = null;
  let backupMemoryDir = null;
  const moved = [];
  const failed = [];

  if (inspection.toMove.length > 0) {
    const waitMs = Number.isFinite(options.lockWaitMs) ? options.lockWaitMs : 2000;
    const locked = tryWithMemoryIndex(inspection.memoryDir, () => {
      backupDir = buildProjectBackupDir(projectDir, options.now);
      backupMemoryDir = path.join(backupDir, MEMORY_DIR);
      for (const item of inspection.toMove) {
        const dest = path.join(backupMemoryDir, item.relName);
        try {
          moveDirToBackup(item.fullPath, dest);
          moved.push({ ...item, destination: dest });
        } catch (error) {
          failed.push({
            ...item,
            code: error && error.code ? error.code : null,
            error: error && error.message ? error.message : String(error),
          });
        }
      }
    }, { waitMs });

    if (!locked.ran) {
      return {
        ok: false,
        busy: true,
        error: '메모리 잠금이 사용 중이라 지금 옮길 수 없습니다. 잠시 뒤 다시 실행하세요.',
        ...inspection,
        empty: false,
        moved,
        failed,
        backupDir: null,
        backupMemoryDir: null,
        compressResult: null,
      };
    }

    if (moved.length === 0 && backupDir && fs.existsSync(backupDir)) {
      try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
      backupDir = null;
      backupMemoryDir = null;
    }
  }

  const compressResult = runCounterCompress(projectDir);
  return {
    ok: true,
    ...inspection,
    empty: false,
    moved,
    failed,
    backupDir,
    backupMemoryDir,
    compressResult,
  };
}

function formatPreviewOutput(result) {
  const lines = [];
  const totalBytes = result.toMove.reduce((sum, item) => sum + item.bytes, 0);
  lines.push(
    `정리 미리보기: 옮길 것 ${result.toMove.length}개 (${formatSize(totalBytes)}), 남길 것 ${result.kept.length}개, 30일 지난 세션 묶기 대상 ${result.compressCount}개`
  );

  lines.push('');
  lines.push(`옮길 것 (${result.toMove.length}개):`);
  if (result.toMove.length === 0) {
    lines.push('- 없음');
  } else {
    const regularItems = result.toMove.filter(item => item.kind !== 'delta-job');
    const deltaItems = result.toMove.filter(item => item.kind === 'delta-job');
    for (const item of regularItems) {
      lines.push(`- ${item.name} (${formatSize(item.bytes)}) — ${item.reason}`);
    }
    if (deltaItems.length > 0 && deltaItems.length <= DELTA_JOB_SUMMARY_LIMIT) {
      for (const item of deltaItems) {
        lines.push(`- ${item.name} (${formatSize(item.bytes)}) — ${item.reason}`);
      }
    } else if (deltaItems.length > DELTA_JOB_SUMMARY_LIMIT) {
      const deltaBytes = deltaItems.reduce((sum, item) => sum + item.bytes, 0);
      const samples = deltaItems.slice(0, 3).map(item => item.name).join(', ');
      const rest = deltaItems.length - 3;
      lines.push(
        `- ${DELTA_JOBS_DIR}/ 끝난 저장 작업 ${deltaItems.length}개 (${formatSize(deltaBytes)}, 예: ${samples} 외 ${rest}개) — 끝난 저장 작업`
      );
    }
  }

  lines.push('');
  lines.push(`남길 것 (${result.kept.length}개):`);
  const keptLabels = result.kept.map(item => {
    if (item.name === DELTA_JOBS_DIR && item.keptSubJobs > 0) {
      return `${item.name} (진행 중·미확인 작업 ${item.keptSubJobs}개 남김)`;
    }
    return item.name;
  });
  lines.push(`- ${keptLabels.join(', ')}`);

  lines.push('');
  lines.push(`30일 지난 세션 묶기 대상: ${result.compressCount}개`);
  lines.push('아무 파일도 바뀌지 않았습니다. 백업 폴더로 옮기려면 "확인"(또는 --confirm)을 붙여 다시 실행하세요.');
  return lines.join('\n');
}

function formatFailureReason(item) {
  if (item.code === 'EBUSY' || item.code === 'EPERM' || item.code === 'EACCES') {
    return `다른 프로세스가 사용 중 (${item.code})`;
  }
  return item.code || item.error || '알 수 없는 오류';
}

function formatConfirmOutput(result) {
  const lines = [];
  const totalBytes = result.moved.reduce((sum, item) => sum + item.bytes, 0);
  const failed = Array.isArray(result.failed) ? result.failed : [];
  if (failed.length > 0) {
    lines.push(
      `정리 결과: 옮긴 것 ${result.moved.length}개 (${formatSize(totalBytes)}) / 못 옮긴 것 ${failed.length}개`
    );
    lines.push(`못 옮긴 것 (${failed.length}개):`);
    for (const item of failed) {
      lines.push(`- ${item.name} (${formatFailureReason(item)})`);
    }
    if (result.moved.length > 0) {
      lines.push(`백업 폴더: ${result.backupMemoryDir}`);
    }
  } else if (result.moved.length > 0) {
    lines.push(`정리 완료: 옮긴 것 ${result.moved.length}개 (${formatSize(totalBytes)}) — 삭제된 파일은 없습니다.`);
    lines.push(`백업 폴더: ${result.backupMemoryDir}`);
  } else {
    lines.push('옮길 항목이 없어 백업 폴더를 만들지 않았습니다.');
  }
  const archivedCount = result.compressResult ? result.compressResult.archived.length : 0;
  if (result.compressResult && !result.compressResult.ok) {
    lines.push(`30일 지난 세션 묶기: 실행 중 오류 발생 (${result.compressResult.stderr || `종료 코드 ${result.compressResult.status}`})`);
  } else {
    lines.push(`30일 지난 세션 묶기: ${archivedCount}개 묶음`);
  }
  if (result.moved.length > 0) {
    lines.push('되돌리려면 백업 폴더의 항목을 .crabshell/memory로 다시 옮기면 됩니다.');
  }
  return lines.join('\n');
}

function main(argv = process.argv.slice(2), env = process.env) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`clean-memory: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  if (args.help) {
    console.log('Usage: node scripts/clean-memory.js [확인|--confirm] [--project-dir=<path>]');
    return;
  }

  const projectDir = resolveProjectDir(args.projectDir, env);
  const result = cleanMemory(projectDir, { confirm: args.confirm });

  if (!result.ok) {
    console.error(`clean-memory: ${result.error}`);
    process.exitCode = 1;
    return;
  }
  if (result.missing) {
    console.log(`이 프로젝트에 .crabshell/memory 폴더가 없습니다: ${normalizePath(String(result.memoryDir))}`);
    return;
  }
  if (result.empty) {
    console.log('None (없음): 정리할 파일이나 폴더가 없습니다.');
    return;
  }
  if (!args.confirm) {
    console.log(formatPreviewOutput(result));
    return;
  }
  console.log(formatConfirmOutput(result));
}

if (require.main === module) {
  main();
}

module.exports = {
  cleanMemory,
  collectCommittedDeltaJobIds,
  countCompressibleSessions,
  formatSize,
  inspectDeltaJobs,
  inspectMemory,
  main,
  parseArgs,
  resolveProjectDir,
};
