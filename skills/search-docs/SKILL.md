---
name: search-docs
description: "BM25 full-text search across all D/P/T/I/H/W/K documents in .crabshell/. Returns ranked results by relevance. Use when looking for specific discussions, plans, tickets, or investigations by topic keyword. Invoke with /search-docs <query>. Korean requests: 문서 검색, 논의 찾기."
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/search-docs`, plus `/scripts/`. The scripts are in the plugin, not the project.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.

# Search Documents

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the search and report the ranked documents with their paths, or the message it printed instead. When nothing matches, say that only documents with frontmatter were searched. Leaves: the ranked list or the message in the reply
- M2: Open a ranked document before you say what it decided or found; its rank only says that the words match. Leaves: the path and the passage you used, in the reply

## Use
Usage: `/crabshell:search-docs [query]`

```bash
# Search top 5 documents matching query
"{NODE_PATH}" "{SCRIPTS_PATH}/search-docs.js" --query="<user query>" --project-dir="{PROJECT_DIR}"

# Search top N documents
"{NODE_PATH}" "{SCRIPTS_PATH}/search-docs.js" --query="<user query>" --top=10 --project-dir="{PROJECT_DIR}"
```

The search covers discussion/, investigation/, plan/, ticket/, worklog/, knowledge/ and hotfix/ under `.crabshell/`. Only documents with YAML frontmatter are indexed. If `.crabshell/` does not exist, the script exits cleanly with a message.
