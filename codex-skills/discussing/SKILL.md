---
name: discussing
description: Create a Crabshell D discussion document from Codex. Use for design discussion, decisions, and intent anchors.
---

# Discussing

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root. Run the bundled script
by its absolute path with that project as the explicit target:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" discussion "topic" --intent="..." --context="..." --how="..." --reader="..." --values="..." --structure="..." --start-state="..." --user-burden="..." --skills="..." --design-review="..." --project-dir="{PROJECT_ROOT}"
```

A D document records intent, constraints, open questions, tradeoffs, decisions and, before any ticket, how the work will be built.

Before planning, read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md` or `AGENTS.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`. Write project and task constraints into the D document's `## Constraints` section.

- `--how` fills `## Plan`: approach, each file → what changes, order, rejected alternatives and why, risks, the evidence inspected, an intent check against the Intent Anchor, and the user's confirmation.
- `--reader` writes `**Reader Structure:**`: what a person will do and every visible text (use the structuring skill), or `none: <reason>`.
- `--values`, `--structure`, `--start-state`, `--user-burden`, `--skills` and `--design-review` write the design lines the ticket command requires. `none: <reason>` counts where a line does not apply.
  - **Values:** every name, list and number put into code, and its source.
  - **Structure:** which modules and functions change, with no special case or second copy.
  - **Start state:** existing callers, users and data after the change.
  - **User burden:** what the user has to do.
  - **Skills:** each skill the work uses and how, as `<skill>: <how>; <skill>: <how>` (not discussing or ticketing); each ticket records what it produced and the check against the skill.
  - **Design review:** when risk warrants it, a reviewer of the same or higher tier who did not write the plan reads only the plan and records findings → fixes (or `none: <reason>` when risk is low).
Without `--how`, `## Plan` starts as a placeholder; fill it. The ticket command refuses a discussion with no plan. Show the plan to the user and get their confirmation before creating tickets. The plan may be revised until the first ticket exists; later changes are `Plan revision` log entries. Tickets name the discussion as parent (`--parent="D001"`, IDs such as `D001_T001`).
