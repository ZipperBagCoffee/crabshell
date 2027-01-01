---
name: search-memory
description: "Searches past sessions, memory archives, and session history for keywords, decisions, or context. Use when looking up previous session content, finding historical decisions, or querying memory by topic. Invoke with /search-memory \"keyword\". Korean requests: 지난 세션 찾기, 기억 검색, 예전에 뭐 했지."
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/search-memory`, plus `/scripts/`. The scripts are in the plugin, not the project.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.

# Search Memory

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the search and read its whole output, and report each match you use with the source it was printed under. When a source ends with `... and N more` and what you look for may be among them, run it again with a higher `--limit`. Leaves: the matches with their sources in the reply
- M2: Before telling the user that nothing was found, run the search again with `--deep`, which also reads the raw and the archived sessions. Say which searches found nothing. Leaves: the searches you ran and what each gave, in the reply

## Use
Usage: `/crabshell:search-memory [query]`

```bash
# Search across all memory layers
"{NODE_PATH}" "{SCRIPTS_PATH}/counter.js" search-memory "query" --project-dir="{PROJECT_DIR}"

# Include L1 raw sessions and the archived ones (slower but thorough)
"{NODE_PATH}" "{SCRIPTS_PATH}/counter.js" search-memory "query" --deep --project-dir="{PROJECT_DIR}"

# Match with a regular expression
"{NODE_PATH}" "{SCRIPTS_PATH}/counter.js" search-memory "pattern" --regex --project-dir="{PROJECT_DIR}"

# Tune L1 context window (default 2) and match limit per source (default 20)
"{NODE_PATH}" "{SCRIPTS_PATH}/counter.js" search-memory "query" --deep --context=2 --limit=10 --project-dir="{PROJECT_DIR}"
```

The search covers `logbook.md` and the L2/L3 memory layers.
