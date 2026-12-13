---
name: discussing
description: "Creates and updates discussion documents for recording decisions and ongoing dialogues. Use when starting a new discussion, recording a decision, or when the regressing skill needs a top-level container. Invoke with /discussing \"topic\" to create, or /discussing D001 to update. Not for investigation — use investigating skill instead. Korean requests: 논의 문서, 결정 기록, 계획 세우기."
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

### Step 1: Ensure folder exists

- **No `.crabshell/discussion/` folder:** create it and `.crabshell/discussion/INDEX.md` with the content below.
- **Folder without INDEX.md:** create `.crabshell/discussion/backup/`, move all existing files into it, then create INDEX.md. Tell the user: "Moved N existing files to .crabshell/discussion/backup/"
- **Folder with INDEX.md:** proceed.

INDEX.md content:
```
# Discussion Index

| ID | Title | Status | Created | Related |
|----|-------|--------|---------|---------|
```

### Step 2: Determine next ID

Glob `.crabshell/discussion/D*.md`. The next ID is the highest number + 1, zero-padded to 3 digits (D012 → D013). With no files, start at 001.

### Step 3: Create discussion document

Filename: `.crabshell/discussion/D{NNN}-{slug}.md`. `{slug}` is the title in kebab-case. Keep a non-English title as is, with hyphens for spaces.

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

**Interview:** first look in the files, git history and earlier documents; never ask what they already answer. Ask nothing when who it is for, the goal and why, the success condition, the binding constraint and what is out of scope are all clear enough that two readings would not build different things. Run it when one of those five is missing and changes what gets built, or when the user asks to be interviewed. When nobody can answer (CI, a scheduled or loop run, a worker with no user), ask nothing: list the missing slots as a blocker and stop.
- **One question per round, never a generic one.** Fill the five slots yourself from what the user already said in this conversation, then the files and earlier documents; never ask the user in general terms what to do, what the goal is or what result they want. Ask only about a slot that is still open: state your current reading in one line, then ask one concrete question about that gap (a choice comes as two options with their costs), one per call of AskUserQuestion (or the host's question tool). The next round takes the biggest open branch of the previous answer.
- **Depth without steering.** A trade-off comes as two balanced options, each with its cost, neither marked as recommended. When an answer is a textbook or buzzword goal (scalable, clean, standard), ask once which concrete case it means, as two concrete readings to choose from. For look- or feel-heavy work, offer a small prototype after 2–3 rounds instead of more text.
- **When to stop.** No fixed question cap. At round 8, ask whether to keep going or summarize now. After 3 rounds in a row with no new decision, stop and say what is missing. The user can end it at any time. Once the five slots are concrete, show a 6-line restate (Outcome / User / Why now / Success / Constraint / Out of scope) and test it with one trade-off nobody has discussed. Only an explicit yes to the restate confirms it. Vague consent (sounds good, whatever you think, 좋아요, 알아서 해, silence) is not a yes, and anything you picked for the user stays open until they confirm it: offer the open point as two concrete options or ask what to change. Write the D document after that yes, with the confirmed answers in Intent, Constraints, Intent Anchor and Out of Scope; when the interview stops without one (no progress, nobody to answer), write it with the missing slots listed as blockers.

**Convergence Criteria (auto-detect):** First check whether `.crabshell/memory/regressing-state.json` exists with `active === true`.
- **Regressing active:** do not ask the user. Write one measurable criterion per IA item that says how it is verified: recorded evidence in a cycle ticket, a command exit code, or a numeric threshold with its source. Add "Final Report written and D status: concluded". Each item must be checkable by reading documents or running a command; subjective wording such as "no new issues found" is invalid. Tell the user: "Convergence criteria auto-applied (regressing context detected)."
- **Not regressing:** use the criteria the request already states; otherwise ask: "Convergence Criteria: What observable conditions would indicate the goal is fully achieved? (For non-regressing, write 'Not applicable.')"

Then create the document:

```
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
**Order:** {what unlocks the rest, what can run alongside it, and any shared resource that affects the order}
**Rejected alternatives:** {each alternative considered → why not}
**Risks:** {what could break, and how it will be checked}
**Reader Structure:** {if a person will see or read the result: what they will do (task → where they look → the words there) and every visible text, built with the structuring skill. If nobody will: "none: <reason>"}
**Values:** {every name, list and number the work puts into code, tests or thresholds, and where each comes from (what the project declares, or a parameter with a default)}
**Structure:** {which modules and functions change, and why no special case or second copy of code is added}
**Start state:** {what existing data, callers or users see right after the change, and how they keep working}
**User burden:** {what the user has to do}
**Skills:** {each installed skill the work will use, one "- <skill>: <method and what it will show>" line each; not discussing or ticketing. "none: <reason>" when no skill applies. Each ticket records what every listed skill produced and the check of that result against the skill}
**Design review:** {a reviewer of the same or a higher model tier who did not write the plan reads only the plan and its files: "findings → fixes"; "none: <reason>" when the risk is low}
**Analysis:** {the evidence inspected — files, functions, measurements}
**Intent Check:** {every IA item maps to a change; at least one risk; approve or reject}
**User confirmation:** {that the user approved this plan, generalized, with date — or "pending"}

## Closing Check
(placeholder — written before the discussion is concluded or abandoned; see the Pipeline table, stage 6)

## Discussion Log

---
### [{YYYY-MM-DD HH:MM}] Started
{Initial discussion topic or opening statement}
```

- **Document-first rule:** Write the D document with the Write tool before reporting to the user.

### Step 4: Update INDEX.md

Append this row to `.crabshell/discussion/INDEX.md`:

```
| [[D{NNN}-{slug}|D{NNN}]] | {title} | open | {YYYY-MM-DD} | |
```
The link target `D{NNN}-{slug}` is the basename of `.crabshell/discussion/D{NNN}-*.md` without `.md`.

### Step 5: Confirm to user

Tell the user: "Created D{NNN}. Discussion is open." Then name the next steps: settle the `## Plan`, fill its design lines and get the design review. Show the Plan to the user and record their confirmation under **User confirmation**. Only then create tickets with `/ticketing D{NNN} "title"`. When the discussion ran long, suggest building the tickets in a new session: the discussion and its tickets carry what that session needs.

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
3. **INDEX.md** is the only file whose existing content may change (the status column).
4. **The discussion carries the plan.** The user confirms the `## Plan` before any ticket. The docs guard blocks a new ticket while a design line is empty. Each ticket's `## Implementation Details` carries the plan's specifics for its part, and its `## Intent Fidelity` compares the result with this discussion. In regressing, each `Cycle {n} plan` log entry uses the fields regressing Step 4a lists, and its Intent Check approves it; the design lines stay in the `## Plan`. Tickets name this discussion as parent (`D{NNN}_T{NNN}`, created with `/ticketing D{NNN} "title"`) and are listed in INDEX.md's Related column. A discussion linked to an existing plan keeps its "→ See [[P{NNN}-{slug}|P{NNN}]]" entries.
5. **Closing needs the Closing Check:** a D becomes `concluded` or `abandoned` only after its `## Closing Check` (Pipeline, stage 6) accounts for every IA item, log entry and ticket; a ticket that is not `verified` is listed as `left` with the user's decision, or with `cap: <cycles>` when a regressing run stopped at its cap. A related existing plan must be `done`.
6. **Concluding:** A discussion that is its tickets' parent is never concluded by the ticketing cascade; it concludes with its regressing Final Report or an explicit status change entry. Only a discussion linked to an existing plan auto-concludes when that plan becomes `done`.
7. **Intent Anchor reference:** The parent works from the current Intent Anchor and Plan when writing tickets and while executing them. IA items change only by the user's request or answer: a new request becomes a new IA item at once (stage 2); an item is dropped or moved out of scope only with the user's answer, never on the parent's or a worker's own judgment.
8. **Items that conflict:** when two items of the discussion conflict during the work, first look for a way that keeps both; only when none works, weigh which matters more. Dropping or shrinking an item still needs the user's answer (Rule 7).
