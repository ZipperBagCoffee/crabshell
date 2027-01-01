---
name: setup-project
description: "Write .crabshell/project.md concept and user-confirmed ## Goal (establish, crystallize, redefine, add derived, mark met, move Now, link docs). Use when missing, stale, or goal changes (/setup-project). Korean: 프로젝트 설정, 목표 정하기, 목표 바꾸기."
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/setup-project`, plus `/scripts`.

# Setup Project

`.crabshell/project.md` holds three parts, in this order:
1. **Concept**: the text before the file's first `## ` heading. 2-3 sentences, at most 10 lines and 500 characters: what the project is, what it does, its tech stack. Loaded at every session start.
2. **`## Goal`**: the project goal the user confirmed (about 700-800 characters is a good size). Absent until the user confirms a goal or declines one.
3. **`## Constraints`**: the project's rules, one bullet each.

Which part to do: a missing file or an outdated concept → Part A. No goal yet, or a goal to sharpen, change or extend → Part B. A new file gets Part A first.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Before writing a line, open the sources in one batch: the manifest, `README.md`, the git remote and the top-level folders, the project instruction file for a new file, and for a goal the open documents and the latest logbook. Each sentence, constraint and condition you draft comes from something you opened or the user said. Leaves: the draft in chat, with what you opened
- M2: Tag every line of a goal draft `[Confirmed]`, `[Inferred]` or `[Conflict]` by holding it against what the user said, here or in a document that records it. Ask about each inferred or conflicting line that changes what the goal means. Leaves: the tagged draft in chat
- M3: Write the file only after an explicit yes to the draft you showed; silence, or going on with the work, is not a yes. Leaves: the user's answer, and for a goal the `Confirmed:` line
- M4: After saving, hold the file against the one before: every `## ` section you were not asked to change is still there and unchanged, and the concept has at most 10 lines and fewer than 500 characters. For a goal, run the reader in B6: it prints `"reason":"confirmed"` with the IDs and `Now` you saved, or the `declined` date. Leaves: the list of sections before and after, and the reader's printed line

## Part A: Concept

### A1: Check the existing file
Read `{PROJECT_DIR}/.crabshell/project.md`. If it exists, show its concept and ask: "Update or keep?"

### A2: Scan sources
Read all available sources below in one batch (parallel Read calls or one script), then apply them in priority order:
1. A manifest such as `package.json` or `pyproject.toml` — name + description fields
2. `README.md` — first non-empty paragraph after title
3. Git remote URL — extract repo name
4. Top-level directory names — detect framework/stack

When creating a new `project.md`, also read the host's project instruction file (`CLAUDE.md`, `AGENTS.md` or `GEMINI.md`, outside Crabshell's managed rules block) and `README.md` to extract project constraints.

### A3: Write the concept
From the extracted info, compose 2-3 sentences, under 500 characters in total:
- Line 1: "{name} is a {type} that {purpose}."
- Line 2: "{key features or tech stack}."
- Line 3 (optional): "{additional context}."

When creating a new `project.md`, also draft a `## Constraints` section below the concept with the constraints found in the project instruction file and `README.md` (one bullet per constraint); if none are found, write `- none declared`.

### A4: Show it
Show the text (and the drafted `## Constraints` section for a new file). The user approves, edits or rejects it.

### A5: Save it
Replace only the concept: when the file exists, keep everything from its first `## ` heading to the end exactly as it is (`## Goal` included), and put the approved text before it. When the file does not exist, write the approved concept followed by the `## Constraints` section. Use the Edit tool on an existing file and the Write tool on a new one.
If the directory does not exist, create it first:
```bash
"{NODE_PATH}" -e "require('fs').mkdirSync('{PROJECT_DIR}/.crabshell/memory',{recursive:true})"
```

### A6: Check it
Confirm from the saved file:
- The Write/Edit succeeded at the path above.
- The concept (the text before the first `## ` heading) has 10 lines or fewer and is under 500 characters.
- On an existing file, every `## ` section it had before is still there, unchanged; on a new file, `## Constraints` is present (with the extracted constraints or `none declared`).

## Part B: Goal

### The `## Goal` section
It sits right after the concept and before `## Constraints`, once in the file. Crabshell's hooks show a confirmed goal at session start, to workers and on the progress board, as direction only: the user's latest request comes first, work outside the goal is fine, and the goal starts or blocks nothing.

In the file these are plain lines, never inside a code block (the reader skips code blocks):

```
## Goal
Outcome: <one sentence: what is true for the user when the project has succeeded>
Done when:
- G1: <observable condition>
- G2: <observable condition> [met 2026-12-20, D231]
Derived:
- S1 <- G2: <derived goal> — done when <observable condition>
Now: G2 — exit: <observable condition that ends this focus> (since 2026-12-13)
Not now: <items deliberately left for later>
Confirmed: user, 2026-12-13
```

- `Outcome:` one sentence. `Done when:` conditions a person can observe (a run, a file, a screen, a number), not effort ("improve X").
- IDs are never renumbered or reused: a dropped `G3` stays unused, and a split condition gets new IDs.
- A met condition gets `[met YYYY-MM-DD, D###]` on its own line: the date and the document where it was observed.
- `Derived:` lines name their parent: `- S1 <- G2: …` (the parent may be another S#), with `— done when …`.
- `Now:` names one G# or S#, its exit condition, and `(since YYYY-MM-DD)` last on the line. `Not now:` is optional.
- `Confirmed:` is exactly one line, `Confirmed: user, YYYY-MM-DD`, or after a redefinition `Confirmed: user, YYYY-MM-DD (rev N)`, with nothing after it. Replace that line on each confirmed change; never add a second one. Any other form, a second `## Goal` section, or a missing `Outcome:` makes the hooks treat the goal as unconfirmed and show none of it.

### B1: Gather clues
Read in one batch, in this order of weight:
1. `{PROJECT_DIR}/.crabshell/project.md`: concept, any `## Goal`, `## Constraints`.
2. Open documents: the rows of `.crabshell/discussion/INDEX.md`, `ticket/INDEX.md` and `investigation/INDEX.md` that are still open, and their `## Intent` / `## Topic` and `Goal:` lines.
3. The latest part of `.crabshell/memory/logbook.md`, and `README.md`.

### B2: Choose the path
- **(1) Establish**: no `## Goal`, or only a refusal. Draft the whole section.
- **(2) Crystallize**: the aim stays the same and the words get sharper (a vague condition made observable, one condition split in two, `Not now:` filled in). Keep every existing ID and `[met …]` marker; a split keeps the old ID on one half and gives the other a new ID.
- **(3) Redefine**: the aim itself changes (a new `Outcome:`, a G dropped or replaced). Show the difference line by line, and the open D/T/H/I documents whose `Goal:` names a G or S that changes or goes away. Saving raises the revision: `(rev 2)` after a goal without one, otherwise N+1. Record the previous section word for word, and the reason, in the log of a decision discussion (the current one, or a new one through the discussing skill). Never bulk-edit past documents; open documents that pointed at a changed G or S go through B5.
- **(4) Add Derived**: work that fits no G or S but serves one (the discussing pipeline asks this when a discussion fits nothing). Add one line `- S# <- G#: … — done when …` with the next free S number, and ask once whether `Now:` moves to it.

Upkeep through the same confirmation: mark a condition met when a document shows it observed (`[met YYYY-MM-DD, D###]`), and move `Now:` when its exit condition is met; ask once, only then.

### B3: Draft in chat
Show the draft in chat only; write nothing yet. Tag each line:
- `[Confirmed]`: the user said it, in this conversation or in a document that records their decision.
- `[Inferred]`: your reading of files or history.
- `[Conflict]`: sources disagree; name both and offer them as two options.
Ask about the `[Inferred]` and `[Conflict]` lines that change what the goal means, one question at a time. For Crystallize, Redefine and Add Derived show the current and the new line side by side.

### B4: Save only after an explicit yes
Only an explicit yes to the shown draft confirms it ("yes, save it", "그대로 저장해"). Continuing the work, silence, "sounds good" about something else, "whatever you think" or "알아서 해" is not a yes: ask again or offer the open point as two options.
On a yes, write the section with the Edit tool (Write for a new file): tags removed, placed after the concept and before `## Constraints`, `Confirmed: user, <today>` with the `(rev N)` the path sets (Crystallize and Add Derived keep the current rev). An existing refusal line is removed.

When the user does not want a goal, write the section with this one line and no `Confirmed:` line; the session-start note about a missing goal then stops:
```
## Goal
Goal: none — declined 2026-12-13
```

### B5: Link open documents (optional)
Right after an Establish or Redefine is saved, offer once to link this project's open documents to the goal: discussions `open`, tickets `todo`, `in-progress` or `done`, hotfixes `in-progress`, investigations `open`. Show one draft line per document, such as `D012 → G1 — adds the export`, `I007 → informs G2 — which format`, `H004 → independent`. Write `**Goal:** <value>` only into the documents the user confirms: under `## Intent` (D, T), `## Problem` (H) or `## Topic` (I); a ticket that serves its discussion's value needs no line. Leave closed documents unchanged unless the user names one. The values follow the "Goal line" section of the discussing skill's pipeline reference.

### B6: Check it
Run the reader the hooks use on the saved file and read its output:
```bash
"{NODE_PATH}" -e "const m=require('{SCRIPTS_PATH}/core/project-memory.js');const g=m.readProjectGoal('{PROJECT_DIR}');console.log(JSON.stringify(g&&{reason:g.reason,rev:g.rev,ids:g.doneWhen.map(x=>x.id).concat(g.derived.map(x=>x.id)),now:g.now,declined:g.declined}))"
```
- A confirmed goal reads `"reason":"confirmed"` with the G/S IDs and `Now` you saved; a refusal reads a `declined` date.
- The concept and every other `## ` section are unchanged, and `## Goal` appears once.
