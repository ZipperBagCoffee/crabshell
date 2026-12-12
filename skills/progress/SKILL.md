---
name: progress
description: "Shows the project's progress board — what needs a decision, current work, what works now and what changed — and opens one work item's detail, history or evidence, or fixes a wrong link. Use when the user asks how the project is going, what is left, what was decided or why it changed, or to pick up a work item. Not for plugin health (status). Korean requests: 진행 상황, 어디까지 했어, 남은 일, 왜 바뀌었어, 이어서 하기, 연결 바로잡기."
---

`{PROJECT_DIR}` is the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory. `{PLUGIN_ROOT}` is this skill's base directory without `/skills/progress`. `{LANG}` is `ko` when the user writes in Korean, otherwise `en`.

# Progress

Every command reads the project's own records. Reading never writes to disk; only `correct`, `alias` and `unlink` save a change, and only for the work item the user named.

## Show the board

```bash
node "{PLUGIN_ROOT}/scripts/progress.js" board --project-dir="{PROJECT_DIR}" --lang={LANG}
```

Show the board with its links and group counts. Read later pages with `--page=N`, or use `--all` for the entire board. Use `--since=YYYY-MM-DD`, `--until=YYYY-MM-DD` or `--release=VERSION` to narrow the range. If the release is missing, offer the date basis. Treat unconfirmed logbook excerpts as leads to check.

## Open one work item

Use the work name, number or changed file path.

```bash
node "{PLUGIN_ROOT}/scripts/progress.js" show "<work>" --project-dir="{PROJECT_DIR}" --lang={LANG}
node "{PLUGIN_ROOT}/scripts/progress.js" history "<work>" --project-dir="{PROJECT_DIR}" --lang={LANG}
node "{PLUGIN_ROOT}/scripts/progress.js" evidence "<work>" --project-dir="{PROJECT_DIR}" --lang={LANG}
```

When more than one item matches, the output lists them: ask the user which one. To continue the work yourself, read `resume "<work>"`: it gives the current decision, next step and evidence. Picking a work item is not permission to edit or release; take that from the user's request.

## Fix a wrong link (only when the user asks)

```bash
node "{PLUGIN_ROOT}/scripts/progress.js" correct "<work>" --value="<the decision as it now stands>" --project-dir="{PROJECT_DIR}" --lang={LANG}
node "{PLUGIN_ROOT}/scripts/progress.js" alias "<work>" --value="<other name>" --project-dir="{PROJECT_DIR}" --lang={LANG}
node "{PLUGIN_ROOT}/scripts/progress.js" unlink "<work>" --base="<linked evidence or work ID>" --project-dir="{PROJECT_DIR}" --lang={LANG}
```

Use `--base=path:line` or `--base=change-ID` for a specific record. When the user resolves a conflict, repeat `--base` for each correction being replaced. Show the item read back after saving. A non-zero exit can mean the saved change still conflicts with another. Report the printed message.
