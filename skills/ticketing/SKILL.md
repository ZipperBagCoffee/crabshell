---
name: ticketing
description: "Creates and updates ticket documents as executable work units tied to a discussion (or an existing plan). Use when breaking planned work into session-sized tasks with acceptance criteria and verification steps. Invoke with /ticketing D001 \"topic\" to create, or /ticketing D001_T001 to update. The parent coordinates independent work, checks the combined result and decides completion. Korean requests: 티켓, 작업 나누기, 작업 단위."
---

# Ticket Document Skill

## Modes

- **Create mode:** `/ticketing D001 "title"` creates a ticket under discussion D001. `/ticketing P001 "title"` creates one under an existing plan P001.
- **Update mode:** `/ticketing D001_T001` or `/ticketing P001_T001` appends a log entry to an existing ticket.

`{PARENT}` is the parent ID: `D{NNN}` for a discussion, `P{NNN}` for an existing plan.

---

## Create Mode

Use when the arguments are a parent ID (D### or P###) and a title.
Do the reads (parent INDEX, parent document, ticket glob, template) in one batch and the writes (ticket, both INDEX rows, regressing state) in one batch.

### Step 1: Validate the parent

- **Discussion parent (`D{NNN}`):** find its row in `.crabshell/discussion/INDEX.md`. No row → error: "Discussion {ID} does not exist." Status `concluded` or `abandoned` → warn before creating. Then read the current body: `## Intent Anchor`, `## Out of Scope` and the `## Plan` section (in regressing also the latest `Cycle {n} plan` log entry; in a discussion written before v21.214.0, also its `Plan revision` log entries). The ticket follows the discussing skill's Pipeline table, stages 3 to 5. If any of these holds, stop and tell the user the Plan comes first:
  - The plan is missing or still `(placeholder`.
  - Outside regressing, **User confirmation** is missing or "pending".
  - One of the design lines is empty: **Values:**, **Structure:**, **Start state:**, **User burden:**, **Skills:**, **Design review:**. `none: <reason>` counts as filled.

  Then write the plan with `/discussing D{NNN}`, show it to the user, record their confirmation, and create the ticket. The docs guard also blocks a new ticket when the plan, the Reader Structure line or one of the design lines is missing.
- **Plan parent (`P{NNN}`, existing plans):** find its row in `.crabshell/plan/INDEX.md`. No row → error: "Plan {ID} does not exist." Status `draft` → warn: "Plan {ID} is not yet approved. Create ticket anyway? (not recommended)". Status `approved` or `in-progress` → proceed.

### Step 2: Ensure ticket folder exists

- **No `.crabshell/ticket/` folder:** create it and `.crabshell/ticket/INDEX.md` with the content below.
- **Folder without INDEX.md:** create `.crabshell/ticket/backup/`, move all existing files into it, then create INDEX.md. Tell the user: "Moved N existing files to .crabshell/ticket/backup/"
- **Folder with INDEX.md:** proceed.

INDEX.md content:
```
# Ticket Index

| ID | Title | Status | Created | Parent |
|----|-------|--------|---------|--------|
```

### Step 3: Determine next ticket ID

Glob `.crabshell/ticket/{PARENT}_T*.md`. The next number is the highest + 1, zero-padded to 3 digits. With no tickets for this parent, start at 001. Numbering continues across the regressing cycles of one discussion.

### Step 4: Create ticket document

Infer these from the discussion's Plan; ask the user only for anything missing or ambiguous:
1. **Intent:** What part of the parent plan does this ticket fulfill? What changes after completion? Its `**Goal:**` line (the discussing Pipeline's Goal line section) copies the parent discussion's value, or names another G/S only when this ticket serves a different one; with no value to copy, delete the line. A leftover placeholder replaces the discussion's value, so never keep one.
2. **Scope:** What to do / not do in this session?
3. **Acceptance Criteria:** Specific conditions for "done", numbered: `- [ ] AC1: …`, `- [ ] AC2: …` (the docs guard and the Codex ticket command refuse unnumbered criteria). An Intent Anchor item goes under Scope's Excluded only when the discussion puts it Out of Scope by the user's decision or another ticket takes it (name that ticket). Every item of the discussion's current Intent Anchor and Plan is a criterion of some ticket unless the user put it out of scope.
4. **Verification:** How to verify each acceptance criterion? Rule 5 sets what counts.

Then create `.crabshell/ticket/{PARENT}_T{NNN}-{slug}.md` from `references/ticket-template.md` (next to this file), filling every `{…}` field. Fill `## Implementation Details` with this ticket's part of the discussion's plan: each file → function/section → what changes, formats, order. Make it specific enough to build from the ticket alone. Name every file the work will touch by its project path, tests and a release's changelog, docs and version files included: the work gate blocks a file it does not name (Pipeline stage 3c; in this repository's last seven releases 73 of 167 changed files were not named, 51 of them release files). A folder entry ending in "/" at least two levels deep (`game/src/ui/`, `reports/run1/`) covers every file under it, so name a work area once instead of each file in it; files git ignores (outputs such as reports, builds, logs) are not checked. A new ticket with empty or "TBD" Implementation Details is blocked. The template carries the execution flow (Steps A, B, B.5, C).

Before writing a line number (such as `<file>:<line>`) in Scope or Acceptance Criteria, confirm it with `grep -n '<phrase>' <file>` or Read. Without that, name the section or function instead.

### Step 5: Update ticket INDEX.md

Append row to `.crabshell/ticket/INDEX.md`:

```
| [[{PARENT}_T{NNN}-{slug}|{PARENT}_T{NNN}]] | {title} | todo | {YYYY-MM-DD} | [[{PARENT}-{slug}|{PARENT}]] |
```

### Step 6: Update the parent

- **Discussion parent:** add the ticket ID to the Related column of the discussion's row in `.crabshell/discussion/INDEX.md`, when that column exists. The next `/discussing` log entry lists the tickets; a plan change found while ticketing goes into the discussion body then (discussing, Update Mode Step 2).
- **Plan parent:** append to the **Tickets section** of the plan document:

```
- [[{PARENT}_T{NNN}-{slug}|{PARENT}_T{NNN}]]: {title}
```

  and add the ticket ID to the plan's Tickets column in `.crabshell/plan/INDEX.md`.

### Step 7: Confirm

Tell user: "Created {PARENT}_T{NNN}. Status: todo. Ready for execution."

---

## Update Mode

Use when the argument matches `[DP]\d{3}_T\d{3}`.

### Step 1: Read existing ticket

Glob `.crabshell/ticket/{PARENT}_T{NNN}-*.md`. If not found, stop.

### Step 2: Append log entry

Append to end of document:

```

---
### [{YYYY-MM-DD HH:MM}] {entry_type}
{content}
```

Entry types:
- `Work Log` — work notes, files changed, decisions made
- `Verification Run` — verification run with commands and results
- `Verification Complete` — verification passed/failed with evidence
- `Status Change: {old} → {new}`

### Step 3: Update INDEX.md if status changed

Update ticket INDEX.md status column.

### Step 4: Status cascade (on verified)

When a ticket becomes `verified`:

- **Discussion parent:** no cascade. A discussion parent is never concluded by this cascade; it concludes only with its Final Report (regressing Step 5) or an explicit `/discussing` status change, each after its `## Closing Check`.
- **Plan parent (existing plans):**
  1. **Check parent plan:** in `.crabshell/ticket/INDEX.md`, if any ticket of the same plan is not `verified`, stop.
  2. **Close parent plan:** set the plan's status to `done` in `.crabshell/plan/INDEX.md`. Append a log entry to the plan: `Status Change: in-progress → done (all tickets verified)`
  3. **Cascade to D/I:** take each D/I ID from the plan's `Related` column in `.crabshell/plan/INDEX.md`; it is a wikilink `[[D{NNN}-{slug}|D{NNN}]]` or a bare ID. Skip a discussion that is the active regressing discussion (`regressing-state.json` `discussion`) or has its own `D{NNN}_T{NNN}` rows in the ticket INDEX.
     - **Cross-check:** read that D/I's Related column in its INDEX.md. Every plan listed there must be `done` before it concludes.
     - All done → for a D, write its `## Closing Check` first (discussing, Pipeline stage 6); then set the D/I status to `concluded` and append a log entry to it: `Status Change: open → concluded (all related plans completed)`
     - Any still open → do not conclude. Append a log entry to it: `P{NNN} completed, conclusion deferred due to other related plans still incomplete`

### Status Transitions

- `todo` → `in-progress` (work begins)
- `in-progress` → `done` (work complete, pending verification)
- `done` → `verified` (verification passed)
- `in-progress` → `blocked` (external dependency)
- `blocked` → `in-progress` (unblocked)

---

## Rules

1. **Keep existing sections intact.** Append updates to the Log and fill the result sections: Execution Results, Skill Use, Verification Results, Reader Check, Intent Fidelity, Final Verification.
2. **Acceptance criteria checkboxes:** Track completion in Log and result sections rather than rewriting criterion text.
3. **`done` ≠ `verified`:** Keep execution and verification evidence in their own sections. When verification in the user's real setting (exported build, real folder, real host session) runs right after the work, both may be written in one edit and the status may move straight to verified. Without that check the ticket stays `done`, and the gap is handed on (Rule 9). Change the status as soon as the work is done or merged; a ticket left at `todo` after its work landed is a defect the Closing Check will show. A ticket at `done` is reported in those words, never as finished. A worker's run counts only when the parent opens its output or capture; it is still "not tried by a person". A user decision is the user's own answer; never write one the user did not give.
4. **Verification at creation:** Fill the Verification section when creating the ticket, before work starts.
5. **Verification entries:** For behavior claims, describe runnable commands or observable behavior; for structure claims, name the file and section to inspect.
6. **Status updates:** Update the ticket's status in `.crabshell/ticket/INDEX.md` (the authoritative status record).
7. **1 Ticket = 1 record:** Each ticket keeps its own criteria and evidence. Group changes that share a cause or must land together. Where delegation helps, give each worker an independent result, the relevant method and clear write ownership. If the bottleneck shifts, move only work that still benefits from a handoff. Run a shared check once on the combined result and record it in each relevant ticket. A worker in its own git worktree has none of the git-ignored files, `.crabshell/` documents included; a worker that is a subagent of this session still runs under its guards, and the work gate matches a file in a worktree inside the project by its path inside that worktree (a worktree outside the project is not checked): its brief carries this ticket's Implementation Details and numbered criteria as text, and the parent checks the merged result and updates the documents in the main folder. The parent records each worktree it makes or hands out on the ticket's `## Worktrees` line in the main folder (`- <path> | <branch> | active`). When every ticket of the discussion has ended, the parent asks the user whether to clean them up: removed ones get `removed (<date>)` (order: no process uses it; copy out git-ignored outputs; `git merge-base --is-ancestor <branch> HEAD` and `git -C <worktree> status --porcelain`; unmerged commits or real edits → ask first; junctions first, then `git worktree remove` and `git branch -d`), kept ones get `keep: user: <decision>, <YYYY-MM-DD>`. A discussion does not close while a recorded worktree is still on disk otherwise.
8. **Mandatory append of results:** The parent appends execution, direct verification and final evaluation to their T sections. When workers or reviewers were used, record their evidence and the parent's disposition. Verification not recorded in the document counts as not performed. Before completion, confirm that no result section from Rule 1 still contains `placeholder` or an empty sub-heading; the log guard (Claude, Codex and agy) blocks transitions to `verified` on `INDEX.md` otherwise. Optional review notes are not a completion gate. Issues reported and not fixed go under Improvement Opportunities as work still to do.
9. **Verification record:** Record each criterion in `## Verification Results` as the template's Step B says: one line per numbered criterion ending in `pass`, or in `left` with who takes it — an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or in regressing `next cycle`. Use direct evidence; if only indirect evidence exists, say why; an unchecked criterion is `left`, never `pass`.
10. **Regressing state update:** When `.crabshell/memory/regressing-state.json` exists and is active, and the ticket's parent is the state's `discussion` or `planId`, after creating all tickets of the cycle, push their IDs in one command: `"{NODE_PATH}" -e "const f='{PROJECT_DIR}/.crabshell/memory/regressing-state.json';const s=JSON.parse(require('fs').readFileSync(f,'utf8'));s.ticketIds.push('{T-ID-1}','{T-ID-2}');s.lastUpdatedAt=new Date().toISOString();require('fs').writeFileSync(f,JSON.stringify(s,null,2))"`. Tickets of other work are not added to the cycle. The PostToolUse hook handles the phase transition.
11. **No autonomous code writes:** Every Write/Edit to a code file traces to an explicit Acceptance Criterion of this ticket. When no AC covers a code write, stop: add an AC if it is in scope, or raise an Open Question.
12. **Skill use:** each skill on the discussion's **Skills:** line gets a `### <skill>` block in `## Skill Use`: a `Result:` line (what it produced and where) after the work, and a `Check:` line from the checker who opened that result and compared it with the skill (`→ match`, or `→ mismatch: <where>`). On Claude, the log guard blocks direct Write/Edit transitions on `INDEX.md` to `done` without the Result and to `verified` until the last Check is `match`.
13. **Order of work:** inspect once, edit once, verify once for all of a discussion's work (Pipeline stage 3d). A file the ticket's Implementation Details does not name is blocked by the work gate (stage 3c): add it to the discussion's Plan and the ticket when it is part of this work, or write a hotfix naming it when it is unplanned work that came up.
