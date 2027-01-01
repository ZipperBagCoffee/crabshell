---
name: ticketing
description: Create or update Crabshell tickets (T). After the user confirms the plan in a discussion (D), create tickets directly under that discussion.
---

# Ticketing

Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Put every item of the current Intent Anchor, every result the Plan promises and everything the user fixed in one list beside the criteria of all the tickets: each has a criterion, or the user's decision that puts it out of scope. Beside each criterion write what its user does and what they should end up seeing. Leaves: the numbered criteria and `## Verification` of each ticket
- M2: Open every worker's brief with the user's own messages about the work, word for word, then the reviews, skill clauses and rules as their text or exact file and lines; your reading comes last, marked as yours. Before sending, hold each ban and exclusion about the work against those originals and take out the ones they do not state. Leaves: the brief as it was sent
- M3: For every criterion use the finished result the way its user would, in the real setting (exported build, real folder, real host session), and copy what you ran and what you saw into its line; a worker's run counts only after you opened its output or capture. A criterion nobody ran is `left`, never `pass`. Leaves: `## Verification Results`, one line for each criterion, with the output or capture it speaks of
- M4: Read the deleted lines of `git diff` (`git diff HEAD` when staged) and hold each removed function, class or export against the criteria. Then open the files that call, import or share state with the changed ones, and the project rules, and look for a contradiction. Leaves: the deletion check in `## Verification Results`, and the files you opened under Coherence
- M5: Open each skill on the **Skills:** line and each result it produced again, not from memory, and look in the result for every step the work needed. A missing step is a mismatch and joins the list to fix. Leaves: the `Result:` and `Check:` lines in `## Skill Use`, naming what you opened

## Use
Read the parent discussion and check that the user confirmed its `## Plan`. If the plan or confirmation is missing, return to `discussing` on that same discussion. Once confirmed, pass its ID as `--parent`. To update a ticket, open it and append a dated log entry instead of running the creation command. A parent that is closed, or whose round is over (every ticket done, verified or abandoned, and each verification recorded), takes no new ticket: the script refuses it; close that discussion and open a new one with `--from=D001` for what is left.

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root. Run the bundled script
by its absolute path with that project as the explicit target:

For a confirmed **Tickets:** block run once. Each `- T1: title` has indented `- Details:` (indent continuation lines further) and numbered `- [ ] AC1:` items. Optional `- Scope:` and `- Verification:` have the same indentation as Details.

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" tickets --parent=D001 --project-dir="{PROJECT_ROOT}"
```

For one ticket or a parent without a block, pass the details and numbered criteria directly.

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" ticket "Export rows" --parent=D001 --intent="Export saved records" --scope="Saved rows" --details="src/export.js → writeRows → export records" --ac="- [ ] AC1: Empty input writes no rows" --verification="Run with an empty list" --project-dir="{PROJECT_ROOT}"
```

The tool assigns IDs and writes each document, its INDEX row and the discussion’s Related link. The batch prints new paths or reports zero when the titles already exist. Edit existing tickets, results, status and logs in place.

A discussion `--parent` such as `D001` makes the ticket ID `D001_T001`. A ticket of an existing plan takes `--parent="P001"` or the older `--plan` and gets `P001_T001`.

**Goal line:** leave `--goal` out (or pass it without a value) and the ticket takes its discussion's `**Goal:**` line under `## Intent`. Pass `--goal="S1 — what this ticket adds toward S1"` only when this ticket serves a different G or S; never pass a placeholder or `unset`, because the ticket's own line replaces the discussion's value. A ticket of an existing plan (P###), or of a discussion without a Goal line or with `unset`, gives no line.

A ticket under a discussion needs the discussion's `## Plan` first. The command refuses a discussion with no plan, no `**Reader Structure:**` line, or empty design lines: **Values:**, **Structure:**, **Start state:**, **User burden:**, **Skills:**, **Design review:**. `none: <reason>` counts as filled. The single-ticket command also needs `--details` with this ticket's part of the plan: each file → function/section → what changes, specific enough to build from the ticket alone (name every file by its project path, tests and a release's changelog, docs and version files included: the work gate blocks edits to files it does not name), and `--ac` with numbered criteria (`- [ ] AC1: …`, `- [ ] AC2: …`): results the user gets, not the form you chose for them, one per item when they can fail separately, a passing test or a count only when the request asks for it. `--verification` says for each what its user does on the finished result → what they should end up seeing. Build the ticket from the discussion's current Intent Anchor, Out of Scope and Plan; an IA item is excluded only when it is Out of Scope by the user's decision or another ticket takes it; every item of the current Intent Anchor, every result the Plan promises and everything the user fixed there is a criterion of some ticket unless the user put it out of scope. Change the ticket's INDEX status as soon as its work is done or merged.

Before setting the ticket to verified, fill:
- `## Execution Results` and `## Verification Results`: what changed and one line per criterion: `AC1: <what you ran, as its user would> → <what you saw> → pass`, `→ fail: <cause>`, or `→ left: <who takes it>` (an existing ticket ID, `user: <decision>, <YYYY-MM-DD>`, or `why: <reason>; next: <how to do it next time>`). The last verdict counts; a verdict or a count alone is no pass, and a number passes only a criterion that asks for it. An unchecked criterion is `left`, never `pass`. While a last verdict is `fail` or `left` the ticket stays `done`, and the discussion's Closing Check takes it as a `left` row with why and next time.
- `## Reader Check`: who tried the result, or "not confirmed"; how a correction spread, or "none".
- `## Skill Use`: for each skill on the discussion's **Skills:** line, a `### <skill>` block with `Result:` (what it produced and where) and `Check:` (what the checker opened again, the skill and the result: `→ match`, or `→ mismatch: <the missing step>`; a mismatch joins the Verify list; after its fix add a new Check line, the last one counts; one that remains is reported to the user).
- `## Intent Fidelity`: one row per Intent Anchor item and Plan decision the ticket touches, as `| Discussion item (IA-n / Plan decision) | Result | Deviation (none/partial/departed) | Evidence | Reason / user approval |`. A partial row names who takes the gap the same way. A method or form the user did not fix, replaced to reach the request's goal, is no departure: mark it `none`, with the reason in the last cell. A departed row needs the user's approval in its last cell, at its start or after ";": `approved by user: <what>, <YYYY-MM-DD>`. It records the user's own answer; a refusal, a pending answer or another agent's report is written as such and the ticket stays `done`.
- `## Final Verification`: no empty sub-heading.

The ticket's own `## Ticket Execution` section holds the full steps; follow them, and in an older ticket without them do at least these:
- **Deletion check:** read the deleted lines of `git diff` (`git diff HEAD` when staged). A function, class or export removed without mention in the criteria is a finding; an unintended deletion fails the check.
- **Handing work on:** a brief opens with the user's own messages about the work, word for word, then the reviews, skill clauses and rules it relies on, as their text or their exact file and lines; your reading and the part you give come last, marked as yours, with no ban or exclusion the originals do not state.
- **Reviewer independence:** a reviewer's brief holds the user's own messages about the work, the request's goal, the Acceptance Criteria, the Verification section and, in the Verify flow, the issue and judgment lists, never the implementation's conclusions. The reviewer fixes nothing and returns its outputs.
- **Contradiction scan:** compare the change with the changed files, the files that call or import them or share state, and the project rules (AGENTS.md, skill texts); name the method used under Coherence.

Every code edit traces to a criterion of the ticket; when none covers it, add one if it is in scope or raise an open question. Before writing a line number in Scope or a criterion, confirm it in the file, or name the function or section instead.

When a ticket of an existing plan (P###) becomes `verified` and every other ticket of that plan is too, set the plan to `done` in `.crabshell/plan/INDEX.md` and log it in the plan. Then take each D or I in the plan's Related column, except a discussion with tickets of its own: when every plan it lists is `done`, conclude it with a log entry (a discussion after its `## Closing Check`); otherwise log that it waits. A ticket under a discussion never concludes that discussion.

Verified means checked in the user's real setting (exported build, real folder, real host session); without that the ticket stays `done`, and is reported in those words, never as finished. A worker's run counts only when the parent opens its output or capture; it is still "not tried by a person". A user decision is the user's own answer; never write one the user did not give. The Crabshell hook blocks `verified` on the ticket INDEX while a numbered ticket lacks these records.

Group changes that share a cause or must land together. Where delegation helps, check that the parts together reach the goal and that parallel or fast has not shrunk what gets looked at or tried; give each worker an independent result and clear write ownership, with your method as a suggestion. If the bottleneck shifts, move only work that still benefits from a handoff. Run a shared check once on the combined result and record it in each relevant ticket.

A worker in its own git worktree has none of the git-ignored files, `.crabshell/` documents included; a worker that is a subagent of this session still runs under its guards, and the work gate matches a file in a worktree inside the project by its path inside that worktree (a worktree outside the project is not checked): its brief carries the ticket's Implementation Details and numbered criteria as text, and the parent checks the merged result and updates the documents in the main folder. The parent records each worktree it makes or hands out on the ticket's `## Worktrees` line in the main folder (`- <path> | <branch> | active`). When every ticket of the discussion has ended, the parent asks the user whether to clean them up: removed ones get `removed (<date>)` (order: no process uses it; copy out git-ignored outputs; `git merge-base --is-ancestor <branch> HEAD` and `git -C <worktree> status --porcelain`; unmerged commits or real edits → ask first; junctions first, then `git worktree remove` and `git branch -d`), kept ones get `keep: user: <decision>, <YYYY-MM-DD>`. A discussion does not close while a recorded worktree is still on disk otherwise.

Keep each ticket small enough to complete and verify in one session.
