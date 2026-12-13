---
name: hotfix
description: "Writes a hotfix (H) document for a small change — a few lines in one or two files, no hook, guard or gate code — right before the edit: problem, fix, the skills it uses, and how it is checked; then the fix goes ahead at once. Larger one-pass work goes through a discussion with one ticket. Invoke with /hotfix \"what\" to create, or /hotfix H001 to append a log entry. Korean requests: 핫픽스, 작은 수정, 간단히 고쳐."
---

# Hotfix Skill (a small change → one H document)

## Purpose

A small change (a few lines in one or two files that touches no hook, guard or gate code) gets one hotfix document written right before the edit. It says what is wrong, what changes, which skills the fix uses, and how it is checked. The fixes of one Verify list share one hotfix. Issues the Verify flow finds after its review are recorded as work still to do, not taken into a hotfix in the same run. So does unplanned work that comes up during a ticket: the work gate blocks an edit to a file the active ticket's `## Implementation Details` does not name; when the file is part of the ticket's work, add it to the discussion's Plan and the ticket instead. The work starts as soon as the hotfix is written; the user does not confirm it first. Crabshell's work gate allows a project file edit only while this session has an active ticket or hotfix that names the file (its path, its file name, or a folder entry ending in "/" at least two levels deep, which covers every file under it; a file in a worktree inside the project by its path inside that worktree; files git ignores are not checked) under Implementation Details or `## Fix`, and only after the skills it lists are open.

Larger one-pass work, or any change to hook, guard or gate code, goes through `/discussing` with one ticket instead.

---

## Mode A: New hotfix — `/hotfix "description"`

1. **Folder:** with no `.crabshell/hotfix/INDEX.md`, create it:
   ```
   # Hotfix Index

   | ID | Title | Status | Date |
   |----|-------|--------|------|
   ```
2. **ID:** Glob `.crabshell/hotfix/H*.md`; the next ID is the highest number + 1, three digits (H025 → H026).
3. **Write the document** `.crabshell/hotfix/H{NNN}-{slug}.md` with the Write tool:
   ```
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
   {how the fix will be checked the way its user would}

   ## Log

   ---
   ### [{YYYY-MM-DD HH:MM}] Created
   {one line}
   ```
   `**Kind:**` names the assumption that broke, not the one case that showed it, and where else it holds; fix every such place. It is not enforced; when it is filled, the special-case notice stays quiet.
   `**Goal:**` (optional) names the project goal (`G1`, `S1`) the fix serves, or `independent`; a token is enough, nothing checks it (Goal line section of the discussing skill's pipeline reference).
   `**Skills:**` lists each installed skill that covers the fix (`- <skill>: <how>`), or `none: <reason>` on the same line when none does. The docs guard blocks a new hotfix without it.
4. **INDEX row:** append `| [[H{NNN}-{slug}|H{NNN}]] | {title} | in-progress | {YYYY-MM-DD} |` to `.crabshell/hotfix/INDEX.md`.
5. **Open the listed skills, then fix.** The work gate blocks project file edits until each listed skill is open in this session.
6. **Check and close:** run the Verify flow on the fix, write what was tried and seen under `## Check`, add there each issue reported and not fixed as work still to do, and set the INDEX status to `done`; a listed item that still fails keeps it `in-progress` until the user answers.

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
