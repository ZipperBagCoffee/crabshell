---
name: clean-claude
description: "Cleans global CLAUDE.md and rules/*.md (backing up originals) and configures Claude Code settings (autoMemoryEnabled: false, permissions.deny for global CLAUDE.md and rules). User-invoked only."
disable-model-invocation: true
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/clean-claude`, plus `/scripts`.
- Config folder: `CLAUDE_CONFIG_DIR` when set, otherwise `~/.claude`.

# Clean Claude (Global Instructions & Settings)

This skill cleans global `CLAUDE.md` and `rules/*.md` (never wipes blindly) and applies two Claude Code settings (`autoMemoryEnabled: false` and `permissions.deny` for global `CLAUDE.md` and `rules/**`) in **clean → deny** order. It never touches Claude Code auto memory folders (`projects/*/memory/`); use `/crabshell:clear-claude-memory` for that.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run `--list` and put every line it prints from `CLAUDE.md` and from each `rules/*.md` on the Keep or the Remove list; no line is on neither. Show the user both lists, and keep the cleaned text in a temporary file until it is applied. Leaves: the two lists in the reply
- M2: Run `--apply` only after the user's explicit yes, and read what it printed. Open the written files: they hold the confirmed text, and the originals are in the printed backup folder; with `--settings-only` there are none, only the settings result. Leaves: the backup path, the updated files and the settings result in the reply

## Step 1: Inspect and propose Keep / Remove

1. List the current files without modifying anything:
   ```bash
   "{NODE_PATH}" "{SCRIPTS_PATH}/clean-claude.js" --list
   ```
2. Review every section and line of global `CLAUDE.md` and each `rules/*.md`:
   - **Keep:** essential system-level instructions specific to this machine (environment, tools, paths, security/secrets, reply language, explicit user commands).
   - **Remove:** rules grown from past complaints, quoted user remarks (HTML comment quotes), incident anecdotes, and duplicates already covered by Crabshell's managed project rules block.
3. Show the user the exact **Keep** and **Remove** lists.
4. Write the proposed cleaned text ONLY to a temporary file (for example in the OS temp folder). Do not modify the real `CLAUDE.md`, `rules/*.md`, or `settings.json` yet.
5. Ask the user to review and confirm (e.g., `"확인"` / `"confirm"`), or adjust any line before applying.

## Step 2: Apply after user confirmation

Only after the user explicitly confirms:

1. Run `clean-claude.js --apply` with the confirmed temporary file(s):
   ```bash
   "{NODE_PATH}" "{SCRIPTS_PATH}/clean-claude.js" --apply "<temp-cleaned-claude-md>"
   ```
   For any cleaned file under `rules/`, add `--rule "<relative-path>=<temp-cleaned-rule>"` per file. If there is no global `CLAUDE.md` to rewrite and only settings need updating, pass `--settings-only`.
2. The script validates `settings.json` first (if missing or invalid JSON, it exits non-zero and writes nothing), copies originals to `<config>/crabshell-backup/<timestamp>/`, writes the cleaned files, backs up `settings.json` to `settings.json.bak`, and merges `"autoMemoryEnabled": false` and `permissions.deny` (`Edit(<config>/CLAUDE.md)`, `Edit(<config>/rules/**)`) without duplicates while keeping all other keys.
3. Delete the temporary file(s) you created in Step 1.
4. Report the backup path, updated files, and settings merge result.
