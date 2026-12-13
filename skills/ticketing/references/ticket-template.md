# Ticketing — ticket document template

```
---
type: ticket
id: {PARENT}_T{NNN}
title: "{title}"
status: todo
created: {YYYY-MM-DD}
tags: []
---

# {PARENT}_T{NNN} - {title}

## Parent
- Parent: [[{PARENT}-{slug}|{PARENT}]] - {parent title}

## Intent
{user's answer}

**Goal:** {the parent discussion's Goal value copied, or another G/S this ticket serves; delete this line when the discussion has none (a placeholder left here hides the discussion's value)}

## Scope
Included: {included}
Excluded: {excluded}

## Worktrees
none
(One line per git worktree this ticket makes or hands to a worker, written when it is made: "- <path> | <branch> | active"; later "removed (<YYYY-MM-DD>)" or "keep: user: <decision>, <YYYY-MM-DD>".)

## Implementation Details
{This ticket's part of the discussion's Plan, specific enough to build from this ticket alone: each file → function/section → what changes; formats, names, order. For a fix, a "**Kind:**" line: the assumption that broke and every place it holds.}

## Acceptance Criteria
- [ ] AC1: {criterion 1}
- [ ] AC2: {criterion 2}
(Numbered, one item each; at least one should test an error path, a boundary or a negative case, such as "invalid input returns error"; at least one is checked by running the feature as its user would.)

## Verification
AC1: {how to verify — command to run, behavior to observe}
AC2: {how to verify}

## Ticket Execution

**Document-first rule:** In each step, write the step's results to its T section in one Write/Edit first, then give the user a brief summary.

### Step A: Parent — Execution
- Execute the tasks according to the plan and record the result of each work item in `## Execution Results`.
- For each skill on the discussion's **Skills:** line, open it, use it as the plan says, and write its `Result:` line in `## Skill Use`.

**Parallel workers:**
- Every brief names the exact task, non-goals, authoritative references, write scope, relevant method and expected observation, and asks for batched work: inspect in one batch, edit in one batch, verify in one run that includes using the real feature as its user would and collects every measurement; image checks go to a separate short-lived worker.
- A worker in its own git worktree has none of the git-ignored files, `.crabshell/` documents included; a worker that is a subagent of this session still runs under its guards, and the work gate matches a file in a worktree inside the project by its path inside that worktree (a worktree outside the project is not checked): its brief carries this ticket's Implementation Details and numbered criteria as text, and the parent checks the merged result and updates the documents in the main folder. The parent records each worktree it makes or hands out on the ticket's `## Worktrees` line in the main folder (`- <path> | <branch> | active`). When every ticket of the discussion has ended, the parent asks the user whether to clean them up: removed ones get `removed (<date>)` (order: no process uses it; copy out git-ignored outputs; `git merge-base --is-ancestor <branch> HEAD` and `git -C <worktree> status --porcelain`; unmerged commits or real edits → ask first; junctions first, then `git worktree remove` and `git branch -d`), kept ones get `keep: user: <decision>, <YYYY-MM-DD>`. A discussion does not close while a recorded worktree is still on disk otherwise.
- Workers and reviewers do not fan out.

### Step B: Verify flow (run by the parent)
- The parent runs the Verify flow once for the ticket: it reviews every criterion, and every Intent Anchor item and Plan decision the ticket touches, as its user would and lists every issue, fixing nothing yet; the advisor decides how to fix the list; the parent assigns fixes together or in independent groups when faster and integrates them once; a separate reviewer checks the listed items on the combined result and uses the requested feature once over the same range; the parent reads the reviewer's outputs, screens and logs. An empty list goes straight to the record.
- **Deletion check:** Run `git diff` on all modified files in the same batch as the other checks; read the deleted lines before deciding pass or fail. Use `git diff HEAD` when changes are staged or committed. Scan the deleted lines: a function, class or export deleted without mention in the Acceptance Criteria is a finding, and an unintended deletion of existing code fails the check. If the diff is empty, as with new files only or already-committed changes, use an available baseline diff. With no diff available, write "Deletion Check: N/A — {reason}" and proceed.
- **Record in `## Verification Results`:** one line per numbered criterion: `AC1: <what you ran, as its user would> → <what you saw> → pass`, or `→ left: <who takes it>` — an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or in regressing `next cycle`. An unchecked criterion is `left`, never `pass`. A behavior claim is backed by an execution result, a structure claim by what was read; a file read or unit-test result alone is not a pass for a behavior criterion. Also record what you tried the way its user would, and what you saw. A listed item still failing after the one fix is `AC1: … → fail: <cause>` until the user decides; then `→ left: user: <decision>, <YYYY-MM-DD>`. The ticket stays done meanwhile.
- **Skill check:** open every result named in `## Skill Use` in one batch, compare each with its skill, and write all `Check:` lines in one edit. The log guard blocks `done` without a Result and `verified` until each skill's last Check is `match`.
- Verify each work item's runtime behavior (trigger → path → result), that existing functionality still works, and edge-case and exception handling.
- After a fix worker ran, the Verify flow's separate reviewer always checks. Use other independent review when change risk, shared contracts, security, data loss or user-visible behavior calls for it. Reviewer count never follows worker count.
- **Independence Protocol:** A reviewer's brief holds the ticket's Acceptance Criteria and Verification sections and, in the Verify flow, the issue list, never the implementation's conclusions. Ask for the same record per criterion. The reviewer fixes nothing and returns its outputs, screens and logs. The parent records each finding; a new one is recorded as work still to do, not fixed.

### Step B.5: Multiple Independent Reviews (when useful)
- Give each reviewer a different material risk, not a copy of one checklist.
- The parent compares evidence, then records and resolves discrepancies before completion. A cross-review report or reviewer count is not a completion gate.

### Step C: Parent — Final Verification
**Performed by:** The parent reads the direct execution evidence, the reviewer's outputs and any other independent findings, then evaluates independently.
- Read the recorded evidence: what you tried and saw, and each criterion's command and output line. Observe again only what changed after it was observed.
- **Intent Fidelity (the result against the discussion):** Before the 4-factor evaluation, write `## Intent Fidelity` with one row per IA item this ticket touches and per Plan decision in its Implementation Details:
  ```
  | Discussion item (IA-n / Plan decision) | Result | Deviation (none/partial/departed) | Evidence | Reason / user approval |
  |---|---|---|---|---|
  ```
  Evidence is tool output or a file and line. A row marked partial or departed names who takes the gap in its last cell: an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or in regressing `next cycle`; the log guard blocks `verified` otherwise. Outside regressing, a row marked departed without the user's approval means the ticket is not verified: it belongs on the Verify list; one found after the fix is reported to the user, whose answer is recorded. In regressing, notify the user under Rule 1 and carry every partial or departed row into Next Direction so the next cycle resolves it. The log guard (Claude, Codex and agy) blocks transitions to `verified` on `INDEX.md` while this section holds its placeholder or is not a table.
- **Evidence (before evaluating content):** Each criterion needs its Step B record, whether the parent or a worker did it. A criterion without one is observed once before it counts: run it, or read its saved result.
- 4-factor evaluation:
  1. **Correctness**: Was it done correctly? Cite specific evidence: command output or observed behavior.
  2. **Coherence**: Do the changes work together as a whole? The parent must check the combined result, not just that each AC passes alone. With a single AC, write "Single AC — coherence N/A" and a brief reason.
     **Pipeline contradiction scan:** Check whether this change contradicts logic in related pipelines, at three levels: within the changed files; in files that interact with them through imports, callers or shared state; and against project rules and philosophy (CLAUDE.md, SKILL.md principles). A change that works locally but contradicts a related pipeline is not coherent.
     Name the method used. A one-line "Coherent" or "일관됨" verdict with no method is not a check.
  3. **Improvement Opportunities**: each listed item still failing and each issue the reviewer newly found, as work still to do (reported, not fixed); "none" when the review's list was empty and the reviewer found nothing new.
  4. **Next Direction**: Regressing cycles 1 through N-1 fill it; cycle N uses the Final Report.
     - **Problems Found**: Specific issues observed in this cycle, with evidence.
     - **Root Cause Hypothesis**: Why did these problems occur?
     - **Recommended Focus**: What should the next cycle prioritize?
     - A generic TODO list without this cycle's observations is invalid.

## Execution Results
(placeholder — parent writes implementation evidence here)

## Skill Use
(placeholder — one "### <skill>" per skill on the discussion's **Skills:** line; when that line is "none", write "none" here. After the work: "Result: <what the skill produced and where>". At verification: "Check: <what you opened> → match", or "→ mismatch: <where>"; a mismatch joins the Verify list; after its fix add a new Check line, the last one counts; a mismatch that remains is reported to the user.)

## Verification Results
(placeholder — one line per criterion: "AC1: <what you ran, as its user would> → <what you saw> → pass", or "→ left: <ticket ID that takes it, or user: <decision>, <YYYY-MM-DD>>"; append optional independent findings when used)

## Reader Check
(placeholder — person check: who used or read the result and what they did, or "not confirmed"; correction sweep: what the user corrected (generalized), defect type, same defect in N places, fixed, left, or "none")

## Intent Fidelity
(placeholder — parent compares the result with the discussion's Intent Anchor and Plan here)

## Final Verification
(placeholder — parent writes the final evaluation here)
### Correctness
### Coherence
### Improvement Opportunities
### Next Direction
#### Problems Found
#### Root Cause Hypothesis
#### Recommended Focus

## Independent Review Notes (if applicable)
(Optional. Record distinct risk assignments, contested findings, and the parent's resolution.)

## Log

---
### [{YYYY-MM-DD HH:MM}] Created
{work plan for this ticket}
```
