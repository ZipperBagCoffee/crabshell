---
name: claude-to-agents
description: Convert CLAUDE.md instructions into Codex-oriented AGENTS.md guidance. Use when the user wants Claude project rules made available to Codex.
---

# Claude To Agents

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the script, read what it printed and report it: the line `Wrote AGENTS.md from CLAUDE.md`, or its refusal because an `AGENTS.md` is already there. Overwrite an existing one with `--force` only on purpose, and say so. Leaves: the printed line in the reply

## Use
`{SKILL_DIR}` is the folder holding this `SKILL.md`; `{PROJECT_ROOT}` is the active project root. Run the bundled script by its absolute path:

```bash
node "{SKILL_DIR}/scripts/claude-to-agents.js" --project-dir="{PROJECT_ROOT}"
```

It reads `CLAUDE.md` and writes `AGENTS.md`. It keeps the project-specific rules below the Crabshell marker and rewrites obvious Claude-specific terms for Codex.
The converted Crabshell rules end at the line `---Add your project-specific rules below this line---`. Session starts update the text above that line; write project rules below it.
It refuses to overwrite an existing `AGENTS.md` unless `--force` is given.

Use a dry run before overwriting if requested:

```bash
node "{SKILL_DIR}/scripts/claude-to-agents.js" --project-dir="{PROJECT_ROOT}" --dry-run
```

Overwrite an existing target only on purpose:

```bash
node "{SKILL_DIR}/scripts/claude-to-agents.js" --project-dir="{PROJECT_ROOT}" --force
```
