---
name: ticketing
description: "Create or update execution tickets under a discussion or plan (/ticketing D001 \"topic\" or /ticketing D001_T001) with numbered criteria and verification. Korean: 티켓, 작업 나누기, 작업 단위."
---

# Ticket Document Skill

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Put every item of the current Intent Anchor, every result the Plan promises and everything the user fixed in one list beside the criteria of all the tickets: each has a criterion, or the user's decision that puts it out of scope. Beside each criterion write what its user does and what they should end up seeing. Leaves: the numbered criteria and `## Verification` of each ticket
- M2: Open every worker's brief with the user's own messages about the work, word for word, then the reviews, skill clauses and rules as their text or exact file and lines; your reading comes last, marked as yours. Before sending, hold each ban, exclusion and count about the work against those originals, and take out the ones they do not state or mark them as a suggestion. Leaves: the brief as it was sent
- M3: For every criterion use the finished result the way its user would, in the real setting (exported build, real folder, real host session), and copy what you ran and what you saw into its line; a worker's run counts only after you opened its output or capture. A criterion nobody ran is `left`, never `pass`. Leaves: `## Verification Results`, one line for each criterion, with the output or capture it speaks of
- M4: Read the deleted lines of `git diff` (`git diff HEAD` when staged) and hold each removed function, class or export against the criteria. Then open the files that call, import or share state with the changed ones, and the project rules, and look for a contradiction. Leaves: the deletion check in `## Verification Results`, and the files you opened under Coherence
- M5: Open each skill on the **Skills:** line and each result it produced again, not from memory, and look in the result for every step the work needed. A missing step is a mismatch and joins the list to fix. Leaves: the `Result:` and `Check:` lines in `## Skill Use`, naming what you opened

## Modes

- **Create mode:** `/ticketing D001 "title"` creates a ticket under discussion D001. `/ticketing P001 "title"` creates one under an existing plan P001.
- **Update mode:** `/ticketing D001_T001` or `/ticketing P001_T001` appends a log entry to an existing ticket.

`{PARENT}` is the parent ID: `D{NNN}` for a discussion, `P{NNN}` for an existing plan.

---

## Create Mode

Use `/ticketing D001` for the confirmed Plan’s **Tickets:** block. A parent ID with a title requests one ticket.

### Step 1: Validate the parent

- **Discussion parent (`D{NNN}`):** find its row in `.crabshell/discussion/INDEX.md`. No row → error: "Discussion {ID} does not exist." Status `concluded` or `abandoned`, or its round over (every ticket done, verified or abandoned, and each verification recorded) → stop: the command and the docs guard refuse the ticket. Close the discussion and open a new one with `--from=D{NNN}` for what is left. Then read the current body: `## Intent Anchor`, `## Out of Scope` and the `## Plan` section (in a discussion written before v21.214.0, also its `Plan revision` log entries). The ticket follows the discussing skill's Pipeline table, stages 3 to 5. If any of these holds, stop and tell the user the Plan comes first:
  - The plan is missing or still `(placeholder`.
  - **User confirmation** is missing or "pending".
  - One of the design lines is empty: **Values:**, **Structure:**, **Start state:**, **User burden:**, **Skills:**, **Design review:**. `none: <reason>` counts as filled.

  Then write the plan with `/discussing D{NNN}`, show it to the user, record their confirmation, and create the ticket. The docs guard also blocks a new ticket when the plan, the Reader Structure line or one of the design lines is missing.
- **Plan parent (`P{NNN}`, existing plans):** find its row in `.crabshell/plan/INDEX.md`. No row → error: "Plan {ID} does not exist." Status `draft` → warn: "Plan {ID} is not yet approved. Create ticket anyway? (not recommended)". Status `approved` or `in-progress` → proceed.

### Step 2: Check coverage

Infer these from the discussion's Plan; ask the user only for anything missing or ambiguous:
1. **Intent:** What part of the parent plan does this ticket fulfill? What changes after completion? Its `**Goal:**` line (the discussing Pipeline's Goal line section) copies the parent discussion's value, or names another G/S only when this ticket serves a different one; with no value to copy, delete the line. A leftover placeholder replaces the discussion's value, so never keep one.
2. **Scope:** What to do / not do in this session?
3. **Acceptance Criteria:** Results the user gets, not the form you chose for them, one per item when they can fail separately (a passing test or a count only when the request asks for it), numbered: `- [ ] AC1: …`, `- [ ] AC2: …` (the docs guard and the ticket command refuse unnumbered criteria). An Intent Anchor item goes under Scope's Excluded only when the discussion puts it Out of Scope by the user's decision or another ticket takes it (name that ticket). Every item of the discussion's current Intent Anchor, every result its Plan promises and everything the user fixed there is a criterion of some ticket unless the user put it out of scope.
4. **Verification:** For each acceptance criterion, what its user does on the finished result → what they should end up seeing. Rule 5 sets what counts.

For each `- T1: title` in **Tickets:** check the indented `- Details:` and `- [ ] AC1:` lines. Indent continuation lines further under Details. Optional `- Scope:` and `- Verification:` are peers of Details. Name each project path, function or section and change, including tests and release files. A folder ending in "/" at least two levels deep covers its contents. Include a boundary or error case and a check using the feature. Use `references/ticket-template.md` for execution and verification (Steps A–C).

Before writing a line number (such as `<file>:<line>`) in Scope or Acceptance Criteria, confirm it with `grep -n '<phrase>' <file>` or Read. Without that, name the section or function instead.

### Step 3: Create with one command

`{NODE_PATH}` is the absolute path in the “Node.js Path” context (use `node` if absent). For `{SCRIPTS_PATH}`, replace `/skills/ticketing` at the end of this skill’s absolute base directory with `/scripts`. Set `{PROJECT_DIR}` to the absolute active project root. In PowerShell put `&` before the quoted executable.

Choose one command below. Substitute the actual values and absolute paths, including `--project-dir`. Run it as shown once, with all arguments on one line and no leading `cd`. Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them.

For a confirmed **Tickets:** block use the actual parent ID. Put long Details and multiple criteria in that block with Edit, one criterion per line. The command reads them from the discussion file.

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/codex-docs.js" tickets --parent=D001 --project-dir="{PROJECT_DIR}"
```

For a single ticket or a parent without a block, pass concrete one-line `--details` and `--ac` values. Use Edit to complete any multiline sections before starting work.

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/codex-docs.js" ticket "Export rows" --parent=D001 --intent="Export saved records" --scope="Saved rows" --details="src/export.js → writeRows → export records" --ac="- [ ] AC1: Empty input writes no rows" --verification="Run with an empty list" --project-dir="{PROJECT_DIR}"
```

If shell permission is denied, use Write with `references/ticket-template.md` and update the ticket INDEX and discussion’s Related cell.

The tool handles folders, IDs, ticket files, ticket INDEX rows and the discussion’s Related cell. Report the printed paths or zero new tickets. A batch rerun skips existing titles under this parent. Use Edit for changes to existing tickets, status, results and log entries. Record a changed plan in the discussion body and log.

- **Plan parent:** append to the **Tickets section** of the plan document:

```
- [[{PARENT}_T{NNN}-{slug}|{PARENT}_T{NNN}]]: {title}
```

  and add the ticket ID to the plan's Tickets column in `.crabshell/plan/INDEX.md`.

New tickets start at `todo`.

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

- **Discussion parent:** no cascade. A discussion parent is never concluded by this cascade; it concludes only with an explicit `/discussing` status change after its `## Closing Check`.
- **Plan parent (existing plans):**
  1. **Check parent plan:** in `.crabshell/ticket/INDEX.md`, if any ticket of the same plan is not `verified`, stop.
  2. **Close parent plan:** set the plan's status to `done` in `.crabshell/plan/INDEX.md`. Append a log entry to the plan: `Status Change: in-progress → done (all tickets verified)`
  3. **Cascade to D/I:** take each D/I ID from the plan's `Related` column in `.crabshell/plan/INDEX.md`; it is a wikilink `[[D{NNN}-{slug}|D{NNN}]]` or a bare ID. Skip a discussion that has its own `D{NNN}_T{NNN}` rows in the ticket INDEX.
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
3. **`done` ≠ `verified`:** Keep execution and verification evidence in their own sections. When verification in the user's real setting (exported build, real folder, real host session) runs right after the work, both may be written in one edit and the status may move straight to verified. Without that check, or while a criterion's last verdict is `fail` or `left`, the ticket stays `done` and the gap is handed on (Rule 9). Change the status as soon as the work is done or merged; a ticket left at `todo` after its work landed is a defect the Closing Check will show. A ticket at `done` is reported in those words, never as finished. A worker's run counts only when the parent opens its output or capture; it is still "not tried by a person". A user decision is the user's own answer; never write one the user did not give.
4. **Verification at creation:** Fill the Verification section when creating the ticket, before work starts.
5. **Verification entries:** For behavior claims, describe the action and the observable result; for structure claims, name the file and section to inspect.
6. **Status updates:** Update the ticket's status in `.crabshell/ticket/INDEX.md` (the authoritative status record).
7. **1 Ticket = 1 record:** Each ticket keeps its own criteria and evidence. Group changes that share a cause or must land together. Where delegation helps, check that the parts together reach the goal and that parallel or fast has not shrunk what gets looked at or tried; give each worker the user's own messages about the work, word for word and before your reading of them, an independent result and clear write ownership, with your method as a suggestion; run shared checks once on the combined result. For workers in a git worktree (which lacks git-ignored `.crabshell/` files), include `## Implementation Details` and numbered criteria in the brief, and follow the worktree recording and cleanup rules in `skills/discussing/references/pipeline.md` (stages 3b and 3e).
8. **Mandatory append of results:** The parent appends execution, direct verification and final evaluation to their T sections. When workers or reviewers were used, record their evidence and the parent's disposition. Verification not recorded in the document counts as not performed. Before completion, confirm that no result section from Rule 1 still contains `placeholder` or an empty sub-heading; the log guard (Claude, Codex and agy) blocks transitions to `verified` on `INDEX.md` otherwise. Optional review notes are not a completion gate. Defects reported and not fixed go under Improvement Opportunities as work waiting for the user's decision; notes that are not defects stay in the report.
9. **Verification record:** Record each criterion in `## Verification Results` as the template's Step B says: one line per numbered criterion saying what was done, what was seen and `pass`, or `fail` with the cause, or `left` with who takes it — an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or `why: <reason>; next: <how to do it next time>`. The last verdict counts; a verdict or a count alone is no pass. Use direct evidence; if only indirect evidence exists, say why; an unchecked criterion is `left`, never `pass`. A `left` or `fail` goes to the discussion's Closing Check as a `left` row with why and next time; the discussion still closes. An Intent Fidelity row marked departed needs the user's approval in its last cell, at its start or after ";": `approved by user: <what>, <YYYY-MM-DD>`. It records the user's own answer; a refusal, a pending answer or another agent's report is written as such and the ticket stays `done`.
10. **No autonomous code writes:** Every Write/Edit to a code file traces to an explicit Acceptance Criterion of this ticket. When no AC covers a code write, stop: add an AC if it is in scope, or raise an Open Question.
11. **Skill use:** each skill on the discussion's **Skills:** line gets a `### <skill>` block in `## Skill Use`: a `Result:` line (what it produced and where) after the work, and a `Check:` line from the checker who opened that skill and that result again (`→ match`, or `→ mismatch: <the missing step>`; the template's Step B says how). On Claude, the log guard blocks direct Write/Edit transitions on `INDEX.md` to `done` without the Result and to `verified` until the last Check is `match`.
12. **Order of work:** inspect once, edit once, verify once for all of a discussion's work (Pipeline stage 3d). A file the ticket's Implementation Details does not name is blocked by the work gate (stage 3c): add it to the discussion's Plan and the ticket when it is part of this work, or write a hotfix naming it when it is unplanned work that came up.
