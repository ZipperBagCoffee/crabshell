---
name: hotfix
description: "Write a hotfix (H) document for a small change (a few lines in 1-2 files, no hook/guard/gate code) right before editing (/hotfix \"what\" or /hotfix H001). Korean: 핫픽스, 작은 수정, 간단히 고쳐."
---

# Hotfix Skill (a small change → one H document)

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Before the edit, name the assumption that broke, search the project for every other place it holds, and put them all in the fix. After the edit search again: none is left. Leaves: the **Kind:** line with the places, or with the search that found none
- M2: After the fix, use the finished result the way its user would and hold what you see against the expected result written in the hotfix. Write what you did, what you saw and what you did not check before you set the INDEX row to `done` and report. Leaves: `## Check`, the new Log entry and the INDEX row

## Purpose

A small change (a few lines in 1–2 files, no hook/guard/gate code) or unplanned work gets one hotfix document right before editing — stating problem, fix, skills, and check — and starts immediately without waiting for confirmation. Fixes from one Verify list share one hotfix; defects found *after* Verify review are recorded as work waiting for the user's decision, not hotfixed in the same run; notes stay in the report. Work-gate file-path matching follows `skills/discussing/references/pipeline.md` (stage 3c); if a file belongs to an active ticket, add it to that discussion's Plan and ticket instead.

Larger one-pass work, or any change to hook, guard or gate code, goes through `/discussing` with one ticket instead.

---

## Mode A: New hotfix — `/hotfix "description"`

`{NODE_PATH}` is the absolute path in the “Node.js Path” context (use `node` if absent). For `{SCRIPTS_PATH}`, replace `/skills/hotfix` at the end of this skill’s absolute base directory with `/scripts`. Set `{PROJECT_DIR}` to the absolute active project root. In PowerShell put `&` before the quoted executable.

Substitute the actual values and absolute paths, including `--project-dir`. Just before editing, run the command as shown once, with all arguments on one line and no leading `cd`. Separate skills with `;` inside `--skills`. Use Edit for longer text in the generated document. The command assigns the ID, writes the document with `status: in-progress`, adds its INDEX row and prints its path. Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them.

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/codex-docs.js" hotfix "Fix label" --problem="Wrong label in the menu" --kind="Stale wording in the menu" --fix="src/menu.js → correct the label" --skills="verifying: open the menu" --check="Read the corrected label in the menu" --project-dir="{PROJECT_DIR}"
```

If shell permission is denied, use Write with this template. Choose the next unused three-digit ID after the largest H file (start at H001). Write `.crabshell/hotfix/H{NNN}-{slug}.md` using the title with hyphens for spaces.

```markdown
---
type: hotfix
id: H{NNN}
title: "{title}"
status: in-progress
created: {YYYY-MM-DD}
tags: []
---

# H{NNN} - {title}

## Problem
{what is wrong or asked, and where it was seen}

**Goal:** {optional: G1 or independent; delete the line when unknown}

**Kind:** {the assumption that broke}; same kind elsewhere: {places, or none found: how searched}

## Fix
{each file, by its project path → what changes}

**Skills:**
- {skill}: {how the fix uses it}

## Check
{what its user does on the finished result → what they should end up seeing}

## Log

---
### [{YYYY-MM-DD HH:MM}] Created
{one line}
```

Add the last row below to `.crabshell/hotfix/INDEX.md`. Include the heading and header only when creating the index.

```markdown
# Hotfix Index

| ID | Title | Status | Date |
|----|-------|--------|------|
| [[H{NNN}-{slug}|H{NNN}]] | {title} | in-progress | {YYYY-MM-DD} |
```

- **Document-first rule:** Write the hotfix and its INDEX entry before editing project files. Record results before reporting them.

`**Kind:**` names the assumption that broke, not the one case that showed it, and where else it holds; fix every such place. It is not enforced; when it is filled, the special-case notice stays quiet.
`--goal` for `**Goal:**` (optional) names the project goal (`G1`, `S1`) the fix serves, or `independent`; a token is enough, nothing checks it (Goal line section of the discussing skill's pipeline reference).
`**Skills:**` lists each installed skill that covers the fix (`- <skill>: <how>`), or `none: <reason>` on the same line when none does. The docs guard blocks a new hotfix without it.

1. **Open the listed skills, then fix.** The work gate blocks project file edits until each listed skill is open in this session.
2. **Check and close.** Run the Verify flow. Use Edit to record in `## Check` what was done and seen, remaining defects, and each part not checked with why and how to check it next (never as passed), append a log entry and set the INDEX status to `done`. An unresolved failure keeps it `in-progress` until the user answers.

When the fix grows past a small change, stop, set the hotfix to `abandoned` in its INDEX row with a log line, and move to `/discussing`.

---

## Mode B: Update Mode — `/hotfix H001`

### Step 1: Find Document

Glob `.crabshell/hotfix/H{NNN}-*.md` matching the given ID. If not found, list available IDs from INDEX.md.

### Step 2: Read Document

Read the full content and display it.

### Step 3: Append Log Entry

Append a new log entry under the `## Log` section:

```markdown
### [{YYYY-MM-DD HH:MM}] Updated
{update context from user}
```

An entry written in this session also makes that hotfix the session's active work document again while its INDEX status is not `done` or `abandoned`.
