---
name: codex-delegation
description: "Guidelines for delegating tasks from Claude Code to Codex via /codex:rescue (stuck tasks, second opinions, or large handoffs). Open when delegating work to Codex rather than injecting on every turn. Korean requests: Codex에 맡기기, 코덱스 위임."
---

# Codex Delegation

Use this guidance when delegating from Claude Code to Codex (`/codex:rescue`):

- **When to use:** stuck investigation, second opinion, or large bounded handoff. Use `status`, `result`, and `cancel` for background jobs.
- **Model:** use the latest available model unless the user requests another.
- **Working directory:** launch from the project root — `cwd` keys the job registry, resume state, and sandbox scope.
- **Constraints in prompt:** Codex reads `AGENTS.md` and native Crabshell Codex hooks when installed, not `CLAUDE.md`. Check first that this part, done exactly as written, serves the goal (telling Codex the goal is your call: it helps when Codex has to choose something itself), and state task-specific constraints (no commit/push/installs, allowed write scope) explicitly.
- **Completion:** "Task started" is not done — check `status --wait`, read `result`, and verify the diff yourself.
- **Host-payload code:** when the task reads host hook payloads or events, pass a captured real payload; a synthetic shape passes the worker's test and fails on the host.
- **Sandbox errors:** a sandbox error in the worker (git refusing a folder, blocked namespace) is the sandbox setup, not the task; report it with the exact error message.
