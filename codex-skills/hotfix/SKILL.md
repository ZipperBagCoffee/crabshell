---
name: hotfix
description: "Writes a hotfix (H) document for a small change (a few lines in one or two files, no hook, guard or gate code) right before the edit, then the fix goes ahead at once. Larger one-pass work goes through a discussion with one ticket. Korean requests: 핫픽스, 작은 수정, 간단히 고쳐."
---

# Hotfix

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Before the edit, name the assumption that broke, search the project for every other place it holds, and put them all in the fix. After the edit search again: none is left. Leaves: the **Kind:** line with the places, or with the search that found none
- M2: After the fix, use the finished result the way its user would and hold what you see against the expected result written in the hotfix. Write what you did, what you saw and what you did not check before you set the INDEX row to `done` and report. Leaves: `## Check`, the new Log entry and the INDEX row

## Use
A small change (a few lines in one or two files touching no hook, guard or gate code) gets one hotfix document written right before the edit: problem, fix, the skills it uses, and how it is checked. The fixes of one Verify list share one hotfix. Defects the Verify flow finds after its review are recorded as work waiting for the user's decision, not taken into a hotfix in the same run; notes stay in the report. So does unplanned work that comes up during a ticket: a file the active ticket's Implementation Details does not name is blocked by the work gate; when it is part of the ticket's work, add it to the discussion's Plan and the ticket instead. Work starts as soon as the hotfix is written; the user does not confirm it first. Crabshell's work gate allows a project file edit only while this session has an active ticket or hotfix that names the file (its path, its file name, or a folder entry ending in "/" at least two levels deep, which covers every file under it; a file in a worktree inside the project by its path inside that worktree; files git ignores are not checked) under Implementation Details or `## Fix`.

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root.

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" hotfix "what to fix" --problem="what is wrong and where" --fix="file → what changes" --skills="skill: how; skill: how" --kind="the assumption that broke; same kind elsewhere: places" --check="what its user does → what they should end up seeing" --goal="G1" --project-dir="{PROJECT_ROOT}"
```

Keep backticks and `$` out of quoted arguments; add them with Edit after creation.

`--goal` (optional) writes `**Goal:** <value>` under `## Problem`: the project goal the fix serves (`G1`, `S1`, from the `## Goal` section of `.crabshell/project.md`) or `independent`; a token is enough, no sentence or approval, and nothing checks it. Leave it out when unknown.

`--kind` (optional) names the assumption that broke and where else it holds: "<assumption>; same kind elsewhere: <places>". Fix every such place, not only the case that showed it.

`--skills` is required: each installed skill the fix uses and how, or `"none: <reason>"`. Read each listed skill's SKILL.md before editing. The document starts `in-progress`; after the fix, run the Verify flow on it, write what was done and seen under `## Check`, with each part not checked, why, and how to check it next (never as passed), add there each defect reported and not fixed as work waiting for the user's decision (notes stay in the report), append a dated Log entry, and set its INDEX row to `done`, all before reporting it; a listed item that still fails keeps it `in-progress` until the user answers.

When the fix grows past a small change, stop, set the hotfix's INDEX row to `abandoned` with a Log line, and move to a discussion.

Larger one-pass work, or any change to hook, guard or gate code, goes through a discussion with one ticket:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" discussion "what to fix" --intent="..." --context="..." --how="file → what changes; risk and how it is checked" --reader="none: <reason>" --values="none: <reason>" --structure="..." --start-state="..." --user-burden="none: <reason>" --skills="none: <reason>" --design-review="none: <reason>" --project-dir="{PROJECT_ROOT}"
node "{SKILL_DIR}/scripts/codex-docs.js" ticket "what to fix" --parent="D001" --details="..." --ac="- [ ] AC1: ..." --project-dir="{PROJECT_ROOT}"
```

Show that plan to the user and record their confirmation before the ticket.

To continue an existing hotfix, read `.crabshell/hotfix/H###-*.md` and append `### [YYYY-MM-DD HH:MM] Updated` with what changed under its `## Log`. That entry makes it this session's active document again while its INDEX status is not `done` or `abandoned`. Existing H documents stay readable and searchable.
