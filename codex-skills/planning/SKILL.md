---
name: planning
description: Use only to append a log entry to an existing Crabshell plan document identified by a P ID such as P001.
---

# Update an existing plan log

For new work, use `discussing` to write the plan in the discussion's `## Plan` section. After the user confirms it, use `ticketing` directly under that discussion.

For an existing P ID, open the matching `.crabshell/plan/P{NNN}-*.md` in the active project. If it is missing, stop and report the missing ID. Preserve the document and append a dated entry to its `## Log`. Update its row in `.crabshell/plan/INDEX.md` if the status or linked tickets changed. Never create a P document.
