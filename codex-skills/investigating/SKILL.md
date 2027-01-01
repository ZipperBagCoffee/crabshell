---
name: investigating
description: Create and run a Crabshell I investigation document from Codex. Use for evidence-heavy research that needs multiple source types, cross-review, and documented conclusions; not for quick questions.
---

# Investigating

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Open every source you cite and read its own text in full. A search snippet or a tool's summary of a page only tells you where to look, also when a worker brings it. Leaves: the `### Findings:` sections, each finding with its URL, its file and line, or its command
- M2: When conclusions are contested or high-impact, give a separate reviewer only the Topic, the Questions and its focus area, then put all its findings and all of yours in one list and write down each one that only one side has or that disagrees. Otherwise check your own findings against their sources again. Leaves: `## Cross-Review`: the level used, why, and each difference
- M3: Go through `## Questions` one by one: each has its own answer in `## Conclusions` with its evidence and how sure it is, or is named under Gaps/unknowns. As many are answered or named as there are questions. Leaves: `## Conclusions`, written before the chat summary
- M4: Search the document for `TBD` and other template text: nothing is left. Then set the same status in the document and in its INDEX row, `concluded` when every question is answered and `open` while one is not. Leaves: the document and its INDEX row

## Create The I Document First

`{SKILL_DIR}` is the folder holding this `SKILL.md`; `{PROJECT_ROOT}` is the absolute active project root.
Run the bundled script by its absolute path, with that project as the explicit target:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" investigation "topic" --topic="what is being investigated and why" --questions="Q1; Q2; Q3" --sources="Internet: TBD; Local: TBD; User-specified: TBD" --constraints="[Project] ...; [Inferred] ..." --goal="informs G1 — the uncertainty this settles" --project-dir="{PROJECT_ROOT}"
```

`--goal` (optional) writes `**Goal:** <value>` under `## Topic`: `informs G1 — <the uncertainty this settles>` (a G or S from the `## Goal` section of `.crabshell/project.md`), `independent`, or `unset` when no goal is confirmed. Leave it out when unknown. Concluding an investigation meets no goal condition.

The script creates `.crabshell/investigation/INNN-*.md` and appends to `.crabshell/investigation/INDEX.md`.

Before creating the document, read `## Constraints` from `.crabshell/project.md`; if the file or section is missing, read the project's own rules in the host's project instruction file (`CLAUDE.md`, `AGENTS.md` or `GEMINI.md`), outside Crabshell's managed rules block; if neither has any, record `none declared`. Pass each rule under `[Project]` in `--constraints`, copied word for word (a whole sentence or a clause of it, optionally followed by its source in parentheses), alongside any `[Inferred]` task constraints; a reworded, summarized or translated rule is `[Inferred]`. What the user asked goes under `[User]`, generalized, never quoted. Keep backticks and `$` out of quoted arguments, and leave a rule containing `;` out of `--constraints`; add both with Edit after creation.

## Investigation Workflow

1. Read the new I document before researching.
2. Use multiple source types when the topic benefits from them, unless the topic restricts sources:
   - Internet or external documentation, when current or public facts matter. A search snippet or a tool's summary of a page is a pointer only: read every cited source's own text in full, and never let a worker cite either as evidence.
   - Local files, code, tests, configs or logs, when project behavior matters.
   - User-provided URLs or files, when supplied.
   - Hooks, guards or rules: first cite each item's `why` and `userDecisions` from `.crabshell/guard-record.json` (quote approved document decision text, generalize user utterances) and add one line stating whether each recommendation preserves them before weighing counts, rates or token costs.
   Delegate by risk: independent workers for broad sources, contested claims or heavy context; a narrow topic can be done alone. Worker count is never evidence.
3. Fill `## Investigation Log` with separate findings sections by source or focus area. Record evidence: commands, file paths, URLs, dates or direct observations.
4. Fill `## Cross-Review` before synthesis (record the review level used — independent reviewer or parent source check — and why). Use independent reviewers when conclusions are contested or high-impact. Give each reviewer only the Topic, the Questions and the focus area it checks, never the findings; it investigates on its own first, then you compare, and each discrepancy is a finding.
5. Fill `## Synthesis` and `## Conclusions` in the document before summarizing in chat.
6. In `## Conclusions`, answer each question on its own, give a confidence level, and list the remaining gaps.
7. Close it: when the Conclusions answer the Questions, set the frontmatter `status:` to `concluded` and its row in `.crabshell/investigation/INDEX.md` to `concluded`. Leave it `open` only while a question is still unanswered, named under Gaps/unknowns. No placeholder stays in the document.

## Update An Existing I Document

Read `.crabshell/investigation/INNN-*.md` and append an entry at the end of its Log: `### [YYYY-MM-DD HH:MM] New findings`, `Conclusion update` or `Status change: old → new`. Leave earlier text as it is; only placeholders, Synthesis, Conclusions and the status may change. When the new findings warrant it, repeat the workflow above for them, then close it the same way. Set `abandoned` when it is no longer relevant.

When it leads to a discussion, log `→ See D###` and put that link in the Related column of its INDEX row. An I document stands alone: no parent, no tickets, and no other document's status closes it.

The document is the primary output. The chat reply is a short summary that points to the I document.
