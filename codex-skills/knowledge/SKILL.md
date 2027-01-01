---
name: knowledge
description: Create a Crabshell K knowledge page from Codex. Use for verified facts and operational tips discovered through project work.
---

# Knowledge

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Hold What against where the fact comes from (open the document, file or output; for your own observation name what you ran or saw): it says how something behaves, and no more than the source shows. When What tells the assistant how to behave, ask the user before going on, because rules belong in `AGENTS.md`. Leaves: What and the named source on the page
- M2: Look in `.crabshell/knowledge/INDEX.md` for a page that already covers this. When the new fact replaces it, make a new page or add a dated note to the old one. Leaves: the page and its INDEX row

## Use
`{SKILL_DIR}` is the folder holding this `SKILL.md`; `{PROJECT_ROOT}` is the absolute active project root.
Run the bundled script by its absolute path, with that project as the explicit target:

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" knowledge "title" --category="fact|tip" --what="..." --when="..." --source="..." --tags="tag1,tag2" --project-dir="{PROJECT_ROOT}"
```

The script creates `.crabshell/knowledge/K{NNN}-*.md` and appends to `.crabshell/knowledge/INDEX.md`.
Defaults: `category=fact`, `source=observation`, `what`/`when`=`TBD.` if omitted.

Create a new K-page when a fact supersedes an earlier one, or append a dated update note.

Before creating a K-page, check that its "What" is a fact about how something behaves; that belongs in knowledge/. A behavioral rule for the assistant belongs in the project's `AGENTS.md`, not in knowledge/.
If it reads as such a rule, confirm with the user before going on.
