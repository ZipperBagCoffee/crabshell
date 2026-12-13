---
name: discussing
description: Create or update a Crabshell discussion (D) for design decisions, intent anchors and new work plans. Confirm the plan here, then use ticketing directly under the discussion.
---

# Discussing

For a new work plan, use the current discussion's `## Plan` section. If the discussion already exists, update it in place and append a dated entry to its Discussion Log. Use the creation command only for a new discussion.

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root. Run the bundled script
by its absolute path with that project as the explicit target:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" discussion "topic" --intent="..." --goal="G1 — what this adds toward G1" --context="..." --how="..." --reader="..." --values="..." --structure="..." --start-state="..." --user-burden="..." --skills="..." --design-review="..." --out-of-scope="..." --project-dir="{PROJECT_ROOT}"
```

A D document records intent, constraints, open questions, tradeoffs, decisions and, before any ticket, how the work will be built.

Before planning, read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md` or `AGENTS.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`. Write project and task constraints into the D document's `## Constraints` section.

**Goal line:** read the `## Goal` section of `.crabshell/project.md` too. `--goal` writes `**Goal:** <value>` under `## Intent`: `G1 — <what this adds toward G1>`, `S1 — <what this adds toward S1>`, `independent — <reason>` for useful work outside the goal, or `unset` when project.md has no confirmed goal; without the flag there is no line. When the work fits no G or S, ask the user once, as three options: independent, add a derived goal (setup-project skill, Add Derived), or redefine the goal (setup-project skill, Redefine); do not ask when it clearly fits or no goal is confirmed. The goal is direction only: the user's latest request comes first, and nothing checks or blocks this line. Tickets of this discussion take its value.

**Interview:** first look in the files, git history and earlier documents; never ask what they already answer. Ask nothing when who it is for, the goal and why, the success condition, the binding constraint and what is out of scope are all clear enough that two readings would not build different things. Run it when one of those five is missing and changes what gets built, or when the user asks to be interviewed. When nobody can answer (CI, a scheduled or loop run, a worker with no user), ask nothing: list the missing slots as a blocker and stop.
- **One question per round, never a generic one.** Fill the five slots yourself from what the user already said in this conversation, then the files and earlier documents; never ask the user in general terms what to do, what the goal is or what result they want. Ask only about a slot that is still open: state your current reading in one line, then ask one concrete question about that gap (a choice comes as two options with their costs), one per call of the host's question tool (request_user_input in Codex). The next round takes the biggest open branch of the previous answer.
- **Depth without steering.** A trade-off comes as two balanced options, each with its cost, neither marked as recommended. When an answer is a textbook or buzzword goal (scalable, clean, standard), ask once which concrete case it means, as two concrete readings to choose from. For look- or feel-heavy work, offer a small prototype after 2–3 rounds instead of more text.
- **When to stop.** No fixed question cap. At round 8, ask whether to keep going or summarize now. After 3 rounds in a row with no new decision, stop and say what is missing. The user can end it at any time. Once the five slots are concrete, show a 6-line restate (Outcome / User / Why now / Success / Constraint / Out of scope) and test it with one trade-off nobody has discussed. Only an explicit yes to the restate confirms it. Vague consent (sounds good, whatever you think, 좋아요, 알아서 해, silence) is not a yes, and anything you picked for the user stays open until they confirm it: offer the open point as two concrete options or ask what to change. Write the D document after that yes, with the confirmed answers in Intent, Constraints, Intent Anchor and Out of Scope; when the interview stops without one (no progress, nobody to answer), write it with the missing slots listed as blockers.

- `--out-of-scope` fills `## Out of Scope`: what the discussion will not do, items split by `;` (default `- none stated`).
- `--how` fills `## Plan`: approach, each file → what changes, order (what unlocks the rest and what can run alongside it without interference), rejected alternatives and why, risks, the evidence inspected, an intent check against the Intent Anchor, and the user's confirmation.
- `--reader` writes `**Reader Structure:**`: what a person will do and every visible text (use the structuring skill), or `none: <reason>`.
- `--values`, `--structure`, `--start-state`, `--user-burden`, `--skills` and `--design-review` write the design lines the ticket command requires. `none: <reason>` counts where a line does not apply.
  - **Values:** every name, list and number put into code, and its source.
  - **Structure:** which modules and functions change, with no special case or second copy.
  - **Start state:** existing callers, users and data after the change.
  - **User burden:** what the user has to do.
  - **Skills:** each skill's method and what it will show, as `<skill>: <how>; <skill>: <how>` (not discussing or ticketing); each ticket records what it produced and the check against the skill.
  - **Design review:** when risk warrants it, a reviewer of the same or higher tier who did not write the plan reads only the plan and records findings → fixes (or `none: <reason>` when risk is low).
Without `--how`, `## Plan` starts as a placeholder; fill it. The ticket command refuses a discussion with no plan. Show the plan to the user and get their confirmation before creating tickets. Tickets name the discussion as parent (`--parent="D001"`, IDs such as `D001_T001`).

**The body is the current state, the log is its history.** When a decision comes up (a new request, a scope or plan change, something dropped), edit the body at once: Intent Anchor, Out of Scope, Constraints, Convergence Criteria or Plan, keeping a replaced value as ~~strike-through~~ with the reason and date; then append a log entry saying what changed ("→ IA-5 added"). Dropping an item or moving it out of scope needs the user's answer. A plan change after tickets exist also changes the tickets it affects.

**Items that conflict:** when two items of the discussion conflict during the work, first look for a way that keeps both; only when none works, weigh which matters more. Dropping or shrinking an item still needs the user's answer.

**Closing:** before setting the discussion to `concluded` or `abandoned`, fill `## Closing Check` as one table `| Item | Where it went | Result | State | User decision |`: a row for every Intent Anchor item (struck-through ones too), every log entry by its [time] except the opening and the closing entry, and every ticket of the discussion. State is `done` or `left`; a ticket that is not verified is `left` with User decision `user: <decision>, <YYYY-MM-DD>` (a regressing run stopped at its cap: `cap: <cycles>`). Every ticket file needs a row in the ticket INDEX. State `done` for an Intent Anchor item names where it was built; a User decision is the user's own answer, never one the user did not give. The Crabshell hook blocks the status change until this holds. The table may add one row with Item `Goal`: Where it went names the G or S; Result says which `Done when` condition changed as an observed fact, or "no condition met yet"; State stays `done` or `left`. Marking a condition `[met YYYY-MM-DD, D###]` or moving `Now:` happens in project.md through the setup-project skill; ask once whether to move `Now:` only when its exit condition looks met.

**Files outside the plan:** the work gate blocks an edit to a file the active ticket's Implementation Details (or the hotfix's Fix) does not name. Part of this work → add it to the Plan and the ticket; unplanned work that came up → a hotfix naming the file.
