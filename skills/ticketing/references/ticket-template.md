# Ticketing — ticket document template

Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them.

Run the full command from Step 3 once as shown, with absolute paths including `--project-dir`, all arguments on one line and no leading `cd`. Use `tickets --parent=D001` to read long Details and multiple criteria from the confirmed Plan’s **Tickets:** block, or `ticket` for one title. If shell permission is denied, use Write with the template below and update the ticket INDEX and discussion’s Related cell.

Each `- T1: title` takes indented `- Details:` and `- [ ] AC1:` lines. Indent continuation lines further under Details. Optional `- Scope:` and `- Verification:` fill the matching sections. Use Edit for later status, results and log entries.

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
- Parent: {PARENT}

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
(Numbered, one item each: a result its user gets, not the form you chose for it. Results that can fail separately are separate items, such as "the export finishes" and "the reopened file holds the requested records". A passing test or a count is a criterion only when the request asks for it; at least one should test an error path, a boundary or a negative case, such as "invalid input returns error"; at least one is checked by running the feature as its user would.)

## Verification
AC1: {what its user does on the finished result → what they should end up seeing}
AC2: {how to verify}

## Ticket Execution

**Document-first rule:** In each step, write the step's results to its T section in one Write/Edit first, then give the user a brief summary.

### Step A: Parent — Execution
- Execute the tasks according to the plan and record the result of each work item in `## Execution Results`.
- For each skill on the discussion's **Skills:** line, open it, use it as the plan says, and write its `Result:` line in `## Skill Use`.

**Parallel workers:**
- Before sending, check that the parts together reach the goal (the project's and this discussion's) and that parallel or fast has not shrunk what gets looked at or tried. What comes back is material; reaching the goal with it is the parent's job.
- Every brief opens with the user's own messages about the work, word for word, then the reviews, skill clauses and rules it relies on, as their text or their exact file and lines, never as a summary; your reading and the part you give come last, marked as yours. A ban, exclusion or count the originals do not state is your own: leave it out, or mark it as a suggestion. It names the exact task, what the user fixed, non-goals, authoritative references, write scope and expected observation. Telling a worker the request's goal is your call (it helps one that has to choose something itself); a method or form you chose is marked as a suggestion, which the worker may replace when it misses the goal, saying why. The brief asks for batched work: inspect in one batch, edit in one batch, verify in one run that includes using the real feature as its user would, collects every measurement and looks once at whatever the worker made for people to see.
- A worker in a git worktree has no git-ignored `.crabshell/` files: pass this ticket's `## Implementation Details` and numbered criteria in the brief, record active worktrees on `## Worktrees`, and follow cleanup rules in `skills/discussing/references/pipeline.md` (stages 3b and 3e).
- Workers and reviewers do not fan out.

### Step B: Verify flow (run by the parent, once per discussion)
- The `verifying` skill flow runs once for the whole discussion, when the work of all its tickets is done (Pipeline stage 3d; under an existing plan, all of that plan's tickets) — not once per ticket. This ticket records what that one run showed for every criterion, Intent Anchor item, and Plan decision it touches (empty list goes straight to the record).
- **Deletion check:** Run `git diff` on all modified files in the same batch as the other checks; read the deleted lines before deciding pass or fail. Use `git diff HEAD` when changes are staged or committed. Scan the deleted lines: a function, class or export deleted without mention in the Acceptance Criteria is a finding, and an unintended deletion of existing code fails the check. If the diff is empty, as with new files only or already-committed changes, use an available baseline diff. With no diff available, write "Deletion Check: N/A — {reason}" and proceed.
- **Record in `## Verification Results`:** one line per numbered criterion: `AC1: <what you ran, as its user would> → <what you saw> → pass`, `→ fail: <cause>`, or `→ left: <who takes it>` — an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or `why: <reason>; next: <how to do it next time>`. The last verdict of a criterion counts. A pass says both what was done and what was seen; a verdict or a count alone does not, and a number passes only a criterion that asks for that number. An unchecked criterion is `left`, never `pass`. A behavior claim is backed by an execution result, a structure claim by what was read; a file read or unit-test result alone is not a pass for a behavior criterion. Also record what you tried the way its user would, and what you saw. A listed item still failing after the one fix is `AC1: … → fail: <cause>` until the user decides; then `→ left: user: <decision>, <YYYY-MM-DD>`. While any criterion's last verdict is `fail` or `left` the ticket stays `done`; the discussion's Closing Check hands it on (State `left`, Why not done, Next time).
- **Skill check:** open each skill on the **Skills:** line and every result named in `## Skill Use` again in one batch, not from memory, and look in the result for each step the work needed. A step that is missing, or cannot be seen to have been done, is a mismatch; a different wording or format alone is not. When a reviewer runs in this flow, the reviewer makes this check. Write all `Check:` lines in one edit. The log guard blocks `done` without a Result and `verified` until each skill's last Check is `match`.
- Verify each work item's runtime behavior (trigger → path → result), that existing functionality still works, and edge-case and exception handling.
- After a fix worker ran, the Verify flow's separate reviewer always checks. Use other independent review when change risk, shared contracts, security, data loss or user-visible behavior calls for it. Reviewer count never follows worker count.
- **Independence Protocol:** A reviewer's brief holds the user's own messages about the work, word for word, the request's goal, the ticket's Acceptance Criteria and Verification sections and, in the Verify flow, the issue list and the judgment list, never the implementation's conclusions. Ask for the same record per criterion, not-checked parts included. The reviewer fixes nothing and returns its outputs, screens and logs. The parent records each finding; a new defect is recorded as a missed defect waiting for the user's decision, not fixed, and a note stays in the report (defect and note as the verifying skill defines them).

### Step B.5: Multiple Independent Reviews (when useful)
- Give each reviewer a different material risk, not a copy of one checklist.
- The parent compares evidence, then records and resolves discrepancies before completion. A cross-review report or reviewer count is not a completion gate.

### Step C: Parent — Final Verification
**Performed by:** The parent reads the direct execution evidence, the reviewer's outputs and any other independent findings, then evaluates independently.
- Read the recorded evidence: what you tried and saw, and each criterion's command and output line. Observe again only what changed after it was observed.
- **Intent Fidelity (the result against the discussion):** Before the evaluation, write `## Intent Fidelity` with one row per IA item this ticket touches and per Plan decision in its Implementation Details:
  ```
  | Discussion item (IA-n / Plan decision) | Result | Deviation (none/partial/departed) | Evidence | Reason / user approval |
  |---|---|---|---|---|
  ```
  Evidence is tool output or a file and line. A row marked partial names who takes the gap in its last cell: an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or `why: <reason>; next: <how to do it next time>`; the log guard blocks `verified` otherwise. A method or form the user did not fix, replaced to reach the request's goal, is no departure: mark it `none`, with the reason in the last cell. A row marked departed without the user's approval means the ticket is not verified. The approval goes in the last cell, at its start or after ";", as `approved by user: <what>, <YYYY-MM-DD>`, and records the user's own answer; another handoff is no approval, and a refusal, a pending answer or another agent's report is written as such and the ticket stays `done`. An unapproved departure belongs on the Verify list; one found after the fix is reported to the user, whose answer is recorded. The log guard (Claude, Codex and agy) blocks transitions to `verified` on `INDEX.md` while this section holds its placeholder or is not a table.
- **Evidence (before evaluating content):** Each criterion needs its Step B record, whether the parent or a worker did it. A criterion without one is observed once before it counts: run it, or read its saved result.
- Evaluate the result:
  1. **Correctness**: Is the request's goal reached, and was it done correctly? Cite specific evidence: command output or observed behavior.
  2. **Coherence**: Do the changes work together as a whole? The parent must check the combined result, not just that each AC passes alone. With a single AC, write "Single AC — coherence N/A" and a brief reason.
     **Pipeline contradiction scan:** Check whether this change contradicts logic in related pipelines, at three levels: within the changed files; in files that interact with them through imports, callers or shared state; and against project rules and philosophy (CLAUDE.md, SKILL.md principles). A change that works locally but contradicts a related pipeline is not coherent.
     Name the method used. A one-line "Coherent" verdict with no method is not a check.
  3. **Improvement Opportunities**: each listed item still failing, and each newly found defect, both waiting for the user's decision (reported, not fixed); notes stay in the report and do not go here; "none" when there are neither.

## Execution Results
(placeholder — parent writes implementation evidence here)

## Skill Use
(placeholder — one "### <skill>" per skill on the discussion's **Skills:** line; when that line is "none", write "none" here. After the work: "Result: <what the skill produced and where>". At verification: "Check: <what you opened> → match", or "→ mismatch: <where>"; a mismatch joins the Verify list; after its fix add a new Check line, the last one counts; a mismatch that remains is reported to the user.)

## Verification Results
(placeholder — one line per criterion: "AC1: <what you ran, as its user would> → <what you saw> → pass", "→ fail: <cause>", or "→ left: <ticket ID that takes it, user: <decision>, <YYYY-MM-DD>, or why: <reason>; next: <how to do it next time>>"; append optional independent findings when used)

## Reader Check
(placeholder — person check: who used or read the result and what they did, or "not confirmed"; correction sweep: what the user corrected (generalized), defect type, same defect in N places, fixed, left, or "none")

## Intent Fidelity
(placeholder — parent compares the result with the discussion's Intent Anchor and Plan here)

## Final Verification
(placeholder — parent writes the final evaluation here)
### Correctness
### Coherence
### Improvement Opportunities

## Independent Review Notes (if applicable)
(Optional. Record distinct risk assignments, contested findings, and the parent's resolution.)

## Log

---
### [{YYYY-MM-DD HH:MM}] Created
{work plan for this ticket}
```
