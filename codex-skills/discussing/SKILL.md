---
name: discussing
description: Create or update a Crabshell discussion (D) for design decisions, intent anchors and new work plans. Confirm the plan here, then use ticketing directly under the discussion.
---

# Discussing

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Before writing the Plan, open the files, the git history and the earlier documents this work touches, and `## Constraints` in `.crabshell/project.md`. Copy each project rule word for word, and write among the Plan's evidence what you opened and what it showed. Leaves: `## Constraints`, and the inspected evidence in `## Plan` with its paths
- M2: Put everything the user asked for about this work in one list and hold it against the Intent Anchor and the ticket criteria: each has its place in both, and one is left out or shrunk only with the user's answer. For work that must match a reference, the criteria name what must match it and what must be kept. Leaves: the Intent Anchor and the criteria under **Tickets:**
- M3: Give only the Plan and its files to a reviewer of the same or a higher model tier who did not write it, and change the Plan where a finding holds. A low-risk change that is easy to undo takes `none: reversible internal structure` instead. Leaves: the **Design review:** line with findings → fixes, or the `none:` reason
- M4: Show the user the whole Plan before any ticket is made, and write down their own answer. Leaves: the **User confirmation:** line with the decision and its date
- M5: When a decision comes up later (a new request, a changed scope or plan, something dropped), first change every line of the body and every ticket it affects, with the old value struck through. Then add the log entry that names what changed. Leaves: the changed lines and the log entry

## Use
For a new work plan, use the current discussion's `## Plan` section. If the discussion already exists, update it in place and append a dated entry to its Discussion Log. Use the creation command only for a new discussion.

Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them. If a `[Project]` rule contains `;`, omit it from `--constraints` and use Edit after creation to insert the entire rule on one line.

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root. Run the bundled script
by its absolute path with that project as the explicit target:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" discussion "topic" --intent="..." --goal="G1 — what this adds toward G1" --context="..." --how="..." --reader="..." --values="..." --structure="..." --start-state="..." --user-burden="..." --skills="..." --design-review="..." --out-of-scope="..." --project-dir="{PROJECT_ROOT}"
```

A D document records intent, constraints, open questions, tradeoffs, decisions and, before any ticket, how the work will be built.

Before planning, read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md`, `AGENTS.md` or `GEMINI.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`. Write project and task constraints into the D document's `## Constraints` section.

**Goal line:** read the `## Goal` section of `.crabshell/project.md` too. `--goal` writes `**Goal:** <value>` under `## Intent`: `G1 — <what this adds toward G1>`, `S1 — <what this adds toward S1>`, `independent — <reason>` for useful work outside the goal, or `unset` when project.md has no confirmed goal; without the flag there is no line. When the work fits no G or S, ask the user once, as three options: independent, add a derived goal (setup-project skill, Add Derived), or redefine the goal (setup-project skill, Redefine); do not ask when it clearly fits or no goal is confirmed. The goal is direction only: the user's latest request comes first, and nothing checks or blocks this line. Tickets of this discussion take its value.

**Interview:** look in files, git history and earlier documents first; never ask what they answer. Unless the user explicitly asks for an interview, skip it when user, goal/why, success, binding constraint and out of scope are clear. When nobody can answer, list missing slots as blockers and stop.
- Ask one concrete question per round about an open slot (state your reading in one line; frame trade-offs as two balanced options with costs, neither recommended; unpack buzzwords into two concrete cases) via `request_user_input`. Check at round 8; stop after 3 rounds with no decision.
- Once all five slots are concrete, show a 6-line summary (Outcome / User / Why now / Success / Constraint / Out of scope) plus one untested trade-off; only an explicit yes confirms it before writing D.

- `--out-of-scope` fills `## Out of Scope`: only what the user excluded, items split by `;` (default `- none stated`); an exclusion of your own is a proposal to ask about, not an entry.
- `--how` fills `## Plan`: approach (the goal in one line: what the user wants to be able to do; why this way reaches it; what the user fixed, the method or form you chose being your suggestion, which a worker may replace when it misses the goal, saying why), each file → what changes, order (including any small behavior-preserving prep refactor that makes the main change easy, Kent Beck), rejected alternatives, risks (rollback for one-way doors), inspected evidence (check `git blame`/`log` before removing existing logic, Chesterton's Fence; when changing a hook, guard or rule, first cite its `why` and `userDecisions` from `.crabshell/guard-record.json` — quoting approved document decision text and generalizing user utterances — and add one line stating whether the change preserves them before weighing metrics or costs), intent check, and user confirmation.
- `--reader` writes `**Reader Structure:**`: what a person will do and every visible text (use the structuring skill), or `none: <reason>`.
- `--values`, `--structure`, `--start-state`, `--user-burden`, `--skills` and `--design-review` write the design lines the ticket command requires. `none: <reason>` counts where a line does not apply.
  - **Values:** every name, list and number put into code, and its source.
  - **Structure:** which modules and functions change, keeping shared business rules in one place while allowing incidental duplicate shape until a third real case (Rule of Three / AHA), with no ad hoc special case.
  - **Start state:** existing callers, users and data after the change.
  - **User burden:** what the user has to do.
  - **Skills:** each skill's method and what it will show, as `<skill>: <how>; <skill>: <how>` (not discussing or ticketing); each ticket records what it produced and the check against the skill.
  - **Design review:** an independent reviewer of the same or higher model tier (who did not write the plan) reads only the plan and its files, focusing on one-way doors and heavy paths (findings → fixes); `none: reversible internal structure` counts for low-risk two-way doors.
The command assigns the ID and creates the document and INDEX row. Without `--how`, edit the generated `## Plan` placeholder. Include a **Tickets:** block with a distinct title per item. Indent continuation lines further under Details. Scope and Verification are optional. Repeat with T2, T3 and so on. For work that must match a reference, criteria name what in the result must match it and what must be kept; a comparison is a criterion only when the user asks for one.

```markdown
**Tickets:**
- T1: Export rows
  - Scope: Include saved rows only
  - Details: src/export.js → writeRows → write a row per record
    tests/export.js → check empty input
  - [ ] AC1: The reopened file shows both saved records
  - [ ] AC2: Empty input writes no rows
  - Verification: Export two records, then an empty list; reopen each file
**User confirmation:** pending
```

Show the Plan to the user. Edit **User confirmation:** to record their decision and date. After confirmation use ticketing’s `tickets --parent=D001` command once for the discussion. It creates the missing tickets and links them in Related. Use edits for status, results and logs.

**The body is the current state, the log is its history.** When a decision comes up (a new request, a scope or plan change, something dropped), edit the body at once: Intent, Intent Anchor, Out of Scope, Constraints, Convergence Criteria or Plan, keeping a replaced value as ~~strike-through~~ with the reason and date; then append a log entry saying what changed ("→ IA-5 added"). Dropping or shrinking an item, or moving it out of scope, needs the user's answer. A plan change after tickets exist also changes the tickets it affects.

**Items that conflict:** when two items of the discussion conflict during the work, first look for a way that keeps both; only when none works, weigh which matters more. Dropping or shrinking an item still needs the user's answer.

**One at a time:** one discussion is open at a time; the script refuses a new one while another is open, so close that one first. `--from=D001` (several: `--from=D001,D002`) takes over what closed discussions left undone: their rows go into `## Carried Over` as items C1, C2, … with why and next, and the [User] constraints of a discussion made since 2026-12-06 are copied, and those of an older one, which may hold the user's words as said, are pointed to with one line instead of copied (v21.236.0). Documents are written with apply_patch or this command: a shell command that creates or changes one (sed -i, a redirect, code) is refused (v21.236.0). After one round — every ticket worked and its verification recorded — close the discussion even with items left; it takes no new ticket, and what is left starts in a new discussion.

**Closing:** before setting the discussion to `concluded` or `abandoned`, fill `## Closing Check` as one table `| Item | Where it went | Result | State | Why not done | Next time | User decision |`: a row for every Intent Anchor item (struck-through ones too), every carried-over item (C1, C2, …), every log entry by its [time] except the opening and the closing entry, and every ticket of the discussion. State is `done` or `left`; a row left undone (an unfinished item, a ticket that is not verified, a carried-over item not taken) fills Why not done and Next time, and User decision is optional. Every ticket file needs a row in the ticket INDEX. State `done` for an Intent Anchor item names where it was built; a User decision is the user's own answer, never one the user did not give. Every git worktree a ticket's `## Worktrees` line records is gone from disk or kept by the user's decision (next paragraph). The Crabshell hook blocks the status change until this holds. The table may add one row with Item `Goal`: Where it went names the G or S; Result says which `Done when` condition changed as an observed fact, or "no condition met yet"; State stays `done` or `left`. Marking a condition `[met YYYY-MM-DD, D###]` or moving `Now:` happens in project.md through the setup-project skill; ask once whether to move `Now:` only when its exit condition looks met.

**Worktrees:** when all tickets of the discussion have ended, ask the user once whether to clean up each recorded worktree still on disk. Check it first: `git merge-base --is-ancestor <branch> HEAD` for merged, `git -C <worktree> status --porcelain` for edits left; ask before losing unmerged commits or real edits. Remove in this order: no process uses it, copy out the git-ignored outputs later work reads, remove junctions inside it, `git worktree remove`, `git branch -d`; then write `removed (<YYYY-MM-DD>)` on its line. A kept one gets `keep: user: <decision>, <YYYY-MM-DD>`, the user's own answer.

**Files outside the plan:** the work gate blocks an edit to a file the active ticket's Implementation Details (or the hotfix's Fix) does not name. Part of this work → add it to the Plan and the ticket; unplanned work that came up → a hotfix naming the file.
