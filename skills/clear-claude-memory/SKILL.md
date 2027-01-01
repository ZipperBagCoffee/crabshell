---
name: clear-claude-memory
description: "Lists and archives Claude Code built-in auto memory folders (<config>/projects/*/memory/) by moving them to <config>/crabshell-backup/<timestamp>/memory/ without deleting. Never touches Crabshell memory (.crabshell/memory/) or <config>/memory/. User-invoked only."
disable-model-invocation: true
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/clear-claude-memory`, plus `/scripts`.
- Config folder: `CLAUDE_CONFIG_DIR` when set, otherwise `~/.claude`.

# Clear Claude Built-in Auto Memory

This skill archives Claude Code's built-in per-project auto memory folders (`<config>/projects/*/memory/`) by moving them to `<config>/crabshell-backup/<timestamp>/memory/<projectFolder>/`. It never deletes files, never touches Crabshell project memory (`.crabshell/memory/`), never touches `<config>/memory/`, and never touches session transcripts (`projects/*/*.jsonl`).

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the script without arguments and show the user every folder it lists with its file count. Run `--confirm` only after their explicit yes. Leaves: the list and the user's answer
- M2: Hold the numbers printed after the move against the preview: as many folders and files moved as were listed. Name each one that did not move. Leaves: the backup folder path and both pairs of numbers in the reply

## Step 1: Preview target folders (read-only)

Run the script without arguments to list every auto memory folder and its file count:

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/clear-claude-memory.js"
```

- If it prints `None (없음)`, tell the user there are no Claude Code auto memory folders to move and stop.
- Otherwise, show the user the full list of folders and file counts and ask them to confirm (`"확인"` / `"confirm"`).

## Step 2: Move to backup after user confirmation

Only after the user explicitly confirms:

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/clear-claude-memory.js" --confirm
```

Report the backup folder path and the number of folders and files moved.
