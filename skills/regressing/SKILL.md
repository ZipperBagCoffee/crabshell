---
name: regressing
description: "Runs convergence-based iterative optimization cycles wrapped by a single Discussion. Use when a topic needs repeated improvement through plan-execute-verify-feedback loops. Invoke with /regressing \"topic\" N (N = cycle cap, not target). Cycles continue until convergence or cap. Not for one-shot tasks — use a discussion with a Plan and one ticket instead. Korean requests: 반복 개선, 될 때까지 개선."
---

# Regressing Skill

Each cycle produces a complete result and verifies it. The next cycle improves that result from the verified gaps. Cycles are not steps through a work queue.

## Anti-patterns

Pre-partitioning, sequential pipeline, copy-paste feedback, parent abdication, rubber-stamp verification, delegation ritual, operational steps as separate cycles, autonomous writes outside scope. Read `references/anti-patterns.md` before writing a cycle plan; it shows what each looks like and the correct alternative. If any is detected during execution, halt and restructure before proceeding.

## Execution Procedure

### Step 1: Initialize

The user invokes `/regressing "topic"` or `/regressing "topic" N`.

- Run until convergence (Rule 2), with a safety cap of 10 cycles. The cap is 10 unless the user explicitly wrote a different number: `/regressing "topic" 5` has cap 5; `/regressing "topic"` has cap 10. Do not ask, and do not infer the cap from context. No exceptions.

### Step 2: Open Discussion (D)

Create one Discussion document that wraps the whole session:

- Invoke `/discussing "topic"`.
- D contains: Intent, Context, Intent Anchor (IA), goals, expected results.
- D contains a `## Convergence Criteria` section. Each item is checkable by reading project documents or running a command: document status, command exit code, numeric threshold with its source. Rule 2 and the host goal evaluator (Step 2.6) judge by these criteria; vague criteria end the session at the wrong time.
- D stays open through all cycles and closes at the end.

After creating D, write the state file `.crabshell/memory/regressing-state.json` (`active`, `discussion`, `cycle: 1`, `totalCycles`, `phase: "planning"`, `ticketIds: []`, owning `sessionId`). Exact content and command: `references/session-start.md`.

### Step 2.5–2.6: Parameters and goal-mode handoff

Once, at session start, recommend the cycle cap (10 unless the user wrote a number), workers and model tiers. Silence means proceed. Then print the ready-to-paste `/goal` line that points at the D document. The recommendation block, inline-number rules and the exact `/goal` line: `references/session-start.md`.

### Step 3: Pre-check (optional)

- Check whether related Investigation (I) documents exist. Including them is optional.
- I documents are pre-work outside the cycle loop.

### Step 4: Cycle Loop

```
repeat until convergence or cap reached:
  Step 4a: Cycle plan (an entry in the D log)
  Step 4b: Ticketing (T)
  Step 4c: Ticket Execution
  Step 4d: Feedback Transfer
```

#### Step 4a: Cycle plan — an entry in the D log
- Invoke `/discussing D{NNN}` and append a `Cycle {n} plan` entry to the D log. New cycles create no plan document.
- The entry contains: **Intent** (what this cycle improves), **Context** (cycle 2+: the previous cycle's Next Direction), **Scope** (included / excluded), **Steps**, **Reader Structure:** (structuring skill, or none: reason), **Analysis** (evidence inspected), **Intent Check** (against D's IA, at least one risk, approve or reject).
- The design lines (**Values:**, **Structure:**, **Start state:**, **User burden:**, **Skills:**, **Design review:**) stay in the discussion's `## Plan`. A cycle that changes the design adds a `Plan revision` entry carrying them.
- **Cycle 1**: plan the highest-impact improvements for the current state, completable in this cycle. Do not pre-allocate or partition work across future cycles.
- **Cycle 2+**: respond directly to the problems the previous cycle diagnosed, not to a set schedule.
- **Quality gate:** write Analysis and Intent Check in the entry before Step 4b. No hook checks these two; the docs guard does block a new ticket while the Plan lacks its design lines. If you used optional review, record its evidence and how you handled each finding.
- The `/discussing` call ends the planning phase: the PostToolUse hook moves the regressing state to `ticketing`. `planId` stays `null`.

#### Step 4b: Ticketing — Create T(n,1..M)
- Invoke `/ticketing D{NNN} "title"` once to load the ticketing skill, then create all tickets of this cycle in one batch and update the ticket INDEX, discussion INDEX and `regressing-state.json` `ticketIds` in one batch. Ticket IDs (`D{NNN}_T{NNN}`) continue across cycles. The state file's `ticketIds` and the D log's cycle entries record which tickets belong to this cycle.
- Give each ticket 3-5 acceptance criteria. Put independent work items in separate tickets; a single coherent work item is one ticket.

After creating all tickets of the cycle, push their IDs into the state file's `ticketIds` in one command (ticketing's Regressing state update rule). The PostToolUse hook moves the phase.

#### Step 4c: Ticket Execution
- Execute each T(n,m) with ticketing's parent-owned execution and verification flow. Each ticket is its own independent execution.
- **Ticket execution ordering:** The parent sets the dependency order before execution begins. Dependent tickets run in order: if T002 needs T001's file changes, T001 completes before T002 starts. Independent tickets may run in parallel.
- The parent owns each phase, executes in-scope work and appends execution evidence to the T document. Work given to a worker follows the ticket contract.
- Read `references/cycle-verification.md` once per session (re-read after compaction) and apply it to each ticket's final verification: what a cycle adds to ticketing's verification, namely coherence across the cycle, Intent Fidelity against D's IA and the cycle plan, and Next Direction.

After ticket execution, update the regressing state. Set `"phase": "feedback"` and `"lastUpdatedAt": "{ISO}"` with: `"{NODE_PATH}" -e "const f='{PROJECT_DIR}/.crabshell/memory/regressing-state.json';const s=JSON.parse(require('fs').readFileSync(f,'utf8'));s.phase='feedback';s.lastUpdatedAt=new Date().toISOString();require('fs').writeFileSync(f,JSON.stringify(s,null,2))"`

#### Step 4d: Feedback Transfer (Quality Gate)
The parent performs the transfer explicitly:
- **Single ticket:** take T(n,1)'s `## Final Verification > Next Direction` directly.
- **Multiple tickets:** synthesize all tickets' `## Final Verification` sections into one Next Direction. Integrate findings across tickets; do not just concatenate them.
- **Quality check before transfer:** Check that the Next Direction, whether extracted or synthesized, contains:
  (1) Specific problems diagnosed with evidence from this cycle
  (2) Root cause hypothesis
  (3) Recommended focus with rationale
  (4) Every partial or departed Intent Fidelity row — the deviation from D
  If it is a generic TODO list without cycle-specific observations, reject it and re-evaluate.
- **Document-first rule:** Record the feedback transfer in the D document's Discussion Log (via `/discussing`) before beginning the next cycle plan. A gap that changes what the discussion asks for adds a line to its Intent Anchor or Out of Scope (only with the user's decision for Out of Scope); existing body lines stay while regressing runs.
- Pass the validated feedback into the next cycle plan entry's Context.

After feedback transfer:
- If verification found gaps AND cycle < cap, set the fields with: `"{NODE_PATH}" -e "const f='{PROJECT_DIR}/.crabshell/memory/regressing-state.json';const s=JSON.parse(require('fs').readFileSync(f,'utf8'));s.cycle++;s.phase='planning';s.planId=null;s.ticketIds=[];s.lastUpdatedAt=new Date().toISOString();require('fs').writeFileSync(f,JSON.stringify(s,null,2))"`
- **If cycle = cap AND the user did not set the cap:** present a progress report: what was achieved and which gaps remain. The user approves another 10 cycles or stops. If approved, set `s.totalCycles = s.cycle + 10`.
- If converged (Rule 2), or cycle = cap and the user set the cap: go to Step 5.

### Step 5: Close Discussion (D) + Final Report

After convergence or reaching the cap, return to the D document:

1. Append the Final Report to D's Discussion Log.
- **Document-first rule:** Write the Final Report to the D document with the Edit tool first. Then give the user a brief summary.
2. Fill D's `## Closing Check` (discussing, Pipeline stage 6): a row for every IA item, cycle plan and other log entry, and ticket. A ticket left open when the cap is reached gets State `left` and User decision `cap: <cycles>`; one the user stopped gets `user: <decision>, <YYYY-MM-DD>`.
3. Transition D to `concluded`. The docs guard blocks it until the Closing Check is complete.

Then delete the state file: `"{NODE_PATH}" -e "try{require('fs').unlinkSync('{PROJECT_DIR}/.crabshell/memory/regressing-state.json')}catch(e){}"`

Final Report format (fill every field it names): `references/final-report.md`.

## Rules

1. **User intervention only at the end.** Do not ask for user confirmation during intermediate cycles. Exception, notify without asking: report at once, in one line, a limitation that changes what the user will get, such as scope that cannot be met, a blocked dependency, or that the cap will be reached. Keep working.
2. **Early termination on convergence.** End early when the parent's verification finds no improvement opportunities, naming what was examined and why further cycles would not improve the result. A bare "ALL PASS" is rubber-stamping, not convergence. When D has a `## Convergence Criteria` section, evaluate each criterion explicitly: convergence is valid only when every listed criterion is met and no item the user adopted is left unbuilt, unless the user dropped it.
3. **Question-save-continue protocol.** When a question during ticket execution would normally pause for user input:
    (1) Do not send the question to the user.
    (2) Append it as an `## Open Questions` entry to the active T document with the Edit tool (document-first). Include the question text, a local timestamp, and the context: which AC raised it.
    (3) Make a reasonable assumption to unblock execution, and state it in that entry.
    (4) Continue without waiting. The next cycle's planning phase handles open questions.
    Exception: you may ask the user about destructive actions (delete, reset, overwrite); state the specific risk first.
