---
name: hotfix
description: One-pass work goes through a discussion whose Plan the user confirms, then one ticket, then the change (Crabshell no longer creates H hotfix documents).
---

# Hotfix

One-pass work (beyond a small change of a few lines in one or two files touching no hook, guard or gate code — those skip discussion and ticket) goes through a discussion with one ticket: plan first, then build. Create both documents before editing code.

Resolve `{SKILL_DIR}` to the directory containing this `SKILL.md` and
`{PROJECT_ROOT}` to the absolute active project root.

```bash
node "{SKILL_DIR}/scripts/codex-docs.js" discussion "what to fix" --intent="..." --context="..." --how="file → what changes; risk and how it is checked" --reader="none: <reason>" --values="none: <reason>" --structure="..." --start-state="..." --user-burden="none: <reason>" --skills="none: <reason>" --design-review="none: <reason>" --project-dir="{PROJECT_ROOT}"
node "{SKILL_DIR}/scripts/codex-docs.js" ticket "what to fix" --parent="D001" --details="..." --ac="- ..." --project-dir="{PROJECT_ROOT}"
```

Before the ticket, include `**Reader Structure:**` and the design lines (`**Values:**`, `**Structure:**`, `**Start state:**`, `**User burden:**`, `**Skills:**`, `**Design review:**`; `"none: <reason>"` counts) in the discussion's `## Plan` (or pass their flags above) — the ticket command refuses a ticket without them. Show the plan to the user and record their confirmation; for a one-line fix, one sentence is enough. Use the discussion ID the first command printed as `--parent`; in a new project it is D001. Then apply and verify the change. Write the verification and the Intent Fidelity row (the fix against the problem and the plan) into the ticket. Set the ticket to `verified` and the discussion to `concluded`. Existing H documents stay readable and searchable; append to their Log when work continues on them.
