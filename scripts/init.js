/**
 * memory-index.json format specification
 * Location: .crabshell/memory/memory-index.json
 *
 * {
 *   "version": 1,
 *   "current": "logbook.md",
 *   "rotatedFiles": [
 *     {
 *       "file": "logbook_YYYYMMDD_HHMMSS.md",
 *       "rotatedAt": "2026-01-13T12:34:56.789Z",
 *       "tokens": 1234,
 *       "bytes": 5678,
 *       "summary": "logbook_YYYYMMDD_HHMMSS.summary.json",
 *       "summaryGenerated": false,
 *       "dateRange": { "start": "ISO", "end": "ISO" }
 *     }
 *   ],
 *   "stats": { "totalRotations": 0, "lastRotation": null }
 * }
 */
const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT, MEMORY_DIR, SESSIONS_DIR, LOGS_DIR, WORKFLOW_DIR, INDEX_FILE, MEMORY_FILE, SUMMARY_SUFFIX } = require('./constants');
const { DOC_TYPES } = require('./core/doc-types');
const { writeJson } = require('./utils');
const { tryWithMemoryIndex } = require('./core/memory-lock');


/**
 * Recursively copy a directory from src to dest.
 */
function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Migrate from legacy .claude/ storage to .crabshell/.
 * Only runs if .claude/memory/ exists AND .crabshell/memory/ does NOT.
 */
function migrateFromLegacy(projectDir) {
  try {
    const legacyMemory = path.join(projectDir, '.claude', 'memory');
    const newMemory = path.join(projectDir, STORAGE_ROOT, 'memory');

    // Only migrate if legacy exists and new does not
    if (!fs.existsSync(legacyMemory) || fs.existsSync(newMemory)) return;

    console.error(`[CRABSHELL] Migrating from .claude/ to ${STORAGE_ROOT}/...`);

    // Copy memory/
    copyDirRecursive(legacyMemory, newMemory);
    console.error(`[CRABSHELL] Copied .claude/memory/ -> ${STORAGE_ROOT}/memory/`);

    console.error(`[CRABSHELL] Migration complete.`);
  } catch (e) {
    console.error(`[CRABSHELL] Migration error: ${e.message}`);
  }
}

/**
 * Ensure .crabshell/ is in .gitignore.
 */
function ensureGitignore(projectDir) {
  try {
    const gitignorePath = path.join(projectDir, '.gitignore');
    if (fs.existsSync(gitignorePath)) {
      const content = fs.readFileSync(gitignorePath, 'utf8');
      if (!content.includes('.crabshell/')) {
        fs.appendFileSync(gitignorePath, '\n.crabshell/\n');
      }
    }
  } catch (e) {
    // Silently fail
  }
}

/**
 * Ensure .crabshell/README.md exists.
 */
function ensureCrabshellReadme(storageRoot) {
  try {
    const readmePath = path.join(storageRoot, 'README.md');
    // Always rewrite to keep content up-to-date
    fs.mkdirSync(storageRoot, { recursive: true });
    fs.writeFileSync(readmePath, `# .crabshell/
This directory is managed by the **crabshell** plugin. Do not edit files here manually.

## What is Crabshell?
Multi-runtime plugin (Claude Code, Codex, Antigravity CLI) with two core pillars:
1. **Session memory** — Auto-saves context across sessions (L1 delta extraction, Haiku summarization, token-based rotation) and restores memory at session start
2. **Behavioral correction & guards** — Single-source rules synced to project instruction files (\`CLAUDE.md\`, \`AGENTS.md\`/\`GEMINI.md\`), deterministic runtime guards, direct-use verification, and structured D/T/I/K workflows

## Available Skills
- \`/crabshell:save-memory\` — Manual memory save
- \`/crabshell:load-memory\` — Load full memory context
- \`/crabshell:search-memory\` — Search past sessions
- \`/crabshell:clean-memory\` — Move unused memory files, \`.bak\` copies, and finished delta jobs to backup, and session logs unused for 30 days to the archive (user-only)
- \`/crabshell:clean-claude\` — Back up and clean global Claude instructions and configure settings (user-only)
- \`/crabshell:clear-claude-memory\` — Move Claude built-in auto memory folders to backup without deleting (user-only)
- \`/crabshell:setup-project\` — Generate project.md concept and constraints
- \`/crabshell:discussing\` — Create/update discussion documents (D, carries the plan)
- \`/crabshell:ticketing\` — Create/update ticket documents (T) under a discussion
- \`/crabshell:planning\` — Append log entries to existing plan documents (P)
- \`/crabshell:investigating\` — Multi-source investigation documents (I)
- \`/crabshell:hotfix\` — One-pass work: a discussion with a confirmed Plan, one ticket, then the change
- \`/crabshell:starting-over\` — Start rejected work over in a new folder that holds only accepted files, and bring the result back
- \`/crabshell:verifying\` — Direct-use verification (run, operate, and inspect what you built the way its user would)
- \`/crabshell:finding-dead-code\` — Find unused code, tests, configs, and docs from declared entry points
- \`/crabshell:finding-special-cases\` — List edits that fix only one case and judge each by the broken assumption
- \`/crabshell:structuring\` — Organize screens, docs, or outputs around the reader's tasks
- \`/crabshell:making-skills\` — Write a skill, or add the steps that must not be skipped to an existing one
- \`/crabshell:codex-delegation\` — Guidelines for delegating tasks from Claude Code to Codex
- \`/crabshell:knowledge\` — Create or view project knowledge pages (K)
- \`/crabshell:status\` — Healthcheck of plugin state
- \`/crabshell:lint\` — Run Obsidian document lint checks
- \`/crabshell:search-docs\` — Full-text search across D/P/T/I/H/W/K documents

## Folder Structure
\`\`\`
.crabshell/
├── project.md          # Project concept and constraints (loaded at session start and subagent start)
├── README.md           # This file
├── memory/             # Session memory (logbook.md, index, sessions, delta-jobs, session-state)
├── discussion/         # D-documents (decisions, dialogues, and confirmed plans)
├── ticket/             # T-documents (executable work units tied to a discussion)
├── investigation/      # I-documents (multi-source investigations)
└── knowledge/          # K-pages (verified facts and operational tips)
\`\`\`
Existing \`plan/\`, \`hotfix/\`, and \`worklog/\` folders remain readable when present.

## Auto-managed
- Memory saves automatically (no manual action needed)
- Rules block synced in \`CLAUDE.md\` (Claude) and \`AGENTS.md\`/\`GEMINI.md\` (Codex/agy)
- Deterministic guards run on PreToolUse/PostToolUse/Stop events
- \`.crabshell/\` is gitignored
`);
  } catch (e) {
    // Silently fail
  }
}

/**
 * Migrate memory.md to logbook.md (v21 rename).
 * Only runs if memory.md exists AND logbook.md does NOT.
 */
function migrateMemoryToLogbook(projectDir) {
  try {
    const memoryDir = path.join(projectDir, STORAGE_ROOT, MEMORY_DIR);
    const oldPath = path.join(memoryDir, 'memory.md');
    const newPath = path.join(memoryDir, MEMORY_FILE);

    if (!fs.existsSync(memoryDir)) return;

    // Case 1: only memory.md exists → rename
    if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
      fs.renameSync(oldPath, newPath);
      console.error(`[CRABSHELL] Renamed memory.md -> ${MEMORY_FILE}`);
    }
    // Case 2: both exist → prepend memory.md content to logbook.md, delete memory.md
    else if (fs.existsSync(oldPath) && fs.existsSync(newPath)) {
      const oldContent = fs.readFileSync(oldPath, 'utf8');
      const newContent = fs.readFileSync(newPath, 'utf8');
      fs.writeFileSync(newPath, oldContent + '\n' + newContent);
      fs.unlinkSync(oldPath);
      console.error(`[CRABSHELL] Merged memory.md into ${MEMORY_FILE} (${oldContent.split('\\n').length} lines prepended)`);
    }

    // Rename archive files: memory_*.md → logbook_*.md (and their .summary.json)
    const files = fs.readdirSync(memoryDir);
    for (const file of files) {
      if (file.startsWith('memory_') && file.endsWith('.md')) {
        const newName = 'logbook_' + file.slice('memory_'.length);
        fs.renameSync(path.join(memoryDir, file), path.join(memoryDir, newName));
        console.error(`[CRABSHELL] Renamed ${file} -> ${newName}`);
        // Also rename corresponding .summary.json
        const baseName = file.replace(/\.md$/, '');  // memory_YYYYMMDD_HHMMSS
        const newBaseName = newName.replace(/\.md$/, '');
        const summaryOld = baseName + SUMMARY_SUFFIX;  // memory_YYYYMMDD_HHMMSS.summary.json
        const summaryNew = newBaseName + SUMMARY_SUFFIX;
        if (fs.existsSync(path.join(memoryDir, summaryOld))) {
          fs.renameSync(path.join(memoryDir, summaryOld), path.join(memoryDir, summaryNew));
          console.error(`[CRABSHELL] Renamed ${summaryOld} -> ${summaryNew}`);
        }
      }
    }

    // Update memory-index.json: "current" field + rotatedFiles entries.
    // Must hold the index lock: this used to write unlocked and clobbered
    // concurrent RMW updates from inject-rules (observed lost updates in
    // _test-inject-rules-race). Lock busy → skip; the next prompt migrates.
    const indexPath = path.join(memoryDir, INDEX_FILE);
    if (fs.existsSync(indexPath)) {
      try {
        const outcome = tryWithMemoryIndex(memoryDir, () => {
          const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
          let changed = false;
          if (index.current === 'memory.md') {
            index.current = MEMORY_FILE;
            changed = true;
          }
          if (Array.isArray(index.rotatedFiles)) {
            for (const entry of index.rotatedFiles) {
              if (entry.file && entry.file.startsWith('memory_')) {
                entry.file = 'logbook_' + entry.file.slice('memory_'.length);
                changed = true;
              }
              if (entry.summary && entry.summary.startsWith('memory_')) {
                entry.summary = 'logbook_' + entry.summary.slice('memory_'.length);
                changed = true;
              }
            }
          }
          if (changed) {
            writeJson(indexPath, index);
            console.error(`[CRABSHELL] Updated memory-index.json (current + rotatedFiles)`);
          }
        });
        if (!outcome.ran) console.error(`[CRABSHELL] index lock busy, deferring memory->logbook index migration`);
      } catch (e) {
        console.error(`[CRABSHELL] Failed to update memory-index.json: ${e.message}`);
      }
    }
  } catch (e) {
    console.error(`[CRABSHELL] memory -> logbook migration error: ${e.message}`);
  }
}

function ensureMemoryStructure(projectDir) {
  const storageRoot = path.join(projectDir, STORAGE_ROOT);

  // Run legacy migration before creating structure
  migrateFromLegacy(projectDir);

  // Run memory.md -> logbook.md migration
  migrateMemoryToLogbook(projectDir);

  // Memory-related directories
  const memoryDirs = [MEMORY_DIR, SESSIONS_DIR, LOGS_DIR];

  for (const dir of memoryDirs) {
    const fullPath = path.join(storageRoot, dir);
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
    }
  }

  // D/P/T/I document directories
  const docTypeDirs = DOC_TYPES.filter(type => type.workflow).map(type => type.dir);
  for (const dir of docTypeDirs) {
    const fullPath = path.join(storageRoot, dir);
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
    }
  }

  // Legacy: rename old workflow.md to .bak (now delivered via skill)
  const legacyWorkflow = path.join(storageRoot, WORKFLOW_DIR, 'workflow.md');
  if (fs.existsSync(legacyWorkflow)) {
    const bakPath = legacyWorkflow + '.bak';
    if (!fs.existsSync(bakPath)) {
      fs.renameSync(legacyWorkflow, bakPath);
    }
  }

  // Ensure .gitignore includes .crabshell/
  ensureGitignore(projectDir);

  // Ensure README.md
  ensureCrabshellReadme(storageRoot);

  // Memory index setup
  const indexPath = path.join(storageRoot, MEMORY_DIR, INDEX_FILE);

  // Create new or migrate old index structure
  const defaults = { version: 1, current: MEMORY_FILE, rotatedFiles: [], stats: { totalRotations: 0, lastRotation: null } };

  if (fs.existsSync(indexPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      // Only write when a default is actually missing or a critical field has
      // the wrong type. This used to rewrite the whole file unconditionally
      // WITHOUT the index lock on every run — a late-starting hook instance
      // would clobber a concurrent RMW update with its stale snapshot
      // (observed as lost pressure counts in _test-inject-rules-race).
      const needsWrite = Object.keys(defaults).some(key => !(key in existing))
        || !Array.isArray(existing.rotatedFiles)
        || !existing.stats;
      if (needsWrite) {
        const setupMemoryDir = path.join(storageRoot, MEMORY_DIR);
        // Lock busy → skip; the next run completes the setup.
        tryWithMemoryIndex(setupMemoryDir, () => {
          // Re-read inside the lock so we merge onto the freshest state.
          const fresh = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
          const index = {
            ...defaults,
            ...fresh,
            rotatedFiles: Array.isArray(fresh.rotatedFiles) ? fresh.rotatedFiles : [],
            stats: fresh.stats || defaults.stats,
          };
          writeJson(indexPath, index);
        });
      }
    } catch (e) {
      // Parse error - do NOT overwrite with defaults (file may be temporarily corrupted by race condition)
      // Leave existing file intact; readIndexSafe() will handle parse errors gracefully
    }
  } else {
    writeJson(indexPath, defaults);
  }
}

// Every session start makes the storage folder when it is missing, whatever the session is for, so
// its records have a place from the start; the prompt hook does the same for a session that was open
// before the plugin was loaded (D240). A folder that cannot be made never stops the hook.
function ensureStorage(projectDir) {
  try {
    if (!fs.existsSync(path.join(projectDir, STORAGE_ROOT))) ensureMemoryStructure(projectDir);
  } catch (error) {
    process.stderr.write(`[CRABSHELL] storage folder not created: ${error.message}\n`);
  }
}

module.exports = { ensureMemoryStructure, ensureStorage, migrateFromLegacy };
