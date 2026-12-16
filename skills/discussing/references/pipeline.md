# Pipeline — what each stage needs before the next

One table for discussions, tickets and hotfixes; the ticketing and hotfix skills follow it, and the guards check the same things. The Goal line section after the table says how each document names its part of the project goal.

For stages 1 and 3 and for hotfixes, run the skill's command once with absolute paths including `--project-dir`, all arguments on one line and no leading `cd`. Keep backticks and `$` out of quoted arguments. Use Edit after creation to insert them. If a `[Project]` rule contains `;`, omit it from `--constraints` and use Edit after creation to insert the entire rule on one line.

If shell permission is denied, use Write with the template and INDEX row in `skills/discussing/SKILL.md` or `skills/hotfix/SKILL.md`. For tickets use `skills/ticketing/references/ticket-template.md` and update both indexes. **Document-first rule:** Record each result in its document before reporting it.

Use Edit for the full Plan and put long Details in its **Tickets:** block.

| Stage | Needs before moving on | Checked by |
|---|---|---|
| 1 Write the discussion | Run `codex-docs.js discussion` once. Fill Intent Anchor, Out of Scope, Plan with design lines and **Tickets:**, user confirmation and optional Goal | ticket command and docs guard check the Plan and design lines |
| 2 A decision, at any time | The body changes at once (Intent Anchor, Out of Scope, Constraints, Convergence Criteria, Plan) and the log entry says what changed ("→ IA-5 added"); a replaced value stays as ~~strike-through~~ with the reason and date. Dropping an item, moving it out of scope, or a constraint that does less needs the user's answer | Closing Check (stage 6) needs a row for every log entry and IA item |
| 3 Create tickets | Under **Tickets:** use `- T1: title` with indented `- Details:` and `- [ ] AC1: …`. Exclude an IA item only by user decision or if another ticket covers it. Use `ticket` for one title. Otherwise run `tickets --parent=D001` once | The tool checks numbering and writes ticket INDEX rows and Related links. Edit status and results afterward. Closing Check checks INDEX rows |
| 3b While working | When the work is done or merged, change the status then; anything a worker left out goes to Execution Results and is handed on at stage 5 A git worktree made for the ticket goes on its `## Worktrees` line (`- <path> | <branch> | active`) when it is made, written by the parent in the main folder | Closing Check (ticket status); worktree notice (a new worktree, all hosts) |
| 3e Every ticket of the discussion ended (done, verified or abandoned) | Ask the user, once, whether to clean up each worktree still on disk: first check it (`git merge-base --is-ancestor <branch> HEAD`, `git -C <worktree> status --porcelain`); removal order: no process uses it, copy out git-ignored outputs, unmerged commits or real edits → ask first, junctions first, `git worktree remove`, `git branch -d`, then `removed (<date>)`; a kept one gets `keep: user: <decision>, <YYYY-MM-DD>` | worktree notice (all hosts, once per discussion) |
| 3c A file the plan does not name | A folder entry ending in "/" (two levels or more) covers every file under it, a worktree file matches by its path inside the worktree, and files git ignores are not checked. Part of this work → add it to this discussion's Plan and the ticket's Implementation Details; unplanned work that came up → a hotfix naming the file under ## Fix (larger, or hook/guard/gate code → a new discussion) | work gate |
| 3d Order of work | Inspect once, edit once, verify once for the whole discussion; a check several tickets share runs once and is recorded in each | — |
| 4 Ticket done | Execution Results | log guard |
| 5 Ticket verified | Verification Results has one line per criterion with "pass" or "left"; a left line, and an Intent Fidelity row marked partial or departed, says who takes the gap: an existing ticket ID or "user: <decision>, <YYYY-MM-DD>". Every result section present and filled. Intent Fidelity is a table. Verified only after the check in the user's real setting (exported build, real folder, real host session); without it the ticket stays done, and is reported as done, never as finished. A worker's run counts only when the parent opens its output or capture | log guard (numbered tickets); the real-setting condition is this text only |
| 6 Discussion concluded or abandoned | `## Closing Check` table `| Item | Where it went | Result | State | User decision |`: a row for every IA item (struck-through ones too), every log entry by its [time] except the opening and the closing entry (several times in one cell are fine), and every ticket of the discussion. A ticket not verified needs State `left` and User decision `user: <decision>, <YYYY-MM-DD>`. Every ticket file has an INDEX row. Every worktree a ticket records is gone, or kept with `keep: user: <decision>, <YYYY-MM-DD>`. State `done` for an IA item names where it was built; a User decision is the user's own answer, never one the user did not give | docs guard (all hosts) |

## Goal line — how a document serves the project goal

The project goal is the `## Goal` section of `.crabshell/project.md`, written only with the user through the setup-project skill: `Outcome:`, `Done when:` conditions `- G1: …`, derived goals `- S1 <- G1: … — done when …`, `Now: G# — exit: … (since YYYY-MM-DD)`, `Not now:` and `Confirmed: user, YYYY-MM-DD`. Each D, T, H and I document says in one line how it serves that goal. The line is optional; no guard checks or blocks it, and the goal is direction only: the user's latest request comes first, and the goal starts no work by itself.

Values (one per document):
- `G1 — <what this adds toward G1>` or `S1 — <what this adds toward S1>`.
- `informs G1 — <the uncertainty it settles>`: an investigation; finishing it does not meet G1.
- `independent — <reason>`: useful work outside the goal (maintenance, a bug, tooling).
- `unset`: no confirmed goal yet. A placeholder such as `G# | independent` also reads as `unset`, so fill it or delete it.

Where it goes, per stage:
- **1 Write the discussion:** the Constraint Check shows one `[Goal]` line (the G#/S# this serves, `independent`, or `unset` when project.md has no confirmed goal), and the document gets `**Goal:** <value>` under `## Intent`. When the work fits no G or S, ask the user once, as three options: independent, add a derived goal (setup-project, Add Derived), or redefine the goal (setup-project, Redefine). Do not ask when it clearly fits or there is no confirmed goal.
- **3 Create a ticket:** the ticket takes its discussion's value; write `**Goal:** <value>` under its `## Intent` only when this ticket serves a different G or S, otherwise copy the discussion's value or leave the line out. Never leave a placeholder there: a ticket's own line, even a placeholder, replaces the discussion's value. A ticket of an existing plan (P###) takes nothing from it.
- **3c Hotfix:** optional `**Goal:** G1` or `**Goal:** independent` under `## Problem`; a token is enough, no sentence or approval.
- **Investigation:** optional `**Goal:** informs G1 — <uncertainty>`, `independent` or `unset` under `## Topic`.
- **6 Close the discussion:** the Closing Check may add one row with Item `Goal`: Where it went names the G or S; Result says which `Done when` condition changed as an observed fact, or "no condition met yet". State stays `done` (the contribution was delivered) or `left` (it was not; a `left` row needs User decision `user: <decision>, <YYYY-MM-DD>` like any other). Marking a condition `[met YYYY-MM-DD, D###]` or moving `Now:` happens in project.md through setup-project. Ask once whether to move `Now:` only when its exit condition looks met; otherwise ask nothing.
