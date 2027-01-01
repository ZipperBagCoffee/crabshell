---
name: clean-memory
description: "Lists the files current Crabshell scripts no longer use and the finished save jobs in this project's Crabshell memory folder (.crabshell/memory), then moves them to a backup folder after the user confirms (nothing is deleted). User-invoked only."
disable-model-invocation: true
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/clean-memory`, plus `/scripts`.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.

# Clean Crabshell Memory

This skill finds, in this project's `.crabshell/memory/` folder, the files current Crabshell scripts no longer use, `.bak` backup copies and finished save jobs (`delta-jobs/`), and moves them to `.crabshell/backup/<YYYYMMDD_HHMMSS>/memory/`. Nothing is deleted. After confirmation it also moves session logs nothing wrote for 30 days to `.crabshell/memory/sessions/archive/`, where the deep memory search still reads them.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the listing and show the user all of it: what would move, what stays and how many session logs would be archived. Run `--confirm` only after their explicit yes. Leaves: the listing and the user's answer
- M2: Hold the numbers printed after the move against the listing: as many items moved and session logs archived as were listed. Name each one that did not move. Leaves: the backup folder path and both pairs of numbers in the reply

## Step 1: List what would be cleaned (read-only)

Run it without arguments to show what would move, what stays and how many session logs unused for 30 days would be archived:

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/clean-memory.js" --project-dir="{PROJECT_DIR}"
```

- If it reports `None (없음)` or that the `.crabshell/memory` folder does not exist, tell the user and stop.
- If there is anything to move, show the user the full list and ask them to confirm (they may answer `"확인"` or `"confirm"`).

## Step 2: Move to the backup folder after the user confirms

Run only after the user has explicitly confirmed:

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/clean-memory.js" --confirm --project-dir="{PROJECT_DIR}"
```

Report the backup folder path, the number of items moved and the number of session logs archived.
