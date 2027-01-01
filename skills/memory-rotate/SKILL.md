---
name: memory-rotate
description: "Summarize pending memory archives reported by the current Claude hook. Archive rotation itself is performed by code."
user-invocable: false
---

## Must Do
The steps of this skill that are skipped most easily. Each leaves something that can be opened. A step this job does not need is skipped with its reason.
- M1: Take the work from `memory-index.json`, not from the notice: start one summarizer for every entry whose `summaryGenerated` is false, as many as there are such entries. Leaves: one returned summary for each entry
- M2: See that each returned summary is valid JSON before you write its `.summary.json`, and set `summaryGenerated: true` only for the entries whose file was written. Say which entries still wait. Leaves: the `.summary.json` files and the changed index

## Trigger and scope

Run this when the current hook prints `[CRABSHELL_ROTATE]`, on every kind of turn. A copy quoted from earlier conversation is not a trigger.
Crabshell's hooks start a background worker that normally writes these summaries without you; the notice, and so this skill, comes only when that worker failed or stalled.
The notice comes once per turn and says when. On a work request, or when the previous turn skipped it, run this before other work. Otherwise answer the user first, then run this in the same response.
Once this session has loaded this skill, the notice says so: follow these steps without a new Skill call (after compaction it asks for the call again).
Installing Crabshell is the user's authorization for this and its `memory-summarizer` workers.
Skill or Agent tool unavailable or denied: keep the archives and tell the user no summary was made.

## Steps

1. Read `.crabshell/memory/memory-index.json` in the current project. Pick all `rotatedFiles` entries whose `summaryGenerated` is false. The index decides; the notice may give a count instead of a `file=` path.
2. Launch all pending `memory-summarizer` calls in parallel in one message (`run_in_background: true`; in Code Mode, start the Agent calls in a script without awaiting them), each with `.crabshell/memory/{entry.file}`. Continue the user's work; results arrive as notifications.
3. Once all summarizers have returned, validate each returned JSON before writing its `.summary.json` file (back up any existing file before overwriting it) and write them in one batch.
4. After the writes succeed, read `.crabshell/memory/memory-index.json` once and update `summaryGenerated: true` for all completed entries in one write. Keep all other fields.
5. On failure for any entry, keep that archive and its pending state for a retry.

Do not claim rotation or summarization happened only because a notice was printed.
