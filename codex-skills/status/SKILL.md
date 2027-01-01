---
name: status
description: Diagnose live Claude Code CLI and Codex CLI Crabshell installation, activation, trust, behavior, degradation, drift, and unsupported states; keep Codex app separate until directly exercised.
---

# Crabshell Codex Status

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Run the doctor and report every check with its status and every host row with its states, the Codex app exactly as observed. Count the checks and host rows in the JSON and in your report: the numbers are the same. Leaves: the full report in the reply

## Use
`{SKILL_DIR}` is the folder holding this `SKILL.md`; `{PROJECT_ROOT}` is the active project root.
Run the bundled doctor by its absolute path:

```bash
node "{SKILL_DIR}/scripts/codex-doctor.js" --json --project-dir="{PROJECT_ROOT}"
```

Report every check with its `ok`, `warn`, or `error` status, and every host row's `installed`, `activated`, `trusted`, `behavior-verified`, `degraded`, `drifted`, and `unsupported` state.
Do not replace the reported feature/config probes with a version compatibility table.

Treat an uninstalled plugin or an untrusted hook as a warning.
When the plugin is installed, treat these as errors: a wrong hook source, a missing installed cache, missing bundled skills, a failed data write probe, or a failed native hook probe.

Do not infer Codex desktop-app behavior from Codex CLI or app-server results. Report `hosts.codexApp.status` exactly as observed.
