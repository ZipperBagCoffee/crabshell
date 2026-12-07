---
name: discussing
description: Create a Crabshell D discussion document from Codex. Use for design discussion, decisions, and intent anchors.
---

# Discussing

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root. Run the bundled script
by its absolute path with that project as the explicit target:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" discussion "topic" --intent="..." --context="..." --how="..." --reader="..." --values="..." --structure="..." --start-state="..." --user-burden="..." --skills="..." --design-review="..." --out-of-scope="..." --project-dir="{PROJECT_ROOT}"
```

A D document records intent, constraints, open questions, tradeoffs, decisions and, before any ticket, how the work will be built.

Before planning, read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md` or `AGENTS.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`. Write project and task constraints into the D document's `## Constraints` section.

**Interview:** first look in the files, git history and earlier documents; never ask what they already answer. Ask nothing when who it is for, the goal and why, the success condition, the binding constraint and what is out of scope are all clear enough that two readings would not build different things. Run it when one of those five is missing and changes what gets built, or when the user asks to be interviewed. When nobody can answer (CI, a scheduled or loop run, a worker with no user), ask nothing: list the missing slots as a blocker and stop.
- **One question per round.** Round 1 is plain text: the goal and who it is for, in the user's own words, with no guess and no options. From round 2, ask one focused question per call of the host's question tool (request_user_input in Codex), taken from the biggest open branch of the previous answer; first state your current reading and that branch in one line.
- **Depth without steering.** A trade-off comes as two balanced options, each with its cost, neither marked as recommended. When an answer is a textbook or buzzword goal (scalable, clean, standard), ask once: if you did not have to justify this to anyone, what would you actually want? For look- or feel-heavy work, offer a small prototype after 2–3 rounds instead of more text.
- **When to stop.** No fixed question cap. At round 8, ask whether to keep going or summarize now. After 3 rounds in a row with no new decision, stop and say what is missing. The user can end it at any time. Once the five slots are concrete, show a 6-line restate (Outcome / User / Why now / Success / Constraint / Out of scope) and test it with one trade-off nobody has discussed. Only an explicit yes to the restate confirms it. Vague consent (sounds good, whatever you think, 좋아요, 알아서 해, silence) is not a yes, and anything you picked for the user stays open until they confirm it: offer the open point as two concrete options or ask what to change. Write the D document after that yes, with the confirmed answers in Intent, Constraints, Intent Anchor and Out of Scope; when the interview stops without one (no progress, nobody to answer), write it with the missing slots listed as blockers.

- `--out-of-scope` fills `## Out of Scope`: what the discussion will not do, items split by `;` (default `- none stated`).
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
