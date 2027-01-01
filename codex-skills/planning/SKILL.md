---
name: planning
description: Use only to append a log entry to an existing Crabshell plan document identified by a P ID such as P001.
---

# Update an existing plan log

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Open the existing P document, add the dated entry to its `## Log` and leave the rest as it was. Then open its row in `.crabshell/plan/INDEX.md` and see that the status and tickets there say the same as the entry. Leaves: the new log entry and the INDEX row

## Use
For new work, use `discussing` to write the plan in the discussion's `## Plan` section. After the user confirms it, use `ticketing` directly under that discussion.

For an existing P ID, open the matching `.crabshell/plan/P{NNN}-*.md` in the active project. If it is missing, stop and report the missing ID. Preserve the document and append a dated entry to its `## Log`. Update its row in `.crabshell/plan/INDEX.md` if the status or linked tickets changed. Never create a P document.
