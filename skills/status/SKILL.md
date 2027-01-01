---
name: status
description: "Runs a healthcheck of the Crabshell plugin state. Reports memory, counter values, and plugin version with ✓/!/✗ indicators. Invoke with /status. Korean requests: 상태 확인, 플러그인 상태."
---

`{PROJECT_DIR}` is the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory. `{PLUGIN_ROOT}` is this skill's base directory without `/skills/status`. `{SID8}` is the first 8 characters of this session's ID (environment variable `CLAUDE_CODE_SESSION_ID`); per-session state lives in `{PROJECT_DIR}/.crabshell/memory/session-state/{SID8}/`.

# Crabshell Status Healthcheck

Read the files below and check the `.crabshell/` directories in one batch (parallel Read calls or one script), then report health in one pass. Use ✓ (healthy), ! (attention) or ✗ (error or missing).

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Read the files and folders of steps 1 to 4 now, not from earlier output, and take every value from what you read; a missing one gets its own line. Count the ✓, ! and ✗ marks in your report and write the Summary from that count. Leaves: the report in the reply, with a Summary that matches its marks

## Step 1: Plugin Version

Read `{PLUGIN_ROOT}/.claude-plugin/plugin.json` (the installed plugin, not the project). Report: `✓ Plugin: crabshell v{version}`

If missing: `✗ Plugin: .claude-plugin/plugin.json not found`

## Step 2: Memory Index

Read `{PROJECT_DIR}/.crabshell/memory/memory-index.json`. Report:
- `✓ Memory index: found` or `✗ Memory index: not found`
- `  lastMemoryUpdateTs: {value}` (or `(none)`)
- `  counter: {value}` (hook invocations)
- `  deltaReady: {true|false}`
- `  totalRotations: {stats.totalRotations}`

## Step 3: Tool Call Counter

Read `{PROJECT_DIR}/.crabshell/memory/session-state/{SID8}/counter.json`; without a session ID, the legacy `{PROJECT_DIR}/.crabshell/memory/counter.json`. Report:
- `✓ Counter: {counter} tool calls` or `! counter.json: not found`

## Step 4: Directory Structure

Check that these exist under `.crabshell/`: memory/, discussion/, ticket/, investigation/

For each: `✓ .crabshell/{dir}/` or `✗ .crabshell/{dir}/ MISSING`

## Summary

Count the ✓, ! and ✗ marks and report:
- All ✓: `Everything healthy.`
- Any !: `{N} item(s) need attention.`
- Any ✗: `{N} error(s) found.`
