---
description: Install this Crabshell into Antigravity CLI (agy) with its memory, rules and document guard
allowed-tools: Bash
---

Install Crabshell into agy from this Claude-installed copy. Use this instead of `agy plugin import claude`: import brings Claude's hook file, which agy cannot run, so memory, the turn rules and the document guard stay off in agy.

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/find-node.sh" "${CLAUDE_PLUGIN_ROOT}/scripts/install-agy.js"
```

If `CLAUDE_PLUGIN_ROOT` is unavailable, run the same script from the installed Crabshell folder: `node <crabshell folder>/scripts/install-agy.js`.

Report the script's last lines to the user. Run it again after each Crabshell update.
