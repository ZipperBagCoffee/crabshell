---
name: setup-project
description: "Auto-generates project.md from codebase analysis (manifest, README.md, git remote). Creates a 2-3 sentence project concept that is loaded at every session start and given to each worker, for drift prevention. Use when project.md doesn't exist or needs updating. Invoke with /setup-project."
---

## Paths and models

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.
- Models: follow `## Model Routing` in `.crabshell/project.md`, else the host's default (a first run has none). Checking the concept's quality and fit to the project's intent is judgment work; the rest is mechanical.

# Setup Project

Write the concept at the top of `.crabshell/project.md`: 2-3 sentences that load at every session start (after compaction too) and reach each worker (subagent) when it starts; prompts do not repeat them.
The concept is the text before the file's first `## ` heading. It holds at most 10 lines and 500 characters, and says what the project is, what it does and its tech stack. On a new file, also create a `## Constraints` section; on an existing file, keep every existing `## ` section (such as `## Constraints` and `## Model Routing`) unchanged.

## Steps

### Step 1: Check the existing file
Read `{PROJECT_DIR}/.crabshell/project.md`. If it exists, show its content and ask: "Update or keep?"

### Step 2: Scan sources
Read the available sources in priority order:
1. A manifest such as `package.json` or `pyproject.toml` — name + description fields
2. `README.md` — first non-empty paragraph after title
3. Git remote URL — extract repo name
4. Top-level directory names — detect framework/stack

When creating a new `project.md`, also read the host's project instruction file (`CLAUDE.md` or `AGENTS.md`, outside Crabshell's managed rules block) and `README.md` to extract project constraints.

### Step 3: Write the concept
From the extracted info, compose 2-3 sentences, under 500 characters in total:
- Line 1: "{name} is a {type} that {purpose}."
- Line 2: "{key features or tech stack}."
- Line 3 (optional): "{additional context}."

When creating a new `project.md`, also draft a `## Constraints` section below the concept with the constraints found in the project instruction file and `README.md` (one bullet per constraint); if none are found, write `- none declared`.

### Step 4: Show it
Show the text (and the drafted `## Constraints` section for a new file). The user approves, edits or rejects it.

### Step 5: Save it
Replace only the concept: when the file exists, keep everything from its first `## ` heading to the end exactly as it is, and put the approved text before it. When the file does not exist, write the approved concept followed by the `## Constraints` section. Use the Edit tool on an existing file and the Write tool on a new one.
If the directory does not exist, create it first:
```bash
"{NODE_PATH}" -e "require('fs').mkdirSync('{PROJECT_DIR}/.crabshell/memory',{recursive:true})"
```

### Step 6: Check it
Read the file back and confirm:
- It exists at the path above.
- The concept (the text before the first `## ` heading) has 10 lines or fewer and is under 500 characters.
- On an existing file, every `## ` section it had before is still there, unchanged; on a new file, `## Constraints` is present (with the extracted constraints or `none declared`).
