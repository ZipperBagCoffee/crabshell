---
name: lint
description: "Runs Obsidian lint checks on .crabshell/ documents and reports violations. Use when you want to verify document health: missing frontmatter, broken wikilinks, INDEX.md sync issues, orphaned files. Invoke with /lint to run checks, or /lint fix to auto-apply safe fixes. Korean requests: 문서 점검, 링크 깨짐."
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/lint`, plus `/scripts/`. The script is in the plugin, not the project.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.

# Lint Skill

Run `{SCRIPTS_PATH}/lint-obsidian.js` on the project's `.crabshell/` documents, read its report, and offer fixes.

- **Check mode:** `/lint` runs the checks, shows the report and offers fixes.
- **Fix mode:** `/lint fix` auto-fixes safe violations: missing frontmatter and stale INDEX rows.

---

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the lint script, read the whole report and show the violations in the table. The total for each type in your table is the count the script printed for it. Leaves: the report (`.crabshell/lint-report.md`, or the printed output when the script wrote no file) and the table in the reply
- M2: After `/lint fix`, run the same lint again and work out before, after and remaining for each type from the two outputs. Leaves: the Before, After, Fixed and Remaining lines in the reply

## Check Mode

When invoked without arguments:

### Step 1: Run lint script

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/lint-obsidian.js" --project-dir="{PROJECT_DIR}"
```

### Step 2: Read the report

The script writes `.crabshell/lint-report.md` or prints to stdout. Read the output and sort violations into these categories:
- **MISSING_FRONTMATTER** — document file lacks YAML frontmatter
- **BROKEN_WIKILINK** — `[[target]]` where target file does not exist in `.crabshell/`
- **INDEX_SYNC** — document exists but has no corresponding INDEX.md row, or vice versa
- **ORPHAN** — document not reachable from any INDEX.md
- **STALE_STATUS** — document with a non-terminal status (not in `TERMINAL_STATUSES`) whose last log entry is older than 30 days

### Step 3: Show the report as a table

```
| Violation | File | Detail |
|-----------|------|--------|
| MISSING_FRONTMATTER | discussion/D001-... | No --- block |
...
Total: N violations (N errors, N warnings)
```

### Step 4: Offer fixes

```
Found N violations. Options:
1. /lint fix — auto-fix safe violations (MISSING_FRONTMATTER via migrate-obsidian.js --project-dir=., INDEX_SYNC updates)
2. Show details for a specific violation type
3. Skip — address manually
```

In check mode, report violations and list the fix options above; run `/lint fix` only when requested.

---

## Fix Mode

When invoked with `fix`:

### Step 1: Run migrate-obsidian.js for safe auto-fixes

For MISSING_FRONTMATTER violations:
```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/migrate-obsidian.js" --project-dir="{PROJECT_DIR}"
```

Only report BROKEN_WIKILINK and ORPHAN violations. Never auto-create or auto-delete files for them.

### Step 2: Re-run lint to confirm fixes

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/lint-obsidian.js" --project-dir="{PROJECT_DIR}"
```

### Step 3: Report delta

```
Before: N violations
After : M violations
Fixed : N-M
Remaining: M (list types)
```
