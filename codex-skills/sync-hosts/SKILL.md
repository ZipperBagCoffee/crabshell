---
name: sync-hosts
description: Sync Crabshell across Codex and Antigravity CLI (agy), and enable or disable automatic background upgrades on SessionStart when a new Crabshell version loads. Use to check host sync status, toggle auto-sync, or refresh agy and Codex hooks and skills.
---

# Sync Hosts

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

Preview or run a manual sync now:
```bash
node "{SKILL_DIR}/scripts/sync-hosts.js" --dry-run
node "{SKILL_DIR}/scripts/sync-hosts.js" --force
```

- Automatic SessionStart sync runs once per new installed version, only from the folder where a host keeps its installed plugins (a copy elsewhere never installs itself), and never edits `~/.claude/plugins/cache/`.
- For Codex native marketplace installs, `codex plugin marketplace upgrade` must succeed before `remove`/`add`; on failure the existing install stays intact.
- Start a new Codex session if Codex asks to trust an updated `hooks/codex-hooks.json` hash.
