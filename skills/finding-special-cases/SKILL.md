---
name: finding-special-cases
description: "Find one-off patches, hardcoded exceptions, or narrow special-case branches and fix the broken assumption everywhere or justify keeping them. Korean: 땜질, 하드코딩, 한 사례만 고침, 특정 케이스만, 예외 처리 찾아."
---

# Finding special cases

A special case is a fix for the one input that showed the problem, while the assumption that broke still holds everywhere else.

- Special case: "the 'price' column changed type, so 'price' is converted before reading."
- General fix: "a column's type can change in any update, so every column is read by its declared type."

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the script and read its whole output. Then read the diff yourself, and new files with `--all <path>`, for patches of a shape it does not list, such as a copied block or a function made for one input. Leaves: the candidate list: the script's lines and the ones you added
- M2: For every candidate, name the assumption that broke and search the project for the same names, the same list or the same pattern. Write down every place that assumes it and how many there are. Leaves: for each candidate the assumption, the search and the places as file:line
- M3: Fix all of those places in one change, or say why the literal is the domain's own. Search again, so that the only places left are the ones you decided to keep, and use the changed thing the way its user would. Leaves: the places before and after the fix, and what you saw in the run

## 1. List the candidates
`{SCRIPTS_PATH}`: this skill's base directory without `/skills/finding-special-cases`, plus `/scripts`. The script is in the plugin, not the project. Run it from the project root:
```bash
node "{SCRIPTS_PATH}/special-cases.js" --diff        # what the working tree changes against HEAD
node "{SCRIPTS_PATH}/special-cases.js" --diff main   # against another base
node "{SCRIPTS_PATH}/special-cases.js" --all src    # every line under src (an audit)
```

Each line reads `file:line  kind  'literal'`:
- `appended-literal`: an existing condition gained one `&& x !== 'lit'` (or `and`, `or`, `||`).
- `bypass-ternary`: `x === 'lit' ? A : B` where A or B names 'lit' again.
- `list-item`: a literal added to an except, skip, ignore, allow, deny, off or bypass list written in place.
- `path-alternation`: a regex group of two or three names next to a path separator.

`--diff` reads what changed in files git already tracks; a new file has no old line to compare, so read new files with `--all <path>`. The list reads only these four shapes. A patch of another shape (a copied block, a new function for one input) is not listed; look for it in the diff too.

## 2. Judge each candidate
Open the line and its change history (`git log -L <line>,<line>:<file>` or `git blame`). For each, write one line:
- **Broken assumption:** what the code assumed that turned out false ("only tickets and hotfixes are documents").
- **Same assumption elsewhere:** search for every other place that assumes it (`rg` for the same names, the same list, the same pattern).
- **Decision:** fix every place it holds (name the general rule, such as a declared list or one shared function), or keep it as an intended branch and say why the literal is the domain's own (a protocol keyword, a file format tag).

## 3. Report
For the user: the candidates grouped by decision (fixed, kept), each with file:line, the broken assumption and the places it holds. Then fix the ones marked fixed in one change and check them the way their user would (the verifying skill).
