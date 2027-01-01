---
name: sync-hosts
description: "Syncs Crabshell across Claude Code, Codex and Antigravity CLI (agy), and toggles automatic background upgrades on SessionStart when Crabshell updates to a new version. Use to check host sync status, enable or disable auto-sync, or manually refresh agy and Codex hooks and skills. Invoke with /sync-hosts. Korean requests: 호스트 동기화, 자동 업그레이드 설정, 코덱스 agy 자동 업데이트."
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/sync-hosts`, plus `/scripts`.

# Sync Hosts

Keeps installed **agy** and **Codex** copies of Crabshell (hooks and skills) matched to the active plugin version. Never modifies `~/.claude/plugins/cache/` (Claude Code manages its own cache).

When enabled (`autoSyncHosts: true` in `~/.crabshell/config.json`), the first `SessionStart` of a newly installed version spawns `sync-hosts.js` in the background, once per installed copy and version; a host that failed for another copy does not count as synced (only from the folder where a host keeps its installed plugins; a copy elsewhere never installs itself) and shows a one-line result on the next startup.

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the command and read every line it printed: each host with its status, a failed, skipped or untouched one included. Report them as printed. Leaves: the printed lines in the reply
- M2: When Codex was updated, tell the user to start a new Codex session and review the hooks in `/hooks`: Codex does not run the hooks of the new version until they are approved. Leaves: that sentence in the reply

## Commands

Check current setting and last sync result:
```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/sync-hosts.js" --status
```

Enable or disable automatic background host sync:
```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/sync-hosts.js" --enable
"{NODE_PATH}" "{SCRIPTS_PATH}/sync-hosts.js" --disable
```

Preview or run a manual sync right now (hosts already on this version are left as they are):
```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/sync-hosts.js" --dry-run
"{NODE_PATH}" "{SCRIPTS_PATH}/sync-hosts.js"
```

`--force` also reinstalls a host that already has this version or a newer one, for example to repair a broken copy. Codex may then ask for the hook approval again.

## Notes

- Only hosts where Crabshell is already installed are upgraded by default; add `--install-missing` to install into a detected host that does not have Crabshell yet.
- For Codex native marketplace installs (`crabshell@crabshell-repo`), `codex plugin marketplace upgrade` must succeed before removing and re-adding the plugin; if offline, the existing install stays intact and the failure is recorded.
- Where Codex has Crabshell, the sync adds `tool_output_token_limit = 40000` to `~/.codex/config.toml` (with a backup) when the file does not name that setting, so that Codex shows the model long results whole. Its line starts with "codex setting". A value the user set, or a line they commented out, stays.
- A sync cut off after it took Crabshell out of a host is finished by the next sync; a host the user took it out of stays without it.
- Codex runs the hooks of a new Crabshell version only after the user approves them: tell the user to start a new Codex session and review them in `/hooks`. Until then a plain `codex exec` prints `hook: SessionStart Failed` and runs without Crabshell.
