---
name: setup-project
description: "Write .crabshell/project.md concept and user-confirmed ## Goal from Codex (establish, crystallize, redefine, add derived, mark met, move Now, link docs). Use when missing, stale, or goal changes."
---

# Setup Project

`{PROJECT_ROOT}` is the absolute active project root; `{SKILL_DIR}` is the folder holding this `SKILL.md`. Write only inside `{PROJECT_ROOT}/.crabshell/`.

`{PROJECT_ROOT}/.crabshell/project.md` holds three parts, in this order:
1. **Concept**: the text before the file's first `## ` heading. 2-3 sentences, at most 10 lines and 500 characters: what the project is, what it does, its tech stack. Crabshell's Codex hooks load it at every session start and give it to each worker.
2. **`## Goal`**: the project goal the user confirmed (about 700-800 characters is a good size). Absent until the user confirms a goal or declines one.
3. **`## Constraints`**: the project's rules, one bullet each.

Which part to do: a missing file or an outdated concept → Part A. No goal yet, or a goal to sharpen, change or extend → Part B. A new file gets Part A first.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Before writing a line, open the sources in one batch: the manifest, `README.md`, the git remote and the top-level folders, `AGENTS.md` for a new file, and for a goal the open documents and the latest logbook. Each sentence, constraint and condition you draft comes from something you opened or the user said. Leaves: the draft in chat, with what you opened
- M2: Tag every line of a goal draft `[Confirmed]`, `[Inferred]` or `[Conflict]` by holding it against what the user said, here or in a document that records it. Ask about each inferred or conflicting line that changes what the goal means. Leaves: the tagged draft in chat
- M3: Write the file only after an explicit yes to the draft you showed; silence, or going on with the work, is not a yes. Leaves: the user's answer, and for a goal the `Confirmed:` line
- M4: After saving, hold the file against the one before: every `## ` section you were not asked to change is still there and unchanged, and the concept has at most 10 lines and fewer than 500 characters. For a goal, run the reader in B6: it prints `"reason":"confirmed"` with the IDs and `Now` you saved, or the `declined` date. Leaves: the list of sections before and after, and the reader's printed line

## Part A: Concept

1. **Check the existing file.** Read `.crabshell/project.md`. If it exists, show its concept and ask whether to update or keep it.
2. **Scan sources in one batch**, then use them in this order: a manifest such as `package.json` or `pyproject.toml` (name, description); the first paragraph of `README.md` after its title; the git remote's repository name; top-level folder names (framework and stack). For a new file also read `AGENTS.md` (outside Crabshell's managed rules block) and `README.md` for the project's constraints.
3. **Write the concept**: "{name} is a {type} that {purpose}." / "{key features or tech stack}." / optionally "{additional context}.", under 500 characters in total. For a new file also draft `## Constraints` below it, one bullet per constraint found, or `- none declared`.
4. **Show it.** The user approves, edits or rejects it.
5. **Save it.** On an existing file replace only the concept: keep everything from the first `## ` heading to the end exactly as it is (`## Goal` included). A new file gets the concept followed by `## Constraints`; create `.crabshell/` first when it is missing.
6. **Check it** in the saved file: the concept has 10 lines or fewer and fewer than 500 characters; every `## ` section that was there before is unchanged; a new file has `## Constraints`.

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
1. `.crabshell/project.md`: concept, any `## Goal`, `## Constraints`.
2. Open documents: the rows of `.crabshell/discussion/INDEX.md`, `ticket/INDEX.md` and `investigation/INDEX.md` that are still open, and their `## Intent` / `## Topic` and `Goal:` lines.
3. The latest part of `.crabshell/memory/logbook.md`, and `README.md`.

### B2: Choose the path
- **(1) Establish**: no `## Goal`, or only a refusal. Draft the whole section.
- **(2) Crystallize**: the aim stays the same and the words get sharper (a vague condition made observable, one condition split in two, `Not now:` filled in). Keep every existing ID and `[met …]` marker; a split keeps the old ID on one half and gives the other a new ID.
- **(3) Redefine**: the aim itself changes (a new `Outcome:`, a G dropped or replaced). Show the difference line by line, and the open D/T/H/I documents whose `Goal:` names a G or S that changes or goes away. Saving raises the revision: `(rev 2)` after a goal without one, otherwise N+1. Record the previous section word for word, and the reason, in the log of a decision discussion (the current one, or a new one through the discussing skill). Never bulk-edit past documents; open documents that pointed at a changed G or S go through B5.
- **(4) Add Derived**: work that fits no G or S but serves one (the discussing skill asks this when a discussion fits nothing). Add one line `- S# <- G#: … — done when …` with the next free S number, and ask once whether `Now:` moves to it.

Upkeep through the same confirmation: mark a condition met when a document shows it observed (`[met YYYY-MM-DD, D###]`), and move `Now:` when its exit condition is met; ask once, only then.

### B3: Draft in chat
Show the draft in chat only; write nothing yet. Tag each line:
- `[Confirmed]`: the user said it, in this conversation or in a document that records their decision.
- `[Inferred]`: your reading of files or history.
- `[Conflict]`: sources disagree; name both and offer them as two options.
Ask about the `[Inferred]` and `[Conflict]` lines that change what the goal means, one question at a time (request_user_input). For Crystallize, Redefine and Add Derived show the current and the new line side by side.

### B4: Save only after an explicit yes
Only an explicit yes to the shown draft confirms it ("yes, save it", "그대로 저장해"). Continuing the work, silence, "sounds good" about something else, "whatever you think" or "알아서 해" is not a yes: ask again or offer the open point as two options.
On a yes, edit `project.md`: the section with tags removed, placed after the concept and before `## Constraints`, `Confirmed: user, <today>` with the `(rev N)` the path sets (Crystallize and Add Derived keep the current rev). An existing refusal line is removed.

When the user does not want a goal, write the section with this one line and no `Confirmed:` line; the session-start note about a missing goal then stops:
```
## Goal
Goal: none — declined 2026-12-13
```

### B5: Link open documents (optional)
Right after an Establish or Redefine is saved, offer once to link this project's open documents to the goal: discussions `open`, tickets `todo`, `in-progress` or `done`, hotfixes `in-progress`, investigations `open`. Show one draft line per document, such as `D012 → G1 — adds the export`, `I007 → informs G2 — which format`, `H004 → independent`. Write `**Goal:** <value>` only into the documents the user confirms: under `## Intent` (D, T), `## Problem` (H) or `## Topic` (I); a ticket that serves its discussion's value needs no line. Leave closed documents unchanged unless the user names one. The values are those of the discussing skill's `--goal`.

### B6: Check it
Run the reader the hooks use on the saved file (the plugin's `scripts` folder is two levels above `{SKILL_DIR}`) and read its output:
```bash
node -e "const m=require('{SKILL_DIR}/../../scripts/core/project-memory.js');const g=m.readProjectGoal('{PROJECT_ROOT}');console.log(JSON.stringify(g&&{reason:g.reason,rev:g.rev,ids:g.doneWhen.map(x=>x.id).concat(g.derived.map(x=>x.id)),now:g.now,declined:g.declined}))"
```
- A confirmed goal reads `"reason":"confirmed"` with the G/S IDs and `Now` you saved; a refusal reads a `declined` date.
- The concept and every other `## ` section are unchanged, and `## Goal` appears once.
