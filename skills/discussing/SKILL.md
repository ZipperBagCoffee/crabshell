---
name: discussing
description: "Create or update discussion documents for decisions and plans (/discussing \"topic\" or /discussing D001). Not for investigations. Korean: 논의 문서, 결정 기록, 계획 세우기."
---

# Discussion Document Skill

## Modes

- **Create mode:** `/discussing "title"` creates a new discussion.
- **Update mode:** `/discussing D001` appends a log entry to an existing discussion.

---

## Pipeline

Read `references/pipeline.md` (next to this file) once per session, and again after compaction: one table of what each stage — writing the discussion, a decision, a ticket, an unplanned file, a ticket done and verified, closing — needs before the next. The ticketing, hotfix and regressing skills follow it, and the guards check the same things.

---

## Create Mode

Use when the argument is a title, not a D-prefixed ID.

### Step 1: Gather the discussion content

**Before the questions below, present constraints unprompted:**

1. Read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md` or `AGENTS.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`.
2. Infer task-specific constraints from context, such as the topic, related D/P/I documents and the regressing cycle.
3. Show the user:
```
Constraint Check:
- [Project] {one rule per line, copied word for word from project.md or the project instruction file: a whole sentence or a clause of it, optionally followed by its source in parentheses such as "(CLAUDE.md Releases)"; or "none declared". A reworded, summarized or translated rule is your reading and goes on an [Inferred] line}
- [Inferred] {constraints from task context, e.g., "Per D{NNN}'s cycle plan, scope limited to X"}
- [Goal] {G#/S# this serves, independent, or unset; pipeline.md "Goal line"}
Additional constraints? Silence = proceed.
```
4. Write the confirmed constraints to the D document's `## Constraints` section.

Infer these from the user's request when clear; ask only for what is missing:
1. **Intent:** Why is this discussion needed? What decision is being made?
2. **Context:** Related files, issues, prior discussions?
3. **Intent Anchor:** What are the specific, measurable outcomes? (IA items)
4. **Out of Scope:** What will this discussion not do?

**Interview:** look in files, git history and earlier documents first; never ask what they answer. Unless the user explicitly asks for an interview, skip it when user, goal/why, success condition, binding constraint and out of scope are already clear enough that two readings would not build different things. When nobody can answer (CI, loop, worker), list missing slots as blockers and stop.
- Ask one concrete question per round about an open slot (state your reading in one line; frame trade-offs as two balanced options with costs, neither marked recommended; unpack buzzwords like "clean/scalable" into two concrete cases). At round 8 ask whether to continue or summarize; stop after 3 rounds with no decision.
- Once all five slots are concrete, show a 6-line summary (Outcome / User / Why now / Success / Constraint / Out of scope) plus one untested trade-off; only an explicit yes (not silence or vague consent) confirms it before writing the D document.

**Convergence Criteria (auto-detect):** First check whether `.crabshell/memory/regressing-state.json` exists with `active === true`.
- **Regressing active:** do not ask the user. Write one measurable criterion per IA item that says how it is verified: recorded evidence in a cycle ticket, a command exit code, or a numeric threshold with its source. Add "Final Report written and D status: concluded". Each item must be checkable by reading documents or running a command; subjective wording such as "no new issues found" is invalid. Tell the user: "Convergence criteria auto-applied (regressing context detected)."
- **Not regressing:** use the criteria the request already states; otherwise ask: "Convergence Criteria: What observable conditions would indicate the goal is fully achieved? (For non-regressing, write 'Not applicable.')"

### Step 2: Create the discussion once

`{NODE_PATH}` is the absolute path in the “Node.js Path” context (use `node` if absent). For `{SCRIPTS_PATH}`, replace `/skills/discussing` at the end of this skill’s absolute base directory with `/scripts`. Set `{PROJECT_DIR}` to the absolute active project root. In PowerShell put `&` before the quoted executable.

Substitute the actual content and absolute paths, including `--project-dir`. Run the command as shown once, with all arguments on one line and no leading `cd`. Separate items within `--constraints`, `--ia` and `--out-of-scope` with `;`. The script creates the document and INDEX row and prints the path. If a `[Project]` rule contains `;`, omit it from `--constraints` and use Edit after creation to insert the entire rule on one line. Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them.

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/codex-docs.js" discussion "topic" --intent="outcome" --context="evidence" --goal="G1 — contribution" --constraints="[Project] none declared" --ia="IA-1: outcome" --out-of-scope="exclusions" --convergence="observable result" --project-dir="{PROJECT_DIR}"
```

If shell permission is denied, use Write with the full template in Step 3. Choose the next unused three-digit ID after the largest D file (start at D001). Write `.crabshell/discussion/D{NNN}-{slug}.md` using the title with hyphens for spaces. Add the last row below to `.crabshell/discussion/INDEX.md`. Include the heading and header only when creating the index.

```markdown
# Discussion Index

| ID | Title | Status | Created | Related |
|----|-------|--------|---------|---------|
| [[D{NNN}-{slug}|D{NNN}]] | {title} | open | {YYYY-MM-DD} | |
```

- **Document-first rule:** Write the discussion and its INDEX entry before reporting to the user.

Keep [Project], [Inferred] and [User] constraints separate. Use Edit to fill IA Source Mapping (IA item, generalized request, direct or confirmed inference). Check that every user goal maps to an IA item. Ask before excluding any.

### Step 3: Fill the Plan

For a long or multiline Plan, omit `--how` and use Edit to replace the generated placeholder with just the `## Plan` section of this template. Use `--how` only for a single line. Give each ticket a unique title. Indent Details and numbered criteria one level, continuation lines under Details one level deeper. Scope and Verification are optional. Repeat with T2, T3 and so on. A new unindented field or heading ends the block.

```markdown
---
type: discussion
id: D{NNN}
title: "{title}"
status: open
created: {YYYY-MM-DD}
tags: []
---

# D{NNN} - {title}

## Intent
{user's answer about intent}

**Goal:** {the [Goal] value, e.g. G1 - what this adds; or leave the line out}

## Context
{user's answer about context}

## Constraints
- [Project] {a rule copied word for word from project.md or the project instruction file — a whole sentence or a clause of it, optionally followed by its source in parentheses — or "none declared"; a reworded, summarized or translated rule goes on an [Inferred] line}
- [Inferred] {your own reading of the task or of the user's words — Claude's judgment, not the user's}
- [User] {what the user asked or decided, as a short plain generalization in your own words, never their quoted words} (source, if from an earlier session) — leave the line out when there is none

## Intent Anchor
- IA-1: {first intent anchor item}
- IA-2: {second intent anchor item}
(Finalized after confirmation with user)

## Out of Scope
- {what this discussion will not do; "none stated" when nothing was named}

## IA Source Mapping
| IA Item | What the user asked (generalized, not quoted) | Mapping Type |
|---------|---------------------------------------------|-------------|

**Unmapped check:** Every user-stated goal maps to at least one IA item. If a user statement has no IA mapping, stop and ask the user to confirm its exclusion.
Mapping Type: `direct` (user explicitly stated) or `inferred` (derived from context, requires user confirmation)

## Convergence Criteria
{the criteria from the Convergence Criteria step above}

## Plan
{How it will be built, settled here before any ticket. If it is not known yet, write one line "(placeholder — plan before tickets)" and fill it once the discussion settles it.}
**Approach:** {how it will be built, and why this way}
**Changes (file → what):** {each file → the function/section → what changes; one line per ticket-sized part}
**Order:** {what unlocks the rest, what can run alongside it, any shared resource, and any small behavior-preserving prep refactor that makes the main change easy (Kent Beck) before implementing}
**Rejected alternatives:** {each alternative considered → why not}
**Risks:** {what could break, rollback path for one-way doors (persisted schemas, public contracts, destructive changes), and how it will be checked}
**Reader Structure:** {if a person will see or read the result: what they will do (task → where they look → the words there) and every visible text, built with the structuring skill. If nobody will: "none: <reason>"}
**Values:** {every name, list and number the work puts into code, tests or thresholds, and where each comes from (what the project declares, or a parameter with a default)}
**Structure:** {which modules and functions change, why shared business knowledge/contracts stay in one place while incidental duplicate shape waits for a third real case (Rule of Three / AHA), and why no ad hoc special case is added}
**Start state:** {what existing data, callers or users see right after the change, and how they keep working}
**User burden:** {what the user has to do}
**Skills:** {each installed skill the work will use, one "- <skill>: <method and what it will show>" line each; not discussing or ticketing. "none: <reason>" when no skill applies. Each ticket records what every listed skill produced and the check of that result against the skill}
**Design review:** {a reviewer of the same or a higher model tier who did not write the plan reads only the plan and its files ("findings → fixes"); focus on one-way doors and heavy paths; "none: reversible internal structure" counts for low-risk two-way doors}
**Analysis:** {the evidence inspected — files, functions, measurements; for existing branches/constraints being altered or removed, inspect why they exist (`git blame`/`git log`) first (Chesterton's Fence)}
**Intent Check:** {every IA item maps to a change; at least one risk; approve or reject}
**Tickets:**
- T1: Export rows
  - Scope: Include saved rows only
  - Details: src/export.js → writeRows → write a row per record
    tests/export.js → check empty input
  - [ ] AC1: Exporting two records writes two rows
  - [ ] AC2: Empty input writes no rows
  - Verification: Run the export on two records and on an empty list
**User confirmation:** pending

## Closing Check
(placeholder — written before the discussion is concluded or abandoned; see the Pipeline table, stage 6)

## Discussion Log

---
### [{YYYY-MM-DD HH:MM}] Started
{Initial discussion topic or opening statement}
```

### Step 4: Confirm before tickets

During regressing, use `ticket` once per ticket from the current cycle plan. Skip the `tickets` batch command.

Outside regressing, report the new discussion ID. Show the Plan and record the user's decision and date under **User confirmation:** with Edit. Keep it pending until confirmed. Then invoke `/ticketing D001` with this discussion’s ID. Its `tickets --parent=D001` command creates all missing tickets and fills Related. A long discussion can hand the confirmed Plan to a new session.

---

## Update Mode

Use when the argument matches `D\d{3}`.

### Step 1: Read existing document

Glob and read `.crabshell/discussion/D{NNN}-*.md`. If it is missing, tell the user and stop.

### Step 2: Change the body, then append the log entry

When the entry records a decision (stage 2: a new request, a scope or plan change, something dropped), change the body first: add or edit the Intent Anchor, Out of Scope, Constraints, Convergence Criteria or Plan lines it affects, keeping each replaced value as ~~strike-through~~ with the reason and date, and add an IA Source Mapping row for a new IA item. Then append the entry, naming what changed ("→ IA-5 added; Plan Changes: X"). Dropping an item or moving it out of scope needs the user's answer first.

Append to the end of the document:

```

---
### [{YYYY-MM-DD HH:MM}] {entry_type}
{content}
```

`entry_type` is a summary of the point (default), `Conclusion` when a conclusion is reached, or `Status change: {old} → {new}`.

- **Document-first rule:** Append the entry with the Edit tool before acknowledging in chat.

### Step 2b: Before closing

Before `concluded` or `abandoned`, fill `## Closing Check` (Pipeline, stage 6): read the whole log once, then write the table in one edit. The docs guard blocks the status change until every IA item, log entry and ticket has its row.

### Step 3: Update INDEX.md if status changed

On a status change, update this ID's status column in `.crabshell/discussion/INDEX.md`.

### Status Transitions

- `open` → `concluded` (decision reached)
- `open` → `abandoned` (no longer relevant)

---

## Rules

1. **The body is the current state, the log is its history.** Intent and Context stay as written. Intent Anchor, Out of Scope, Constraints, Convergence Criteria, IA Source Mapping, Plan and Closing Check are changed whenever a decision changes them, before or after tickets exist; a replaced value stays as ~~strike-through~~ with the reason and date, and the log entry says what changed. A plan change after tickets exist also changes the tickets it affects. During regressing, existing body lines stay; new IA, Out of Scope and IA Source Mapping lines, the Closing Check and the status line may still be written.
2. **Timestamps** use local time: `[YYYY-MM-DD HH:MM]`
3. **The discussion carries the plan.** The user confirms the `## Plan` before any ticket. The docs guard blocks a new ticket while a design line is empty. Each ticket's `## Implementation Details` carries the plan's specifics for its part, and its `## Intent Fidelity` compares the result with this discussion. In regressing, each `Cycle {n} plan` log entry uses the fields regressing Step 4a lists, and its Intent Check approves it; the design lines stay in the `## Plan`. Tickets name this discussion as parent (`D{NNN}_T{NNN}`, created with `/ticketing D{NNN} "title"`) and are listed in INDEX.md's Related column. A discussion linked to an existing plan keeps its "→ See [[P{NNN}-{slug}|P{NNN}]]" entries.
4. **Closing needs the Closing Check:** a D becomes `concluded` or `abandoned` only after its `## Closing Check` (Pipeline, stage 6) accounts for every IA item, log entry and ticket; a ticket that is not `verified` is listed as `left` with the user's decision, or with `cap: <cycles>` when a regressing run stopped at its cap. A related existing plan must be `done`.
5. **Concluding:** A discussion that is its tickets' parent is never concluded by the ticketing cascade; it concludes with its regressing Final Report or an explicit status change entry. Only a discussion linked to an existing plan auto-concludes when that plan becomes `done`.
6. **Intent Anchor reference:** The parent works from the current Intent Anchor and Plan when writing tickets and while executing them. IA items change only by the user's request or answer: a new request becomes a new IA item at once (stage 2); an item is dropped or moved out of scope only with the user's answer, never on the parent's or a worker's own judgment.
7. **Items that conflict:** when two items of the discussion conflict during the work, first look for a way that keeps both; only when none works, weigh which matters more. Dropping or shrinking an item still needs the user's answer (Rule 6).
