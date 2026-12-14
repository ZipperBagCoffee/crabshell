---
name: hotfix
description: "Write a hotfix (H) document for a small change (a few lines in 1-2 files, no hook/guard/gate code) right before editing (/hotfix \"what\" or /hotfix H001). Korean: 핫픽스, 작은 수정, 간단히 고쳐."
---

# Hotfix Skill (a small change → one H document)

## Purpose

A small change (a few lines in 1–2 files, no hook/guard/gate code) or unplanned work gets one hotfix document right before editing — stating problem, fix, skills, and check — and starts immediately without waiting for confirmation. Fixes from one Verify list share one hotfix; issues found *after* Verify review are recorded as work still to do, not hotfixed in the same run. Work-gate file-path matching follows `skills/discussing/references/pipeline.md` (stage 3c); if a file belongs to an active ticket, add it to that discussion's Plan and ticket instead.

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
