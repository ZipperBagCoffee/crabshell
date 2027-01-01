---
name: starting-over
description: "Start work over with a new worker in a new folder that holds only accepted files, when the user rejects the way a result was made; then bring the accepted files back. Not for small flaws. Korean: 방법이 틀렸다, 이렇게 만들지 마, 같은 방법 반복, 처음부터 다시, 새 작업공간."
---

# Starting over

A rejected result that the next worker can see pulls the next attempt back to the same way. So the work starts again with a new worker, in a new folder where that result is not, from a starting point you name.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Open the user's own messages about this work and take the starting point from them: an accepted part, an original, a source or another method. When nothing good to start from is known, find it first or ask. Leaves: the starting point in BRIEF.md
- M2: Go through the project folder and put every file of this work on one of two lists: accepted parts, originals and inputs in `--keep`, everything made the rejected way, its scripts, renders, measurements and reports too, in `--rejected-files`. Leaves: both lists in the command you ran
- M3: Before a worker starts, settle every point the command printed under "Look at before a worker starts". Then open BRIEF.md and hold each "do not" you wrote against the user's messages and the project rules; take out the ones neither of them says. Leaves: BRIEF.md, and in the reply what you did for each point
- M4: Start a new worker with the printed command, not the old conversation, and open its first part and how it was made before asking for more: did it start from the named starting point, is the rejected way gone, is what the user complained about gone? If it was made the old way again, stop it and go back to step 1. Leaves: the first part, and the three answers with the files you opened
- M5: Bring back only the accepted files with `--return`, then open the result in the project itself and see that it is the one you accepted in the new folder. When the command names a file that changed since the start, compare the two and join them, or ask the user. Leaves: the printed list of files and what you saw in the project

## When
- "Don't sculpt it from a block, start from the accepted base." The way it was made is rejected: start over, the first time it is said.
- "The left sleeve is 2 cm too long." A small flaw: fix it in place.

When the user's words could mean either, ask one question: correct this result, or make it another way? When only one part is rejected, only that part starts over; the accepted parts go in as they are.

## 1. Name the starting point
Take it from the user's own messages: an accepted part, an original, a source, another method. A new folder alone does not help: one real restart threw the old code away, named nothing to start from, and made the same thing again. When nothing good to start from is known, find it first (the originals, how others make such a thing) or ask.

## 2. Choose what goes in
- `--keep`: the accepted parts, the originals, the start file, the inputs and scripts not tied to the rejected way, and the project's instruction file (`CLAUDE.md`, `AGENTS.md`) when its rules apply. Only what is named here is copied.
- `--rejected-files`: everything made the rejected way, its scripts, renders, measurements and reports too (`none` when no file is left). It stays where it is in the project, neither moved nor deleted; the command only makes sure none of it goes in.

## 3. Write the lesson
`--rejected` says which way was rejected and the user's reason, in a sentence or two, without logs or old code.
- Lesson: "The fringe was placed strand by strand; the user wants the forehead and eye corners covered as in the reference picture."
- Not a lesson: "Strands 53 and 59 lowered by 21 mm, still touch the pupil."

Do not retell the user's messages: Crabshell puts them into the brief word for word. Before you write any "do not", find the user's message or the project rule that says it; when there is none, leave it out. One real loop was held in place by a ban an agent had written itself.

## 4. Make the folder
`{NODE_PATH}` is the absolute path in the “Node.js Path” context (use `node` if absent). For `{SCRIPTS_PATH}`, replace `/skills/starting-over` at the end of this skill’s absolute base directory with `/scripts`. Set `{PROJECT_DIR}` to the absolute active project root. In PowerShell put `&` before the quoted executable. Give `--to` a new folder beside the project, `--start` the starting point of step 1, and `--first` the smallest part that shows whether the way has changed. Separate files with `;`. Keep backticks and `$` out of quoted arguments; add them to BRIEF.md with Edit.

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/start-over.js" --project-dir="{PROJECT_DIR}" --to="/path/beside/the/project" --keep="accepted/base.obj;originals;AGENTS.md" --rejected-files="old/sculpt.py;old/renders" --goal="what to make" --start="what to start from" --rejected="which way, and why" --first="the first part"
```

Settle each point under "Look at before a worker starts" first: a missing file the work needs means starting again with it in `--keep`; a line or file that still leads to the old project is pointed at the new folder before anyone uses it, a binary file in its own program.

## 5. Start a new worker there
Never the old conversation (resume, continue, `send`): it still holds the rejected way. Use the command printed for the host, on its own after the folder is made. It names BRIEF.md by its full path, which is how the user's messages get in.
A worker started this way is refused whatever it would have to ask for, so allow the commands the work needs the way this project already starts its workers (Claude `--allowedTools`, agy `--settings`).
- Codex: `codex exec -C "<new folder>" …`
- Claude: `claude -p` run from the new folder. A subagent would work in this project instead.
- agy: `agy --print` run from the new folder.
- Orca: `orca repo add --path "<new folder>" --kind git` first, because it only starts workers in folders it knows, then `worker-start --worktree "path:<new folder>"`. `current` is this project, and `new-child` makes a git worktree, which shows the old branches.

## 6. Look at the first part before asking for more
Open what it made and how: did it start from the named starting point, is the rejected way gone, is what the user complained about gone? If it was made the old way again, stop it there and go back to step 1 instead of correcting it. If the way is right, the same worker goes on with the rest. For a result judged by eye, the verifying skill says who looks first.

## 7. Bring the accepted files back
```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/start-over.js" --project-dir="{PROJECT_DIR}" --return="<new folder>" --files="accepted/fringe.obj;tools/make_fringe.py"
```

It copies only the named files, puts the project's path back into them and keeps what was there as `.bak`. When a file in the project changed since the start it writes nothing and names it: compare the two and join them by hand, or ask the user. Then open the result in the project. The new folder stays until the user says to delete it.
