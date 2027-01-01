---
name: search-memory
description: Search Crabshell memory and archived session context. Use when the user asks what happened before or asks to find prior decisions.
---

# Search Memory

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the search, read its whole output and report each match you use with its source name, and its line number when the output gives one, or that the memory search found no matches. Leaves: the matches with their sources in the reply
- M2: Before telling the user that nothing was found, run the search again with `--deep`, which also reads the raw and the archived sessions. Say which searches found nothing. Leaves: the searches you ran and what each gave, in the reply

## Use
`{SKILL_DIR}` is the folder holding this `SKILL.md`; `{PROJECT_ROOT}` is the active project root. Run:

```bash
node "{SKILL_DIR}/scripts/codex-memory.js" search "query" --project-dir="{PROJECT_ROOT}"
```

For a detailed L1 session search, which also reads the older session logs archived in `sessions/archive/`:

```bash
node "{SKILL_DIR}/scripts/codex-memory.js" search "query" --deep --project-dir="{PROJECT_ROOT}"
```

Report matches with source names and line numbers when present. With no matches, say the memory search found no matches.
