---
name: sync-hosts
description: Sync Crabshell across Codex and Antigravity CLI (agy), and enable or disable automatic background upgrades on SessionStart when a new Crabshell version loads. Use to check host sync status, toggle auto-sync, or refresh agy and Codex hooks and skills.
---

# Sync Hosts

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the command and read every line it printed: each host with its status, a failed, skipped or untouched one included. Report them as printed. Leaves: the printed lines in the reply
- M2: When Codex was updated, tell the user to start a new Codex session and review the hooks in `/hooks`: Codex does not run the hooks of the new version until they are approved. Leaves: that sentence in the reply

## Use
`{SKILL_DIR}` is the folder holding this `SKILL.md`. Run the bundled script by its absolute path.

Check auto-sync setting, active version, and last sync result:
```bash
node "{SKILL_DIR}/scripts/sync-hosts.js" --status
```

Enable or disable automatic background host sync (`~/.crabshell/config.json` `autoSyncHosts`):
```bash
node "{SKILL_DIR}/scripts/sync-hosts.js" --enable
node "{SKILL_DIR}/scripts/sync-hosts.js" --disable
```

Preview or run a manual sync now (hosts already on this version are left as they are):
```bash
node "{SKILL_DIR}/scripts/sync-hosts.js" --dry-run
node "{SKILL_DIR}/scripts/sync-hosts.js"
```

`--force` also reinstalls a host that already has this version or a newer one, for example to repair a broken copy. Codex may then ask for the hook approval again.

- Automatic SessionStart sync runs once per new installed version, only from the folder where a host keeps its installed plugins (a copy elsewhere never installs itself), and never edits `~/.claude/plugins/cache/`.
- For Codex native marketplace installs, `codex plugin marketplace upgrade` must succeed before `remove`/`add`; on failure the existing install stays intact.
- Where Codex has Crabshell, the sync adds `tool_output_token_limit = 40000` to `~/.codex/config.toml` (with a backup) when the file does not name that setting, so that Codex shows the model long results whole. Its line starts with "codex setting". A value the user set, or a line they commented out, stays.
- A sync cut off after it took Crabshell out of a host is finished by the next sync; a host the user took it out of stays without it.
- Codex runs the hooks of a new Crabshell version only after the user approves them: tell the user to start a new Codex session and review them in `/hooks`.
