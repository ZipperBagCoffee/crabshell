# Pipeline — what each stage needs before the next

One table for discussions, tickets and hotfixes; the ticketing and hotfix skills follow it, and the guards check the same things.

| Stage | Needs before moving on | Checked by |
|---|---|---|
| 1 Write the discussion | Intent Anchor, Out of Scope, Plan with its design lines, the user's confirmation | docs guard, when the first ticket is written |
| 2 A decision, at any time | The body changes at once (Intent Anchor, Out of Scope, Constraints, Convergence Criteria, Plan) and the log entry says what changed ("→ IA-5 added"); a replaced value stays as ~~strike-through~~ with the reason and date. Dropping an item, moving it out of scope, or a constraint that does less needs the user's answer | Closing Check (stage 6) needs a row for every log entry and IA item |
| 3 Create a ticket | Built from the current body. Acceptance criteria numbered ("- [ ] AC1: …"). An IA item goes under Excluded only when it is Out of Scope by the user's decision or another ticket takes it. A ticket INDEX row and the discussion INDEX Related cell | docs guard / Codex ticket command (numbering); Closing Check (INDEX rows) |
| 3b While working | When the work is done or merged, change the status then; anything a worker left out goes to Execution Results and is handed on at stage 5 | Closing Check (ticket status) |
| 3c A file the plan does not name | Part of this work → add it to this discussion's Plan and the ticket's Implementation Details; unplanned work that came up → a hotfix naming the file under ## Fix (larger, or hook/guard/gate code → a new discussion) | work gate |
| 3d Order of work | Inspect once, edit once, verify once for the whole discussion; a check several tickets share runs once and is recorded in each | — |
| 4 Ticket done | Execution Results | log guard |
| 5 Ticket verified | Verification Results has one line per criterion with "pass" or "left"; a left line, and an Intent Fidelity row marked partial or departed, says who takes the gap: an existing ticket ID, "user: <decision>, <YYYY-MM-DD>", or in regressing "next cycle". Every result section present and filled (Next Direction only in regressing). Intent Fidelity is a table. Verified only after the check in the user's real setting (exported build, real folder, real host session); without it the ticket stays done | log guard (numbered tickets); the real-setting condition is this text only |
| 6 Discussion concluded or abandoned | `## Closing Check` table `| Item | Where it went | Result | State | User decision |`: a row for every IA item (struck-through ones too), every log entry by its [time] except the opening and the closing entry (several times in one cell are fine), and every ticket of the discussion. A ticket not verified needs State `left` and User decision `user: <decision>, <YYYY-MM-DD>` (a regressing run stopped at its cap: `cap: <cycles>`). Every ticket file has an INDEX row | docs guard (all hosts) |
