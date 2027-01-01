---
name: progress
description: Show the project's progress board (what needs a decision, current work, what works now, what changed), open one work item's detail, history or evidence, or fix a wrong link when the user asks. Not for plugin health (status).
---

# Crabshell Progress

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the board and show what it printed, its group counts and its page line included. Before saying that something is missing, finished or next, read the later pages (`--page=N` or `--all`) or open that work item. Leaves: the printed board in the reply
- M2: Treat an unconfirmed logbook excerpt as a lead: open its source, or run `evidence` for that work item, before you repeat it as a fact. Leaves: the source beside the statement in the reply
- M3: After `correct`, `alias` or `unlink`, show the item as it was read back and the printed message. When the exit is not zero, say that the saved change may still conflict with another one. Leaves: the item read back and the message, in the reply

## Use
`{SKILL_DIR}` is the folder holding this `SKILL.md`; `{PROJECT_ROOT}` is the active project root. `{LANG}` is `ko` when the user writes in Korean, otherwise `en`.
Run the bundled script by its absolute path. Reading never writes to disk; only `correct`, `alias` and `unlink` save a change, for the work item the user named.

Board (add `--since=YYYY-MM-DD`, `--until=YYYY-MM-DD` or `--release=VERSION` for a different basis):

```bash
node "{SKILL_DIR}/scripts/progress.js" board --project-dir="{PROJECT_ROOT}" --lang={LANG}
```

Read later board pages with `--page=N` or use `--all` for the entire board. Treat unconfirmed logbook excerpts as leads to check.

Open one work item by name, number or changed file path.

```bash
node "{SKILL_DIR}/scripts/progress.js" show "<work>" --project-dir="{PROJECT_ROOT}" --lang={LANG}
node "{SKILL_DIR}/scripts/progress.js" history "<work>" --project-dir="{PROJECT_ROOT}" --lang={LANG}
node "{SKILL_DIR}/scripts/progress.js" evidence "<work>" --project-dir="{PROJECT_ROOT}" --lang={LANG}
node "{SKILL_DIR}/scripts/progress.js" resume "<work>" --project-dir="{PROJECT_ROOT}" --lang={LANG}
```

Show board and detail output to the user as printed. When several items match, ask which one. `resume` is for you when you continue the work; picking an item is not permission to edit or release.

Fix a wrong link only when the user asks:

```bash
node "{SKILL_DIR}/scripts/progress.js" correct "<work>" --value="<decision as it now stands>" [--base=<evidence ID>] --project-dir="{PROJECT_ROOT}" --lang={LANG}
node "{SKILL_DIR}/scripts/progress.js" alias "<work>" --value="<other name>" --project-dir="{PROJECT_ROOT}" --lang={LANG}
node "{SKILL_DIR}/scripts/progress.js" unlink "<work>" --base="<linked evidence or work ID>" --project-dir="{PROJECT_ROOT}" --lang={LANG}
```

Use `--base=path:line` or `--base=change-ID` for a specific record. When the user resolves a conflict, repeat `--base` for each correction being replaced. Show the item read back after saving. A non-zero exit can mean the saved change still conflicts with another. Report the printed message.
