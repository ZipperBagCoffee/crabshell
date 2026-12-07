---
name: finding-special-cases
description: "List edits that fix only the one case that showed a problem - a literal appended to a condition, a branch that bypasses one name, an item added to an exception list, a two- or three-name path pattern - and judge each: name the assumption that broke and fix every place it holds, or keep it as an intended branch. Use when asked to find patches, special cases, hardcoded exceptions or one-off fixes, after a bug fix, before a release, or when someone says 땜질, 하드코딩, 한 사례만 고침, 특정 케이스만, 예외 처리 찾아."
---

# Finding special cases

A special case is a fix for the one input that showed the problem, while the assumption that broke still holds everywhere else.

- Special case: "the 'price' column changed type, so 'price' is converted before reading."
- General fix: "a column's type can change in any update, so every column is read by its declared type."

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
