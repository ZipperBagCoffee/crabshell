---
name: planning
description: "Crabshell no longer creates plan documents: a new plan is written into its discussion's Plan section and confirmed by the user, then tickets hang off that discussion (/discussing D001, /ticketing D001 \"title\"). Use /planning P001 only to append a log entry to an existing plan document."
---

# Plan Document Skill (existing plans only)

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Open the existing P document, add the dated entry at its end and leave the rest as it was. Then open its row in `.crabshell/plan/INDEX.md` and see that the status and tickets there say the same as the entry. Leaves: the new log entry and the INDEX row
- M2: Before writing `done`, find every ticket of the plan in `.crabshell/ticket/INDEX.md`: each one is `verified`. Leaves: the tickets and their statuses, named in the log entry

## New plans go into the discussion

The workflow is D (a discussion that carries the plan) → T. Do not create a P document. When invoked with a title, tell the user that new plans go into the discussion and continue with step 1.

1. Open a discussion with `/discussing "topic"`, or use an existing one with `/discussing D{NNN}`. Write every field of its `## Plan` that the discussing template lists. Show the plan to the user and record their confirmation.
2. Create tickets with `/ticketing D{NNN} "title"`. Each carries its part of the plan in `## Implementation Details`.

---

## Update Mode

Use when the argument matches `P\d{3}`.

### Step 1: Read existing document

Glob `.crabshell/plan/P{NNN}-*.md`. If not found, stop.

### Step 2: Append log entry

Append to end of document:

```

---
### [{YYYY-MM-DD HH:MM}] {entry_type}
{content}
```

Entry types:
- General update (default)
- `Approved` — the user approved the plan
- `Status change: {old} → {new}`
### Step 3: Update INDEX.md if needed

Update the status column, the Tickets column, or both in `.crabshell/plan/INDEX.md`.

### Status Transitions

- `draft` → `approved` (the user approves; required before tickets)
- `approved` → `in-progress` (first ticket starts work)
- `in-progress` → `done` (only when all related tickets are `verified`)
- any → `abandoned`


## Rules (existing plans)

1. **Keep existing content intact.** Append updates to the Log section, the Tickets section, and the result sections: Analysis Results, Review Results, Intent Check.
2. **Plan checkboxes:** Track progress in Log entries rather than rewriting completed items.
3. **INDEX.md** holds the authoritative status column.